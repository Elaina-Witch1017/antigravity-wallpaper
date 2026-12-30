// Sidecar Web UI for Antigravity 壁纸工坊 (Antigravity Auxiliary Pane).
// Zero external dependencies; supports local uploads + Wallpaper Engine library (video & scene).

export function renderPanelHtml({ token = '' } = {}) {
  const bootJson = JSON.stringify({ token }).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Antigravity 壁纸工坊</title>
<script id="hjw-boot" type="application/json">${bootJson}</script>
<script src="/preload.js"></script>
<style>
  :root {
    --hjw-bg: var(--background, #0f1017);
    --hjw-surface: rgba(255, 255, 255, 0.045);
    --hjw-surface-hover: rgba(255, 255, 255, 0.085);
    --hjw-border: rgba(255, 255, 255, 0.12);
    --hjw-text: var(--foreground, #eceef7);
    --hjw-muted: var(--muted-foreground, #9aa3bd);
    --hjw-accent: #8b5cf6;
    --hjw-accent-2: #38bdf8;
    --hjw-danger: #f43f5e;
    --hjw-ok: #34d399;
    --hjw-warn: #fbbf24;
    --hjw-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  }
  @media (prefers-color-scheme: light) {
    :root {
      --hjw-bg: var(--background, #f6f7fb);
      --hjw-surface: rgba(255, 255, 255, 0.88);
      --hjw-surface-hover: #ffffff;
      --hjw-border: rgba(15, 23, 42, 0.12);
      --hjw-text: var(--foreground, #181a24);
      --hjw-muted: var(--muted-foreground, #5b6680);
      --hjw-accent: #7c3aed;
      --hjw-accent-2: #0284c7;
      --hjw-danger: #e11d48;
      --hjw-ok: #059669;
      --hjw-warn: #d97706;
      --hjw-shadow: 0 6px 18px rgba(15, 23, 42, 0.08);
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--hjw-bg) !important;
    color: var(--hjw-text) !important;
    font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .wrap {
    max-width: 720px;
    margin: 0 auto;
    padding: 14px 14px 28px;
    display: flex;
    flex-direction: column;
    gap: 13px;
  }

  /* Header */
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .title-group {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }
  .logo-badge {
    width: 30px;
    height: 30px;
    border-radius: 9px;
    background: linear-gradient(135deg, rgba(56,189,248,0.22), rgba(139,92,246,0.28), rgba(244,114,182,0.22));
    border: 1px solid rgba(167,139,250,0.42);
    display: grid;
    place-items: center;
    font-size: 16px;
    flex-shrink: 0;
  }
  .title-text h1 {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.2px;
  }
  .status-line {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--hjw-muted);
    margin-top: 2px;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--hjw-muted);
    flex-shrink: 0;
  }
  .dot.ok { background: var(--hjw-ok); box-shadow: 0 0 8px rgba(52, 211, 153, 0.7); }
  .dot.warn { background: var(--hjw-warn); }
  .runtime-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
    flex-wrap: wrap;
  }
  .runtime-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 10.5px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(56, 189, 248, 0.14);
    border: 1px solid rgba(56, 189, 248, 0.36);
    color: var(--hjw-accent-2);
    letter-spacing: 0.1px;
  }
  .runtime-pill.live {
    background: rgba(139, 92, 246, 0.18);
    border-color: rgba(167, 139, 250, 0.45);
    color: #c4b5fd;
  }
  .runtime-pill.warn {
    background: rgba(251, 191, 36, 0.14);
    border-color: rgba(251, 191, 36, 0.42);
    color: var(--hjw-warn);
  }
  .runtime-pill.paused {
    background: rgba(148, 163, 184, 0.16);
    border-color: rgba(148, 163, 184, 0.36);
    color: var(--hjw-muted);
  }
  @media (prefers-color-scheme: light) {
    .runtime-pill.live { color: #6d28d9; background: rgba(124, 58, 237, 0.10); }
  }
  .pill-gif {
    position: absolute;
    right: 6px;
    bottom: 6px;
    font-size: 9.5px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 5px;
    background: rgba(15, 16, 26, 0.78);
    border: 1px solid rgba(255, 255, 255, 0.2);
    color: #cbd5e1;
    pointer-events: none;
  }
  .cache-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--hjw-border);
    font-size: 12px;
  }
  .cache-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .cache-val {
    font-size: 11px;
    color: var(--hjw-muted);
    font-variant-numeric: tabular-nums;
  }

  /* Buttons */
  button {
    font: inherit;
    color: inherit;
    cursor: pointer;
    border-radius: 9px;
    border: 1px solid var(--hjw-border);
    background: var(--hjw-surface);
    padding: 6px 11px;
    transition: background 0.15s, border-color 0.15s, transform 0.12s, opacity 0.15s;
  }
  button:hover:not(:disabled) { background: var(--hjw-surface-hover); border-color: rgba(167,139,250,0.45); }
  button:active:not(:disabled) { transform: scale(0.98); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-restore {
    font-size: 12px;
    font-weight: 600;
    padding: 6px 12px;
    background: rgba(244, 63, 94, 0.14);
    border-color: rgba(244, 63, 94, 0.42);
    color: #fda4af;
    white-space: nowrap;
  }
  @media (prefers-color-scheme: light) {
    .btn-restore { color: #be123c; background: rgba(225, 29, 72, 0.09); }
  }
  .btn-restore:hover:not(:disabled) {
    background: rgba(244, 63, 94, 0.24);
    border-color: rgba(244, 63, 94, 0.65);
  }
  .btn-restore.is-default {
    background: var(--hjw-surface);
    border-color: var(--hjw-border);
    color: var(--hjw-muted);
  }
  .btn-primary {
    background: linear-gradient(135deg, #6366f1, #8b5cf6);
    border-color: rgba(167,139,250,0.6);
    color: #ffffff;
    font-weight: 600;
  }
  .btn-primary:hover:not(:disabled) {
    filter: brightness(1.08);
    background: linear-gradient(135deg, #6366f1, #8b5cf6);
  }
  .btn-sm {
    font-size: 11.5px;
    padding: 5px 9px;
    border-radius: 8px;
  }

  /* Warning Banner */
  .banner {
    display: none;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgba(251, 191, 36, 0.10);
    border: 1px solid rgba(251, 191, 36, 0.35);
    font-size: 12px;
    color: var(--hjw-text);
  }
  .banner.show { display: block; }
  .banner code {
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    background: rgba(0, 0, 0, 0.24);
    padding: 1px 5px;
    border-radius: 5px;
    font-size: 11px;
  }

  /* Card */
  .card {
    background: var(--hjw-surface);
    border: 1px solid var(--hjw-border);
    border-radius: 13px;
    padding: 12px;
    box-shadow: var(--hjw-shadow);
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
    gap: 8px;
    flex-wrap: wrap;
  }
  .section-title {
    font-size: 12.5px;
    font-weight: 700;
    color: var(--hjw-text);
    letter-spacing: 0.2px;
  }
  .section-sub {
    font-size: 11.5px;
    color: var(--hjw-muted);
  }

  /* Tabs */
  .tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    padding: 4px;
    border-radius: 11px;
    background: rgba(0, 0, 0, 0.22);
    border: 1px solid var(--hjw-border);
    margin-bottom: 11px;
  }
  @media (prefers-color-scheme: light) {
    .tabs { background: rgba(15, 23, 42, 0.05); }
  }
  .tab-btn {
    border: 1px solid transparent;
    background: transparent;
    padding: 7px 10px;
    border-radius: 8px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--hjw-muted);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }
  .tab-btn:hover { color: var(--hjw-text); background: var(--hjw-surface); }
  .tab-btn.active {
    background: linear-gradient(135deg, rgba(99, 102, 241, 0.28), rgba(56, 189, 248, 0.22));
    border-color: rgba(139, 92, 246, 0.55);
    color: var(--hjw-text);
  }
  .tab-badge {
    font-size: 10.5px;
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.10);
    color: var(--hjw-accent-2);
    font-variant-numeric: tabular-nums;
  }
  .tab-panel { display: none; }
  .tab-panel.active { display: block; }

  /* WE Toolbar */
  .we-toolbar {
    display: flex;
    flex-direction: column;
    gap: 9px;
    margin-bottom: 11px;
  }
  .we-actions {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .we-actions .btn-primary { flex: 1; min-width: 140px; }
  .toggle-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--hjw-text);
    padding: 5px 9px;
    border-radius: 8px;
    border: 1px solid var(--hjw-border);
    background: var(--hjw-surface);
    cursor: pointer;
    user-select: none;
  }
  .toggle-pill input { accent-color: var(--hjw-accent); cursor: pointer; margin: 0; }
  .we-filters {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .we-search {
    flex: 1;
    min-width: 130px;
    padding: 5px 9px;
    border-radius: 8px;
    border: 1px solid var(--hjw-border);
    background: var(--hjw-bg);
    color: var(--hjw-text);
    font: inherit;
    font-size: 12px;
    outline: none;
  }
  .we-search:focus { border-color: var(--hjw-accent); }
  .chip {
    font-size: 11px;
    padding: 4px 8px;
    border-radius: 999px;
    border: 1px solid var(--hjw-border);
    background: transparent;
    color: var(--hjw-muted);
  }
  .chip.active {
    background: rgba(139, 92, 246, 0.22);
    border-color: rgba(167, 139, 250, 0.6);
    color: var(--hjw-text);
    font-weight: 600;
  }
  .we-path-box {
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--hjw-border);
    font-size: 11.5px;
    color: var(--hjw-muted);
  }
  .we-path-box summary { cursor: pointer; user-select: none; }
  .we-path-row {
    display: flex;
    gap: 6px;
    margin-top: 7px;
  }
  .we-path-row input {
    flex: 1;
    padding: 5px 8px;
    border-radius: 8px;
    border: 1px solid var(--hjw-border);
    background: var(--hjw-bg);
    color: var(--hjw-text);
    font: inherit;
    font-size: 11.5px;
  }
  .empty-state {
    text-align: center;
    padding: 20px 12px;
    border-radius: 10px;
    border: 1px dashed var(--hjw-border);
    color: var(--hjw-muted);
    font-size: 12px;
    line-height: 1.7;
  }

  /* Upload Dropzone */
  .dropzone {
    display: block;
    width: 100%;
    position: relative;
    border: 1.5px dashed rgba(139, 92, 246, 0.55);
    border-radius: 11px;
    padding: 14px 12px;
    text-align: center;
    background: linear-gradient(145deg, rgba(99, 102, 241, 0.10), rgba(56, 189, 248, 0.06));
    cursor: pointer;
    transition: border-color 0.16s, background 0.16s, transform 0.12s;
    margin-bottom: 11px;
  }
  .dropzone:hover, .dropzone.dragover {
    border-color: var(--hjw-accent-2);
    background: linear-gradient(145deg, rgba(139, 92, 246, 0.18), rgba(56, 189, 248, 0.12));
  }
  .dropzone.dragover { transform: scale(1.01); }
  .dropzone input[type="file"] { display: none; }
  .dz-icon { font-size: 20px; margin-bottom: 2px; }
  .dz-main { font-weight: 600; font-size: 12.5px; color: var(--hjw-text); }
  .dz-hint { font-size: 11px; color: var(--hjw-muted); margin-top: 3px; }

  /* Gallery Grid */
  .gallery {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
    gap: 9px;
  }
  .tile {
    position: relative;
    border-radius: 10px;
    overflow: hidden;
    border: 1.5px solid var(--hjw-border);
    background: rgba(0, 0, 0, 0.24);
    cursor: pointer;
    transition: border-color 0.15s, transform 0.14s, box-shadow 0.15s;
    display: flex;
    flex-direction: column;
  }
  .tile:hover { border-color: rgba(167,139,250,0.55); transform: translateY(-1px); }
  .tile.active {
    border-color: var(--hjw-accent-2);
    box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.28);
  }
  .thumb {
    position: relative;
    aspect-ratio: 16 / 10;
    width: 100%;
    background: #0b0c14;
    overflow: hidden;
    display: grid;
    place-items: center;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .thumb-default {
    background:
      linear-gradient(135deg, rgba(255,255,255,0.03) 25%, transparent 25%) -8px 0 / 16px 16px,
      linear-gradient(225deg, rgba(255,255,255,0.03) 25%, transparent 25%) -8px 0 / 16px 16px,
      linear-gradient(45deg, rgba(255,255,255,0.03) 25%, transparent 25%) 0 0 / 16px 16px,
      #10121c;
    color: var(--hjw-muted);
    font-size: 11.5px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }
  .thumb-default span.sym { font-size: 20px; opacity: 0.85; }
  .tile-meta {
    padding: 6px 7px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 5px;
    background: rgba(10, 11, 18, 0.72);
  }
  @media (prefers-color-scheme: light) {
    .tile-meta { background: rgba(255, 255, 255, 0.92); }
  }
  .tile-name {
    font-size: 11.5px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1;
  }
  .pill-active {
    position: absolute;
    left: 6px;
    top: 6px;
    font-size: 10px;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 999px;
    background: rgba(14, 165, 233, 0.92);
    color: #fff;
    letter-spacing: 0.2px;
  }
  .pill-desktop {
    position: absolute;
    right: 6px;
    top: 6px;
    font-size: 10px;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 999px;
    background: rgba(16, 185, 129, 0.88);
    color: #fff;
  }
  .pill-kind {
    position: absolute;
    left: 6px;
    bottom: 6px;
    font-size: 10px;
    font-weight: 600;
    padding: 1.5px 6px;
    border-radius: 6px;
    background: rgba(15, 16, 26, 0.82);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #e2e8f0;
    backdrop-filter: blur(4px);
  }
  .pill-kind.video {
    background: rgba(124, 58, 237, 0.86);
    border-color: rgba(196, 181, 253, 0.45);
    color: #fff;
  }
  .btn-del {
    position: absolute;
    right: 5px;
    top: 5px;
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 50%;
    background: rgba(15, 16, 23, 0.78);
    border: 1px solid rgba(255,255,255,0.2);
    color: #f8fafc;
    font-size: 12px;
    line-height: 1;
    display: grid;
    place-items: center;
    opacity: 0;
    transition: opacity 0.14s, background 0.14s;
  }
  .tile:hover .btn-del, .btn-del:focus-visible { opacity: 1; }
  .btn-del:hover { background: var(--hjw-danger); border-color: var(--hjw-danger); }

  /* Controls */
  .controls { display: flex; flex-direction: column; gap: 11px; }
  .controls.disabled { opacity: 0.5; pointer-events: none; }
  .ctrl-row { display: flex; flex-direction: column; gap: 4px; }
  .ctrl-label {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--hjw-text);
  }
  .ctrl-val { color: var(--hjw-accent-2); font-variant-numeric: tabular-nums; font-weight: 600; }
  input[type="range"] {
    width: 100%;
    accent-color: var(--hjw-accent);
    cursor: pointer;
    margin: 0;
  }
  .grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .video-bar {
    display: none;
    padding: 9px 10px;
    border-radius: 10px;
    background: rgba(139, 92, 246, 0.10);
    border: 1px solid rgba(139, 92, 246, 0.30);
    gap: 9px;
    flex-direction: column;
  }
  .video-bar.show { display: flex; }
  .video-bar-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .scene-bar {
    display: none;
    padding: 9px 10px;
    border-radius: 10px;
    background: rgba(56, 189, 248, 0.08);
    border: 1px solid rgba(56, 189, 248, 0.28);
    gap: 6px;
    flex-direction: column;
  }
  .scene-bar.show { display: flex; }
  select {
    width: 100%;
    padding: 6px 9px;
    border-radius: 8px;
    border: 1px solid var(--hjw-border);
    background: var(--hjw-bg);
    color: var(--hjw-text);
    font: inherit;
    outline: none;
  }
  select:focus { border-color: var(--hjw-accent); }
  .footer-actions {
    display: flex;
    gap: 8px;
    margin-top: 6px;
  }
  .footer-actions button { flex: 1; font-size: 12px; padding: 7px 10px; }

  /* Toast */
  #toast {
    position: fixed;
    left: 50%;
    bottom: 14px;
    transform: translate(-50%, 16px);
    opacity: 0;
    pointer-events: none;
    padding: 7px 14px;
    border-radius: 999px;
    background: rgba(18, 20, 34, 0.94);
    border: 1px solid rgba(139, 92, 246, 0.5);
    color: #f8fafc;
    font-size: 12px;
    font-weight: 500;
    box-shadow: 0 8px 24px rgba(0,0,0,0.35);
    transition: opacity 0.2s, transform 0.2s;
    z-index: 99;
    max-width: calc(100vw - 24px);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  #toast.show { opacity: 1; transform: translate(-50%, 0); }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div class="title-group">
      <div class="logo-badge">✦</div>
      <div class="title-text">
        <h1>Antigravity 壁纸工坊</h1>
        <div class="status-line">
          <span id="statusDot" class="dot"></span>
          <span id="statusText">正在连接主窗口…</span>
        </div>
        <div id="runtimeRow" class="runtime-row" style="display:none;">
          <span id="runtimeBadge" class="runtime-pill"></span>
        </div>
      </div>
    </div>
    <button id="btnRestoreTop" class="btn-restore" type="button" title="移除壁纸叠加层，立即恢复 Antigravity 原始界面">恢复默认界面</button>
  </div>

  <div id="portBanner" class="banner">
    <strong>未检测到主窗口 DevTools 端口</strong>：当前仍可管理壁纸，但实时覆盖到主窗口需要以 <code>--remote-debugging-port</code> 参数启动 Antigravity。
  </div>

  <div class="card">
    <div class="tabs" role="tablist">
      <button id="tabWe" class="tab-btn active" type="button" role="tab">
        <span>Wallpaper Engine</span>
        <span id="weBadge" class="tab-badge">0</span>
      </button>
      <button id="tabLocal" class="tab-btn" type="button" role="tab">
        <span>本地画廊</span>
        <span id="localBadge" class="tab-badge">0</span>
      </button>
    </div>

    <!-- Panel 1: Wallpaper Engine -->
    <div id="panelWe" class="tab-panel active">
      <div class="we-toolbar">
        <div class="we-actions">
          <button id="btnWeSyncDesktop" class="btn-primary btn-sm" type="button" title="直接同步 Wallpaper Engine 当前桌面正在使用的壁纸">同步桌面当前壁纸</button>
          <button id="btnWeRefresh" class="btn-sm" type="button">刷新列表</button>
          <label class="toggle-pill" title="开启后，你在 Wallpaper Engine 切换桌面壁纸时，Antigravity 会自动跟随切换">
            <input id="chkWeFollow" type="checkbox" />
            <span>跟随桌面切换</span>
          </label>
        </div>
        <div class="we-filters">
          <input id="weSearch" class="we-search" type="search" placeholder="搜索 Wallpaper Engine 壁纸名…" />
          <button class="chip active" data-we-filter="user" type="button">我的订阅</button>
          <button class="chip" data-we-filter="video" type="button">动态视频</button>
          <button class="chip" data-we-filter="scene" type="button">Scene 场景</button>
          <button class="chip" data-we-filter="def" type="button">官方内置</button>
        </div>
      </div>

      <div id="weGallery" class="gallery"></div>
      <div id="weEmpty" class="empty-state" style="display:none;"></div>

      <details class="we-path-box">
        <summary>路径检测与手动指定目录 <span id="weDetectedPath"></span></summary>
        <div class="we-path-row">
          <input id="inpWeCustomDir" type="text" placeholder="可选：输入 Steam / wallpaper_engine / 431960 路径" />
          <button id="btnWeSaveDir" class="btn-sm" type="button">保存并扫描</button>
        </div>
      </details>
    </div>

    <!-- Panel 2: Local Gallery & Upload -->
    <div id="panelLocal" class="tab-panel">
      <label id="dropzone" class="dropzone">
        <input id="fileInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
        <div class="dz-icon">🖼️</div>
        <div class="dz-main">点击选择本地图片，或直接拖到这里 / Ctrl+V 粘贴</div>
        <div class="dz-hint">支持 PNG / JPG / WebP / GIF · 单张最大 15 MB · 自动应用并保存</div>
      </label>
      <div id="gallery" class="gallery"></div>
    </div>
  </div>

  <div class="card">
    <div class="section-head">
      <span class="section-title">画面实时微调</span>
      <span id="tuningHint" class="section-sub">实时同步至主界面</span>
    </div>
    <div id="controls" class="controls">
      <div id="liveBar" class="scene-bar">
        <div class="ctrl-label"><span>✦ 动态星穹特效（60FPS 实时渲染）</span><span class="section-sub">飘发流光、星轨彗星与视差微动</span></div>
        <select id="selLiveEffect">
          <option value="off">关闭（静态高清原图）</option>
          <option value="astral">星穹流光 · 柔和动态（推荐）</option>
          <option value="astral-vivid">星穹流光 · 绚丽动态（强虹彩与流星）</option>
        </select>
      </div>

      <div id="videoBar" class="video-bar">
        <div class="video-bar-row">
          <span class="section-title">动态播放控制</span>
          <button id="btnVideoPause" class="btn-sm" type="button">暂停动态</button>
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>播放 / 动画速度</span><span id="valVideoRate" class="ctrl-val">1.00x</span></div>
          <input id="rngVideoRate" type="range" min="25" max="200" step="5" value="100" />
        </div>
      </div>

      <div id="sceneBar" class="scene-bar">
        <div class="ctrl-label"><span>Scene / Web 壁纸渲染模式</span><span class="section-sub">实时引擎支持全部原版动态效果</span></div>
        <select id="selWeSceneMode">
          <option value="auto">Wallpaper Engine 实时引擎（完整原版动态 · 推荐）</option>
          <option value="static">静态原画（零 GPU 省电）</option>
          <option value="preview">轻量预览动图（preview.gif）</option>
        </select>
      </div>

      <div class="ctrl-row">
        <div class="ctrl-label"><span>主内容区透明度</span><span id="valInner" class="ctrl-val">36%</span></div>
        <input id="rngInner" type="range" min="0" max="100" value="36" />
      </div>
      <div class="ctrl-row">
        <div class="ctrl-label"><span>侧边栏 / 外框透明度</span><span id="valOuter" class="ctrl-val">50%</span></div>
        <input id="rngOuter" type="range" min="0" max="100" value="50" />
      </div>
      <div class="grid-2">
        <div class="ctrl-row">
          <div class="ctrl-label"><span>画面亮度</span><span id="valBrightness" class="ctrl-val">100%</span></div>
          <input id="rngBrightness" type="range" min="30" max="180" value="100" />
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>色彩饱和度</span><span id="valSaturation" class="ctrl-val">100%</span></div>
          <input id="rngSaturation" type="range" min="0" max="200" value="100" />
        </div>
      </div>
      <div class="grid-2">
        <div class="ctrl-row">
          <div class="ctrl-label"><span>画面对比度</span><span id="valContrast" class="ctrl-val">100%</span></div>
          <input id="rngContrast" type="range" min="50" max="160" value="100" />
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>边缘柔光暗角</span><span id="valVignette" class="ctrl-val">0%</span></div>
          <input id="rngVignette" type="range" min="0" max="100" value="0" />
        </div>
      </div>
      <div class="grid-2">
        <div class="ctrl-row">
          <div class="ctrl-label"><span>背景模糊</span><span id="valBlur" class="ctrl-val">0 px</span></div>
          <input id="rngBlur" type="range" min="0" max="24" value="0" />
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>画面缩放</span><span id="valZoom" class="ctrl-val">100%</span></div>
          <input id="rngZoom" type="range" min="30" max="250" value="100" />
        </div>
      </div>
      <div class="grid-2">
        <div class="ctrl-row">
          <div class="ctrl-label"><span>水平焦点 X</span><span id="valFocusX" class="ctrl-val">50%</span></div>
          <input id="rngFocusX" type="range" min="0" max="100" value="50" />
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>垂直焦点 Y</span><span id="valFocusY" class="ctrl-val">50%</span></div>
          <input id="rngFocusY" type="range" min="0" max="100" value="50" />
        </div>
      </div>
      <div class="grid-2">
        <div class="ctrl-row">
          <div class="ctrl-label"><span>画面适应</span></div>
          <select id="selFitMode">
            <option value="auto">智能适配（方图自动完整显示）</option>
            <option value="cover">铺满裁剪（Cover）</option>
            <option value="contain">完整居中（Contain）</option>
          </select>
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>混合模式</span></div>
          <select id="selBlend">
            <option value="auto">自动适配主题（推荐）</option>
            <option value="screen">滤色 Screen（暗色清晰）</option>
            <option value="multiply">正片叠底 Multiply（浅色）</option>
            <option value="soft-light">柔光 Soft-Light</option>
            <option value="normal">正常 Normal</option>
          </select>
        </div>
      </div>
    </div>
    <div class="footer-actions">
      <button id="btnResetTuning" type="button" title="仅重置当前壁纸的独立微调参数">重置当前参数</button>
      <button id="btnApplyAll" type="button" title="把当前壁纸的透明度、色彩与暗角参数复制到全部壁纸">应用到全部壁纸</button>
    </div>
    <div class="footer-actions">
      <button id="btnRestoreBottom" class="btn-restore" type="button">一键恢复默认界面</button>
    </div>
  </div>

  <div class="card">
    <div class="section-head">
      <span class="section-title">性能、省电与缓存</span>
      <span class="section-sub">高刷屏与后台游戏场景友好</span>
    </div>
    <div class="controls">
      <div class="grid-2">
        <div class="ctrl-row">
          <div class="ctrl-label"><span>动画帧率上限</span></div>
          <select id="selFpsLimit">
            <option value="60">60 FPS（推荐省电）</option>
            <option value="30">30 FPS（极致省电）</option>
            <option value="0">不限制（跟随刷新率）</option>
          </select>
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>后台失焦休眠</span></div>
          <label class="toggle-pill" style="height:32px;justify-content:center;" title="切换到其他应用或全屏游戏时，自动暂停 WebGL / 视频与 WE 实时引擎">
            <input id="chkPauseOnBlur" type="checkbox" checked />
            <span>失焦自动暂停</span>
          </label>
        </div>
      </div>
      <div class="cache-row">
        <div class="cache-meta">
          <span style="font-weight:600;">WE 场景解包缓存</span>
          <span id="cacheInfo" class="cache-val">当前缓存 0 KB / 200 MB（LRU 自动淘汰）</span>
        </div>
        <button id="btnClearCache" class="btn-sm" type="button">清理缓存</button>
      </div>
    </div>
  </div>
</div>

<div id="toast" role="status" aria-live="polite"></div>
<script src="/app.js"></script>
</body>
</html>`;
}
