// Main entry point for Antigravity 壁纸工坊 (antigravity-wallpaper) sidecar.
// Runs a loopback HTTP web UI + REST API + HTTP 206 media streamer for the auxiliary pane
// and syncs live image/video wallpapers (local & Wallpaper Engine) via CDP.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpWallpaperBridge } from './lib/cdp-bridge.mjs';
import { createWallpaperStore } from './lib/store.mjs';
import { renderPanelHtml } from './lib/ui.mjs';
import { createWallpaperEngineManager } from './lib/wallpaper-engine.mjs';
import { createWeLiveBridge } from './lib/we-live-bridge.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(__dirname, '..', '..');
const BUILTIN_PRESETS = [
  {
    id: 'wp-builtin-gemini-serene-closed-eyes',
    name: '反重力星穹 · 闭眸听星',
    ext: 'jpg',
    path: join(PLUGIN_ROOT, 'assets', 'gemini-serene-closed-eyes.jpg'),
  },
];
const MAX_UPLOAD_BODY = 24 * 1024 * 1024; // base64 overhead for 15 MB binary image
const MAX_JSON_BODY = 64 * 1024;

const log = msg => {
  try { console.log(`[antigravity-wallpaper] ${msg}`); } catch {}
};

// Guard stdio EPIPE so host closing pipes never crashes the sidecar.
for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', err => { if (err?.code !== 'EPIPE') throw err; });
}

function parsePortArg() {
  const idx = process.argv.indexOf('--port');
  if (idx >= 0 && process.argv[idx + 1]) {
    const p = Number(process.argv[idx + 1]);
    if (Number.isInteger(p) && p > 0 && p <= 65535) return p;
  }
  const envPort = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.ANTIGRAVITY_WALLPAPER_PORT || 0);
  return Number.isInteger(envPort) && envPort > 0 && envPort <= 65535 ? envPort : 0;
}

const port = parsePortArg();
const dataDir = process.env.ANTIGRAVITY_WALLPAPER_DATA_DIR || join(homedir(), '.gemini', 'config', 'antigravity-wallpaper');
const mediaToken = randomBytes(18).toString('hex');

let store = null;
const weManager = createWallpaperEngineManager({
  cacheDir: join(dataDir, 'we-cache'),
  getCustomDir: () => store?.readSettings().weCustomDir || '',
});
const weLiveBridge = createWeLiveBridge({
  binDir: join(dataDir, 'bin'),
  log,
});

function buildWeMediaUrl(id, sceneMode, cacheKey) {
  if (!port) return '';
  const q = new URLSearchParams({
    id,
    mode: sceneMode || 'auto',
    mt: mediaToken,
    v: cacheKey || '1',
  });
  return `http://127.0.0.1:${port}/api/we-media?${q.toString()}`;
}

function buildWeLiveUrl(id, cacheKey) {
  if (!port) return '';
  const q = new URLSearchParams({
    id,
    mt: mediaToken,
    v: cacheKey || '1',
  });
  return `http://127.0.0.1:${port}/api/we-live?${q.toString()}`;
}

function resolveWeOverlayMedia(id, settings) {
  const item = weManager.getItem(id);
  if (!item) return null;
  const fallbackUrl = weManager.readPreviewDataUrl(id) || '';
  const weExe = weManager.getWeExePath();

  // For Wallpaper Engine scene/web items (non-video) in 'auto' mode, use the REAL Wallpaper Engine
  // off-screen `-playInWindow` renderer streaming full 16:9 HD live MJPEG frames!
  if (item.canLiveEngine && settings.weSceneMode === 'auto' && weExe && weLiveBridge.isSupported() && port) {
    const cacheKey = `${id}:we-live:${item.mtimeMs || 1}`;
    const liveUrl = buildWeLiveUrl(id, cacheKey);
    return {
      kind: 'image',
      key: cacheKey,
      url: liveUrl,
      fallbackUrl,
      isLiveStream: true,
    };
  }

  // Not using WE live stage -> stop it cleanly if it was running for a previous item.
  weLiveBridge.stop();

  const source = weManager.resolveMediaSource(id, { sceneMode: settings.weSceneMode });
  if (!source) return null;

  if (source.kind === 'image') {
    const dataUrl = weManager.readSourceDataUrl(source, 16 * 1024 * 1024);
    if (dataUrl) {
      return {
        kind: 'image',
        key: source.cacheKey,
        url: dataUrl,
        fallbackUrl: '',
      };
    }
    const mediaUrl = buildWeMediaUrl(id, settings.weSceneMode, source.cacheKey);
    return {
      kind: 'image',
      key: source.cacheKey,
      url: mediaUrl || fallbackUrl,
      fallbackUrl,
    };
  }

  if (source.kind === 'video') {
    const mediaUrl = buildWeMediaUrl(id, settings.weSceneMode, source.cacheKey);
    if (!mediaUrl) {
      return fallbackUrl ? { kind: 'image', key: `${source.cacheKey}:fb`, url: fallbackUrl, fallbackUrl: '' } : null;
    }
    return {
      kind: 'video',
      key: source.cacheKey,
      url: mediaUrl,
      fallbackUrl,
    };
  }

  return null;
}

store = createWallpaperStore({
  dataDir,
  builtinPresets: BUILTIN_PRESETS,
  resolveWeItem: id => weManager.getItem(id),
  resolveWeOverlayMedia,
});

// Move CWD out of plugin folder so Windows never locks the install directory during updates/uninstalls.
try {
  mkdirSync(store.dataDir, { recursive: true });
  process.chdir(store.dataDir);
} catch {}

store.ensureBuiltinSeeded();
// Warm Wallpaper Engine discovery once on startup (non-fatal) and enforce LRU cache cap.
try { weManager.scan({ force: true }); } catch {}
try { weManager.pruneCache(); } catch {}

const bridge = new CdpWallpaperBridge({
  getPayload: () => {
    const payload = store.buildOverlayPayload();
    if (!payload.enabled || !payload.media?.isLiveStream) {
      weLiveBridge.stop();
    }
    return payload;
  },
  log,
  ownPort: port,
});

function sameToken(provided, expected) {
  if (!expected) return true;
  const a = Buffer.from(String(provided || ''));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, limit = MAX_JSON_BODY) {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        rejectBody(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolveBody(text ? JSON.parse(text) : {});
      } catch {
        rejectBody(Object.assign(new Error('无效的 JSON 请求'), { status: 400 }));
      }
    });
    req.on('error', rejectBody);
  });
}

// Stream a file (or exact byte slice inside scene.pkg) with full HTTP 206 Range support.
function streamSlice(req, res, { filePath, start = 0, length, mime }) {
  const total = Number(length) || 0;
  if (!filePath || total <= 0) {
    sendJson(res, 404, { error: 'not_found' });
    return;
  }
  const baseHeaders = {
    'Content-Type': mime || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=300',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
  };

  let rangeStart = 0;
  let rangeEnd = total - 1;
  let statusCode = 200;

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
    const spec = rangeHeader.slice(6).split(',')[0].trim();
    const [rawS, rawE] = spec.split('-');
    if (rawS === '' && rawE !== '') {
      const suffix = Number(rawE);
      if (Number.isFinite(suffix) && suffix > 0) {
        rangeStart = Math.max(0, total - suffix);
        rangeEnd = total - 1;
        statusCode = 206;
      }
    } else {
      const parsedS = Number(rawS);
      const parsedE = rawE === '' ? total - 1 : Number(rawE);
      if (Number.isFinite(parsedS) && parsedS >= 0 && parsedS < total) {
        rangeStart = parsedS;
        rangeEnd = Number.isFinite(parsedE) ? Math.min(total - 1, Math.max(parsedS, parsedE)) : total - 1;
        statusCode = 206;
      } else {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
    }
  }

  const chunkLen = rangeEnd - rangeStart + 1;
  const headers = {
    ...baseHeaders,
    'Content-Length': String(chunkLen),
    ...(statusCode === 206 ? { 'Content-Range': `bytes ${rangeStart}-${rangeEnd}/${total}` } : {}),
  };

  res.writeHead(statusCode, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const rs = createReadStream(filePath, {
    start: start + rangeStart,
    end: start + rangeEnd,
    highWaterMark: 256 * 1024,
  });
  req.on('close', () => {
    if (!rs.destroyed) rs.destroy();
  });
  rs.on('error', () => {
    if (!res.headersSent) sendJson(res, 500, { error: 'read_failed' });
    else res.end();
  });
  rs.pipe(res);
}

function snapshot({ forceWe = false } = {}) {
  return {
    settings: store.readSettings(),
    items: store.list(),
    we: weManager.getPublicSummary({ force: forceWe }),
    weLive: weLiveBridge.status(),
    cache: weManager.getCacheStats(),
    bridge: bridge.status(),
  };
}

const token = (process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '').trim();
const PANEL_HTML = renderPanelHtml({ token });
const APP_JS = readFileSync(join(__dirname, 'lib', 'app.js'), 'utf8');

const PRELOAD_JS = (() => {
  const candidates = [
    join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    join(homedir(), '.gemini', 'antigravity-ide', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
  ];
  for (const p of candidates) {
    try { return readFileSync(p, 'utf8'); } catch {}
  }
  return '';
})();

const server = port ? createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;

    if (req.method === 'GET' && (path === '/' || path === '/index.html' || path === '/ui.html')) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(PANEL_HTML);
      return;
    }

    if (req.method === 'GET' && path === '/preload.js') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(PRELOAD_JS);
      return;
    }

    if (req.method === 'GET' && path === '/app.js') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(APP_JS);
      return;
    }

    if (req.method === 'GET' && path === '/healthz') {
      sendJson(res, 200, { ok: true, bridge: bridge.status() });
      return;
    }

    // Loopback live MJPEG route streaming off-screen Wallpaper Engine `-playInWindow` frames.
    if (req.method === 'GET' && path === '/api/we-live') {
      const mt = url.searchParams.get('mt') || '';
      const providedTok = req.headers['x-sidecar-token'] || url.searchParams.get('token') || '';
      const authed = sameToken(mt, mediaToken) || (token ? sameToken(providedTok, token) : false);
      if (!authed) {
        sendJson(res, 401, { error: 'unauthorized', message: '未授权媒体访问' });
        return;
      }
      const id = url.searchParams.get('id') || '';
      const item = weManager.getItem(id);
      const weExe = weManager.getWeExePath();
      if (!item || !item.projectJsonPath || !weExe) {
        sendJson(res, 404, { error: 'not_found' });
        return;
      }
      weLiveBridge.attachMjpegClient(req, res, { weExe, projectJsonPath: item.projectJsonPath });
      return;
    }

    // Loopback media streaming route used by main window <video>/<img> overlay (authenticated via per-session mediaToken or sidecar token).
    if ((req.method === 'GET' || req.method === 'HEAD') && path === '/api/we-media') {
      const mt = url.searchParams.get('mt') || '';
      const providedTok = req.headers['x-sidecar-token'] || url.searchParams.get('token') || '';
      const authed = sameToken(mt, mediaToken) || (token ? sameToken(providedTok, token) : false);
      if (!authed) {
        sendJson(res, 401, { error: 'unauthorized', message: '未授权媒体访问' });
        return;
      }
      const id = url.searchParams.get('id') || '';
      const mode = url.searchParams.get('mode') || 'auto';
      const source = weManager.resolveMediaSource(id, { sceneMode: mode });
      if (!source) {
        sendJson(res, 404, { error: 'not_found' });
        return;
      }
      streamSlice(req, res, source);
      return;
    }

    // Authenticate all sidecar UI API routes when sidecar UI token is provided by Antigravity.
    const provided = req.headers['x-sidecar-token'] || url.searchParams.get('token') || '';
    if (token && !sameToken(provided, token)) {
      sendJson(res, 401, { error: 'unauthorized', message: '未授权访问' });
      return;
    }

    if ((req.method === 'GET' || req.method === 'POST') && path === '/api/state') {
      sendJson(res, 200, snapshot());
      return;
    }

    if ((req.method === 'GET' || req.method === 'POST') && path === '/api/we/list') {
      sendJson(res, 200, weManager.getPublicSummary());
      return;
    }

    if (req.method === 'GET' && path === '/api/image') {
      const id = url.searchParams.get('id') || '';
      const file = store.readFileBuffer(id);
      if (!file) {
        sendJson(res, 404, { error: 'not_found' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': file.mime,
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(file.buffer);
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && path === '/api/we-thumb') {
      const id = url.searchParams.get('id') || '';
      const thumb = weManager.getThumbnail(id);
      if (!thumb) {
        sendJson(res, 404, { error: 'not_found' });
        return;
      }
      streamSlice(req, res, thumb);
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }

    if (path === '/api/upload') {
      const body = await readJsonBody(req, MAX_UPLOAD_BODY);
      const result = store.add({ name: body.name, dataUrl: body.dataUrl });
      if (result.error) {
        sendJson(res, 400, result);
        return;
      }
      await bridge.syncNow();
      sendJson(res, 200, { ...snapshot(), item: result.item });
      return;
    }

    if (path === '/api/select') {
      const body = await readJsonBody(req);
      const result = store.select(body.id);
      if (result.error) {
        sendJson(res, 404, result);
        return;
      }
      await bridge.syncNow();
      sendJson(res, 200, snapshot());
      return;
    }

    if (path === '/api/delete') {
      const body = await readJsonBody(req);
      store.remove(body.id);
      await bridge.syncNow();
      sendJson(res, 200, snapshot());
      return;
    }

    if (path === '/api/settings') {
      const body = await readJsonBody(req);
      const prevCustomDir = store.readSettings().weCustomDir;
      store.updateSettings(body);
      const customChanged = body.weCustomDir !== undefined && body.weCustomDir !== prevCustomDir;
      if (customChanged) weManager.scan({ force: true });
      await bridge.syncNow();
      sendJson(res, 200, snapshot({ forceWe: customChanged }));
      return;
    }

    if (path === '/api/reset-tuning') {
      store.resetTuning();
      await bridge.syncNow();
      sendJson(res, 200, snapshot());
      return;
    }

    if (path === '/api/apply-tuning-all') {
      store.applyTuningToAll();
      await bridge.syncNow();
      sendJson(res, 200, snapshot());
      return;
    }

    if (path === '/api/restore-default') {
      store.restoreDefault();
      await bridge.syncNow();
      sendJson(res, 200, snapshot());
      return;
    }

    if (path === '/api/we/refresh') {
      weManager.scan({ force: true });
      sendJson(res, 200, snapshot({ forceWe: false }));
      return;
    }

    if (path === '/api/we/clear-cache') {
      const cleared = weManager.clearCache();
      sendJson(res, 200, { ...snapshot({ forceWe: false }), cleared });
      return;
    }

    if (path === '/api/we/sync-desktop') {
      weManager.scan({ force: true });
      const activeId = weManager.getActiveDesktopId();
      if (!activeId) {
        sendJson(res, 404, { error: 'no_desktop_wallpaper', message: '未检测到 Wallpaper Engine 当前桌面壁纸，请确认 Wallpaper Engine 已设置壁纸。' });
        return;
      }
      const result = store.select(activeId);
      if (result.error) {
        sendJson(res, 404, result);
        return;
      }
      await bridge.syncNow();
      sendJson(res, 200, { ...snapshot(), syncedId: activeId });
      return;
    }

    if (path === '/api/we/config') {
      const body = await readJsonBody(req);
      const patch = {};
      if (body.weCustomDir !== undefined) patch.weCustomDir = String(body.weCustomDir || '').trim();
      if (body.weFollowDesktop !== undefined) patch.weFollowDesktop = Boolean(body.weFollowDesktop);
      if (body.weSceneMode !== undefined) patch.weSceneMode = body.weSceneMode;
      store.updateSettings(patch);
      if (patch.weCustomDir !== undefined) weManager.scan({ force: true });
      if (patch.weFollowDesktop === true) {
        const activeId = weManager.getActiveDesktopId();
        if (activeId) store.select(activeId);
      }
      await bridge.syncNow();
      sendJson(res, 200, snapshot({ forceWe: patch.weCustomDir !== undefined }));
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, err?.status || 500, { error: 'internal', message: err?.message || '服务内部错误' });
    } else {
      res.end();
    }
  }
}) : null;

bridge.start();

// Watch Wallpaper Engine config.json when "auto-follow desktop wallpaper" is enabled.
let lastWeCfgKey = '';
const weFollowTimer = setInterval(async () => {
  try {
    const s = store.readSettings();
    if (!s.weFollowDesktop) return;
    const cfgKey = weManager.getConfigStatKey();
    if (!cfgKey || cfgKey === lastWeCfgKey) return;
    lastWeCfgKey = cfgKey;
    const desktopId = weManager.getActiveDesktopId();
    if (desktopId && (desktopId !== s.activeId || !s.enabled)) {
      log(`following Wallpaper Engine desktop change -> ${desktopId}`);
      store.select(desktopId);
      await bridge.syncNow();
    }
  } catch {}
}, 2500);
weFollowTimer.unref?.();

if (server) {
  server.listen(port, '127.0.0.1', () => {
    log(`panel listening on http://127.0.0.1:${port}`);
  });
}

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(weFollowTimer);
  weLiveBridge.stop();
  await bridge.dispose();
  if (server) {
    await new Promise(resolveClose => server.close(() => resolveClose()));
  }
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

// Self-reload watcher: if plugin runtime files on disk are updated, exit cleanly so Antigravity
// restarts the sidecar with the latest code automatically (restart_policy: always).
if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
  const watchedFiles = [
    join(__dirname, 'server.mjs'),
    join(__dirname, 'lib', 'ui.mjs'),
    join(__dirname, 'lib', 'app.js'),
    join(__dirname, 'lib', 'store.mjs'),
    join(__dirname, 'lib', 'cdp-bridge.mjs'),
    join(__dirname, 'lib', 'overlay-runtime.mjs'),
    join(__dirname, 'lib', 'wallpaper-engine.mjs'),
    join(__dirname, 'lib', 'we-live-bridge.mjs'),
  ];
  const stamp = () => watchedFiles.map(f => {
    try { const st = statSync(f); return `${st.size}:${Math.round(st.mtimeMs)}`; } catch { return '0'; }
  }).join('|');
  const initialStamp = stamp();
  const reloadTimer = setInterval(() => {
    if (stamp() !== initialStamp) {
      log('runtime files updated, restarting sidecar...');
      clearInterval(reloadTimer);
      void shutdown();
    }
  }, 2000);
  reloadTimer.unref?.();
}
