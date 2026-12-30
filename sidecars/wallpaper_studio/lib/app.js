// Frontend controller for Antigravity 壁纸工坊 (served as external /app.js).
(() => {
  function readBootToken() {
    try {
      const bootEl = document.getElementById('hjw-boot');
      if (bootEl && bootEl.textContent) {
        const parsed = JSON.parse(bootEl.textContent);
        if (parsed && typeof parsed.token === 'string' && parsed.token) return parsed.token;
      }
    } catch {}
    const injected = typeof window.__ANTIGRAVITY_SIDECAR_CONFIG__ === 'object' && window.__ANTIGRAVITY_SIDECAR_CONFIG__ !== null
      ? window.__ANTIGRAVITY_SIDECAR_CONFIG__
      : null;
    if (injected && typeof injected.token === 'string' && injected.token) return injected.token;
    const rawSearch = typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === 'string' && window.__ANTIGRAVITY_SIDECAR_SEARCH__
      ? window.__ANTIGRAVITY_SIDECAR_SEARCH__
      : (window.location.search || '');
    const search = rawSearch && !rawSearch.startsWith('?') ? '?' + rawSearch : rawSearch;
    return new URLSearchParams(search).get('token') || '';
  }

  const token = readBootToken();
  const withToken = (path, extra = '') => {
    const q = [];
    if (token) q.push('token=' + encodeURIComponent(token));
    if (extra) q.push(extra);
    return path + (q.length ? '?' + q.join('&') : '');
  };
  const apiHeaders = () => {
    const h = { 'Content-Type': 'application/json' };
    if (token) h['X-Sidecar-Token'] = token;
    return h;
  };
  const fetcher = (url, opts) => (window.sidecar && typeof window.sidecar.fetch === 'function'
    ? window.sidecar.fetch(url, opts)
    : fetch(url, opts));

  async function api(path, body = null) {
    const usePost = body !== null;
    const res = await fetcher(withToken(path), {
      method: usePost ? 'POST' : 'GET',
      headers: apiHeaders(),
      ...(usePost ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      throw new Error(data.message || data.error || ('请求失败 ' + res.status));
    }
    return data;
  }

  const $ = id => document.getElementById(id);
  const statusDot = $('statusDot');
  const statusText = $('statusText');
  const runtimeRow = $('runtimeRow');
  const runtimeBadge = $('runtimeBadge');
  const portBanner = $('portBanner');
  const dropzone = $('dropzone');
  const fileInput = $('fileInput');
  const gallery = $('gallery');
  const weGallery = $('weGallery');
  const weEmpty = $('weEmpty');
  const weBadge = $('weBadge');
  const localBadge = $('localBadge');
  const tabWe = $('tabWe');
  const tabLocal = $('tabLocal');
  const panelWe = $('panelWe');
  const panelLocal = $('panelLocal');
  const btnWeSyncDesktop = $('btnWeSyncDesktop');
  const btnWeRefresh = $('btnWeRefresh');
  const chkWeFollow = $('chkWeFollow');
  const weSearch = $('weSearch');
  const weDetectedPath = $('weDetectedPath');
  const inpWeCustomDir = $('inpWeCustomDir');
  const btnWeSaveDir = $('btnWeSaveDir');

  const controls = $('controls');
  const tuningHint = $('tuningHint');
  const liveBar = $('liveBar');
  const selLiveEffect = $('selLiveEffect');
  const videoBar = $('videoBar');
  const btnVideoPause = $('btnVideoPause');
  const rngVideoRate = $('rngVideoRate');
  const valVideoRate = $('valVideoRate');
  const sceneBar = $('sceneBar');
  const selWeSceneMode = $('selWeSceneMode');
  const btnRestoreTop = $('btnRestoreTop');
  const btnRestoreBottom = $('btnRestoreBottom');
  const btnResetTuning = $('btnResetTuning');
  const btnApplyAll = $('btnApplyAll');
  const selFpsLimit = $('selFpsLimit');
  const chkPauseOnBlur = $('chkPauseOnBlur');
  const cacheInfo = $('cacheInfo');
  const btnClearCache = $('btnClearCache');
  const toastEl = $('toast');

  const rngInner = $('rngInner'), valInner = $('valInner');
  const rngOuter = $('rngOuter'), valOuter = $('valOuter');
  const rngBrightness = $('rngBrightness'), valBrightness = $('valBrightness');
  const rngSaturation = $('rngSaturation'), valSaturation = $('valSaturation');
  const rngContrast = $('rngContrast'), valContrast = $('valContrast');
  const rngVignette = $('rngVignette'), valVignette = $('valVignette');
  const rngBlur = $('rngBlur'), valBlur = $('valBlur');
  const rngZoom = $('rngZoom'), valZoom = $('valZoom');
  const rngFocusX = $('rngFocusX'), valFocusX = $('valFocusX');
  const rngFocusY = $('rngFocusY'), valFocusY = $('valFocusY');
  const selFitMode = $('selFitMode');
  const selBlend = $('selBlend');

  let state = {
    settings: {},
    items: [],
    we: { found: false, workshopDir: '', items: [], activeDesktopId: '' },
    weLive: { supported: false, active: false, clients: 0 },
    cache: { files: 0, bytes: 0, maxBytes: 200 * 1024 * 1024 },
    bridge: { state: 'waiting', windows: 0, runtime: null },
  };
  let activeTab = 'we';
  let tabInitialized = false;
  let weFilter = 'user';
  let lastWeRenderSig = '';
  let lastLocalRenderSig = '';
  const gifPosterCache = new Map();
  let toastTimer = 0;
  let patchTimer = 0;

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function mediaKindLabel(item) {
    switch (item.mediaKind) {
      case 'video': return '▶ 动态视频';
      case 'pkg-video': return '▶ 场景视频';
      case 'we-live': return '▶ 实时引擎';
      case 'pkg-image': return '✦ 场景原画';
      case 'pkg-decoded': return '✦ 场景解包';
      case 'preview-gif': return '◈ 动态预览';
      case 'web': return '▶ 网页实时';
      default: return '✦ 图片';
    }
  }

  function setTab(next) {
    activeTab = next === 'local' ? 'local' : 'we';
    tabWe.classList.toggle('active', activeTab === 'we');
    tabLocal.classList.toggle('active', activeTab === 'local');
    panelWe.classList.toggle('active', activeTab === 'we');
    panelLocal.classList.toggle('active', activeTab === 'local');
  }

  function loadImgWithFallback(img, url) {
    img.src = url;
    img.onerror = () => {
      if (img.dataset.retried) return;
      img.dataset.retried = '1';
      fetcher(url, { method: 'GET' })
        .then(r => (r.ok ? r.blob() : null))
        .then(b => { if (b) img.src = URL.createObjectURL(b); })
        .catch(() => {});
    };
  }

  function findActiveWeItem() {
    const s = state.settings || {};
    if (!s.enabled || !s.activeId || !s.activeId.startsWith('we:')) return null;
    const list = state.we?.items || [];
    return list.find(it => it.id === s.activeId) || null;
  }

  function captureGifPoster(itemId, url, targetImg, isHoveringFn) {
    if (gifPosterCache.has(itemId)) {
      if (!isHoveringFn()) targetImg.src = gifPosterCache.get(itemId);
      return;
    }
    const tmp = new Image();
    tmp.crossOrigin = 'anonymous';
    tmp.decoding = 'async';
    tmp.onload = () => {
      try {
        const w = Math.min(280, tmp.naturalWidth || 280);
        const h = Math.max(1, Math.round((w / Math.max(1, tmp.naturalWidth || 280)) * (tmp.naturalHeight || 175)));
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const ctx = cv.getContext('2d', { alpha: false });
        if (ctx) {
          ctx.drawImage(tmp, 0, 0, w, h);
          const poster = cv.toDataURL('image/jpeg', 0.82);
          gifPosterCache.set(itemId, poster);
          if (!isHoveringFn()) targetImg.src = poster;
        }
      } catch {
        if (!isHoveringFn()) targetImg.src = url;
      } finally {
        tmp.onload = null;
        tmp.onerror = null;
        tmp.src = '';
      }
    };
    tmp.onerror = () => {
      fetcher(url, { method: 'GET' })
        .then(r => (r.ok ? r.blob() : null))
        .then(b => {
          if (!b) return;
          const objUrl = URL.createObjectURL(b);
          const tmp2 = new Image();
          tmp2.onload = () => {
            try {
              const w = Math.min(280, tmp2.naturalWidth || 280);
              const h = Math.max(1, Math.round((w / Math.max(1, tmp2.naturalWidth || 280)) * (tmp2.naturalHeight || 175)));
              const cv = document.createElement('canvas');
              cv.width = w;
              cv.height = h;
              const ctx = cv.getContext('2d', { alpha: false });
              if (ctx) {
                ctx.drawImage(tmp2, 0, 0, w, h);
                const poster = cv.toDataURL('image/jpeg', 0.82);
                gifPosterCache.set(itemId, poster);
                if (!isHoveringFn()) targetImg.src = poster;
              }
            } catch {}
            URL.revokeObjectURL(objUrl);
          };
          tmp2.onerror = () => URL.revokeObjectURL(objUrl);
          tmp2.src = objUrl;
        })
        .catch(() => {});
    };
    tmp.src = url;
  }

  function renderRuntimeBadge() {
    const s = state.settings || {};
    const rt = state.bridge?.runtime || null;
    const enabled = s.enabled === true && Boolean(s.activeId);
    if (!enabled || state.bridge?.state !== 'connected' || !rt) {
      runtimeRow.style.display = 'none';
      return;
    }

    const resTxt = rt.width > 0 && rt.height > 0 ? (' · ' + rt.width + '×' + rt.height) : '';
    const fpsTxt = rt.fps > 0 ? (' · ' + rt.fps + ' FPS') : '';
    const pauseTag = rt.autoPaused ? '（失焦休眠）' : (rt.paused ? '（已暂停）' : '');
    let text = '';
    let cls = 'runtime-pill';

    switch (rt.mediaStatus) {
      case 'video-playing':
        cls = rt.paused ? 'runtime-pill paused' : 'runtime-pill live';
        text = (rt.paused ? '⏸ 视频已暂停' : '▶ 视频流播 · 单解码器') + resTxt + (rt.paused ? pauseTag : fpsTxt);
        break;
      case 'video-fallback':
        cls = 'runtime-pill warn';
        text = '⚠ 视频编码不兼容，已自动降级为动态预览';
        break;
      case 'video-error':
      case 'image-error':
      case 'live-error':
        cls = 'runtime-pill warn';
        text = '⚠ 当前壁纸媒体加载失败，请检查文件或刷新列表';
        break;
      case 'we-live-streaming':
        cls = rt.paused ? 'runtime-pill paused' : 'runtime-pill live';
        text = (rt.paused ? '⏸ WE 实机引擎暂停中' : '▶ WE 实机引擎渲染中 · 24 FPS') + resTxt + (rt.paused ? pauseTag : '');
        break;
      case 'we-live-paused':
        cls = 'runtime-pill paused';
        text = '⏸ WE 实机引擎已休眠（零 GPU）' + pauseTag;
        break;
      case 'we-live-loading':
        cls = 'runtime-pill';
        text = '⏳ 正在启动 WE 实机引擎…';
        break;
      case 'live-playing':
        cls = rt.paused ? 'runtime-pill paused' : 'runtime-pill live';
        text = (rt.paused ? '⏸ WebGL 星穹已暂停' : '✦ WebGL 星穹运行中') + fpsTxt + (rt.paused ? pauseTag : '');
        break;
      case 'image-fallback':
        cls = 'runtime-pill warn';
        text = '⚠ 原图加载异常，已自动回退预览图' + resTxt;
        break;
      case 'image-ready':
        cls = 'runtime-pill';
        text = '✦ 高清静态画面已同步' + resTxt;
        break;
      default:
        runtimeRow.style.display = 'none';
        return;
    }

    runtimeBadge.className = cls;
    runtimeBadge.textContent = text;
    runtimeRow.style.display = 'flex';
  }

  function renderStatus() {
    const b = state.bridge || {};
    if (b.state === 'connected') {
      statusDot.className = 'dot ok';
      statusText.textContent = '已连接主窗口（' + b.windows + ' 个窗口实时同步）';
      portBanner.classList.remove('show');
    } else if (b.state === 'no_port') {
      statusDot.className = 'dot warn';
      statusText.textContent = '未检测到 DevTools 端口';
      portBanner.classList.add('show');
    } else {
      statusDot.className = 'dot';
      statusText.textContent = b.reason || '正在等待主窗口…';
      portBanner.classList.remove('show');
    }
    renderRuntimeBadge();
  }

  function renderControls() {
    const s = state.settings || {};
    const enabled = s.enabled === true && Boolean(s.activeId);
    const activeWe = findActiveWeItem();
    const isVideoActive = Boolean(activeWe && activeWe.kind === 'video' && !(activeWe.weType === 'scene' && s.weSceneMode === 'preview' && activeWe.hasAnimatedPreview));
    const isWeLiveEngineActive = Boolean(activeWe && activeWe.canLiveEngine && (s.weSceneMode || 'auto') === 'auto');
    const isSceneOrWeb = Boolean(activeWe && (activeWe.canLiveEngine || (activeWe.weType === 'scene' && activeWe.hasAnimatedPreview)));
    const isLiveActive = Boolean(enabled && !isVideoActive && !isWeLiveEngineActive && s.liveEffect && s.liveEffect !== 'off');

    rngInner.value = s.innerOpacity ?? 36;
    valInner.textContent = rngInner.value + '%';
    rngOuter.value = s.outerOpacity ?? 50;
    valOuter.textContent = rngOuter.value + '%';
    rngBrightness.value = s.brightness ?? 100;
    valBrightness.textContent = rngBrightness.value + '%';
    rngSaturation.value = s.saturation ?? 100;
    valSaturation.textContent = rngSaturation.value + '%';
    rngContrast.value = s.contrast ?? 100;
    valContrast.textContent = rngContrast.value + '%';
    rngVignette.value = s.vignette ?? 0;
    valVignette.textContent = rngVignette.value + '%';
    rngBlur.value = s.blur ?? 0;
    valBlur.textContent = rngBlur.value + ' px';
    rngZoom.value = s.zoom ?? 100;
    valZoom.textContent = rngZoom.value + '%';
    rngFocusX.value = s.focusX ?? 50;
    valFocusX.textContent = rngFocusX.value + '%';
    rngFocusY.value = s.focusY ?? 50;
    valFocusY.textContent = rngFocusY.value + '%';
    selFitMode.value = s.fitMode || 'auto';
    selBlend.value = s.blendMode || 'auto';

    liveBar.classList.toggle('show', enabled && !isVideoActive && !isWeLiveEngineActive);
    selLiveEffect.value = s.liveEffect || 'off';

    videoBar.classList.toggle('show', enabled && (isVideoActive || isLiveActive));
    btnVideoPause.textContent = s.videoPaused ? '继续动态' : '暂停动态';
    const rate = s.videoRate ?? 100;
    rngVideoRate.value = rate;
    valVideoRate.textContent = (rate / 100).toFixed(2) + 'x';

    sceneBar.classList.toggle('show', enabled && isSceneOrWeb);
    selWeSceneMode.value = s.weSceneMode || 'auto';

    chkWeFollow.checked = s.weFollowDesktop === true;
    selFpsLimit.value = String(s.fpsLimit ?? 60);
    chkPauseOnBlur.checked = s.pauseOnBlur !== false;
    const c = state.cache || { files: 0, bytes: 0, maxBytes: 200 * 1024 * 1024 };
    const usedText = c.bytes > 0 ? formatBytes(c.bytes) : '0 KB';
    const maxText = Math.round((c.maxBytes || (200 * 1024 * 1024)) / (1024 * 1024)) + ' MB';
    cacheInfo.textContent = '当前缓存 ' + usedText + ' / ' + maxText + '（' + (c.files || 0) + ' 个文件）';
    btnClearCache.disabled = !c.files;
    if (document.activeElement !== inpWeCustomDir) {
      inpWeCustomDir.value = s.weCustomDir || '';
    }

    controls.classList.toggle('disabled', !enabled);
    btnResetTuning.disabled = !enabled;
    btnApplyAll.disabled = !enabled;
    tuningHint.textContent = enabled
      ? (activeWe ? ('独立记忆 · ' + activeWe.title) : '已为当前壁纸单独记忆参数')
      : '当前为默认界面，选择壁纸后即可微调';
    btnRestoreTop.classList.toggle('is-default', !enabled);
    btnRestoreTop.textContent = enabled ? '恢复默认界面' : '已是默认界面';
    btnRestoreBottom.classList.toggle('is-default', !enabled);
    btnRestoreBottom.textContent = enabled ? '一键恢复默认界面' : '当前已是默认界面';
  }

  function renderWeGallery() {
    const we = state.we || { found: false, items: [] };
    const allItems = Array.isArray(we.items) ? we.items : [];
    const userItems = allItems.filter(it => it.source !== 'def');
    weBadge.textContent = String(userItems.length || allItems.length);
    weDetectedPath.textContent = we.workshopDir ? ('（' + we.workshopDir + '）') : '（未自动检测到）';
    btnWeSyncDesktop.disabled = !we.activeDesktopId;
    btnWeSyncDesktop.title = we.activeDesktopTitle
      ? ('立即应用当前桌面壁纸：' + we.activeDesktopTitle)
      : '未检测到 Wallpaper Engine 当前桌面壁纸';

    const s = state.settings || {};
    const isDefault = !(s.enabled === true && s.activeId);
    const q = (weSearch.value || '').trim().toLowerCase();

    const filtered = allItems.filter(it => {
      if (weFilter === 'user' && it.source === 'def') return false;
      if (weFilter === 'video' && it.kind !== 'video') return false;
      if (weFilter === 'scene' && it.weType !== 'scene' && it.weType !== 'web') return false;
      if (weFilter === 'def' && it.source !== 'def') return false;
      if (q) {
        const hay = (it.title + ' ' + it.folderId + ' ' + (it.tags || []).join(' ')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sig = JSON.stringify([
      we.found,
      we.activeDesktopId,
      isDefault ? '' : s.activeId,
      weFilter,
      q,
      filtered.map(it => [it.id, it.mediaKind, it.isDesktopActive, it.title]),
    ]);
    if (sig === lastWeRenderSig) return;
    lastWeRenderSig = sig;

    weGallery.replaceChildren();
    if (!filtered.length) {
      weEmpty.style.display = 'block';
      if (!we.found) {
        weEmpty.textContent = '未自动检测到 Steam / Wallpaper Engine 目录。请在下方「路径检测与手动指定目录」中输入你的 431960 或 wallpaper_engine 路径并点击保存扫描。';
      } else if (q) {
        weEmpty.textContent = '没有匹配“' + weSearch.value + '”的壁纸，试试清空搜索词或切换分类筛选。';
      } else {
        weEmpty.textContent = '该分类下暂无壁纸，可切换到「我的订阅」或「官方内置」查看。';
      }
      return;
    }
    weEmpty.style.display = 'none';

    for (const item of filtered) {
      const active = !isDefault && s.activeId === item.id;
      const tile = document.createElement('div');
      tile.className = 'tile' + (active ? ' active' : '');

      const thumb = document.createElement('div');
      thumb.className = 'thumb';
      if (item.hasPreview || item.kind === 'image') {
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.alt = item.title;
        const thumbUrl = withToken('/api/we-thumb', 'id=' + encodeURIComponent(item.id));
        if (item.hasAnimatedPreview) {
          let hovering = false;
          if (gifPosterCache.has(item.id)) {
            img.src = gifPosterCache.get(item.id);
          } else {
            // Transparent 1x1 placeholder while extracting static frame 0 so idle GIFs use 0 decoder CPU.
            img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
            captureGifPoster(item.id, thumbUrl, img, () => hovering);
          }
          tile.addEventListener('mouseenter', () => {
            hovering = true;
            if (img.getAttribute('src') !== thumbUrl) img.src = thumbUrl;
          });
          tile.addEventListener('mouseleave', () => {
            hovering = false;
            const poster = gifPosterCache.get(item.id);
            if (poster) img.src = poster;
          });
          const gifTag = document.createElement('span');
          gifTag.className = 'pill-gif';
          gifTag.textContent = 'GIF';
          thumb.appendChild(gifTag);
        } else {
          loadImgWithFallback(img, thumbUrl);
        }
        thumb.appendChild(img);
      } else {
        thumb.classList.add('thumb-default');
        thumb.innerHTML = '<span class="sym">▶</span><span>' + item.weType + '</span>';
      }

      if (active) {
        const pill = document.createElement('span');
        pill.className = 'pill-active';
        pill.textContent = '使用中';
        thumb.appendChild(pill);
      }

      if (item.id === 'wp-builtin-gemini-serene-closed-eyes') {
        const livePill = document.createElement('span');
        livePill.className = 'pill-kind video';
        livePill.textContent = '✦ 动态星穹';
        thumb.appendChild(livePill);
      }
      if (item.isDesktopActive) {
        const desk = document.createElement('span');
        desk.className = 'pill-desktop';
        desk.textContent = '桌面当前';
        thumb.appendChild(desk);
      }

      const kindPill = document.createElement('span');
      kindPill.className = 'pill-kind' + (item.kind === 'video' || item.mediaKind === 'we-live' ? ' video' : '');
      kindPill.textContent = mediaKindLabel(item);
      thumb.appendChild(kindPill);

      const meta = document.createElement('div');
      meta.className = 'tile-meta';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'tile-name';
      const resInfo = item.width && item.height ? (' · ' + item.width + '×' + item.height) : '';
      nameSpan.title = item.title + ' [' + item.sourceLabel + resInfo + (item.size ? ' · ' + formatBytes(item.size) : '') + ']';
      nameSpan.textContent = item.title;
      meta.appendChild(nameSpan);

      tile.append(thumb, meta);
      tile.addEventListener('click', async () => {
        try {
          toast('正在加载壁纸：' + item.title + '…');
          const next = await api('/api/select', { id: item.id });
          applyState(next);
          toast('已应用 Wallpaper Engine 壁纸：' + item.title);
        } catch (err) {
          toast('应用失败：' + err.message);
        }
      });
      weGallery.appendChild(tile);
    }
  }

  function renderLocalGallery() {
    const items = Array.isArray(state.items) ? state.items : [];
    const s = state.settings || {};
    const isDefault = !(s.enabled === true && s.activeId);
    localBadge.textContent = String(items.length);
    const sig = JSON.stringify([isDefault ? '' : s.activeId, items.map(it => [it.id, it.name, it.size])]);
    if (sig === lastLocalRenderSig) return;
    lastLocalRenderSig = sig;
    gallery.replaceChildren();

    const defTile = document.createElement('div');
    defTile.className = 'tile' + (isDefault ? ' active' : '');
    defTile.innerHTML =
      '<div class="thumb thumb-default"><span class="sym">↺</span><span>原版纯净界面</span>' +
      (isDefault ? '<span class="pill-active">当前使用</span>' : '') +
      '</div><div class="tile-meta"><span class="tile-name">默认界面（无壁纸）</span></div>';
    defTile.addEventListener('click', () => restoreDefault());
    gallery.appendChild(defTile);

    for (const item of items) {
      const active = !isDefault && s.activeId === item.id;
      const tile = document.createElement('div');
      tile.className = 'tile' + (active ? ' active' : '');

      const thumb = document.createElement('div');
      thumb.className = 'thumb';
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = item.name;
      loadImgWithFallback(img, withToken('/api/image', 'id=' + encodeURIComponent(item.id)));
      thumb.appendChild(img);

      if (active) {
        const pill = document.createElement('span');
        pill.className = 'pill-active';
        pill.textContent = '使用中';
        thumb.appendChild(pill);
      }

      if (item.id === 'wp-builtin-gemini-serene-closed-eyes') {
        const livePill = document.createElement('span');
        livePill.className = 'pill-kind video';
        livePill.textContent = '✦ 动态星穹';
        thumb.appendChild(livePill);
      }

      const delBtn = document.createElement('button');
      delBtn.className = 'btn-del';
      delBtn.type = 'button';
      delBtn.title = '删除这张壁纸';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', async e => {
        e.stopPropagation();
        try {
          const next = await api('/api/delete', { id: item.id });
          applyState(next);
          toast('已删除壁纸：' + item.name);
        } catch (err) {
          toast('删除失败：' + err.message);
        }
      });
      thumb.appendChild(delBtn);

      const meta = document.createElement('div');
      meta.className = 'tile-meta';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'tile-name';
      nameSpan.title = item.name + ' (' + formatBytes(item.size) + ')';
      nameSpan.textContent = item.name;
      meta.appendChild(nameSpan);

      tile.append(thumb, meta);
      tile.addEventListener('click', async () => {
        try {
          const next = await api('/api/select', { id: item.id });
          applyState(next);
          toast('已切换壁纸：' + item.name);
        } catch (err) {
          toast('切换失败：' + err.message);
        }
      });
      gallery.appendChild(tile);
    }
  }

  function applyState(next) {
    if (next.settings) state.settings = next.settings;
    if (next.items) state.items = next.items;
    if (next.we) state.we = next.we;
    if (next.weLive) state.weLive = next.weLive;
    if (next.cache) state.cache = next.cache;
    if (next.bridge) state.bridge = next.bridge;

    if (!tabInitialized) {
      tabInitialized = true;
      if (!state.we?.found && (state.items || []).length > 0) setTab('local');
      else setTab('we');
    }

    renderStatus();
    renderControls();
    renderWeGallery();
    renderLocalGallery();
  }

  async function refreshState() {
    try {
      const data = await api('/api/state', {});
      applyState(data);
    } catch (err) {
      statusDot.className = 'dot warn';
      statusText.textContent = '面板通信异常：' + (err?.message || '请重试');
    }
  }

  async function restoreDefault() {
    try {
      const next = await api('/api/restore-default', {});
      applyState(next);
      toast('已恢复 Antigravity 默认界面');
    } catch (err) {
      toast('恢复失败：' + err.message);
    }
  }

  function scheduleSettingsPatch(patch) {
    Object.assign(state.settings, patch);
    renderControls();
    clearTimeout(patchTimer);
    patchTimer = setTimeout(async () => {
      try {
        const next = await api('/api/settings', patch);
        applyState(next);
      } catch (err) {
        toast('保存设置失败：' + err.message);
      }
    }, 60);
  }

  async function uploadFile(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
      toast('仅支持 PNG / JPG / WebP / GIF 图片哦');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      toast('图片超过 15 MB 上限，请压缩后再试');
      return;
    }
    toast('正在上传壁纸…');
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取文件失败'));
      reader.readAsDataURL(file);
    });
    const next = await api('/api/upload', { name: file.name || '上传壁纸', dataUrl });
    applyState(next);
    setTab('local');
    toast('壁纸上传并应用成功！');
  }

  // Tab & Filter events
  tabWe.addEventListener('click', () => setTab('we'));
  tabLocal.addEventListener('click', () => setTab('local'));
  weSearch.addEventListener('input', () => renderWeGallery());
  for (const chip of document.querySelectorAll('[data-we-filter]')) {
    chip.addEventListener('click', () => {
      weFilter = chip.getAttribute('data-we-filter') || 'user';
      for (const c of document.querySelectorAll('[data-we-filter]')) {
        c.classList.toggle('active', c === chip);
      }
      renderWeGallery();
    });
  }

  // Wallpaper Engine actions
  btnWeRefresh.addEventListener('click', async () => {
    try {
      toast('正在重新扫描 Wallpaper Engine…');
      const next = await api('/api/we/refresh', {});
      applyState(next);
      toast('已刷新 Wallpaper Engine 列表');
    } catch (err) {
      toast('刷新失败：' + err.message);
    }
  });

  btnWeSyncDesktop.addEventListener('click', async () => {
    try {
      toast('正在同步当前桌面壁纸…');
      const next = await api('/api/we/sync-desktop', {});
      applyState(next);
      toast('已同步 Wallpaper Engine 当前桌面壁纸！');
    } catch (err) {
      toast(err.message);
    }
  });

  chkWeFollow.addEventListener('change', async () => {
    try {
      const follow = chkWeFollow.checked;
      const next = await api('/api/we/config', { weFollowDesktop: follow });
      applyState(next);
      toast(follow ? '已开启：自动跟随 Wallpaper Engine 切换' : '已关闭自动跟随');
    } catch (err) {
      toast('设置失败：' + err.message);
    }
  });

  btnWeSaveDir.addEventListener('click', async () => {
    try {
      const next = await api('/api/we/config', { weCustomDir: inpWeCustomDir.value.trim() });
      applyState(next);
      toast('已保存目录并重新扫描');
    } catch (err) {
      toast('保存失败：' + err.message);
    }
  });

  // Restore & Tuning events
  btnRestoreTop.addEventListener('click', restoreDefault);
  btnRestoreBottom.addEventListener('click', restoreDefault);
  btnResetTuning.addEventListener('click', async () => {
    try {
      const next = await api('/api/reset-tuning', {});
      applyState(next);
      toast('已重置当前壁纸的微调参数');
    } catch (err) {
      toast('重置失败：' + err.message);
    }
  });
  btnApplyAll.addEventListener('click', async () => {
    try {
      const next = await api('/api/apply-tuning-all', {});
      applyState(next);
      toast('已将当前微调参数同步到全部已保存壁纸');
    } catch (err) {
      toast('同步失败：' + err.message);
    }
  });

  btnVideoPause.addEventListener('click', () => {
    scheduleSettingsPatch({ videoPaused: !(state.settings?.videoPaused === true) });
  });
  rngVideoRate.addEventListener('input', () => scheduleSettingsPatch({ videoRate: Number(rngVideoRate.value) }));
  selLiveEffect.addEventListener('change', () => scheduleSettingsPatch({ liveEffect: selLiveEffect.value }));
  selWeSceneMode.addEventListener('change', () => scheduleSettingsPatch({ weSceneMode: selWeSceneMode.value }));

  rngInner.addEventListener('input', () => scheduleSettingsPatch({ innerOpacity: Number(rngInner.value) }));
  rngOuter.addEventListener('input', () => scheduleSettingsPatch({ outerOpacity: Number(rngOuter.value) }));
  rngBrightness.addEventListener('input', () => scheduleSettingsPatch({ brightness: Number(rngBrightness.value) }));
  rngSaturation.addEventListener('input', () => scheduleSettingsPatch({ saturation: Number(rngSaturation.value) }));
  rngContrast.addEventListener('input', () => scheduleSettingsPatch({ contrast: Number(rngContrast.value) }));
  rngVignette.addEventListener('input', () => scheduleSettingsPatch({ vignette: Number(rngVignette.value) }));
  rngBlur.addEventListener('input', () => scheduleSettingsPatch({ blur: Number(rngBlur.value) }));
  rngZoom.addEventListener('input', () => scheduleSettingsPatch({ zoom: Number(rngZoom.value) }));
  rngFocusX.addEventListener('input', () => scheduleSettingsPatch({ focusX: Number(rngFocusX.value) }));
  rngFocusY.addEventListener('input', () => scheduleSettingsPatch({ focusY: Number(rngFocusY.value) }));
  selFitMode.addEventListener('change', () => scheduleSettingsPatch({ fitMode: selFitMode.value }));
  selBlend.addEventListener('change', () => scheduleSettingsPatch({ blendMode: selBlend.value }));
  selFpsLimit.addEventListener('change', () => scheduleSettingsPatch({ fpsLimit: Number(selFpsLimit.value) }));
  chkPauseOnBlur.addEventListener('change', () => scheduleSettingsPatch({ pauseOnBlur: chkPauseOnBlur.checked }));
  btnClearCache.addEventListener('click', async () => {
    try {
      const next = await api('/api/we/clear-cache', {});
      const freed = next.cleared?.freedBytes || 0;
      const count = next.cleared?.removedFiles || 0;
      applyState(next);
      toast(count > 0 ? ('已清理 ' + count + ' 个缓存文件，释放 ' + formatBytes(freed)) : '当前没有可清理的缓存文件');
    } catch (err) {
      toast('清理缓存失败：' + err.message);
    }
  });

  // Local upload events
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    try { await uploadFile(file); } catch (err) { toast('上传失败：' + err.message); }
  });

  dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', async e => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    try { await uploadFile(file); } catch (err) { toast('上传失败：' + err.message); }
  });

  window.addEventListener('paste', async e => {
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (!item) return;
    const file = item.getAsFile();
    if (!file) return;
    try { await uploadFile(file); } catch (err) { toast('粘贴上传失败：' + err.message); }
  });

  refreshState();
  setInterval(refreshState, 4000);
})();
