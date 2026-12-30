// Live Wallpaper Engine renderer bridge for Windows.
// Uses Wallpaper Engine's official `-control openWallpaper -playInWindow` off-screen borderless stage
// + a tiny compiled .NET capture helper (built once via built-in Windows csc.exe) to stream
// real-time, icon-free, full 16:9 HD MJPEG frames of ANY Wallpaper Engine scene/web wallpaper
// (including 174-layer SceneScript, 5-weather parallax, 3D, and WebGL) directly into Antigravity.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const STAGE_TITLE = 'AgyWEStage';
const CAPTURE_W = 1440;
const CAPTURE_H = 810;
const CAPTURE_FPS = 24;
const JPEG_QUALITY = 84;
const IDLE_STOP_MS = 10000;

const CSHARP_SOURCE = `
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class WeLiveCapture {
    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    static volatile bool stopRequested = false;
    static IntPtr activeHwnd = IntPtr.Zero;

    static IntPtr FindByTitle(string title) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h, l) => {
            var sb = new StringBuilder(256);
            GetWindowText(h, sb, 256);
            if (sb.ToString().IndexOf(title, StringComparison.OrdinalIgnoreCase) >= 0) {
                found = h;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    static void ConfigureOffscreenWindow(IntPtr h, int w, int ht) {
        const int GWL_EXSTYLE = -20;
        const int WS_EX_TOOLWINDOW = 0x00000080;
        const int WS_EX_NOACTIVATE = 0x08000000;
        const int WS_EX_APPWINDOW = 0x00040000;
        int ex = GetWindowLong(h, GWL_EXSTYLE);
        ex = (ex | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) & ~WS_EX_APPWINDOW;
        SetWindowLong(h, GWL_EXSTYLE, ex);
        // SWP_NOZORDER (0x0004) | SWP_NOACTIVATE (0x0010) | SWP_FRAMECHANGED (0x0020)
        SetWindowPos(h, IntPtr.Zero, -32000, -32000, w, ht, 0x0034);
    }

    static ImageCodecInfo GetJpegEncoder() {
        foreach (var c in ImageCodecInfo.GetImageEncoders()) {
            if (c.MimeType == "image/jpeg") return c;
        }
        return null;
    }

    static int Main(string[] args) {
        if (args.Length < 1) return 2;
        string title = args[0];
        int fps = args.Length > 1 ? Math.Max(5, Math.Min(60, int.Parse(args[1]))) : 24;
        long quality = args.Length > 2 ? Math.Max(40, Math.Min(95, long.Parse(args[2]))) : 84L;
        int targetW = args.Length > 3 ? Math.Max(320, int.Parse(args[3])) : 1440;
        int targetH = args.Length > 4 ? Math.Max(180, int.Parse(args[4])) : 810;

        try { SetProcessDPIAware(); } catch {}

        // Watch stdin EOF: if parent Node sidecar exits/crashes, close stage window cleanly and exit!
        var stdinWatcher = new Thread(() => {
            try {
                var stdin = Console.OpenStandardInput();
                byte[] buf = new byte[16];
                while (stdin.Read(buf, 0, buf.Length) > 0) {}
            } catch {}
            stopRequested = true;
            if (activeHwnd != IntPtr.Zero && IsWindow(activeHwnd)) {
                try { PostMessage(activeHwnd, 0x0010, IntPtr.Zero, IntPtr.Zero); } catch {}
            }
        });
        stdinWatcher.IsBackground = true;
        stdinWatcher.Start();

        IntPtr hwnd = IntPtr.Zero;
        for (int i = 0; i < 80 && !stopRequested; i++) {
            hwnd = FindByTitle(title);
            if (hwnd != IntPtr.Zero) break;
            Thread.Sleep(120);
        }
        if (hwnd == IntPtr.Zero || stopRequested) return 3;

        activeHwnd = hwnd;
        ConfigureOffscreenWindow(hwnd, targetW, targetH);

        var jpegCodec = GetJpegEncoder();
        var encParams = new EncoderParameters(1);
        encParams.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);

        var stdout = Console.OpenStandardOutput();
        var lenBuf = new byte[4];
        var ms = new MemoryStream(256 * 1024);
        var sw = new Stopwatch();
        int frameMs = 1000 / fps;
        int recheckCount = 0;

        Bitmap bmp = null;
        try {
            while (!stopRequested && IsWindow(hwnd)) {
                sw.Restart();
                RECT r;
                if (!GetWindowRect(hwnd, out r)) break;
                int w = Math.Max(1, r.Right - r.Left);
                int ht = Math.Max(1, r.Bottom - r.Top);
                if (w < 64 || ht < 64) {
                    Thread.Sleep(100);
                    continue;
                }
                if (recheckCount++ % 60 == 0 && (r.Left > -10000 || w != targetW || ht != targetH)) {
                    ConfigureOffscreenWindow(hwnd, targetW, targetH);
                }
                if (bmp == null || bmp.Width != w || bmp.Height != ht) {
                    if (bmp != null) bmp.Dispose();
                    bmp = new Bitmap(w, ht, PixelFormat.Format32bppRgb);
                }
                bool ok;
                using (var g = Graphics.FromImage(bmp)) {
                    IntPtr hdc = g.GetHdc();
                    ok = PrintWindow(hwnd, hdc, 2); // PW_RENDERFULLCONTENT
                    g.ReleaseHdc(hdc);
                }
                if (ok) {
                    ms.SetLength(0);
                    if (jpegCodec != null) bmp.Save(ms, jpegCodec, encParams);
                    else bmp.Save(ms, ImageFormat.Jpeg);
                    int len = (int)ms.Length;
                    if (len > 256) {
                        lenBuf[0] = (byte)(len & 0xff);
                        lenBuf[1] = (byte)((len >> 8) & 0xff);
                        lenBuf[2] = (byte)((len >> 16) & 0xff);
                        lenBuf[3] = (byte)((len >> 24) & 0xff);
                        try {
                            stdout.Write(lenBuf, 0, 4);
                            stdout.Write(ms.GetBuffer(), 0, len);
                            stdout.Flush();
                        } catch {
                            break;
                        }
                    }
                }
                int elapsed = (int)sw.ElapsedMilliseconds;
                int wait = frameMs - elapsed;
                if (wait > 2) Thread.Sleep(wait);
            }
        } finally {
            if (bmp != null) bmp.Dispose();
            if (hwnd != IntPtr.Zero && IsWindow(hwnd)) {
                try { PostMessage(hwnd, 0x0010, IntPtr.Zero, IntPtr.Zero); } catch {}
            }
        }
        return 0;
    }
}
`;

function findCscExe() {
  if (process.platform !== 'win32') return '';
  const candidates = [
    'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
    'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return '';
}

export function createWeLiveBridge({ binDir, log = () => {} } = {}) {
  const sourceHash = createHash('sha256').update(CSHARP_SOURCE).digest('hex').slice(0, 10);
  let compiledExe = '';
  let compileFailed = false;

  let currentFile = '';
  let currentExe = '';
  let helperProc = null;
  let latestFrame = null;
  let latestFrameAt = 0;
  let idleTimer = null;
  const clients = new Set();

  function ensureHelperBinary() {
    if (process.platform !== 'win32') return '';
    if (compiledExe && existsSync(compiledExe)) return compiledExe;
    if (compileFailed) return '';
    const csc = findCscExe();
    if (!csc) {
      compileFailed = true;
      log('csc.exe not found; WE live stage capture unavailable');
      return '';
    }
    try {
      mkdirSync(binDir, { recursive: true });
      const exePath = join(binDir, `we-live-capture-${sourceHash}.exe`);
      if (existsSync(exePath)) {
        compiledExe = exePath;
        return compiledExe;
      }
      const csPath = join(binDir, `we-live-capture-${sourceHash}.cs`);
      writeFileSync(csPath, CSHARP_SOURCE, 'utf8');
      execFileSync(csc, [
        '/nologo',
        '/optimize+',
        '/target:exe',
        `/out:${exePath}`,
        '/reference:System.Drawing.dll',
        csPath,
      ], { windowsHide: true, timeout: 15000, stdio: 'ignore' });
      if (existsSync(exePath)) {
        compiledExe = exePath;
        log(`compiled WE live capture helper: ${exePath}`);
        return compiledExe;
      }
    } catch (err) {
      log(`compile WE capture helper failed: ${err?.message || err}`);
    }
    compileFailed = true;
    return '';
  }

  function isSupported() {
    return process.platform === 'win32' && Boolean(findCscExe());
  }

  function runWeControl(weExe, args) {
    if (!weExe || !existsSync(weExe)) return;
    try {
      const child = spawn(weExe, args, {
        windowsHide: true,
        detached: false,
        stdio: 'ignore',
      });
      child.on('error', () => {});
    } catch {}
  }

  function closeStageWindow(weExe) {
    const exe = weExe || currentExe;
    if (exe && existsSync(exe)) {
      runWeControl(exe, ['-control', 'closeWallpaper', '-location', STAGE_TITLE]);
    }
  }

  function pushFrameToClient(res, frameBuf) {
    if (res.destroyed || res.writableEnded) {
      clients.delete(res);
      return;
    }
    if (res.writableNeedDrain) return; // Drop frame for slow receiver instead of buffering RAM.
    try {
      res.write(`--hjwframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${frameBuf.length}\r\n\r\n`);
      res.write(frameBuf);
      res.write('\r\n');
    } catch {
      clients.delete(res);
    }
  }

  function startHelper() {
    if (helperProc && !helperProc.killed) return true;
    const exe = ensureHelperBinary();
    if (!exe) return false;

    const proc = spawn(exe, [
      STAGE_TITLE,
      String(CAPTURE_FPS),
      String(JPEG_QUALITY),
      String(CAPTURE_W),
      String(CAPTURE_H),
    ], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    helperProc = proc;

    let stash = Buffer.alloc(0);
    proc.stdout.on('data', chunk => {
      stash = stash.length ? Buffer.concat([stash, chunk]) : chunk;
      while (stash.length >= 4) {
        const frameLen = stash.readUInt32LE(0);
        if (frameLen < 128 || frameLen > 12 * 1024 * 1024) {
          // Desync guard
          stash = Buffer.alloc(0);
          break;
        }
        if (stash.length < 4 + frameLen) break;
        const frame = Buffer.from(stash.subarray(4, 4 + frameLen));
        stash = stash.subarray(4 + frameLen);
        latestFrame = frame;
        latestFrameAt = Date.now();
        for (const client of clients) pushFrameToClient(client, frame);
      }
    });

    proc.on('exit', () => {
      if (helperProc === proc) helperProc = null;
    });
    proc.on('error', () => {
      if (helperProc === proc) helperProc = null;
    });
    return true;
  }

  function stopHelper() {
    const proc = helperProc;
    helperProc = null;
    if (proc && !proc.killed) {
      try { proc.stdin?.end(); } catch {}
      setTimeout(() => {
        try { if (!proc.killed) proc.kill(); } catch {}
      }, 250).unref?.();
    }
  }

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdleStop() {
    clearIdleTimer();
    if (clients.size > 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (clients.size === 0 && currentFile) {
        log('no active live MJPEG viewers; stopping WE stage to save GPU');
        stop();
      }
    }, IDLE_STOP_MS);
    idleTimer.unref?.();
  }

  function ensureLive({ weExe, projectJsonPath }) {
    if (!isSupported() || !weExe || !existsSync(weExe) || !projectJsonPath || !existsSync(projectJsonPath)) {
      return false;
    }
    clearIdleTimer();
    const needOpen = currentFile !== projectJsonPath || !helperProc || helperProc.killed;
    currentExe = weExe;
    if (needOpen) {
      currentFile = projectJsonPath;
      latestFrame = null;
      log(`launching WE live stage -> ${projectJsonPath}`);
      runWeControl(weExe, [
        '-control', 'openWallpaper',
        '-file', projectJsonPath,
        '-playInWindow', STAGE_TITLE,
        '-borderless',
        '-width', String(CAPTURE_W),
        '-height', String(CAPTURE_H),
        '-x', '-32000',
        '-y', '-32000',
      ]);
      // Try muting stage-local volume property cleanly (does not affect desktop wallpaper).
      setTimeout(() => {
        if (currentFile === projectJsonPath) {
          runWeControl(weExe, [
            '-control', 'applyProperties',
            '-location', STAGE_TITLE,
            '-properties', '{"volume":0}',
          ]);
        }
      }, 900).unref?.();
      startHelper();
    }
    return true;
  }

  function attachMjpegClient(req, res, { weExe, projectJsonPath }) {
    if (!ensureLive({ weExe, projectJsonPath })) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'we_live_unavailable' }));
      return;
    }
    clearIdleTimer();
    res.writeHead(200, {
      'Content-Type': 'multipart/x-mixed-replace; boundary=hjwframe',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Pragma': 'no-cache',
      'Connection': 'keep-alive',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    });
    clients.add(res);
    if (latestFrame && Date.now() - latestFrameAt < 5000) {
      pushFrameToClient(res, latestFrame);
    }
    const detach = () => {
      clients.delete(res);
      if (clients.size === 0) scheduleIdleStop();
    };
    req.on('close', detach);
    res.on('close', detach);
    res.on('error', detach);
  }

  function stop() {
    clearIdleTimer();
    const exeToClose = currentExe;
    currentFile = '';
    latestFrame = null;
    for (const c of [...clients]) {
      try { c.end(); } catch {}
    }
    clients.clear();
    stopHelper();
    if (exeToClose) closeStageWindow(exeToClose);
  }

  function status() {
    return {
      supported: isSupported(),
      active: Boolean(currentFile && helperProc),
      clients: clients.size,
      file: currentFile,
    };
  }

  return {
    isSupported,
    ensureLive,
    attachMjpegClient,
    stop,
    status,
  };
}
