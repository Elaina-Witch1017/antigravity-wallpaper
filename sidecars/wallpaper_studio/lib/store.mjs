// Persistent wallpaper gallery and settings store for antigravity-wallpaper.
// Stored under ~/.gemini/config/antigravity-wallpaper/ so user uploads survive plugin updates.
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isWeWallpaperId } from './wallpaper-engine.mjs';

export const MAX_WALLPAPER_BYTES = 15 * 1024 * 1024; // 15 MB per image
export const MAX_WALLPAPER_ITEMS = 50;

const IMAGE_TYPES = [
  ['image/png', 'png', buf => buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47],
  ['image/jpeg', 'jpg', buf => buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff],
  ['image/webp', 'webp', buf => buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP'],
  ['image/gif', 'gif', buf => buf.length > 6 && buf.toString('latin1', 0, 4) === 'GIF8'],
];
export const MIME_BY_EXT = Object.fromEntries(IMAGE_TYPES.map(([mime, ext]) => [ext, mime]));
const BLEND_MODES = ['auto', 'screen', 'multiply', 'soft-light', 'normal'];
const FIT_MODES = ['auto', 'cover', 'contain'];
const SCENE_MODES = ['auto', 'static', 'preview'];
const LIVE_EFFECTS = ['off', 'astral', 'astral-vivid'];
const FPS_LIMITS = [0, 30, 60];
const ID_RE = /^wp-[a-z0-9_-]{1,64}$/i;
const SERENE_GEMINI_ID = 'wp-builtin-gemini-serene-closed-eyes';
export const BUILTIN_PRESET_ID = SERENE_GEMINI_ID;

export const DEFAULT_TUNING = Object.freeze({
  innerOpacity: 36,
  outerOpacity: 50,
  blur: 0,
  zoom: 100,
  focusX: 50,
  focusY: 50,
  fitMode: 'auto',
  blendMode: 'auto',
  brightness: 100,
  saturation: 100,
  contrast: 100,
  vignette: 0,
  videoPaused: false,
  videoRate: 100,
  weSceneMode: 'auto',
  liveEffect: 'off',
});

const VISUAL_TUNING_KEYS = [
  'innerOpacity',
  'outerOpacity',
  'blur',
  'zoom',
  'focusX',
  'focusY',
  'fitMode',
  'blendMode',
  'brightness',
  'saturation',
  'contrast',
  'vignette',
];

const ALL_TUNING_KEYS = [
  ...VISUAL_TUNING_KEYS,
  'videoPaused',
  'videoRate',
  'weSceneMode',
  'liveEffect',
];

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  activeId: BUILTIN_PRESET_ID,
  ...DEFAULT_TUNING,
  perWallpaper: Object.freeze({}),
  fpsLimit: 60,
  pauseOnBlur: true,
  weFollowDesktop: false,
  weCustomDir: '',
  seededBuiltin: false,
  seededIds: Object.freeze([]),
});

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

function cleanName(value) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, ' ')
    .trim()
    .slice(0, 64) || 'wallpaper';
}

function atomicWrite(filePath, content, encoding) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now().toString(36)}.tmp`;
  if (encoding) writeFileSync(tmp, content, encoding);
  else writeFileSync(tmp, content);
  renameSync(tmp, filePath);
}

function normalizeTuning(raw = {}, fallback = DEFAULT_TUNING) {
  return {
    innerOpacity: clampInt(raw.innerOpacity, 0, 100, fallback.innerOpacity),
    outerOpacity: clampInt(raw.outerOpacity, 0, 100, fallback.outerOpacity),
    blur: clampInt(raw.blur, 0, 24, fallback.blur),
    zoom: clampInt(raw.zoom, 30, 250, fallback.zoom),
    focusX: clampInt(raw.focusX, 0, 100, fallback.focusX),
    focusY: clampInt(raw.focusY, 0, 100, fallback.focusY),
    fitMode: FIT_MODES.includes(raw.fitMode) ? raw.fitMode : fallback.fitMode,
    blendMode: BLEND_MODES.includes(raw.blendMode) ? raw.blendMode : fallback.blendMode,
    brightness: clampInt(raw.brightness, 30, 180, fallback.brightness),
    saturation: clampInt(raw.saturation, 0, 200, fallback.saturation),
    contrast: clampInt(raw.contrast, 50, 160, fallback.contrast),
    vignette: clampInt(raw.vignette, 0, 100, fallback.vignette),
    videoPaused: typeof raw.videoPaused === 'boolean' ? raw.videoPaused : fallback.videoPaused,
    videoRate: clampInt(raw.videoRate, 25, 200, fallback.videoRate),
    weSceneMode: SCENE_MODES.includes(raw.weSceneMode) ? raw.weSceneMode : fallback.weSceneMode,
    liveEffect: LIVE_EFFECTS.includes(raw.liveEffect) ? raw.liveEffect : fallback.liveEffect,
  };
}

function defaultTuningForId(id) {
  return id === SERENE_GEMINI_ID
    ? { ...DEFAULT_TUNING, liveEffect: 'astral' }
    : { ...DEFAULT_TUNING };
}

function pickTuning(obj) {
  const out = {};
  for (const k of ALL_TUNING_KEYS) out[k] = obj[k];
  return out;
}

export function normalizeSettings(raw = {}) {
  const activeRaw = typeof raw.activeId === 'string' ? raw.activeId.trim() : '';
  const activeId = activeRaw === '' || activeRaw === 'none' || ID_RE.test(activeRaw) || isWeWallpaperId(activeRaw)
    ? (activeRaw === 'none' ? '' : activeRaw)
    : DEFAULT_SETTINGS.activeId;
  const tuning = normalizeTuning(raw, DEFAULT_TUNING);
  const perWallpaper = {};
  if (raw.perWallpaper && typeof raw.perWallpaper === 'object' && !Array.isArray(raw.perWallpaper)) {
    const entries = Object.entries(raw.perWallpaper).slice(-200);
    for (const [key, val] of entries) {
      if ((ID_RE.test(key) || isWeWallpaperId(key)) && val && typeof val === 'object') {
        perWallpaper[key] = normalizeTuning(val, defaultTuningForId(key));
      }
    }
  }
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_SETTINGS.enabled,
    activeId,
    ...tuning,
    perWallpaper,
    fpsLimit: FPS_LIMITS.includes(Number(raw.fpsLimit)) ? Number(raw.fpsLimit) : DEFAULT_SETTINGS.fpsLimit,
    pauseOnBlur: typeof raw.pauseOnBlur === 'boolean' ? raw.pauseOnBlur : DEFAULT_SETTINGS.pauseOnBlur,
    weFollowDesktop: raw.weFollowDesktop === true,
    weCustomDir: typeof raw.weCustomDir === 'string' ? raw.weCustomDir.trim().slice(0, 512) : '',
    seededBuiltin: raw.seededBuiltin === true,
    seededIds: Array.isArray(raw.seededIds)
      ? [...new Set(raw.seededIds.filter(id => typeof id === 'string' && ID_RE.test(id)))]
      : (raw.seededBuiltin === true ? [BUILTIN_PRESET_ID] : []),
  };
}

export function createWallpaperStore({
  dataDir = join(homedir(), '.gemini', 'config', 'antigravity-wallpaper'),
  builtinAssetPath = '',
  builtinPresets = [],
  resolveWeItem = null,
  resolveWeOverlayMedia = null,
} = {}) {
  const settingsPath = join(dataDir, 'settings.json');
  const galleryDir = join(dataDir, 'wallpapers');
  const indexPath = join(galleryDir, 'index.json');
  const dataUrlCache = new Map();

  let cachedSettings = null;
  let lastSettingsStat = '';

  function readIndexRaw() {
    try {
      const parsed = JSON.parse(readFileSync(indexPath, 'utf8'));
      const raw = Array.isArray(parsed?.items) ? parsed.items : [];
      return raw.filter(item => item
        && typeof item.id === 'string'
        && ID_RE.test(item.id)
        && Boolean(MIME_BY_EXT[item.ext])
        && statSync(join(galleryDir, `${item.id}.${item.ext}`), { throwIfNoEntry: false })?.isFile());
    } catch {
      return [];
    }
  }

  function writeIndex(items) {
    atomicWrite(indexPath, JSON.stringify({ items }, null, 2) + '\n', 'utf8');
  }

  function readSettings() {
    try {
      const st = statSync(settingsPath, { bigint: true });
      const key = `${st.ino}:${st.size}:${st.mtimeNs}`;
      if (key !== lastSettingsStat || !cachedSettings) {
        const parsed = JSON.parse(readFileSync(settingsPath, 'utf8'));
        cachedSettings = normalizeSettings(parsed);
        lastSettingsStat = key;
      }
    } catch (err) {
      if (err?.code === 'ENOENT' || err instanceof SyntaxError) {
        cachedSettings = { ...DEFAULT_SETTINGS };
        lastSettingsStat = '';
      } else if (!cachedSettings) {
        cachedSettings = { ...DEFAULT_SETTINGS };
      }
    }
    return { ...cachedSettings };
  }

  function writeSettings(next) {
    const normalized = normalizeSettings(next);
    atomicWrite(settingsPath, JSON.stringify(normalized, null, 2) + '\n', 'utf8');
    cachedSettings = normalized;
    lastSettingsStat = '';
    return readSettings();
  }

  function ensureBuiltinSeeded() {
    const current = readSettings();
    const presets = builtinPresets.length
      ? builtinPresets
      : (builtinAssetPath ? [{ id: BUILTIN_PRESET_ID, name: '反重力星穹 · 闭眸听星', ext: 'png', path: builtinAssetPath }] : []);
    if (!presets.length) return;
    const seededSet = new Set(current.seededIds || []);
    const items = readIndexRaw();
    let changed = false;
    for (const preset of presets) {
      if (seededSet.has(preset.id)) continue;
      const alreadyPresent = items.some(it => it.id === preset.id);
      const hasFile = Boolean(preset.path && statSync(preset.path, { throwIfNoEntry: false })?.isFile());
      if (!alreadyPresent && hasFile) {
        try {
          mkdirSync(galleryDir, { recursive: true });
          const ext = preset.ext || 'png';
          const dest = join(galleryDir, `${preset.id}.${ext}`);
          try { copyFileSync(preset.path, dest); } catch { writeFileSync(dest, readFileSync(preset.path)); }
          const st = statSync(dest);
          items.unshift({
            id: preset.id,
            name: preset.name,
            ext,
            size: st.size,
            builtin: true,
            createdAt: Date.now(),
          });
          changed = true;
        } catch {}
      }
      seededSet.add(preset.id);
    }
    if (changed) writeIndex(items);
    const nextActive = current.activeId && (isWeWallpaperId(current.activeId) || items.some(it => it.id === current.activeId))
      ? current.activeId
      : (items[0]?.id || '');
    if (changed || seededSet.size !== (current.seededIds || []).length || !current.seededBuiltin) {
      const initTuning = !current.seededBuiltin && nextActive === SERENE_GEMINI_ID
        ? defaultTuningForId(nextActive)
        : {};
      writeSettings({
        ...current,
        ...initTuning,
        activeId: nextActive,
        enabled: Boolean(nextActive) && current.enabled,
        seededBuiltin: true,
        seededIds: [...seededSet],
      });
    }
  }

  function list() {
    return readIndexRaw().map(item => ({
      id: item.id,
      name: item.name,
      ext: item.ext,
      mime: MIME_BY_EXT[item.ext],
      size: item.size,
      builtin: item.builtin === true,
      createdAt: item.createdAt || 0,
    }));
  }

  function readFileBuffer(id) {
    if (!id || !ID_RE.test(id)) return null;
    const item = readIndexRaw().find(it => it.id === id);
    if (!item) return null;
    const filePath = join(galleryDir, `${item.id}.${item.ext}`);
    const st = statSync(filePath, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size > MAX_WALLPAPER_BYTES) return null;
    try {
      return {
        item,
        mime: MIME_BY_EXT[item.ext],
        buffer: readFileSync(filePath),
        mtimeMs: Math.round(st.mtimeMs),
      };
    } catch {
      return null;
    }
  }

  function readDataUrl(id) {
    if (!id || !ID_RE.test(id)) return null;
    const item = readIndexRaw().find(it => it.id === id);
    if (!item) return null;
    const filePath = join(galleryDir, `${item.id}.${item.ext}`);
    const st = statSync(filePath, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size > MAX_WALLPAPER_BYTES) return null;
    const key = `${item.id}:${st.size}:${Math.round(st.mtimeMs)}`;
    const hit = dataUrlCache.get(item.id);
    if (hit?.key === key) return hit;
    try {
      const mime = MIME_BY_EXT[item.ext];
      const entry = {
        id: item.id,
        key,
        name: item.name,
        dataUrl: `data:${mime};base64,${readFileSync(filePath).toString('base64')}`,
      };
      dataUrlCache.set(item.id, entry);
      return entry;
    } catch {
      return null;
    }
  }

  function add({ dataUrl, name }) {
    const items = readIndexRaw();
    if (items.length >= MAX_WALLPAPER_ITEMS) {
      return { error: 'limit', message: `壁纸数量已达上限（最多 ${MAX_WALLPAPER_ITEMS} 张），请先删除不需要的壁纸。` };
    }
    const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(String(dataUrl || ''));
    if (!match) {
      return { error: 'type', message: '仅支持 PNG、JPG、WebP 或 GIF 格式的图片。' };
    }
    const type = IMAGE_TYPES.find(([mime]) => mime === match[1]);
    const buf = Buffer.from(match[2], 'base64');
    if (!buf.length || buf.length > MAX_WALLPAPER_BYTES) {
      return { error: 'size', message: '图片体积超出限制（单张最大支持 15 MB）。' };
    }
    if (!type || !type[2](buf)) {
      return { error: 'type', message: '文件内容与图片格式不匹配，请选择有效的图片文件。' };
    }
    const id = `wp-${Date.now().toString(36)}-${createHash('sha256').update(buf.subarray(0, 4096)).update(String(Math.random())).digest('hex').slice(0, 6)}`;
    const targetPath = join(galleryDir, `${id}.${type[1]}`);
    atomicWrite(targetPath, buf);
    const item = {
      id,
      name: cleanName(name || `壁纸.${type[1]}`),
      ext: type[1],
      size: buf.length,
      builtin: false,
      createdAt: Date.now(),
    };
    items.unshift(item);
    writeIndex(items);
    const current = readSettings();
    const perWallpaper = { ...(current.perWallpaper || {}) };
    if (current.activeId) perWallpaper[current.activeId] = pickTuning(current);
    const freshTuning = defaultTuningForId(item.id);
    perWallpaper[item.id] = freshTuning;
    const settings = writeSettings({
      ...current,
      ...freshTuning,
      perWallpaper,
      enabled: true,
      activeId: item.id,
    });
    return { ok: true, item, settings, items: list() };
  }

  function switchActiveWithPreset(current, nextId) {
    const perWallpaper = { ...(current.perWallpaper || {}) };
    if (current.activeId && current.activeId !== nextId) {
      perWallpaper[current.activeId] = pickTuning(current);
    }
    const nextTuning = current.activeId === nextId
      ? (perWallpaper[nextId] ? normalizeTuning(current, defaultTuningForId(nextId)) : normalizeTuning(current, defaultTuningForId(nextId)))
      : (perWallpaper[nextId]
        ? normalizeTuning(perWallpaper[nextId], defaultTuningForId(nextId))
        : defaultTuningForId(nextId));
    perWallpaper[nextId] = nextTuning;
    return writeSettings({
      ...current,
      ...nextTuning,
      perWallpaper,
      enabled: true,
      activeId: nextId,
    });
  }

  function select(id) {
    const current = readSettings();
    if (!id || id === 'none') {
      const settings = writeSettings({ ...current, enabled: false });
      return { ok: true, settings, items: list() };
    }
    if (isWeWallpaperId(id)) {
      const weItem = typeof resolveWeItem === 'function' ? resolveWeItem(id) : null;
      if (!weItem) return { error: 'not_found', message: '找不到指定的 Wallpaper Engine 壁纸，请刷新列表后重试。' };
      const settings = switchActiveWithPreset(current, weItem.id);
      return { ok: true, settings, items: list() };
    }
    const found = readIndexRaw().find(it => it.id === id);
    if (!found) return { error: 'not_found', message: '找不到指定的壁纸。' };
    const settings = switchActiveWithPreset(current, found.id);
    return { ok: true, settings, items: list() };
  }

  function remove(id) {
    const items = readIndexRaw();
    const target = items.find(it => it.id === id);
    if (!target) return { ok: true, settings: readSettings(), items: list() };
    try { unlinkSync(join(galleryDir, `${target.id}.${target.ext}`)); } catch {}
    dataUrlCache.delete(target.id);
    const nextItems = items.filter(it => it.id !== id);
    writeIndex(nextItems);
    const current = readSettings();
    const perWallpaper = { ...(current.perWallpaper || {}) };
    delete perWallpaper[id];
    let settings = current;
    if (current.activeId === id) {
      const fallback = nextItems[0];
      if (fallback) {
        const fbTuning = perWallpaper[fallback.id] || defaultTuningForId(fallback.id);
        perWallpaper[fallback.id] = fbTuning;
        settings = writeSettings({ ...current, ...fbTuning, perWallpaper, activeId: fallback.id });
      } else {
        settings = writeSettings({ ...current, perWallpaper, enabled: false, activeId: '' });
      }
    } else if (current.perWallpaper && id in current.perWallpaper) {
      settings = writeSettings({ ...current, perWallpaper });
    }
    return { ok: true, settings, items: list() };
  }

  function updateSettings(patch = {}) {
    const current = readSettings();
    const next = { ...current, perWallpaper: { ...(current.perWallpaper || {}) } };
    for (const key of [
      'enabled',
      'activeId',
      ...ALL_TUNING_KEYS,
      'fpsLimit',
      'pauseOnBlur',
      'weFollowDesktop',
      'weCustomDir',
    ]) {
      if (patch[key] !== undefined) next[key] = patch[key];
    }
    // If enabling with no activeId, auto-pick the first gallery item if available.
    if (next.enabled === true && !next.activeId) {
      const first = readIndexRaw()[0];
      if (first) next.activeId = first.id;
      else next.enabled = false;
    }
    if (next.activeId) {
      next.perWallpaper[next.activeId] = normalizeTuning(next, defaultTuningForId(next.activeId));
    }
    return writeSettings(next);
  }

  function resetTuning() {
    const current = readSettings();
    const resetValues = defaultTuningForId(current.activeId);
    const perWallpaper = { ...(current.perWallpaper || {}) };
    if (current.activeId) perWallpaper[current.activeId] = resetValues;
    return writeSettings({ ...current, ...resetValues, perWallpaper });
  }

  function applyTuningToAll() {
    const current = readSettings();
    const visual = {};
    for (const k of VISUAL_TUNING_KEYS) visual[k] = current[k];
    const perWallpaper = { ...(current.perWallpaper || {}) };
    const knownIds = new Set([
      ...Object.keys(perWallpaper),
      ...readIndexRaw().map(it => it.id),
      ...(current.activeId ? [current.activeId] : []),
    ]);
    for (const id of knownIds) {
      const existing = perWallpaper[id] || defaultTuningForId(id);
      perWallpaper[id] = normalizeTuning({ ...existing, ...visual }, defaultTuningForId(id));
    }
    return writeSettings({ ...current, perWallpaper });
  }

  function restoreDefault() {
    const current = readSettings();
    return writeSettings({ ...current, enabled: false, weFollowDesktop: false });
  }

  function buildOverlayPayload() {
    const settings = readSettings();
    if (!settings.enabled || !settings.activeId) {
      return { enabled: false, view: null, sig: 'off', media: null, image: null };
    }

    if (isWeWallpaperId(settings.activeId)) {
      const media = typeof resolveWeOverlayMedia === 'function'
        ? resolveWeOverlayMedia(settings.activeId, settings)
        : null;
      if (!media || !media.url) {
        return { enabled: false, view: null, sig: 'off', media: null, image: null };
      }
      const view = {
        wallpaperKey: media.key,
        mediaKind: media.kind,
        innerOpacity: settings.innerOpacity,
        outerOpacity: settings.outerOpacity,
        blur: settings.blur,
        zoom: settings.zoom,
        focusX: settings.focusX,
        focusY: settings.focusY,
        fitMode: settings.fitMode,
        blendMode: settings.blendMode,
        brightness: settings.brightness,
        saturation: settings.saturation,
        contrast: settings.contrast,
        vignette: settings.vignette,
        videoPaused: settings.videoPaused,
        videoRate: settings.videoRate,
        fpsLimit: settings.fpsLimit,
        pauseOnBlur: settings.pauseOnBlur,
        liveEffect: media.kind === 'image' ? settings.liveEffect : 'off',
        liveProfile: 'generic',
      };
      return {
        enabled: true,
        view,
        sig: JSON.stringify(view),
        media,
        image: media.kind === 'image' ? { key: media.key, dataUrl: media.url } : null,
      };
    }

    const image = readDataUrl(settings.activeId);
    if (!image) {
      return { enabled: false, view: null, sig: 'off', media: null, image: null };
    }
    const media = {
      kind: 'image',
      key: image.key,
      url: image.dataUrl,
      fallbackUrl: '',
    };
    const view = {
      wallpaperKey: image.key,
      mediaKind: 'image',
      innerOpacity: settings.innerOpacity,
      outerOpacity: settings.outerOpacity,
      blur: settings.blur,
      zoom: settings.zoom,
      focusX: settings.focusX,
      focusY: settings.focusY,
      fitMode: settings.fitMode,
      blendMode: settings.blendMode,
      brightness: settings.brightness,
      saturation: settings.saturation,
      contrast: settings.contrast,
      vignette: settings.vignette,
      videoPaused: settings.videoPaused,
      videoRate: settings.videoRate,
      fpsLimit: settings.fpsLimit,
      pauseOnBlur: settings.pauseOnBlur,
      liveEffect: settings.liveEffect,
      liveProfile: settings.activeId === SERENE_GEMINI_ID ? 'serene-gemini' : 'generic',
    };
    return {
      enabled: true,
      view,
      sig: JSON.stringify(view),
      media,
      image,
    };
  }

  return {
    dataDir,
    ensureBuiltinSeeded,
    readSettings,
    list,
    readFileBuffer,
    readDataUrl,
    add,
    select,
    remove,
    updateSettings,
    resetTuning,
    applyTuningToAll,
    restoreDefault,
    buildOverlayPayload,
  };
}
