// Wallpaper Engine library scanner, active desktop wallpaper detector, and zero-copy scene.pkg/TEX media resolver.
// Supports Steam auto-discovery (Windows Registry + libraryfolders.vdf), video/scene/web/image wallpapers,
// zero-copy embedded MP4/PNG extraction from scene.pkg, and pure-JS LZ4 + DXT1/DXT5/RGBA8888 decoding.
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const WORKSHOP_APP_ID = '431960';
export const MAX_CACHE_BYTES = 200 * 1024 * 1024; // 200 MB LRU cap for decoded scene.pkg PNG cache

const VIDEO_MIMES = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.mov': 'video/mp4',
};

const IMAGE_MIMES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

// FreeImage format enum values embedded inside Wallpaper Engine TEXB0003/0004 headers.
const FREEIMAGE_MIMES = {
  0: 'image/bmp',
  2: 'image/jpeg',
  13: 'image/png',
  25: 'image/gif',
  35: 'image/webp',
};

const WE_ID_RE = /^we:(ws|my|def|custom):([a-z0-9._-]{1,128})$/i;

export function isWeWallpaperId(id) {
  return typeof id === 'string' && WE_ID_RE.test(id);
}

function normPath(p) {
  return normalize(resolve(p)).replace(/\\/g, '/').toLowerCase();
}

function safeReadJson(filePath) {
  try {
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function querySteamRegistryPaths() {
  if (process.platform !== 'win32') return [];
  const found = [];
  const queries = [
    ['HKCU\\Software\\Valve\\Steam', 'SteamPath'],
    ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'],
    ['HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath'],
  ];
  for (const [key, value] of queries) {
    try {
      const out = execFileSync('reg', ['query', key, '/v', value], {
        encoding: 'utf8',
        timeout: 2500,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const m = out.match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)/i);
      if (m && m[1]) {
        const dir = m[1].trim();
        if (dir && existsSync(dir)) found.push(dir);
      }
    } catch {}
  }
  return found;
}

function parseLibraryFoldersVdf(vdfPath) {
  const dirs = [];
  try {
    const text = readFileSync(vdfPath, 'utf8');
    const re = /"path"\s+"([^"]+)"/gi;
    let m;
    while ((m = re.exec(text))) {
      const raw = m[1].replace(/\\\\/g, '\\').trim();
      if (raw && existsSync(raw)) dirs.push(raw);
    }
  } catch {}
  return dirs;
}

export function discoverWallpaperEnginePaths(customDir = '') {
  const steamCandidates = new Set();
  for (const regDir of querySteamRegistryPaths()) {
    steamCandidates.add(resolve(regDir));
  }
  if (process.platform === 'win32') {
    for (const drive of ['C:', 'D:', 'E:', 'F:', 'G:', 'H:']) {
      for (const sub of ['Program Files (x86)\\Steam', 'Program Files\\Steam', 'Steam', 'SteamLibrary', 'Games\\Steam']) {
        const p = `${drive}\\${sub}`;
        if (existsSync(p)) steamCandidates.add(resolve(p));
      }
    }
  }

  const libraryRoots = new Set();
  for (const root of steamCandidates) {
    libraryRoots.add(root);
    const vdf = join(root, 'steamapps', 'libraryfolders.vdf');
    if (existsSync(vdf)) {
      for (const lib of parseLibraryFoldersVdf(vdf)) {
        libraryRoots.add(resolve(lib));
      }
    }
  }

  const workshopDirs = [];
  const weDirs = [];
  const seenWs = new Set();
  const seenWe = new Set();

  const pushWorkshop = dir => {
    const r = resolve(dir);
    const key = normPath(r);
    if (!seenWs.has(key) && existsSync(r)) {
      seenWs.add(key);
      workshopDirs.push(r);
    }
  };
  const pushWe = dir => {
    const r = resolve(dir);
    const key = normPath(r);
    if (!seenWe.has(key) && existsSync(r)) {
      seenWe.add(key);
      weDirs.push(r);
    }
  };

  for (const lib of libraryRoots) {
    pushWorkshop(join(lib, 'steamapps', 'workshop', 'content', WORKSHOP_APP_ID));
    pushWe(join(lib, 'steamapps', 'common', 'wallpaper_engine'));
  }

  const customFolders = [];
  const trimmedCustom = String(customDir || '').trim();
  if (trimmedCustom && existsSync(trimmedCustom)) {
    const r = resolve(trimmedCustom);
    // Support user pointing directly at: Steam root, wallpaper_engine root, 431960 folder, or arbitrary folder of projects.
    const nestedWs = join(r, 'steamapps', 'workshop', 'content', WORKSHOP_APP_ID);
    const nestedWe = join(r, 'steamapps', 'common', 'wallpaper_engine');
    if (existsSync(nestedWs)) pushWorkshop(nestedWs);
    if (existsSync(nestedWe)) pushWe(nestedWe);
    if (existsSync(join(r, 'config.json')) && existsSync(join(r, 'projects'))) {
      pushWe(r);
    } else if (!existsSync(nestedWs)) {
      customFolders.push(r);
    }
  }

  const myProjectDirs = [];
  const defaultProjectDirs = [];
  let configPath = '';
  let weExePath = '';
  for (const weDir of weDirs) {
    const cfg = join(weDir, 'config.json');
    if (!configPath && existsSync(cfg)) configPath = cfg;
    if (!weExePath) {
      const exe64 = join(weDir, 'wallpaper64.exe');
      const exe32 = join(weDir, 'wallpaper32.exe');
      if (existsSync(exe64)) weExePath = exe64;
      else if (existsSync(exe32)) weExePath = exe32;
    }
    const myDir = join(weDir, 'projects', 'myprojects');
    if (existsSync(myDir)) myProjectDirs.push(myDir);
    const defDir = join(weDir, 'projects', 'defaultprojects');
    if (existsSync(defDir)) defaultProjectDirs.push(defDir);
  }

  return {
    found: workshopDirs.length > 0 || weDirs.length > 0 || customFolders.length > 0,
    steamLibraries: [...libraryRoots],
    workshopDirs,
    weDirs,
    myProjectDirs,
    defaultProjectDirs,
    customFolders,
    configPath,
    weExePath,
  };
}

export function readActiveDesktopWallpapers(configPath) {
  if (!configPath || !existsSync(configPath)) return [];
  const cfg = safeReadJson(configPath);
  if (!cfg || typeof cfg !== 'object') return [];
  const files = [];
  for (const [key, val] of Object.entries(cfg)) {
    if (key.startsWith('?') || !val || typeof val !== 'object') continue;
    const selected = val?.general?.wallpaperconfig?.selectedwallpapers;
    if (!selected || typeof selected !== 'object') continue;
    // Prefer Monitor0 first.
    const monitors = Object.keys(selected).sort((a, b) => (a === 'Monitor0' ? -1 : b === 'Monitor0' ? 1 : a.localeCompare(b)));
    for (const mon of monitors) {
      const file = selected[mon]?.file;
      if (typeof file === 'string' && file.trim()) {
        files.push({ monitor: mon, file: file.trim(), norm: normPath(file.trim()) });
      }
    }
  }
  return files;
}

// --- Pure-JS PNG encoder & LZ4 / DXT1 / DXT5 decoders for Wallpaper Engine .tex files ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaToPng(rgba, width, height) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = deflateSync(raw, { level: 3 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function lz4BlockDecompress(src, expectedSize) {
  const out = Buffer.allocUnsafe(expectedSize);
  let i = 0;
  let o = 0;
  const srcLen = src.length;
  while (i < srcLen && o < expectedSize) {
    const token = src[i++];
    let litLen = token >>> 4;
    if (litLen === 15) {
      let b;
      do {
        if (i >= srcLen) break;
        b = src[i++];
        litLen += b;
      } while (b === 255);
    }
    if (litLen > 0) {
      const end = Math.min(i + litLen, srcLen);
      const copyLen = Math.min(end - i, expectedSize - o);
      src.copy(out, o, i, i + copyLen);
      i += litLen;
      o += copyLen;
    }
    if (i >= srcLen || o >= expectedSize) break;
    const offset = src[i] | (src[i + 1] << 8);
    i += 2;
    if (offset === 0 || offset > o) break;
    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      let b;
      do {
        if (i >= srcLen) break;
        b = src[i++];
        matchLen += b;
      } while (b === 255);
    }
    const maxCopy = Math.min(matchLen, expectedSize - o);
    for (let k = 0; k < maxCopy; k++) {
      out[o] = out[o - offset];
      o++;
    }
  }
  return out;
}

function unpackRgb565(c) {
  return [
    Math.round(((c >>> 11) & 31) * 255 / 31),
    Math.round(((c >>> 5) & 63) * 255 / 63),
    Math.round((c & 31) * 255 / 31),
  ];
}

function decodeDxt1(src, width, height) {
  const out = Buffer.alloc(width * height * 4);
  const bxCount = Math.ceil(width / 4);
  const byCount = Math.ceil(height / 4);
  let p = 0;
  const palette = new Uint8Array(16);
  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      if (p + 8 > src.length) return out;
      const c0 = src.readUInt16LE(p);
      const c1 = src.readUInt16LE(p + 2);
      const bits = src.readUInt32LE(p + 4);
      p += 8;
      const [r0, g0, b0] = unpackRgb565(c0);
      const [r1, g1, b1] = unpackRgb565(c1);
      palette[0] = r0; palette[1] = g0; palette[2] = b0; palette[3] = 255;
      palette[4] = r1; palette[5] = g1; palette[6] = b1; palette[7] = 255;
      if (c0 > c1) {
        palette[8] = ((2 * r0 + r1) / 3) | 0;
        palette[9] = ((2 * g0 + g1) / 3) | 0;
        palette[10] = ((2 * b0 + b1) / 3) | 0;
        palette[11] = 255;
        palette[12] = ((r0 + 2 * r1) / 3) | 0;
        palette[13] = ((g0 + 2 * g1) / 3) | 0;
        palette[14] = ((b0 + 2 * b1) / 3) | 0;
        palette[15] = 255;
      } else {
        palette[8] = (r0 + r1) >> 1;
        palette[9] = (g0 + g1) >> 1;
        palette[10] = (b0 + b1) >> 1;
        palette[11] = 255;
        palette[12] = 0; palette[13] = 0; palette[14] = 0; palette[15] = 0;
      }
      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const idx = ((bits >>> (2 * (py * 4 + px))) & 3) * 4;
          const dst = (y * width + x) * 4;
          out[dst] = palette[idx];
          out[dst + 1] = palette[idx + 1];
          out[dst + 2] = palette[idx + 2];
          out[dst + 3] = palette[idx + 3];
        }
      }
    }
  }
  return out;
}

function decodeDxt5(src, width, height) {
  const out = Buffer.alloc(width * height * 4);
  const bxCount = Math.ceil(width / 4);
  const byCount = Math.ceil(height / 4);
  let p = 0;
  const alphas = new Uint8Array(8);
  const palette = new Uint8Array(12);
  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      if (p + 16 > src.length) return out;
      const a0 = src[p];
      const a1 = src[p + 1];
      alphas[0] = a0;
      alphas[1] = a1;
      if (a0 > a1) {
        alphas[2] = ((6 * a0 + 1 * a1) / 7) | 0;
        alphas[3] = ((5 * a0 + 2 * a1) / 7) | 0;
        alphas[4] = ((4 * a0 + 3 * a1) / 7) | 0;
        alphas[5] = ((3 * a0 + 4 * a1) / 7) | 0;
        alphas[6] = ((2 * a0 + 5 * a1) / 7) | 0;
        alphas[7] = ((1 * a0 + 6 * a1) / 7) | 0;
      } else {
        alphas[2] = ((4 * a0 + 1 * a1) / 5) | 0;
        alphas[3] = ((3 * a0 + 2 * a1) / 5) | 0;
        alphas[4] = ((2 * a0 + 3 * a1) / 5) | 0;
        alphas[5] = ((1 * a0 + 4 * a1) / 5) | 0;
        alphas[6] = 0;
        alphas[7] = 255;
      }
      // 48-bit alpha indices across bytes p+2..p+7
      const aLo = src.readUInt32LE(p + 2);
      const aHi = src.readUInt16LE(p + 6);
      const c0 = src.readUInt16LE(p + 8);
      const c1 = src.readUInt16LE(p + 10);
      const bits = src.readUInt32LE(p + 12);
      p += 16;

      const [r0, g0, b0] = unpackRgb565(c0);
      const [r1, g1, b1] = unpackRgb565(c1);
      palette[0] = r0; palette[1] = g0; palette[2] = b0;
      palette[3] = r1; palette[4] = g1; palette[5] = b1;
      palette[6] = ((2 * r0 + r1) / 3) | 0;
      palette[7] = ((2 * g0 + g1) / 3) | 0;
      palette[8] = ((2 * b0 + b1) / 3) | 0;
      palette[9] = ((r0 + 2 * r1) / 3) | 0;
      palette[10] = ((g0 + 2 * g1) / 3) | 0;
      palette[11] = ((b0 + 2 * b1) / 3) | 0;

      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const idxPix = py * 4 + px;
          const bitPos = idxPix * 3;
          let aIdx;
          if (bitPos <= 29) aIdx = (aLo >>> bitPos) & 7;
          else if (bitPos === 30) aIdx = ((aLo >>> 30) | ((aHi & 1) << 2)) & 7;
          else if (bitPos === 31) aIdx = ((aLo >>> 31) | ((aHi & 3) << 1)) & 7;
          else aIdx = (aHi >>> (bitPos - 32)) & 7;

          const cIdx = ((bits >>> (2 * idxPix)) & 3) * 3;
          const dst = (y * width + x) * 4;
          out[dst] = palette[cIdx];
          out[dst + 1] = palette[cIdx + 1];
          out[dst + 2] = palette[cIdx + 2];
          out[dst + 3] = alphas[aIdx];
        }
      }
    }
  }
  return out;
}

function cropRgba(src, srcW, srcH, dstW, dstH) {
  if (dstW >= srcW && dstH >= srcH) return src;
  const w = Math.min(srcW, dstW);
  const h = Math.min(srcH, dstH);
  const out = Buffer.allocUnsafe(w * h * 4);
  for (let y = 0; y < h; y++) {
    src.copy(out, y * w * 4, y * srcW * 4, y * srcW * 4 + w * 4);
  }
  return out;
}

function sniffBufferMedia(head) {
  if (!head || head.length < 12) return null;
  if (head.readUInt32BE(0) === 0x89504e47) return { kind: 'image', mime: 'image/png' };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { kind: 'image', mime: 'image/jpeg' };
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp' };
  if (head.toString('latin1', 0, 4) === 'GIF8') return { kind: 'image', mime: 'image/gif' };
  if (head.toString('latin1', 4, 8) === 'ftyp') return { kind: 'video', mime: 'video/mp4' };
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return { kind: 'video', mime: 'video/webm' };
  return null;
}

function readSliceSync(fd, offset, length) {
  const buf = Buffer.allocUnsafe(length);
  let total = 0;
  while (total < length) {
    const n = readSync(fd, buf, total, length - total, offset + total);
    if (n <= 0) break;
    total += n;
  }
  return total === length ? buf : buf.subarray(0, total);
}

// Parse PKG index table with minimal I/O (only reads header bytes, never loads the full 200 MB file).
function readPkgTable(pkgPath) {
  let fd;
  try {
    fd = openSync(pkgPath, 'r');
    const st = statSync(pkgPath);
    if (st.size < 16) return null;
    const headerChunkSize = Math.min(st.size, 512 * 1024);
    const headerBuf = readSliceSync(fd, 0, headerChunkSize);
    let off = 0;
    const readU32 = () => {
      if (off + 4 > headerBuf.length) throw new Error('eof');
      const v = headerBuf.readUInt32LE(off);
      off += 4;
      return v;
    };
    const readStr = () => {
      const len = readU32();
      if (len > 4096 || off + len > headerBuf.length) throw new Error('bad_str');
      const s = headerBuf.toString('utf8', off, off + len);
      off += len;
      return s;
    };
    const magic = readStr();
    if (!magic.startsWith('PKGV')) return null;
    const count = readU32();
    if (count > 20000) return null;
    const entries = [];
    for (let i = 0; i < count; i++) {
      entries.push({ path: readStr(), offset: readU32(), length: readU32() });
    }
    return { magic, dataBase: off, fileSize: st.size, entries };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

// Inspect a TEX entry inside scene.pkg and find its best mipmap (embedded MP4/PNG/JPG or LZ4/DXT/RGBA).
function inspectTexEntry(fd, entryAbsOffset, entryLength, pkgFileSize) {
  const probeSize = Math.min(entryLength, 256);
  if (probeSize < 64 || entryAbsOffset + probeSize > pkgFileSize) return null;
  const buf = readSliceSync(fd, entryAbsOffset, probeSize);
  let p = 0;
  const readNullStr = () => {
    const end = buf.indexOf(0, p);
    if (end < 0 || end - p > 32) return '';
    const s = buf.toString('ascii', p, end);
    p = end + 1;
    return s;
  };
  const readU32 = () => {
    if (p + 4 > buf.length) return 0;
    const v = buf.readUInt32LE(p);
    p += 4;
    return v;
  };
  const readI32 = () => {
    if (p + 4 > buf.length) return -1;
    const v = buf.readInt32LE(p);
    p += 4;
    return v;
  };

  const magic1 = readNullStr();
  const magic2 = readNullStr();
  if (!magic1.startsWith('TEXV') || !magic2.startsWith('TEXI')) return null;
  const format = readU32(); // 0=RGBA8888, 4=DXT5, 6=DXT3, 7=DXT1, 8=RG88, 9=R8
  const flags = readU32();
  const texW = readU32();
  const texH = readU32();
  const imgW = readU32();
  const imgH = readU32();
  readU32(); // unknown

  const texb = readNullStr();
  if (!texb.startsWith('TEXB')) return null;
  const imgCount = readU32();
  if (imgCount < 1 || imgCount > 64) return null;

  let freeImg = -1;
  let isVideo = 0;
  if (texb === 'TEXB0003') {
    freeImg = readI32();
  } else if (texb === 'TEXB0004') {
    freeImg = readI32();
    isVideo = readU32();
  }

  const hasLz4Fields = texb !== 'TEXB0001';
  const mipCount = readU32();
  if (mipCount < 1 || mipCount > 32) return null;

  const mips = [];
  let cursor = entryAbsOffset + p;
  for (let m = 0; m < mipCount; m++) {
    const mh = readSliceSync(fd, cursor, hasLz4Fields ? 20 : 12);
    if (mh.length < (hasLz4Fields ? 20 : 12)) break;
    const mW = mh.readUInt32LE(0);
    const mH = mh.readUInt32LE(4);
    let lz4 = 0;
    let decompSize = 0;
    let byteCount = 0;
    let hdrLen = 12;
    if (hasLz4Fields) {
      lz4 = mh.readUInt32LE(8);
      decompSize = mh.readUInt32LE(12);
      byteCount = mh.readUInt32LE(16);
      hdrLen = 20;
    } else {
      byteCount = mh.readUInt32LE(8);
    }
    const dataOffset = cursor + hdrLen;
    if (byteCount <= 0 || dataOffset + byteCount > entryAbsOffset + entryLength) break;
    mips.push({ index: m, width: mW, height: mH, lz4, decompSize, byteCount, dataOffset });
    cursor = dataOffset + byteCount;
    // Only need up to 3 mips to inspect top + 2K fallback.
    if (mips.length >= 3) break;
  }
  if (!mips.length) return null;

  const top = mips[0];
  const head = readSliceSync(fd, top.dataOffset, Math.min(32, top.byteCount));
  const sniffed = top.lz4 === 0 ? sniffBufferMedia(head) : null;

  return {
    format,
    flags,
    texW,
    texH,
    imgW: imgW || top.width,
    imgH: imgH || top.height,
    freeImg,
    isVideo: isVideo === 1 || (flags & 32) !== 0 || sniffed?.kind === 'video',
    sniffed,
    mips,
  };
}

function scoreTexCandidate(entryPath, info) {
  if (!info) return -1;
  const lower = entryPath.toLowerCase();
  if (/mask|particle|effect|cursor|logo|sponsor|赞助|提示框|placeholder|lens|flare|noise|cloud|spark|star_|rain|snow/i.test(lower)) {
    return 1;
  }
  let score = Math.min(info.imgW * info.imgH, 16_000_000) / 1000;
  // Strongly prefer landscape / wallpaper-sized textures and embedded videos.
  if (info.imgW >= 1280 && info.imgH >= 720) score += 10000;
  if (info.imgW > info.imgH) score += 3000;
  if (info.sniffed?.kind === 'video') score += 25000;
  else if (info.sniffed?.kind === 'image') score += 8000;
  return score;
}

function inspectScenePkg(pkgPath) {
  const table = readPkgTable(pkgPath);
  if (!table) return null;
  const allTexEntries = table.entries.filter(e => e.path.toLowerCase().endsWith('.tex') && e.length > 4096);
  const texEntries = [...allTexEntries]
    .sort((a, b) => b.length - a.length)
    .slice(0, 12);
  if (!texEntries.length) return null;

  let fd;
  try {
    fd = openSync(pkgPath, 'r');
    let best = null;
    let bestScore = -1;
    for (const entry of texEntries) {
      const absOff = table.dataBase + entry.offset;
      const info = inspectTexEntry(fd, absOff, entry.length, table.fileSize);
      const score = scoreTexCandidate(entry.path, info);
      if (score > bestScore) {
        bestScore = score;
        best = { entry, absOff, info };
      }
    }
    if (!best) return null;
    const { info } = best;
    const top = info.mips[0];
    if (info.sniffed?.kind === 'video') {
      return {
        mediaKind: 'pkg-video',
        kind: 'video',
        mime: info.sniffed.mime,
        filePath: pkgPath,
        start: top.dataOffset,
        length: top.byteCount,
        width: info.imgW,
        height: info.imgH,
        isMultiLayer: false,
      };
    }

    // Detect multi-layer cutout/scrapbook scenes (e.g. blank paper backdrop + separate character sprites)
    // where extracting only the single largest .tex would miss the foreground characters.
    const ratio = best.entry.length / Math.max(1, table.fileSize);
    const bestName = best.entry.path.toLowerCase();
    const looksLikeBackdrop = /(?:^|\/)(?:background|bg[\s_-]*\d*|.*背景)/i.test(bestName);
    const hasCharacterLayer = allTexEntries.some(e => /(?:^|\/)(?:人物|角色|立绘|character|char[\s_-]|foreground|fg[\s_-])/i.test(e.path));
    const backdropCount = allTexEntries.filter(e => /(?:^|\/)(?:background|bg[\s_-]*\d*)/i.test(e.path)).length;
    const isMultiLayer = (allTexEntries.length >= 12 && ratio < 0.35)
      || (looksLikeBackdrop && hasCharacterLayer)
      || (backdropCount >= 3 && ratio < 0.45);

    if (info.sniffed?.kind === 'image') {
      return {
        mediaKind: 'pkg-image',
        kind: 'image',
        mime: info.sniffed.mime,
        filePath: pkgPath,
        start: top.dataOffset,
        length: top.byteCount,
        width: info.imgW,
        height: info.imgH,
        isMultiLayer,
      };
    }
    if (info.freeImg >= 0 && FREEIMAGE_MIMES[info.freeImg] && top.lz4 === 0) {
      return {
        mediaKind: 'pkg-image',
        kind: 'image',
        mime: FREEIMAGE_MIMES[info.freeImg],
        filePath: pkgPath,
        start: top.dataOffset,
        length: top.byteCount,
        width: info.imgW,
        height: info.imgH,
        isMultiLayer,
      };
    }
    // Decodable raw / LZ4 DXT1 (7), DXT5 (4), RGBA8888 (0)
    if (info.format === 0 || info.format === 4 || info.format === 7) {
      const chosen = info.mips.find(m => m.width <= 2560 && m.width >= 1280) || top;
      return {
        mediaKind: 'pkg-decoded',
        kind: 'image',
        mime: 'image/png',
        filePath: pkgPath,
        decodeSpec: {
          format: info.format,
          texW: info.texW,
          texH: info.texH,
          imgW: info.imgW,
          imgH: info.imgH,
          mip: chosen,
        },
        width: Math.min(chosen.width, Math.round(info.imgW * chosen.width / Math.max(1, info.texW))),
        height: Math.min(chosen.height, Math.round(info.imgH * chosen.height / Math.max(1, info.texH))),
        isMultiLayer,
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

function decodeTexToPngBuffer(pkgPath, decodeSpec) {
  let fd;
  try {
    fd = openSync(pkgPath, 'r');
    const { format, texW, texH, imgW, imgH, mip } = decodeSpec;
    let payload = readSliceSync(fd, mip.dataOffset, mip.byteCount);
    if (mip.lz4 === 1 && mip.decompSize > 0) {
      payload = lz4BlockDecompress(payload, mip.decompSize);
    }
    let rgba;
    if (format === 7) {
      rgba = decodeDxt1(payload, mip.width, mip.height);
    } else if (format === 4) {
      rgba = decodeDxt5(payload, mip.width, mip.height);
    } else if (format === 0) {
      if (payload.length < mip.width * mip.height * 4) return null;
      rgba = payload;
    } else {
      return null;
    }
    const cropW = Math.max(1, Math.min(mip.width, Math.round(imgW * mip.width / Math.max(1, texW))));
    const cropH = Math.max(1, Math.min(mip.height, Math.round(imgH * mip.height / Math.max(1, texH))));
    const cropped = cropRgba(rgba, mip.width, mip.height, cropW, cropH);
    return encodeRgbaToPng(cropped, cropW, cropH);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

function findPreviewFile(dir, declaredPreview) {
  const candidates = [];
  if (declaredPreview) candidates.push(declaredPreview);
  candidates.push('preview.gif', 'preview.jpg', 'preview.jpeg', 'preview.png', 'preview.webp');
  for (const name of candidates) {
    const fp = resolve(dir, name);
    if (!normPath(fp).startsWith(normPath(dir))) continue;
    const st = statSync(fp, { throwIfNoEntry: false });
    if (st?.isFile()) {
      const ext = extname(fp).toLowerCase();
      const mime = IMAGE_MIMES[ext];
      if (mime) return { filePath: fp, mime, size: st.size, isAnimated: ext === '.gif' };
    }
  }
  return null;
}

export function createWallpaperEngineManager({ cacheDir, getCustomDir = () => '' } = {}) {
  let lastScan = null;
  let lastCustomDir = '';
  let lastScanAt = 0;
  const itemMap = new Map();
  const pkgInspectCache = new Map();
  const decodedFileCache = new Map();
  const dataUrlCache = new Map();

  function inspectPkgCached(pkgPath) {
    const st = statSync(pkgPath, { throwIfNoEntry: false });
    if (!st?.isFile()) return null;
    const cacheKey = `${pkgPath}:${st.size}:${Math.round(st.mtimeMs)}`;
    if (pkgInspectCache.has(cacheKey)) return pkgInspectCache.get(cacheKey);
    const res = inspectScenePkg(pkgPath);
    pkgInspectCache.set(cacheKey, res);
    return res;
  }

  function scanSourceDir(rootDir, sourceTag, sourceLabel, activeDesktopNorms, weExePath) {
    const found = [];
    let entries;
    try {
      entries = readdirSync(rootDir, { withFileTypes: true });
    } catch {
      return found;
    }

    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const folderName = ent.name;
      if (!/^[a-z0-9._-]{1,128}$/i.test(folderName)) continue;
      const dir = join(rootDir, folderName);
      const pjPath = join(dir, 'project.json');
      const meta = safeReadJson(pjPath);
      if (!meta || typeof meta !== 'object') continue;

      const rawType = String(meta.type || '').trim().toLowerCase();
      const title = String(meta.title || folderName).trim() || folderName;
      const preview = findPreviewFile(dir, meta.preview);
      const id = `we:${sourceTag}:${folderName}`;

      // Determine primary media descriptor
      let primary = null;
      let fileSize = 0;

      if (rawType === 'video' && meta.file) {
        const videoPath = resolve(dir, String(meta.file));
        if (normPath(videoPath).startsWith(normPath(dir))) {
          const st = statSync(videoPath, { throwIfNoEntry: false });
          const ext = extname(videoPath).toLowerCase();
          if (st?.isFile() && VIDEO_MIMES[ext]) {
            fileSize = st.size;
            primary = {
              mediaKind: 'video',
              kind: 'video',
              mime: VIDEO_MIMES[ext],
              filePath: videoPath,
              start: 0,
              length: st.size,
              mtimeMs: Math.round(st.mtimeMs),
            };
          }
        }
      } else if (rawType === 'scene') {
        const pkgPath = join(dir, 'scene.pkg');
        const pkgSt = statSync(pkgPath, { throwIfNoEntry: false });
        if (pkgSt?.isFile()) {
          fileSize = pkgSt.size;
          const pkgInfo = inspectPkgCached(pkgPath);
          if (pkgInfo) {
            if (pkgInfo.isMultiLayer && preview) {
              // Multi-layer cutout scene (e.g., Bocchi scrapbook / multi-weather character cutouts):
              // Use the full composited preview.gif / preview.jpg so foreground characters are never missing!
              const prevSt = statSync(preview.filePath);
              primary = {
                mediaKind: preview.isAnimated ? 'preview-gif' : 'preview-image',
                kind: 'image',
                mime: preview.mime,
                filePath: preview.filePath,
                start: 0,
                length: prevSt.size,
                mtimeMs: Math.round(prevSt.mtimeMs),
              };
            } else {
              primary = { ...pkgInfo, mtimeMs: Math.round(pkgSt.mtimeMs) };
            }
          }
        }
        // Fallback: some unpacked scenes have direct image/video files
        if (!primary && meta.file) {
          const directPath = resolve(dir, String(meta.file));
          if (normPath(directPath).startsWith(normPath(dir))) {
            const st = statSync(directPath, { throwIfNoEntry: false });
            const ext = extname(directPath).toLowerCase();
            if (st?.isFile() && (IMAGE_MIMES[ext] || VIDEO_MIMES[ext])) {
              fileSize = st.size;
              primary = {
                mediaKind: VIDEO_MIMES[ext] ? 'video' : 'image',
                kind: VIDEO_MIMES[ext] ? 'video' : 'image',
                mime: VIDEO_MIMES[ext] || IMAGE_MIMES[ext],
                filePath: directPath,
                start: 0,
                length: st.size,
                mtimeMs: Math.round(st.mtimeMs),
              };
            }
          }
        }
      } else if (rawType === 'web' && meta.file) {
        const entryPath = resolve(dir, String(meta.file));
        if (normPath(entryPath).startsWith(normPath(dir)) && existsSync(entryPath)) {
          const st = statSync(entryPath, { throwIfNoEntry: false });
          fileSize = st?.size || 0;
          primary = {
            mediaKind: 'web',
            kind: 'web',
            mime: 'text/html',
            dirPath: dir,
            entryFile: String(meta.file),
            filePath: entryPath,
            mtimeMs: Math.round(st?.mtimeMs || 0),
          };
        }
      } else if (meta.file) {
        const directPath = resolve(dir, String(meta.file));
        if (normPath(directPath).startsWith(normPath(dir))) {
          const st = statSync(directPath, { throwIfNoEntry: false });
          const ext = extname(directPath).toLowerCase();
          if (st?.isFile() && IMAGE_MIMES[ext]) {
            fileSize = st.size;
            primary = {
              mediaKind: 'image',
              kind: 'image',
              mime: IMAGE_MIMES[ext],
              filePath: directPath,
              start: 0,
              length: st.size,
              mtimeMs: Math.round(st.mtimeMs),
            };
          }
        }
      }

      // If scene couldn't extract a texture or web isn't supported directly, preview still makes it usable.
      if (!primary && preview) {
        fileSize = preview.size;
        primary = {
          mediaKind: preview.isAnimated ? 'preview-gif' : 'preview-image',
          kind: 'image',
          mime: preview.mime,
          filePath: preview.filePath,
          start: 0,
          length: preview.size,
          mtimeMs: Math.round(statSync(preview.filePath).mtimeMs),
        };
      }
      if (!primary) continue;

      const dirNorm = normPath(dir) + '/';
      const isDesktopActive = activeDesktopNorms.some(p => p.startsWith(dirNorm));
      const canLiveEngine = Boolean(weExePath && (rawType === 'scene' || rawType === 'web') && primary.kind !== 'video');

      found.push({
        id,
        folderId: folderName,
        source: sourceTag,
        sourceLabel,
        title,
        weType: rawType || 'unknown',
        mediaKind: canLiveEngine ? 'we-live' : primary.mediaKind,
        staticMediaKind: primary.mediaKind,
        kind: primary.kind,
        canLiveEngine,
        width: canLiveEngine ? 1440 : (primary.width || 0),
        height: canLiveEngine ? 810 : (primary.height || 0),
        size: fileSize,
        hasAnimatedPreview: Boolean(preview?.isAnimated),
        isDesktopActive,
        tags: Array.isArray(meta.tags) ? meta.tags.slice(0, 6) : [],
        dir,
        projectJsonPath: pjPath,
        mtimeMs: primary.mtimeMs || Math.round(statSync(pjPath).mtimeMs),
        preview,
        primary,
      });
    }
    return found;
  }

  function scan({ force = false } = {}) {
    const customDir = String(getCustomDir() || '').trim();
    const now = Date.now();
    if (!force && lastScan && customDir === lastCustomDir && now - lastScanAt < 8000) {
      return lastScan;
    }

    const paths = discoverWallpaperEnginePaths(customDir);
    const activeDesktop = readActiveDesktopWallpapers(paths.configPath);
    const activeDesktopNorms = activeDesktop.map(x => x.norm);

    const items = [];
    for (const dir of paths.workshopDirs) {
      items.push(...scanSourceDir(dir, 'ws', '创意工坊', activeDesktopNorms, paths.weExePath));
    }
    for (const dir of paths.myProjectDirs) {
      items.push(...scanSourceDir(dir, 'my', '我的项目', activeDesktopNorms, paths.weExePath));
    }
    for (const dir of paths.customFolders) {
      items.push(...scanSourceDir(dir, 'custom', '自定义目录', activeDesktopNorms, paths.weExePath));
    }
    for (const dir of paths.defaultProjectDirs) {
      items.push(...scanSourceDir(dir, 'def', '官方内置', activeDesktopNorms, paths.weExePath));
    }

    // Sort: desktop active first, then workshop/my/custom before official defaults, then video/live first, then title.
    const srcRank = { ws: 0, my: 1, custom: 2, def: 3 };
    const kindRank = { video: 0, 'pkg-video': 1, 'we-live': 2, 'pkg-image': 3, 'pkg-decoded': 4, image: 5, 'preview-gif': 6, 'preview-image': 7, web: 8 };
    items.sort((a, b) => {
      if (a.isDesktopActive !== b.isDesktopActive) return a.isDesktopActive ? -1 : 1;
      const sr = (srcRank[a.source] ?? 9) - (srcRank[b.source] ?? 9);
      if (sr !== 0) return sr;
      const kr = (kindRank[a.mediaKind] ?? 9) - (kindRank[b.mediaKind] ?? 9);
      if (kr !== 0) return kr;
      return a.title.localeCompare(b.title, 'zh-CN');
    });

    itemMap.clear();
    for (const it of items) itemMap.set(it.id, it);

    const activeDesktopItem = items.find(it => it.isDesktopActive) || null;
    lastCustomDir = customDir;
    lastScanAt = now;
    lastScan = {
      found: paths.found,
      workshopDir: paths.workshopDirs[0] || paths.customFolders[0] || '',
      weDir: paths.weDirs[0] || '',
      weExePath: paths.weExePath || '',
      configPath: paths.configPath,
      customDir,
      activeDesktopId: activeDesktopItem?.id || '',
      activeDesktopTitle: activeDesktopItem?.title || '',
      items,
    };
    return lastScan;
  }

  function getPublicSummary({ force = false } = {}) {
    const s = scan({ force });
    return {
      found: s.found,
      workshopDir: s.workshopDir,
      weDir: s.weDir,
      customDir: s.customDir,
      activeDesktopId: s.activeDesktopId,
      activeDesktopTitle: s.activeDesktopTitle,
      items: s.items.map(it => ({
        id: it.id,
        folderId: it.folderId,
        source: it.source,
        sourceLabel: it.sourceLabel,
        title: it.title,
        weType: it.weType,
        mediaKind: it.mediaKind,
        kind: it.kind,
        canLiveEngine: it.canLiveEngine,
        width: it.width,
        height: it.height,
        size: it.size,
        hasPreview: Boolean(it.preview),
        hasAnimatedPreview: it.hasAnimatedPreview,
        isDesktopActive: it.isDesktopActive,
        tags: it.tags,
      })),
    };
  }

  function getItem(id) {
    if (!isWeWallpaperId(id)) return null;
    if (!lastScan) scan();
    return itemMap.get(id) || null;
  }

  function getThumbnail(id) {
    const it = getItem(id);
    if (!it) return null;
    if (it.preview && existsSync(it.preview.filePath)) {
      return {
        filePath: it.preview.filePath,
        mime: it.preview.mime,
        start: 0,
        length: statSync(it.preview.filePath).size,
      };
    }
    if (it.primary?.kind === 'image' && it.primary.mediaKind !== 'pkg-decoded') {
      return {
        filePath: it.primary.filePath,
        mime: it.primary.mime,
        start: it.primary.start || 0,
        length: it.primary.length,
      };
    }
    return null;
  }

  function listCacheFiles() {
    if (!cacheDir || !existsSync(cacheDir)) return [];
    const files = [];
    try {
      for (const ent of readdirSync(cacheDir, { withFileTypes: true })) {
        if (!ent.isFile()) continue;
        const fullPath = join(cacheDir, ent.name);
        const st = statSync(fullPath, { throwIfNoEntry: false });
        if (!st?.isFile()) continue;
        files.push({
          name: ent.name,
          path: fullPath,
          size: st.size,
          lastUsed: Math.max(st.atimeMs || 0, st.mtimeMs || 0),
          mtimeMs: st.mtimeMs || 0,
        });
      }
    } catch {}
    return files;
  }

  function getCacheStats() {
    const entries = listCacheFiles().filter(f => !f.name.endsWith('.tmp'));
    const bytes = entries.reduce((sum, f) => sum + f.size, 0);
    return {
      dir: cacheDir || '',
      files: entries.length,
      bytes,
      maxBytes: MAX_CACHE_BYTES,
    };
  }

  function removeDecodedCachePath(filePath) {
    for (const [k, v] of decodedFileCache) {
      if (v === filePath) decodedFileCache.delete(k);
    }
  }

  function pruneCache(maxBytes = MAX_CACHE_BYTES) {
    const all = listCacheFiles();
    const now = Date.now();
    let evictedFiles = 0;
    let freedBytes = 0;
    const regular = [];

    for (const f of all) {
      if (f.name.endsWith('.tmp')) {
        if (now - f.mtimeMs > 60_000) {
          try { unlinkSync(f.path); evictedFiles++; freedBytes += f.size; } catch {}
        }
        continue;
      }
      regular.push(f);
    }

    let total = regular.reduce((sum, f) => sum + f.size, 0);
    if (total > maxBytes) {
      const target = Math.floor(maxBytes * 0.85);
      regular.sort((a, b) => a.lastUsed - b.lastUsed);
      for (const f of regular) {
        if (total <= target) break;
        try {
          unlinkSync(f.path);
          total -= f.size;
          freedBytes += f.size;
          evictedFiles++;
          removeDecodedCachePath(f.path);
        } catch {}
      }
    }
    return { evictedFiles, freedBytes, remainingBytes: total };
  }

  function clearCache() {
    const all = listCacheFiles();
    let removedFiles = 0;
    let freedBytes = 0;
    for (const f of all) {
      try {
        unlinkSync(f.path);
        removedFiles++;
        freedBytes += f.size;
      } catch {}
    }
    decodedFileCache.clear();
    dataUrlCache.clear();
    pkgInspectCache.clear();
    return { ok: true, removedFiles, freedBytes, stats: getCacheStats() };
  }

  function ensureDecodedPngPath(it) {
    const key = `${it.id}:${it.primary.mtimeMs}`;
    const hit = decodedFileCache.get(key);
    if (hit && existsSync(hit)) {
      try { const now = new Date(); utimesSync(hit, now, now); } catch {}
      return hit;
    }
    const safeId = it.id.replace(/[^a-z0-9_-]/gi, '_');
    const outDir = cacheDir || join(it.dir, '.hjw-cache');
    mkdirSync(outDir, { recursive: true });
    const outPath = join(outDir, `${safeId}-${it.primary.mtimeMs}.png`);
    if (existsSync(outPath)) {
      try { const now = new Date(); utimesSync(outPath, now, now); } catch {}
      decodedFileCache.set(key, outPath);
      return outPath;
    }
    const pngBuf = decodeTexToPngBuffer(it.primary.filePath, it.primary.decodeSpec);
    if (!pngBuf) return null;
    const tmp = `${outPath}.${process.pid}.tmp`;
    writeFileSync(tmp, pngBuf);
    renameSync(tmp, outPath);
    decodedFileCache.set(key, outPath);
    pruneCache();
    return outPath;
  }

  // Resolve streamable media source { kind, mime, filePath, start, length, cacheKey } for HTTP or overlay.
  function resolveMediaSource(id, { sceneMode = 'auto' } = {}) {
    const it = getItem(id);
    if (!it) return null;

    // If user explicitly wants animated preview.gif for scene items (and one exists):
    if (sceneMode === 'preview' && it.weType === 'scene' && it.preview?.isAnimated && existsSync(it.preview.filePath)) {
      const st = statSync(it.preview.filePath);
      return {
        kind: 'image',
        mime: it.preview.mime,
        filePath: it.preview.filePath,
        start: 0,
        length: st.size,
        cacheKey: `${it.id}:preview:${st.size}:${Math.round(st.mtimeMs)}`,
        item: it,
      };
    }

    const p = it.primary;
    if (!p) return null;

    if (p.mediaKind === 'pkg-decoded') {
      const decodedPath = ensureDecodedPngPath(it);
      if (decodedPath) {
        const st = statSync(decodedPath);
        return {
          kind: 'image',
          mime: 'image/png',
          filePath: decodedPath,
          start: 0,
          length: st.size,
          cacheKey: `${it.id}:decoded:${st.size}:${Math.round(st.mtimeMs)}`,
          item: it,
        };
      }
      if (it.preview && existsSync(it.preview.filePath)) {
        const st = statSync(it.preview.filePath);
        return {
          kind: 'image',
          mime: it.preview.mime,
          filePath: it.preview.filePath,
          start: 0,
          length: st.size,
          cacheKey: `${it.id}:fallback:${st.size}:${Math.round(st.mtimeMs)}`,
          item: it,
        };
      }
      return null;
    }

    if (p.kind === 'web') {
      // Fallback to preview image/gif if web wallpaper cannot run directly inside isolated overlay.
      if (it.preview && existsSync(it.preview.filePath)) {
        const st = statSync(it.preview.filePath);
        return {
          kind: 'image',
          mime: it.preview.mime,
          filePath: it.preview.filePath,
          start: 0,
          length: st.size,
          cacheKey: `${it.id}:webprev:${st.size}:${Math.round(st.mtimeMs)}`,
          item: it,
        };
      }
      return null;
    }

    if (!existsSync(p.filePath)) return null;
    return {
      kind: p.kind,
      mime: p.mime,
      filePath: p.filePath,
      start: p.start || 0,
      length: p.length,
      cacheKey: `${it.id}:${p.mediaKind}:${p.length}:${p.mtimeMs || 0}`,
      item: it,
    };
  }

  // Read small/medium image (or preview fallback) into a cached data: URL (<= 16 MB).
  function readSourceDataUrl(source, maxBytes = 16 * 1024 * 1024) {
    if (!source || source.kind !== 'image' || source.length <= 0 || source.length > maxBytes) return null;
    const hit = dataUrlCache.get(source.cacheKey);
    if (hit) return hit;
    let fd;
    try {
      fd = openSync(source.filePath, 'r');
      const buf = readSliceSync(fd, source.start || 0, source.length);
      const dataUrl = `data:${source.mime};base64,${buf.toString('base64')}`;
      // Keep cache bounded to 6 recent images.
      if (dataUrlCache.size >= 6) {
        const oldest = dataUrlCache.keys().next().value;
        dataUrlCache.delete(oldest);
      }
      dataUrlCache.set(source.cacheKey, dataUrl);
      return dataUrl;
    } catch {
      return null;
    } finally {
      if (fd !== undefined) {
        try { closeSync(fd); } catch {}
      }
    }
  }

  function readPreviewDataUrl(id) {
    const thumb = getThumbnail(id);
    if (!thumb || thumb.length > 8 * 1024 * 1024) return null;
    return readSourceDataUrl({
      kind: 'image',
      mime: thumb.mime,
      filePath: thumb.filePath,
      start: thumb.start,
      length: thumb.length,
      cacheKey: `thumb:${id}:${thumb.length}`,
    }, 8 * 1024 * 1024);
  }

  function getActiveDesktopId() {
    const s = scan({ force: false });
    if (!s.configPath || !existsSync(s.configPath)) return '';
    const activeDesktop = readActiveDesktopWallpapers(s.configPath);
    if (!activeDesktop.length) return '';
    const norms = activeDesktop.map(x => x.norm);
    for (const it of s.items) {
      const dirNorm = normPath(it.dir) + '/';
      if (norms.some(p => p.startsWith(dirNorm))) return it.id;
    }
    // Maybe a brand new workshop item was subscribed; rescan once.
    const fresh = scan({ force: true });
    return fresh.activeDesktopId || '';
  }

  function getConfigStatKey() {
    const s = lastScan || scan();
    if (!s.configPath) return '';
    const st = statSync(s.configPath, { throwIfNoEntry: false });
    return st ? `${st.size}:${Math.round(st.mtimeMs)}` : '';
  }

  function getWeExePath() {
    const s = lastScan || scan();
    return s.weExePath || '';
  }

  return {
    scan,
    getPublicSummary,
    getItem,
    getWeExePath,
    getThumbnail,
    resolveMediaSource,
    readSourceDataUrl,
    readPreviewDataUrl,
    getActiveDesktopId,
    getConfigStatKey,
    getCacheStats,
    pruneCache,
    clearCache,
  };
}
