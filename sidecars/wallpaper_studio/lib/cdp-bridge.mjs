// Non-invasive loopback Chrome DevTools Protocol (CDP) bridge.
// Attaches to Antigravity's main window in an isolated world without modifying any host files on disk.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { buildOverlayBootstrapSource } from './overlay-runtime.mjs';

const WORLD = 'antigravity-wallpaper';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const APP_DOCUMENT = `(() => {
  if (document.getElementById('hjw-boot')) return false;
  if (location.protocol === 'devtools:' || location.protocol === 'chrome:' || location.protocol === 'chrome-extension:') return false;
  if (window.__APP_CONFIG__) return true;
  if (document.querySelector('[data-testid="conversation-view"], [data-testid="agent-input-box"], [data-media-drop-scope], .agy-composer-footer, [data-pane-id]')) return true;
  if (document.querySelector('script[src*="main"]')) return true;
  return /^antigravity/i.test(document.title || '');
})()`;

export function resolveProfileDirectory({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (env.ANTIGRAVITY_WALLPAPER_PROFILE_DIR) return env.ANTIGRAVITY_WALLPAPER_PROFILE_DIR;
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Antigravity');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Antigravity');
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Antigravity');
}

function isCandidateWindow(target, port, ownPort = 0) {
  try {
    if (target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
    const socket = new URL(target.webSocketDebuggerUrl);
    if (socket.protocol !== 'ws:' || !LOOPBACK.has(socket.hostname)) return false;
    if (socket.port && Number(socket.port) !== port) return false;
    const rawUrl = String(target.url || '');
    if (!rawUrl || rawUrl === 'about:blank') return false;
    if (/^(devtools|chrome|chrome-extension|edge):/i.test(rawUrl)) return false;
    if (ownPort && (rawUrl.includes(`127.0.0.1:${ownPort}`) || rawUrl.includes(`localhost:${ownPort}`))) return false;
    return true;
  } catch {
    return false;
  }
}

class CdpSession {
  constructor(url, onEvent, onClose) {
    this.url = url;
    this.onEvent = onEvent;
    this.onClose = onClose;
    this.pending = new Map();
    this.nextId = 0;
    this.closed = false;
    this.contextId = null;
    this.mounted = false;
    this.lastImageKey = '';
    this.lastSig = '';
  }

  open(timeout = 5000) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url);
      this.socket = socket;
      const timer = setTimeout(() => {
        try { socket.close(); } catch {}
        reject(new Error('CDP connection timed out'));
      }, timeout);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(this); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP connection failed')); }, { once: true });
      socket.addEventListener('close', () => this.dispose());
      socket.addEventListener('message', event => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (msg.id) {
          const item = this.pending.get(msg.id);
          if (!item) return;
          this.pending.delete(msg.id);
          clearTimeout(item.timer);
          if (msg.error) item.reject(new Error(`${item.method}: ${msg.error.message}`));
          else item.resolve(msg.result || {});
        } else if (msg.method) {
          this.onEvent(this, msg);
        }
      });
    });
  }

  command(method, params = {}, timeout = 10000) {
    if (this.closed || this.socket?.readyState !== 1) return Promise.reject(new Error('CDP disconnected'));
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('CDP disconnected'));
    }
    this.pending.clear();
    this.onClose(this);
  }

  close() {
    this.dispose();
    try { this.socket?.close(); } catch {}
  }
}

export class CdpWallpaperBridge {
  constructor({ getPayload, log = () => {}, profile = resolveProfileDirectory(), intervalMs = 2000, ownPort = 0 }) {
    this.getPayload = getPayload;
    this.log = log;
    this.profile = profile;
    this.intervalMs = intervalMs;
    this.ownPort = ownPort;
    this.bootstrapSource = buildOverlayBootstrapSource();
    this.sessions = new Map();
    this.timer = null;
    this.busy = false;
    this.pendingSync = false;
    this.stopped = false;
    this.health = { state: 'waiting', windows: 0, port: null, reason: '', runtime: null };
  }

  start() {
    this.stopped = false;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref?.();
  }

  async syncNow() {
    if (this.stopped) return;
    if (this.busy) {
      this.pendingSync = true;
      // Wait briefly for the in-flight tick and follow-up sync to finish.
      for (let i = 0; i < 40 && (this.busy || this.pendingSync); i++) {
        await new Promise(r => setTimeout(r, 50));
      }
      return;
    }
    await this.tick();
  }

  status() {
    return { ...this.health };
  }

  async discoverTargets() {
    let text;
    try {
      text = await readFile(join(this.profile, 'DevToolsActivePort'), 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT') {
        const e = new Error('未检测到 DevToolsActivePort（Antigravity 需要带 --remote-debugging-port 启动才能实时叠加主窗口壁纸）');
        e.code = 'NO_PORT';
        throw e;
      }
      throw err;
    }
    const port = Number(text.split(/\r?\n/)[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('无效的 DevToolsActivePort 端口');
    }
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) throw new Error(`DevTools 端点响应异常 (${res.status})`);
    const list = await res.json();
    const candidates = list.filter(t => isCandidateWindow(t, port, this.ownPort));
    return { port, totalPages: list.filter(t => t.type === 'page').length, targets: candidates };
  }

  async attach(target) {
    const session = new CdpSession(
      target.webSocketDebuggerUrl,
      (s, msg) => this.handleEvent(s, msg),
      s => { if (this.sessions.get(s.url) === s) this.sessions.delete(s.url); },
    );
    await session.open();
    const check = await session.command('Runtime.evaluate', { expression: APP_DOCUMENT, returnByValue: true });
    if (check.result?.value !== true) {
      session.close();
      return null;
    }
    await session.command('Page.enable');
    await session.command('Runtime.enable');
    await this.mount(session);
    return session;
  }

  async mount(session) {
    const tree = await session.command('Page.getFrameTree');
    const frameId = tree.frameTree?.frame?.id;
    if (!frameId) throw new Error('missing main frame');
    const world = await session.command('Page.createIsolatedWorld', {
      frameId,
      worldName: WORLD,
      grantUniveralAccess: false,
    });
    session.contextId = world.executionContextId;
    const res = await session.command('Runtime.evaluate', {
      expression: this.bootstrapSource,
      contextId: session.contextId,
      returnByValue: true,
    }, 15000);
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'overlay bootstrap failed');
    }
    session.mounted = true;
    session.lastImageKey = '';
    session.lastSig = '';
  }

  handleEvent(session, { method, params }) {
    if (
      (method === 'Runtime.executionContextDestroyed' && params.executionContextId === session.contextId)
      || method === 'Runtime.executionContextsCleared'
      || (method === 'Page.frameNavigated' && !params.frame?.parentId)
    ) {
      session.contextId = null;
      session.mounted = false;
      session.lastImageKey = '';
      session.lastSig = '';
    }
  }

  async pushToSession(session, payload) {
    if (!session.mounted || !session.contextId) {
      await this.mount(session);
    }
    const evalInWorld = expression => session.command('Runtime.evaluate', {
      expression,
      contextId: session.contextId,
      returnByValue: true,
    }, 15000);

    const media = payload.media || (payload.image ? { kind: 'image', key: payload.image.key, url: payload.image.dataUrl, fallbackUrl: '' } : null);
    if (!payload.enabled || !payload.view || !media) {
      if (session.lastSig !== 'off' || session.lastImageKey !== '') {
        await evalInWorld('globalThis.__antigravityWallpaper?.clear() ?? false');
        session.lastImageKey = '';
        session.lastSig = 'off';
      }
      return;
    }

    if (session.lastImageKey !== media.key) {
      await evalInWorld(`globalThis.__antigravityWallpaper?.applyMediaAndView(${JSON.stringify(media)}, ${JSON.stringify(payload.view)}, ${JSON.stringify(payload.sig)}) ?? false`);
      session.lastImageKey = media.key;
      session.lastSig = payload.sig;
      return;
    }
    if (session.lastSig !== payload.sig) {
      await evalInWorld(`globalThis.__antigravityWallpaper?.applyView(${JSON.stringify(payload.view)}, ${JSON.stringify(payload.sig)}) ?? false`);
      session.lastSig = payload.sig;
    }
  }

  async tick() {
    if (this.stopped || this.busy) return;
    this.busy = true;
    try {
      const { port, totalPages, targets } = await this.discoverTargets();
      const activeUrls = new Set(targets.map(t => t.webSocketDebuggerUrl));
      for (const [url, session] of this.sessions) {
        if (!activeUrls.has(url)) {
          session.close();
          this.sessions.delete(url);
        }
      }
      const payload = this.getPayload();
      let lastAttachErr = '';
      let runtimeState = null;
      for (const target of targets) {
        let session = this.sessions.get(target.webSocketDebuggerUrl);
        if (!session || session.closed) {
          try {
            session = await this.attach(target);
            if (session) this.sessions.set(target.webSocketDebuggerUrl, session);
          } catch (err) {
            lastAttachErr = err.message;
            this.log(`attach failed (${target.url}): ${err.message}`);
            continue;
          }
        }
        if (session) {
          try {
            await this.pushToSession(session, payload);
            if (!runtimeState && session.mounted && session.contextId) {
              try {
                const stRes = await session.command('Runtime.evaluate', {
                  expression: 'globalThis.__antigravityWallpaper?.state() ?? null',
                  contextId: session.contextId,
                  returnByValue: true,
                }, 2000);
                if (stRes?.result?.value && typeof stRes.result.value === 'object') {
                  runtimeState = stRes.result.value;
                }
              } catch {}
            }
          } catch (err) {
            lastAttachErr = err.message;
            this.log(`push failed: ${err.message}`);
            session.close();
            this.sessions.delete(target.webSocketDebuggerUrl);
          }
        }
      }
      const nextHealth = {
        state: this.sessions.size > 0 ? 'connected' : 'waiting',
        windows: this.sessions.size,
        port,
        reason: this.sessions.size > 0
          ? ''
          : (lastAttachErr
            ? `连接窗口失败：${lastAttachErr}`
            : `等待检测到 Antigravity 主窗口（端口 ${port}，候选页 ${targets.length}/${totalPages}）`),
        runtime: this.sessions.size > 0 ? runtimeState : null,
      };
      if (nextHealth.state !== this.health.state || nextHealth.windows !== this.health.windows) {
        this.log(`bridge ${nextHealth.state} (windows=${nextHealth.windows}, port=${port})`);
      }
      this.health = nextHealth;
    } catch (err) {
      for (const session of this.sessions.values()) session.close();
      this.sessions.clear();
      const nextHealth = {
        state: err?.code === 'NO_PORT' ? 'no_port' : 'disconnected',
        windows: 0,
        port: null,
        reason: err?.message || '无法连接到主窗口 DevTools 端口',
        runtime: null,
      };
      if (nextHealth.state !== this.health.state || nextHealth.reason !== this.health.reason) {
        this.log(`bridge ${nextHealth.state}: ${nextHealth.reason}`);
      }
      this.health = nextHealth;
    } finally {
      this.busy = false;
      if (this.pendingSync && !this.stopped) {
        this.pendingSync = false;
        void this.tick();
      }
    }
  }

  async dispose() {
    this.stopped = true;
    clearInterval(this.timer);
    this.timer = null;
    await Promise.allSettled([...this.sessions.values()].map(async session => {
      if (session.mounted && session.contextId) {
        try {
          await session.command('Runtime.evaluate', {
            expression: 'globalThis.__antigravityWallpaper?.dispose() ?? true',
            contextId: session.contextId,
            returnByValue: true,
          }, 2000);
        } catch {}
      }
      session.close();
    }));
    this.sessions.clear();
  }
}
