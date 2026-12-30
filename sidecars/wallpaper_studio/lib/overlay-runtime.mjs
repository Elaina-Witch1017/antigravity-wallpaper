// Browser-side non-invasive wallpaper overlay runtime injected into an isolated CDP world.
// Supports:
//   1. Static / animated images (<img>)
//   2. Hardware-decoded dynamic videos (<video>) from Wallpaper Engine
//   3. Real-time 60 FPS Live Astral Scene Engine (WebGL spatial hair/ribbon zero-gravity flow shader
//      + Canvas2D pixel-locked orbital starlight comets, prismatic rainbow god-rays, twinkling star
//      flare, floating crystal shards, cosmic bokeh, shooting meteors, and smooth mouse parallax)
//   4. Smooth crossfade transitions when switching wallpapers or toggling default UI
//   5. Color & readability tuning (brightness, saturation, contrast, theme-aware vignette)
// All layers use pointer-events: none + theme-adaptive mix-blend-mode + dual inner/outer clip-path,
// and clearDom()/dispose() removes 100% of injected DOM/WebGL/video resources cleanly.

export const OVERLAY_CSS = `
#antigravity-wallpaper-root {
  position: fixed;
  inset: 0;
  z-index: 2147483635;
  pointer-events: none;
  overflow: hidden;
  transition: opacity 0.32s cubic-bezier(0.22, 1, 0.36, 1);
}
#antigravity-wallpaper-root .hjw-stage {
  position: fixed;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  will-change: opacity;
  transition: opacity 0.38s cubic-bezier(0.22, 1, 0.36, 1);
}
#antigravity-wallpaper-root .hjw-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  will-change: opacity, clip-path;
  transition: opacity 0.18s ease;
}
#antigravity-wallpaper-root .hjw-media {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  user-select: none;
  will-change: transform, filter;
}
#antigravity-wallpaper-root canvas.hjw-media {
  object-fit: fill;
}
#antigravity-wallpaper-root canvas.hjw-video-mirror {
  object-fit: cover;
}
#antigravity-wallpaper-root .hjw-vignette {
  position: absolute;
  inset: 0;
  pointer-events: none;
  transition: opacity 0.18s ease;
}
`;

export function buildOverlayBootstrapSource() {
  return `(() => {
  if (globalThis.__antigravityWallpaper) return true;
  const CSS_TEXT = ${JSON.stringify(OVERLAY_CSS)};
  const ROOT_ID = 'antigravity-wallpaper-root';
  const STYLE_ID = 'antigravity-wallpaper-style';

  let currentView = null;
  let currentSig = 'off';
  let mediaKind = 'image';
  let activeKind = 'image'; // 'image' | 'video' | 'live'
  let wallpaperKey = '';
  let wallpaperUrl = '';
  let fallbackUrl = '';
  let mediaStatus = 'idle';
  let rootEl = null;
  let stageEl = null;
  let outerLayer = null;
  let outerMedia = null;
  let outerVignette = null;
  let innerLayer = null;
  let innerMedia = null;
  let innerVignette = null;
  let styleEl = null;
  let themeObserver = null;
  let resizeObserver = null;
  let observedPane = null;
  let resizeBound = false;
  let visBound = false;
  let focusBound = false;
  let windowFocused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
  let blurTimer = 0;
  let weLiveBlurTimer = 0;
  let weLiveFrozenDataUrl = '';
  let weLiveFrozenForUrl = '';
  let rafId = 0;
  let videoMirrorHandle = 0;
  let videoMirrorViaRvfc = false;
  let lastVideoMirrorTs = 0;
  let videoMirrorFps = 0;
  let vfFrames = 0;
  let vfWindowStart = 0;
  let fadeOutTimer = 0;
  let ghostStages = [];
  let pendingReveal = null;

  const isWeLiveUrl = url => typeof url === 'string' && url.includes('/api/we-live');
  const isAutoPaused = () => Boolean(document.hidden || (currentView?.pauseOnBlur === true && !windowFocused));
  const shouldPauseMotion = () => Boolean(currentView?.videoPaused === true || isAutoPaused());

  // --- Live 60 FPS WebGL + Canvas2D Scene Engine state ---
  const LIVE_VERT = \`
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  \`;

  const LIVE_FRAG = \`
    precision highp float;
    uniform sampler2D uTex;
    uniform float uTime;
    uniform vec2 uRes;
    uniform vec2 uImgSize;
    uniform vec2 uFocus;
    uniform float uZoom;
    uniform vec2 uParallax;
    uniform float uIntensity;
    uniform float uIsSerene;
    varying vec2 vUv;

    void main() {
      float baseScale = max(uRes.x / max(uImgSize.x, 1.0), uRes.y / max(uImgSize.y, 1.0));
      float breathe = 1.0 + 0.0085 * sin(uTime * 0.72) * uIntensity;
      float scale = baseScale * (uZoom / 100.0) * 1.038 * breathe;
      vec2 disp = uImgSize * scale;
      vec2 origin = (uRes - disp) * uFocus;

      vec2 drift = vec2(
        sin(uTime * 0.43) * uRes.x * 0.0022,
        sin(uTime * 0.85) * uRes.y * 0.0042
      ) * uIntensity + uParallax * uRes * (0.009 * uIntensity);

      vec2 px = vUv * uRes - drift;
      vec2 uv = (px - origin) / max(disp, vec2(1.0));

      if (uIsSerene > 0.5) {
        vec2 faceD = (uv - vec2(0.555, 0.275)) * vec2(1.35, 1.05);
        float faceProtect = smoothstep(0.095, 0.22, length(faceD));

        float hairMask = smoothstep(0.56, 0.74, uv.x)
                       * smoothstep(0.04, 0.19, uv.y)
                       * (1.0 - smoothstep(0.68, 0.90, uv.y))
                       * faceProtect;

        float hemMask = smoothstep(0.28, 0.40, uv.x)
                      * (1.0 - smoothstep(0.54, 0.66, uv.x))
                      * smoothstep(0.66, 0.80, uv.y);

        float w1 = sin(uv.x * 16.0 - uTime * 2.15 + uv.y * 5.0);
        float w2 = cos(uv.x * 27.0 - uTime * 3.05 - uv.y * 7.5);
        float w3 = sin(uv.y * 19.0 - uTime * 1.75 + uv.x * 9.0);

        vec2 hairDisp = vec2(
          (w1 * 0.0022 + w2 * 0.0011),
          (w3 * 0.0038 + w1 * 0.0016)
        ) * hairMask * uIntensity;

        vec2 hemDisp = vec2(
          sin(uv.y * 22.0 - uTime * 2.4) * 0.0020,
          cos(uv.x * 18.0 - uTime * 1.9) * 0.0016
        ) * hemMask * uIntensity;

        uv += hairDisp + hemDisp;
      }

      vec2 clamped = clamp(uv, vec2(0.001), vec2(0.999));
      vec4 col = texture2D(uTex, clamped);

      if (uIsSerene > 0.5) {
        vec2 starC = vec2(0.386, 0.340);
        vec2 sd = uv - starC;
        sd.x *= (uImgSize.x / max(uImgSize.y, 1.0));
        float dist = length(sd);
        float angle = atan(sd.y, sd.x);

        float pulse = 0.5 + 0.5 * sin(uTime * 2.35);
        float coreGlow = exp(-dist * 9.5) * (0.14 + 0.14 * pulse) * uIntensity;
        float haloGlow = exp(-dist * 3.2) * (0.045 + 0.04 * sin(uTime * 1.45 + 1.1)) * uIntensity;

        float raysA = pow(max(0.0, sin(angle * 7.0 + uTime * 0.32)), 4.0);
        float raysB = pow(max(0.0, cos(angle * 11.0 - uTime * 0.21)), 5.0);
        float rayEnv = smoothstep(0.025, 0.09, dist) * exp(-dist * 2.55);
        vec3 rainbow = 0.55 + 0.45 * cos(angle * 2.0 + uTime * 0.55 + vec3(0.0, 2.094, 4.188));
        col.rgb += rainbow * (raysA * 0.10 + raysB * 0.07) * rayEnv * uIntensity;
        col.rgb += vec3(0.70, 0.90, 1.0) * coreGlow + vec3(0.78, 0.58, 1.0) * haloGlow;

        vec2 pinD = (uv - vec2(0.585, 0.135)) * vec2(uImgSize.x / max(uImgSize.y, 1.0), 1.0);
        float pinGlow = exp(-length(pinD) * 24.0) * (0.10 + 0.10 * sin(uTime * 3.1 + 1.8)) * uIntensity;
        col.rgb += vec3(1.0, 0.72, 0.95) * pinGlow;
      } else {
        float wave = 0.5 + 0.5 * sin(uv.x * 5.0 + uv.y * 3.0 + uTime * 0.65);
        vec3 tint = mix(vec3(0.22, 0.68, 1.0), vec3(0.78, 0.42, 1.0), wave);
        col.rgb += tint * (0.025 * uIntensity * (0.5 + 0.5 * sin(uTime * 1.1)));
      }

      gl_FragColor = vec4(min(col.rgb, vec3(1.0)), col.a);
    }
  \`;

  let live = null;

  const cleanupGhostStage = ghost => {
    if (!ghost) return;
    clearTimeout(ghost.timer);
    if (ghost.el) {
      ghost.el.querySelectorAll('canvas').forEach(c => { c.width = 0; c.height = 0; });
      ghost.el.remove();
    }
    ghostStages = ghostStages.filter(g => g !== ghost);
  };

  const cleanupAllGhosts = () => {
    for (const g of [...ghostStages]) cleanupGhostStage(g);
    ghostStages = [];
  };

  const finishPendingReveal = () => {
    if (!pendingReveal) return;
    const rev = pendingReveal;
    pendingReveal = null;
    clearTimeout(rev.timer);
    if (stageEl && stageEl.isConnected) {
      requestAnimationFrame(() => {
        if (stageEl && stageEl.isConnected) stageEl.style.opacity = '1';
        for (const g of ghostStages) {
          if (g.el && g.el.isConnected) g.el.style.opacity = '0';
          clearTimeout(g.timer);
          g.timer = setTimeout(() => cleanupGhostStage(g), 430);
        }
      });
    } else {
      cleanupAllGhosts();
    }
  };

  const scheduleRevealStage = () => {
    if (pendingReveal) clearTimeout(pendingReveal.timer);
    pendingReveal = {
      timer: setTimeout(() => finishPendingReveal(), 420),
    };
  };

  // Snapshot outgoing canvas/video elements so we can immediately release GPU decoders while fading smoothly.
  const snapshotLayerMedia = layerEl => {
    const srcEl = layerEl?.querySelector('.hjw-media');
    if (!srcEl) return;
    const isLiveImg = srcEl.tagName === 'IMG' && (srcEl.getAttribute('src') || '').includes('/api/we-live');
    if (srcEl.tagName === 'IMG' && !isLiveImg) return;
    try {
      const vw = Math.max(1, window.innerWidth || 1200);
      const vh = Math.max(1, window.innerHeight || 800);
      const sw = srcEl.tagName === 'VIDEO' ? (srcEl.videoWidth || vw) : srcEl.tagName === 'IMG' ? (srcEl.naturalWidth || vw) : (srcEl.width || vw);
      const sh = srcEl.tagName === 'VIDEO' ? (srcEl.videoHeight || vh) : srcEl.tagName === 'IMG' ? (srcEl.naturalHeight || vh) : (srcEl.height || vh);
      if (sw <= 0 || sh <= 0) return;
      const capW = Math.min(1280, sw);
      const capH = Math.max(1, Math.round((capW / sw) * sh));
      const snap = document.createElement('canvas');
      snap.className = 'hjw-media';
      snap.width = capW;
      snap.height = capH;
      snap.style.cssText = srcEl.style.cssText;
      if (srcEl.tagName === 'VIDEO' || isLiveImg) snap.style.objectFit = srcEl.style.objectFit || 'cover';
      const sctx = snap.getContext('2d', { alpha: false });
      if (sctx) {
        sctx.drawImage(srcEl, 0, 0, capW, capH);
        srcEl.replaceWith(snap);
      }
    } catch {}
  };

  const promoteCurrentStageToGhost = () => {
    if (!rootEl || !stageEl || !stageEl.isConnected) return;
    const oldStage = stageEl;
    clearTimeout(weLiveBlurTimer);
    weLiveBlurTimer = 0;
    weLiveFrozenDataUrl = '';
    weLiveFrozenForUrl = '';
    stopVideoMirror();
    snapshotLayerMedia(outerLayer);
    snapshotLayerMedia(innerLayer);
    destroyLiveEngine();
    releaseMediaElement(outerMedia);
    releaseMediaElement(innerMedia);
    oldStage.classList.add('hjw-stage-out');
    oldStage.style.opacity = '1';
    const ghost = {
      el: oldStage,
      timer: setTimeout(() => cleanupGhostStage(ghost), 1200),
    };
    ghostStages.push(ghost);
    // Keep at most 2 ghost layers in case of rapid clicking.
    while (ghostStages.length > 2) cleanupGhostStage(ghostStages[0]);

    stageEl = outerLayer = outerMedia = outerVignette = innerLayer = innerMedia = innerVignette = null;
  };

  const destroyLiveEngine = () => {
    if (!live) return;
    if (live.rafId) cancelAnimationFrame(live.rafId);
    if (live.mouseBound) window.removeEventListener('mousemove', live.onMouseMove);
    if (live.gl) {
      try {
        if (live.tex) live.gl.deleteTexture(live.tex);
        if (live.prog) live.gl.deleteProgram(live.prog);
        if (live.vbo) live.gl.deleteBuffer(live.vbo);
        live.gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {}
    }
    if (live.glCanvas) { live.glCanvas.width = 0; live.glCanvas.height = 0; }
    live = null;
  };

  const makeLiveParticles = (count, isSerene) => {
    const palette = [
      [56, 189, 248],
      [168, 85, 247],
      [244, 114, 182],
      [251, 191, 36],
      [196, 232, 255],
    ];
    const motes = [];
    for (let i = 0; i < count; i++) {
      const c = palette[i % palette.length];
      motes.push({
        x: Math.random(),
        y: Math.random(),
        vx: (Math.random() - 0.5) * 0.009,
        vy: -(0.007 + Math.random() * 0.018),
        r: 1.0 + Math.random() * 3.1,
        phase: Math.random() * Math.PI * 2,
        speed: 1.2 + Math.random() * 2.4,
        star: i % 4 === 0,
        prism: isSerene && i % 9 === 0,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 1.1,
        col: c,
        depth: 0.4 + Math.random() * 0.9,
      });
    }
    return motes;
  };

  const drawFourPointStar = (ctx, x, y, radius, alpha, col, rot = 0) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    const rOuter = radius;
    const rInner = radius * 0.22;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const r = i % 2 === 0 ? rOuter : rInner;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = \`rgba(\${col[0]},\${col[1]},\${col[2]},\${alpha.toFixed(3)})\`;
    ctx.fill();
    ctx.restore();
  };

  const initWebGl = (glCanvas, img) => {
    const gl = glCanvas.getContext('webgl', { alpha: false, antialias: false, premultipliedAlpha: false, powerPreference: 'low-power' });
    if (!gl) return null;
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, LIVE_VERT);
    const fs = compile(gl.FRAGMENT_SHADER, LIVE_FRAG);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return null;
    }

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);

    const loc = {
      aPos: gl.getAttribLocation(prog, 'aPos'),
      uTex: gl.getUniformLocation(prog, 'uTex'),
      uTime: gl.getUniformLocation(prog, 'uTime'),
      uRes: gl.getUniformLocation(prog, 'uRes'),
      uImgSize: gl.getUniformLocation(prog, 'uImgSize'),
      uFocus: gl.getUniformLocation(prog, 'uFocus'),
      uZoom: gl.getUniformLocation(prog, 'uZoom'),
      uParallax: gl.getUniformLocation(prog, 'uParallax'),
      uIntensity: gl.getUniformLocation(prog, 'uIntensity'),
      uIsSerene: gl.getUniformLocation(prog, 'uIsSerene'),
    };
    return { gl, prog, vbo, tex, loc };
  };

  const ensureLiveEngine = () => {
    if (!outerMedia || outerMedia.tagName !== 'CANVAS') return;
    if (live && live.src === wallpaperUrl) return;
    destroyLiveEngine();

    const img = new Image();
    img.decoding = 'async';
    const glCanvas = document.createElement('canvas');
    const state = {
      src: wallpaperUrl,
      img,
      ready: false,
      paintedFirst: false,
      glCanvas,
      gl: null,
      prog: null,
      vbo: null,
      tex: null,
      loc: null,
      motes: makeLiveParticles(54, currentView?.liveProfile === 'serene-gemini'),
      meteors: [],
      nextMeteorAt: 1.4,
      simTime: 0,
      lastTs: 0,
      lastRenderTs: 0,
      measuredFps: 0,
      fpsFrames: 0,
      fpsWindowStart: 0,
      rafId: 0,
      targetMx: 0,
      targetMy: 0,
      mx: 0,
      my: 0,
      mouseBound: false,
      onMouseMove: null,
    };

    state.onMouseMove = e => {
      const vw = window.innerWidth || 1200;
      const vh = window.innerHeight || 800;
      state.targetMx = ((e.clientX / vw) - 0.5) * 2;
      state.targetMy = ((e.clientY / vh) - 0.5) * 2;
    };
    window.addEventListener('mousemove', state.onMouseMove, { passive: true });
    state.mouseBound = true;

    img.onload = () => {
      if (live !== state) return;
      state.ready = true;
      mediaStatus = 'live-playing';
      const webgl = initWebGl(glCanvas, img);
      if (webgl) Object.assign(state, webgl);
      startLiveLoop();
    };
    img.onerror = () => {
      if (live !== state) return;
      mediaStatus = 'live-error';
      finishPendingReveal();
    };
    img.src = wallpaperUrl;
    live = state;
  };

  const stepLiveFrame = ts => {
    if (!live || activeKind !== 'live' || !currentView) return;
    live.rafId = 0;
    if (shouldPauseMotion()) {
      live.lastTs = 0;
      live.lastRenderTs = 0;
      live.measuredFps = 0;
      live.fpsFrames = 0;
      live.fpsWindowStart = 0;
      return;
    }

    const cap = Number(currentView.fpsLimit) || 0;
    if (cap > 0 && live.lastRenderTs && (ts - live.lastRenderTs) < (1000 / cap - 1.2)) {
      live.rafId = requestAnimationFrame(stepLiveFrame);
      return;
    }

    const dtRaw = live.lastRenderTs ? Math.min(0.08, Math.max(0.001, (ts - live.lastRenderTs) / 1000)) : 0.016;
    live.lastRenderTs = ts;
    live.lastTs = ts;
    if (!live.fpsWindowStart) live.fpsWindowStart = ts;
    live.fpsFrames++;
    if (ts - live.fpsWindowStart >= 1000) {
      live.measuredFps = Math.round((live.fpsFrames * 1000) / Math.max(1, ts - live.fpsWindowStart));
      live.fpsFrames = 0;
      live.fpsWindowStart = ts;
    }
    const speed = Math.max(0.25, Math.min(2.0, (Number(currentView.videoRate) || 100) / 100));
    const dt = dtRaw * speed;
    live.simTime += dt;
    const t = live.simTime;

    live.mx += (live.targetMx - live.mx) * 0.055;
    live.my += (live.targetMy - live.my) * 0.055;

    const vw = Math.max(1, window.innerWidth || 1200);
    const vh = Math.max(1, window.innerHeight || 800);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const cw = Math.min(1920, Math.max(1, Math.round(vw * dpr)));
    const ch = Math.max(1, Math.round((cw / vw) * vh));

    if (outerMedia && (outerMedia.width !== cw || outerMedia.height !== ch)) {
      outerMedia.width = cw;
      outerMedia.height = ch;
    }
    if (innerMedia && (innerMedia.width !== cw || innerMedia.height !== ch)) {
      innerMedia.width = cw;
      innerMedia.height = ch;
    }
    if (live.glCanvas.width !== cw || live.glCanvas.height !== ch) {
      live.glCanvas.width = cw;
      live.glCanvas.height = ch;
    }

    const ctx = outerMedia?.getContext('2d', { alpha: false });
    if (!ctx || !live.ready) {
      live.rafId = requestAnimationFrame(stepLiveFrame);
      return;
    }

    const isSerene = currentView.liveProfile === 'serene-gemini';
    const intensity = currentView.liveEffect === 'astral-vivid' ? 1.45 : 1.0;
    const fx = (Number.isFinite(currentView.focusX) ? currentView.focusX : 50) / 100;
    const fy = (Number.isFinite(currentView.focusY) ? currentView.focusY : 50) / 100;
    const zoom = Number.isFinite(currentView.zoom) ? currentView.zoom : 100;
    const iw = live.img.naturalWidth || 1920;
    const ih = live.img.naturalHeight || 1080;

    const baseScale = Math.max(cw / iw, ch / ih);
    const breathe = 1 + 0.0085 * Math.sin(t * 0.72) * intensity;
    const scale = baseScale * (zoom / 100) * 1.038 * breathe;
    const dw = iw * scale;
    const dh = ih * scale;
    const ox = (cw - dw) * fx;
    const oy = (ch - dh) * fy;
    const driftX = Math.sin(t * 0.43) * cw * 0.0022 * intensity + live.mx * cw * 0.009 * intensity;
    const driftY = Math.sin(t * 0.85) * ch * 0.0042 * intensity + live.my * ch * 0.009 * intensity;

    if (live.gl && live.prog) {
      const gl = live.gl;
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(live.prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, live.vbo);
      gl.enableVertexAttribArray(live.loc.aPos);
      gl.vertexAttribPointer(live.loc.aPos, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, live.tex);
      gl.uniform1i(live.loc.uTex, 0);
      gl.uniform1f(live.loc.uTime, t);
      gl.uniform2f(live.loc.uRes, cw, ch);
      gl.uniform2f(live.loc.uImgSize, iw, ih);
      gl.uniform2f(live.loc.uFocus, fx, fy);
      gl.uniform1f(live.loc.uZoom, zoom);
      gl.uniform2f(live.loc.uParallax, live.mx, live.my);
      gl.uniform1f(live.loc.uIntensity, intensity);
      gl.uniform1f(live.loc.uIsSerene, isSerene ? 1.0 : 0.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      ctx.drawImage(live.glCanvas, 0, 0);
    } else {
      ctx.drawImage(live.img, ox + driftX, oy + driftY, dw, dh);
    }

    const imgToCanvas = (ax, ay) => [ox + driftX + ax * dw, oy + driftY + ay * dh];

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    if (isSerene) {
      const [sx, sy] = imgToCanvas(0.386, 0.340);
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.4);

      const auraR = dw * (0.082 + 0.014 * pulse);
      const aura = ctx.createRadialGradient(sx, sy, 0, sx, sy, auraR);
      aura.addColorStop(0, \`rgba(240,250,255,\${(0.34 * intensity).toFixed(3)})\`);
      aura.addColorStop(0.28, \`rgba(96,210,255,\${(0.20 * intensity).toFixed(3)})\`);
      aura.addColorStop(0.65, \`rgba(168,85,247,\${(0.09 * intensity).toFixed(3)})\`);
      aura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(sx, sy, auraR, 0, Math.PI * 2);
      ctx.fill();

      drawFourPointStar(ctx, sx, sy, dw * (0.040 + 0.008 * pulse), Math.min(0.85, 0.55 * intensity), [225, 248, 255], Math.sin(t * 0.6) * 0.08);
      drawFourPointStar(ctx, sx, sy, dw * (0.022 + 0.005 * pulse), Math.min(0.95, 0.72 * intensity), [255, 255, 255], Math.PI / 4 + t * 0.35);

      const orbits = [
        { rx: dw * 0.092, ry: dh * 0.036, rot: -0.32, speed: 1.55, phase: 0.2, col: [96, 224, 255] },
        { rx: dw * 0.056, ry: dh * 0.146, rot: -0.26, speed: -1.18, phase: 2.1, col: [216, 132, 255] },
      ];
      for (const orb of orbits) {
        const cosR = Math.cos(orb.rot);
        const sinR = Math.sin(orb.rot);
        const headA = t * orb.speed + orb.phase;
        const steps = 16;
        for (let s = steps; s >= 0; s--) {
          const a = headA - s * 0.075 * Math.sign(orb.speed);
          const lx = Math.cos(a) * orb.rx;
          const ly = Math.sin(a) * orb.ry;
          const px = sx + lx * cosR - ly * sinR;
          const py = sy + lx * sinR + ly * cosR;
          const frac = 1 - s / steps;
          const rad = (1.1 + frac * 3.2) * (cw / 1280);
          const al = frac * frac * Math.min(0.88, 0.65 * intensity);
          ctx.fillStyle = \`rgba(\${orb.col[0]},\${orb.col[1]},\${orb.col[2]},\${al.toFixed(3)})\`;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();
          if (s === 0) {
            drawFourPointStar(ctx, px, py, rad * 3.6, Math.min(0.95, 0.8 * intensity), [255, 255, 255], t * 1.4);
          }
        }
      }

      const [hx, hy] = imgToCanvas(0.585, 0.135);
      const hp = Math.pow(0.5 + 0.5 * Math.sin(t * 2.9 + 1.2), 2);
      drawFourPointStar(ctx, hx, hy, dw * (0.015 + 0.008 * hp), Math.min(0.85, (0.28 + 0.45 * hp) * intensity), [255, 224, 250], t * 0.4);
    }

    const activeCount = Math.min(live.motes.length, Math.round(34 * intensity));
    for (let i = 0; i < activeCount; i++) {
      const m = live.motes[i];
      m.x = (m.x + m.vx * dt + 1) % 1;
      m.y = (m.y + m.vy * dt + 1) % 1;
      m.rot += m.vrot * dt;

      const px = (m.x * cw) + live.mx * 18 * m.depth * (cw / 1280);
      const py = (m.y * ch) + live.my * 14 * m.depth * (cw / 1280);
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * m.speed + m.phase));
      const al = Math.min(0.85, tw * 0.52 * intensity);
      const rad = m.r * (cw / 1280);

      if (m.prism) {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(m.rot);
        ctx.beginPath();
        ctx.moveTo(0, -rad * 2.4);
        ctx.lineTo(rad * 1.15, 0);
        ctx.lineTo(0, rad * 2.4);
        ctx.lineTo(-rad * 1.15, 0);
        ctx.closePath();
        ctx.fillStyle = \`rgba(\${m.col[0]},\${m.col[1]},\${m.col[2]},\${(al * 0.85).toFixed(3)})\`;
        ctx.fill();
        ctx.restore();
      } else if (m.star) {
        drawFourPointStar(ctx, px, py, rad * 2.6, al, m.col, m.rot * 0.4);
      } else {
        const g = ctx.createRadialGradient(px, py, 0, px, py, rad * 3.0);
        g.addColorStop(0, \`rgba(\${m.col[0]},\${m.col[1]},\${m.col[2]},\${al.toFixed(3)})\`);
        g.addColorStop(0.4, \`rgba(\${m.col[0]},\${m.col[1]},\${m.col[2]},\${(al * 0.35).toFixed(3)})\`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, rad * 3.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (t >= live.nextMeteorAt) {
      live.nextMeteorAt = t + (isSerene ? 2.6 : 3.2) / intensity + Math.random() * 2.8;
      live.meteors.push({
        x: (0.04 + Math.random() * 0.48) * cw,
        y: (0.03 + Math.random() * 0.30) * ch,
        vx: (290 + Math.random() * 220) * (cw / 1280),
        vy: (125 + Math.random() * 105) * (cw / 1280),
        life: 0,
        maxLife: 0.75 + Math.random() * 0.45,
        col: Math.random() > 0.5 ? [140, 228, 255] : [238, 175, 255],
      });
    }
    for (let i = live.meteors.length - 1; i >= 0; i--) {
      const mt = live.meteors[i];
      mt.life += dt;
      mt.x += mt.vx * dt;
      mt.y += mt.vy * dt;
      if (mt.life >= mt.maxLife) {
        live.meteors.splice(i, 1);
        continue;
      }
      const p = mt.life / mt.maxLife;
      const al = Math.sin(p * Math.PI) * Math.min(0.9, 0.72 * intensity);
      const tailLen = 0.16;
      const tx = mt.x - mt.vx * tailLen;
      const ty = mt.y - mt.vy * tailLen;
      const grad = ctx.createLinearGradient(mt.x, mt.y, tx, ty);
      grad.addColorStop(0, \`rgba(255,255,255,\${al.toFixed(3)})\`);
      grad.addColorStop(0.28, \`rgba(\${mt.col[0]},\${mt.col[1]},\${mt.col[2]},\${(al * 0.7).toFixed(3)})\`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.0 * (cw / 1280);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(mt.x, mt.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
    }

    ctx.restore();

    if (innerLayer && innerLayer.style.display !== 'none' && innerMedia && innerMedia.tagName === 'CANVAS') {
      const ictx = innerMedia.getContext('2d', { alpha: false });
      if (ictx) ictx.drawImage(outerMedia, 0, 0);
    }

    if (!live.paintedFirst) {
      live.paintedFirst = true;
      finishPendingReveal();
    }

    live.rafId = requestAnimationFrame(stepLiveFrame);
  };

  const startLiveLoop = () => {
    if (!live || !live.ready || activeKind !== 'live' || !currentView) return;
    if (shouldPauseMotion()) {
      if (live.rafId) {
        cancelAnimationFrame(live.rafId);
        live.rafId = 0;
      }
      live.lastTs = 0;
      live.lastRenderTs = 0;
      live.measuredFps = 0;
      return;
    }
    if (!live.rafId) {
      live.lastTs = 0;
      live.lastRenderTs = 0;
      live.rafId = requestAnimationFrame(stepLiveFrame);
    }
  };

  const isDarkTheme = () => {
    try {
      if (document.documentElement.classList.contains('dark')) return true;
      if (document.documentElement.classList.contains('light')) return false;
      const bg = getComputedStyle(document.body || document.documentElement).backgroundColor || '';
      const m = bg.match(/[\\d.]+/g);
      if (m && m.length >= 3 && (m.length < 4 || Number(m[3]) >= 0.5)) {
        const lum = (0.2126 * Number(m[0]) + 0.7152 * Number(m[1]) + 0.0722 * Number(m[2])) / 255;
        return lum < 0.5;
      }
    } catch {}
    return true;
  };

  const effectiveBlendMode = () => {
    const mode = currentView?.blendMode || 'auto';
    return mode === 'auto' ? (isDarkTheme() ? 'screen' : 'multiply') : mode;
  };

  const findInnerPane = () => {
    const vw = window.innerWidth || 1200;
    const anchor = document.querySelector('[data-testid="conversation-view"], [data-media-drop-scope], main, [data-testid="agent-input-box"]');
    if (!anchor) return null;
    let cur = anchor.matches('[data-testid="agent-input-box"]') ? anchor.parentElement : anchor;
    let bestRounded = null;
    let bestBelowBar = null;
    let bestAny = null;
    let baseLeft = null;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const rect = cur.getBoundingClientRect();
      if (rect.width >= vw - 8) break;
      if (baseLeft !== null && rect.left < baseLeft - 48) break;
      if (rect.width >= 260 && rect.height >= 200) {
        if (baseLeft === null) baseLeft = rect.left;
        bestAny = cur;
        if (rect.top >= 24) bestBelowBar = cur;
        try {
          const rad = parseFloat(getComputedStyle(cur).borderRadius) || 0;
          if (rad >= 4 && !bestRounded) bestRounded = cur;
        } catch {}
      }
      cur = cur.parentElement;
    }
    return bestRounded || bestBelowBar || bestAny;
  };

  const measureInnerBox = pane => {
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const r = pane.getBoundingClientRect();
    let l = Math.max(0, Math.round(r.left));
    let t = Math.round(r.top);
    let ri = Math.min(vw, Math.round(r.right));
    let b = Math.min(vh, Math.round(r.bottom));
    let radius = 0;

    try {
      const st = getComputedStyle(pane);
      radius = Math.max(0, Math.min(20, Math.round(parseFloat(st.borderRadius) || 0)));
      if (!radius) {
        const pl = Math.round(parseFloat(st.paddingLeft) || 0);
        const pt = Math.round(parseFloat(st.paddingTop) || 0);
        const pr = Math.round(parseFloat(st.paddingRight) || 0);
        const pb = Math.round(parseFloat(st.paddingBottom) || 0);
        if (pl > 0 && pl <= 24) l += pl;
        if (pt > 0 && pt <= 24) t += pt;
        if (pr > 0 && pr <= 24) ri -= pr;
        if (pb > 0 && pb <= 24) b -= pb;
      }
    } catch {}

    const SKIP = '#' + ROOT_ID + ', #agy-bg-wallpaper, [role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], [popover]';
    let rightTop = 0;
    let rightMax = 0;
    let rightBottom = 0;
    const minH = Math.max(180, (b - Math.max(0, t)) * 0.55);
    const inspectRight = (el, depth) => {
      if (!el || el.nodeType !== 1 || el === pane || el.contains(pane) || pane.contains(el)) return;
      if (el.matches?.(SKIP)) return;
      const sr = el.getBoundingClientRect();
      if (sr.width < 120 || sr.height < minH) return;
      if (sr.left < ri - 24) {
        if (depth < 3) for (const ch of el.children) inspectRight(ch, depth + 1);
        return;
      }
      if (sr.top >= 28 && (!rightTop || sr.top < rightTop)) rightTop = Math.round(sr.top);
      rightMax = Math.max(rightMax, Math.min(vw, Math.round(sr.right)));
      rightBottom = Math.max(rightBottom, Math.min(vh, Math.round(sr.bottom)));
    };
    let anc = pane.parentElement;
    for (let up = 0; up < 8 && anc && anc !== document.documentElement; up++) {
      for (const sib of anc.children) inspectRight(sib, 0);
      if (anc === document.body) break;
      anc = anc.parentElement;
    }
    if (rightMax > ri) {
      ri = rightMax;
      if (rightBottom > 0) b = Math.min(b, rightBottom);
    }
    if (rightTop > t + 8 && rightTop <= 104) t = rightTop;
    else if (t < 36) t = 40;
    if (ri >= vw - 2) ri = vw - 8;
    if (b >= vh - 2) b = vh - 8;
    if (!radius && t >= 24 && l >= 40) radius = 10;
    return { l, t, ri, b, vw, vh, radius };
  };

  const roundedRectPath = (l, t, ri, b, rad) => {
    const w = ri - l;
    const h = b - t;
    if (w <= 0 || h <= 0) return '';
    const r = Math.max(0, Math.min(rad, Math.floor(w / 2), Math.floor(h / 2)));
    return r > 0
      ? \`M \${l + r} \${t} H \${ri - r} A \${r} \${r} 0 0 1 \${ri} \${t + r} V \${b - r} A \${r} \${r} 0 0 1 \${ri - r} \${b} H \${l + r} A \${r} \${r} 0 0 1 \${l} \${b - r} V \${t + r} A \${r} \${r} 0 0 1 \${l + r} \${t} Z\`
      : \`M \${l} \${t} H \${ri} V \${b} H \${l} Z\`;
  };

  const releaseMediaElement = el => {
    if (!el) return;
    if (el.tagName === 'VIDEO') {
      try {
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {}
    } else if (el.tagName === 'IMG') {
      try {
        if ((el.getAttribute('src') || '').includes('/api/we-live')) {
          el.removeAttribute('src');
          el.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
        }
      } catch {}
    } else if (el.tagName === 'CANVAS') {
      el.width = 0;
      el.height = 0;
    }
  };

  const stopVideoMirror = () => {
    if (!videoMirrorHandle) return;
    if (videoMirrorViaRvfc) {
      try { outerMedia?.cancelVideoFrameCallback?.(videoMirrorHandle); } catch {}
    } else {
      cancelAnimationFrame(videoMirrorHandle);
    }
    videoMirrorHandle = 0;
    videoMirrorViaRvfc = false;
    lastVideoMirrorTs = 0;
    videoMirrorFps = 0;
    vfFrames = 0;
    vfWindowStart = 0;
  };

  const drawVideoMirrorFrame = () => {
    if (activeKind !== 'video') return;
    if (!outerMedia || outerMedia.tagName !== 'VIDEO' || outerMedia.readyState < 2) return;
    if (!innerMedia || innerMedia.tagName !== 'CANVAS') return;
    if (!innerLayer || innerLayer.style.display === 'none') return;
    const vw = outerMedia.videoWidth || 0;
    const vh = outerMedia.videoHeight || 0;
    if (vw <= 0 || vh <= 0) return;
    const targetW = Math.min(1920, vw);
    const targetH = Math.max(1, Math.round((targetW / vw) * vh));
    if (innerMedia.width !== targetW || innerMedia.height !== targetH) {
      innerMedia.width = targetW;
      innerMedia.height = targetH;
      styleMedia(innerMedia);
    }
    const ictx = innerMedia.getContext('2d', { alpha: false });
    if (ictx) {
      try { ictx.drawImage(outerMedia, 0, 0, targetW, targetH); } catch {}
    }
  };

  const startVideoMirror = () => {
    if (activeKind !== 'video' || !outerMedia || outerMedia.tagName !== 'VIDEO') {
      stopVideoMirror();
      return;
    }
    const innerVis = Boolean(innerLayer && innerLayer.style.display !== 'none' && innerMedia && innerMedia.tagName === 'CANVAS');
    if (!innerVis || shouldPauseMotion()) {
      stopVideoMirror();
      if (innerVis) drawVideoMirrorFrame();
      return;
    }
    if (videoMirrorHandle) return;
    drawVideoMirrorFrame();

    const useRvfc = typeof outerMedia.requestVideoFrameCallback === 'function';
    const queueNext = () => {
      if (activeKind !== 'video' || !outerMedia || outerMedia.tagName !== 'VIDEO') {
        videoMirrorHandle = 0;
        return;
      }
      if (shouldPauseMotion() || !innerLayer || innerLayer.style.display === 'none') {
        videoMirrorHandle = 0;
        videoMirrorViaRvfc = false;
        return;
      }
      if (useRvfc) {
        videoMirrorViaRvfc = true;
        videoMirrorHandle = outerMedia.requestVideoFrameCallback(onMirrorFrame);
      } else {
        videoMirrorViaRvfc = false;
        videoMirrorHandle = requestAnimationFrame(onMirrorFrame);
      }
    };

    const onMirrorFrame = ts => {
      videoMirrorHandle = 0;
      const nowTs = Number.isFinite(ts) ? ts : performance.now();
      const cap = Number(currentView?.fpsLimit) || 0;
      if (cap <= 0 || !lastVideoMirrorTs || (nowTs - lastVideoMirrorTs) >= (1000 / cap - 1.2)) {
        lastVideoMirrorTs = nowTs;
        if (!vfWindowStart) vfWindowStart = nowTs;
        vfFrames++;
        if (nowTs - vfWindowStart >= 1000) {
          videoMirrorFps = Math.round((vfFrames * 1000) / Math.max(1, nowTs - vfWindowStart));
          vfFrames = 0;
          vfWindowStart = nowTs;
        }
        drawVideoMirrorFrame();
      }
      queueNext();
    };

    queueNext();
  };

  const syncWeLivePlayback = () => {
    if (!isWeLiveUrl(wallpaperUrl) || activeKind !== 'image') return;
    const paused = shouldPauseMotion();
    if (paused) {
      if (weLiveFrozenForUrl === wallpaperUrl && weLiveFrozenDataUrl) return;
      if (weLiveBlurTimer) return;
      weLiveBlurTimer = setTimeout(() => {
        weLiveBlurTimer = 0;
        if (!shouldPauseMotion() || !isWeLiveUrl(wallpaperUrl) || !outerMedia || outerMedia.tagName !== 'IMG') return;
        try {
          const nw = outerMedia.naturalWidth || 0;
          const nh = outerMedia.naturalHeight || 0;
          if (nw > 0 && nh > 0) {
            const cw = Math.min(1440, nw);
            const ch = Math.max(1, Math.round((cw / nw) * nh));
            const snap = document.createElement('canvas');
            snap.width = cw;
            snap.height = ch;
            const sctx = snap.getContext('2d', { alpha: false });
            if (sctx) {
              sctx.drawImage(outerMedia, 0, 0, cw, ch);
              weLiveFrozenDataUrl = snap.toDataURL('image/jpeg', 0.85);
              weLiveFrozenForUrl = wallpaperUrl;
              outerMedia.setAttribute('src', weLiveFrozenDataUrl);
              if (innerMedia && innerMedia.tagName === 'IMG') innerMedia.setAttribute('src', weLiveFrozenDataUrl);
              mediaStatus = 'we-live-paused';
            }
          }
        } catch {}
      }, 2200);
      return;
    }

    if (weLiveBlurTimer) {
      clearTimeout(weLiveBlurTimer);
      weLiveBlurTimer = 0;
    }
    if (weLiveFrozenDataUrl) {
      weLiveFrozenDataUrl = '';
      weLiveFrozenForUrl = '';
      if (outerMedia && outerMedia.tagName === 'IMG') outerMedia.setAttribute('src', wallpaperUrl);
      if (innerMedia && innerMedia.tagName === 'IMG') innerMedia.setAttribute('src', wallpaperUrl);
      mediaStatus = 'we-live-streaming';
    }
  };

  const syncPlayback = () => {
    if (activeKind === 'live') {
      startLiveLoop();
      return;
    }
    if (activeKind === 'image' && isWeLiveUrl(wallpaperUrl)) {
      syncWeLivePlayback();
      return;
    }
    if (activeKind !== 'video' || !currentView) {
      stopVideoMirror();
      return;
    }
    const paused = shouldPauseMotion();
    const rate = Math.max(0.25, Math.min(2.0, (Number(currentView.videoRate) || 100) / 100));
    const outerVis = Boolean(outerLayer && outerLayer.style.display !== 'none');
    const innerVis = Boolean(innerLayer && innerLayer.style.display !== 'none');
    const anyVis = outerVis || innerVis;

    if (outerMedia && outerMedia.tagName === 'VIDEO') {
      if (Math.abs((outerMedia.playbackRate || 1) - rate) > 0.01) outerMedia.playbackRate = rate;
      if (paused || !anyVis) {
        if (!outerMedia.paused) {
          try { outerMedia.pause(); } catch {}
        }
      } else if (outerMedia.paused) {
        const p = outerMedia.play?.();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    }
    startVideoMirror();
  };

  const updateClipPaths = () => {
    if (!outerLayer || !innerLayer || !currentView) return;
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const innerOp = Math.max(0, Math.min(100, Number(currentView.innerOpacity) || 0)) / 100;
    const outerOp = Math.max(0, Math.min(100, Number(currentView.outerOpacity) || 0)) / 100;

    if (innerOp === outerOp) {
      resizeObserver?.disconnect();
      observedPane = null;
      outerLayer.style.display = outerOp > 0 ? 'block' : 'none';
      outerLayer.style.opacity = String(outerOp);
      outerLayer.style.clipPath = 'none';
      innerLayer.style.display = 'none';
      syncPlayback();
      return;
    }

    const pane = findInnerPane();
    if (pane !== observedPane) {
      resizeObserver?.disconnect();
      observedPane = pane;
      if (pane && typeof ResizeObserver === 'function') {
        resizeObserver = new ResizeObserver(scheduleClipUpdate);
        resizeObserver.observe(pane);
        if (pane.parentElement && pane.parentElement !== document.body) resizeObserver.observe(pane.parentElement);
      }
    }

    if (!pane) {
      const op = Math.max(innerOp, outerOp);
      outerLayer.style.display = op > 0 ? 'block' : 'none';
      outerLayer.style.opacity = String(op);
      outerLayer.style.clipPath = 'none';
      innerLayer.style.display = 'none';
      syncPlayback();
      return;
    }

    const { l, t, ri, b, radius } = measureInnerBox(pane);
    const hole = roundedRectPath(l, t, ri, b, radius);

    if (outerOp > 0) {
      outerLayer.style.display = 'block';
      outerLayer.style.opacity = String(outerOp);
      outerLayer.style.clipPath = \`path(evenodd, "M 0 0 H \${vw} V \${vh} H 0 Z \${hole}")\`;
    } else {
      outerLayer.style.display = 'none';
    }

    if (innerOp > 0) {
      innerLayer.style.display = 'block';
      innerLayer.style.opacity = String(innerOp);
      innerLayer.style.clipPath = \`inset(\${t}px \${Math.max(0, vw - ri)}px \${Math.max(0, vh - b)}px \${l}px round \${radius}px)\`;
    } else {
      innerLayer.style.display = 'none';
    }
    syncPlayback();
  };

  const scheduleClipUpdate = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      updateClipPaths();
    });
  };

  const onVisibilityChange = () => syncPlayback();
  const onWindowFocus = () => {
    clearTimeout(blurTimer);
    windowFocused = true;
    syncPlayback();
  };
  const onWindowBlur = () => {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      windowFocused = typeof document.hasFocus === 'function' ? document.hasFocus() : false;
      syncPlayback();
    }, 120);
  };

  const createMediaElement = (kind, isPrimary) => {
    if (kind === 'live') {
      const c = document.createElement('canvas');
      c.className = 'hjw-media';
      return c;
    }
    if (kind === 'video') {
      if (!isPrimary) {
        const mc = document.createElement('canvas');
        mc.className = 'hjw-media hjw-video-mirror';
        return mc;
      }
      const v = document.createElement('video');
      v.className = 'hjw-media';
      v.muted = true;
      v.defaultMuted = true;
      v.loop = true;
      v.autoplay = true;
      v.playsInline = true;
      v.preload = 'auto';
      v.disablePictureInPicture = true;
      v.setAttribute('muted', '');
      v.setAttribute('loop', '');
      v.setAttribute('playsinline', '');
      const onReady = () => {
        mediaStatus = 'video-playing';
        styleMedia(outerMedia);
        styleMedia(innerMedia);
        drawVideoMirrorFrame();
        startVideoMirror();
        finishPendingReveal();
      };
      v.addEventListener('loadedmetadata', () => {
        styleMedia(outerMedia);
        styleMedia(innerMedia);
      });
      v.addEventListener('loadeddata', onReady);
      v.addEventListener('playing', onReady);
      v.addEventListener('seeked', drawVideoMirrorFrame);
      v.addEventListener('error', () => {
        if (activeKind !== 'video') return;
        stopVideoMirror();
        mediaStatus = fallbackUrl ? 'video-fallback' : 'video-error';
        if (fallbackUrl) {
          activeKind = 'image';
          rebuildMediaNodes();
          render();
        } else {
          finishPendingReveal();
        }
      });
      return v;
    }
    const img = document.createElement('img');
    img.className = 'hjw-media';
    img.alt = '';
    img.decoding = 'async';
    if (isPrimary) {
      img.addEventListener('load', () => {
        if (isWeLiveUrl(wallpaperUrl)) {
          if (mediaStatus !== 'we-live-paused') mediaStatus = 'we-live-streaming';
        } else if (mediaStatus !== 'video-fallback') {
          mediaStatus = 'image-ready';
        }
        styleMedia(outerMedia);
        styleMedia(innerMedia);
        finishPendingReveal();
      });
      img.addEventListener('error', () => {
        if (fallbackUrl && img.getAttribute('src') !== fallbackUrl) {
          mediaStatus = 'image-fallback';
          img.src = fallbackUrl;
          if (innerMedia && innerMedia.tagName === 'IMG') innerMedia.src = fallbackUrl;
        } else {
          mediaStatus = 'image-error';
          finishPendingReveal();
        }
      });
    }
    return img;
  };

  const buildStageDom = ({ startHidden = false } = {}) => {
    stageEl = document.createElement('div');
    stageEl.className = 'hjw-stage';
    stageEl.style.opacity = startHidden ? '0' : '1';

    outerLayer = document.createElement('div');
    outerLayer.className = 'hjw-layer';
    outerVignette = document.createElement('div');
    outerVignette.className = 'hjw-vignette';

    innerLayer = document.createElement('div');
    innerLayer.className = 'hjw-layer';
    innerVignette = document.createElement('div');
    innerVignette.className = 'hjw-vignette';

    outerMedia = createMediaElement(activeKind, true);
    innerMedia = createMediaElement(activeKind, false);
    outerLayer.append(outerMedia, outerVignette);
    innerLayer.append(innerMedia, innerVignette);
    stageEl.append(outerLayer, innerLayer);
    rootEl.appendChild(stageEl);
    if (startHidden) scheduleRevealStage();
  };

  const rebuildMediaNodes = () => {
    if (!outerLayer || !innerLayer) return;
    stopVideoMirror();
    destroyLiveEngine();
    releaseMediaElement(outerMedia);
    releaseMediaElement(innerMedia);
    outerMedia = createMediaElement(activeKind, true);
    innerMedia = createMediaElement(activeKind, false);
    outerLayer.replaceChildren(outerMedia, outerVignette);
    innerLayer.replaceChildren(innerMedia, innerVignette);
  };

  const buildCssFilter = () => {
    if (!currentView) return 'none';
    const blur = Number.isFinite(currentView.blur) ? currentView.blur : 0;
    const brightness = Number.isFinite(currentView.brightness) ? currentView.brightness : 100;
    const contrast = Number.isFinite(currentView.contrast) ? currentView.contrast : 100;
    const saturation = Number.isFinite(currentView.saturation) ? currentView.saturation : 100;
    const parts = [];
    if (blur > 0) parts.push(\`blur(\${blur}px)\`);
    if (brightness !== 100) parts.push(\`brightness(\${(brightness / 100).toFixed(2)})\`);
    if (contrast !== 100) parts.push(\`contrast(\${(contrast / 100).toFixed(2)})\`);
    if (saturation !== 100) parts.push(\`saturate(\${(saturation / 100).toFixed(2)})\`);
    return parts.length ? parts.join(' ') : 'none';
  };

  const styleVignette = el => {
    if (!el || !currentView) return;
    const v = Math.max(0, Math.min(100, Number(currentView.vignette) || 0));
    if (v <= 0) {
      el.style.opacity = '0';
      el.style.background = 'none';
      return;
    }
    const alpha = Math.min(0.92, (v / 100) * 0.90);
    const blend = effectiveBlendMode();
    const rgb = blend === 'multiply' ? '255,255,255' : '0,0,0';
    const innerStop = Math.round(48 - (v / 100) * 26); // 48% -> 22%
    el.style.opacity = '1';
    el.style.background = \`radial-gradient(ellipse at 50% 48%, rgba(\${rgb},0) \${innerStop}%, rgba(\${rgb},\${(alpha * 0.52).toFixed(3)}) 74%, rgba(\${rgb},\${alpha.toFixed(3)}) 100%)\`;
  };

  const resolveObjectFit = el => {
    const mode = currentView?.fitMode || 'auto';
    if (mode === 'cover' || mode === 'contain') return mode;
    const nw = el?.tagName === 'VIDEO' ? (el.videoWidth || 0) : (el?.naturalWidth || 0);
    const nh = el?.tagName === 'VIDEO' ? (el.videoHeight || 0) : (el?.naturalHeight || 0);
    if (nw > 0 && nh > 0) {
      const vw = window.innerWidth || 1200;
      const vh = window.innerHeight || 800;
      const imgAspect = nw / nh;
      const winAspect = vw / vh;
      // Square or portrait media on a wide window: switch to contain so subjects aren't zoomed in & chopped!
      if (winAspect >= 1.2 && imgAspect < 1.22) return 'contain';
    }
    return 'cover';
  };

  const styleMedia = el => {
    if (!el || !currentView) return;
    const blur = Number.isFinite(currentView.blur) ? currentView.blur : 0;
    const pad = blur * 2;
    el.style.top = pad > 0 ? \`-\${pad}px\` : '0';
    el.style.left = pad > 0 ? \`-\${pad}px\` : '0';
    el.style.width = pad > 0 ? \`calc(100% + \${pad * 2}px)\` : '100%';
    el.style.height = pad > 0 ? \`calc(100% + \${pad * 2}px)\` : '100%';
    el.style.filter = buildCssFilter();

    if (activeKind === 'live') {
      el.style.transform = 'none';
      return;
    }

    if (el.classList?.contains('hjw-video-mirror')) {
      const fit = resolveObjectFit(outerMedia);
      const fx = Number.isFinite(currentView.focusX) ? currentView.focusX : 50;
      const fy = Number.isFinite(currentView.focusY) ? currentView.focusY : 50;
      const zoom = Number.isFinite(currentView.zoom) ? currentView.zoom : 100;
      el.style.objectFit = fit;
      el.style.objectPosition = \`\${fx}% \${fy}%\`;
      el.style.transformOrigin = \`\${fx}% \${fy}%\`;
      el.style.transform = zoom !== 100 ? \`scale(\${(zoom / 100).toFixed(3)})\` : 'none';
      return;
    }

    const baseTargetSrc = activeKind === 'video' ? wallpaperUrl : (mediaKind === 'video' && fallbackUrl ? fallbackUrl : wallpaperUrl);
    const targetSrc = (isWeLiveUrl(baseTargetSrc) && weLiveFrozenForUrl === baseTargetSrc && weLiveFrozenDataUrl)
      ? weLiveFrozenDataUrl
      : baseTargetSrc;
    if (el.getAttribute('src') !== targetSrc) {
      el.setAttribute('src', targetSrc);
      if (el.tagName === 'VIDEO') {
        try { el.load(); } catch {}
      }
    }
    const fit = resolveObjectFit(el);
    const fx = Number.isFinite(currentView.focusX) ? currentView.focusX : 50;
    const fy = Number.isFinite(currentView.focusY) ? currentView.focusY : 50;
    const zoom = Number.isFinite(currentView.zoom) ? currentView.zoom : 100;
    el.style.objectFit = fit;
    el.style.objectPosition = \`\${fx}% \${fy}%\`;
    el.style.transformOrigin = \`\${fx}% \${fy}%\`;
    el.style.transform = zoom !== 100 ? \`scale(\${(zoom / 100).toFixed(3)})\` : 'none';
  };

  const stopObservers = () => {
    themeObserver?.disconnect();
    themeObserver = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
    observedPane = null;
    if (resizeBound) {
      resizeBound = false;
      window.removeEventListener('resize', scheduleClipUpdate);
    }
    if (visBound) {
      visBound = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (focusBound) {
      focusBound = false;
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('blur', onWindowBlur);
    }
    clearTimeout(blurTimer);
    blurTimer = 0;
    clearTimeout(weLiveBlurTimer);
    weLiveBlurTimer = 0;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    stopVideoMirror();
  };

  const clearDom = () => {
    clearTimeout(fadeOutTimer);
    fadeOutTimer = 0;
    weLiveFrozenDataUrl = '';
    weLiveFrozenForUrl = '';
    if (pendingReveal) {
      clearTimeout(pendingReveal.timer);
      pendingReveal = null;
    }
    stopObservers();
    cleanupAllGhosts();
    destroyLiveEngine();
    releaseMediaElement(outerMedia);
    releaseMediaElement(innerMedia);
    document.getElementById(ROOT_ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();
    rootEl = stageEl = outerLayer = outerMedia = outerVignette = innerLayer = innerMedia = innerVignette = styleEl = null;
    mediaStatus = 'idle';
  };

  const fadeOutAndClear = () => {
    if (!rootEl || !rootEl.isConnected) {
      clearDom();
      return;
    }
    clearTimeout(fadeOutTimer);
    rootEl.style.opacity = '0';
    fadeOutTimer = setTimeout(() => {
      fadeOutTimer = 0;
      clearDom();
    }, 300);
  };

  const resolveDesiredKind = () => {
    if (mediaKind === 'video') return activeKind === 'image' && mediaStatus === 'video-fallback' ? 'image' : 'video';
    if (wallpaperUrl.includes('/api/we-live')) return 'image';
    if (currentView && currentView.liveEffect && currentView.liveEffect !== 'off') return 'live';
    return 'image';
  };

  const expectedTag = kind => (kind === 'live' ? 'CANVAS' : kind === 'video' ? 'VIDEO' : 'IMG');

  const render = ({ crossfade = false } = {}) => {
    activeKind = resolveDesiredKind();
    const effectiveUrl = activeKind === 'video' ? wallpaperUrl : (mediaKind === 'video' && fallbackUrl ? fallbackUrl : wallpaperUrl);
    const active = Boolean(currentView && effectiveUrl && (currentView.innerOpacity > 0 || currentView.outerOpacity > 0));
    if (!active) {
      fadeOutAndClear();
      return;
    }

    if (fadeOutTimer) {
      clearTimeout(fadeOutTimer);
      fadeOutTimer = 0;
    }

    if (!themeObserver && typeof MutationObserver === 'function' && document.documentElement) {
      themeObserver = new MutationObserver(() => render());
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
    }
    if (!resizeBound) {
      resizeBound = true;
      window.addEventListener('resize', scheduleClipUpdate, { passive: true });
    }
    if (!visBound) {
      visBound = true;
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (!focusBound) {
      focusBound = true;
      windowFocused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
      window.addEventListener('focus', onWindowFocus);
      window.addEventListener('blur', onWindowBlur);
    }
    if (!styleEl || !styleEl.isConnected) {
      styleEl = document.getElementById(STYLE_ID) || document.createElement('style');
      styleEl.id = STYLE_ID;
      styleEl.textContent = CSS_TEXT;
      (document.head || document.documentElement).appendChild(styleEl);
    }

    const freshRoot = !rootEl || !rootEl.isConnected;
    if (freshRoot) {
      rootEl = document.getElementById(ROOT_ID) || document.createElement('div');
      rootEl.id = ROOT_ID;
      rootEl.setAttribute('aria-hidden', 'true');
      rootEl.style.opacity = '0';
      rootEl.replaceChildren();
      if (document.body) document.body.appendChild(rootEl);
      buildStageDom({ startHidden: false });
      requestAnimationFrame(() => {
        if (rootEl && rootEl.isConnected) rootEl.style.opacity = '1';
      });
    } else {
      rootEl.style.opacity = '1';
      if (crossfade && stageEl && stageEl.isConnected) {
        promoteCurrentStageToGhost();
        buildStageDom({ startHidden: true });
      } else if (!stageEl || !stageEl.isConnected) {
        buildStageDom({ startHidden: false });
      } else if (!outerMedia || outerMedia.tagName !== expectedTag(activeKind)) {
        rebuildMediaNodes();
      }
    }

    rootEl.style.mixBlendMode = effectiveBlendMode();
    styleMedia(outerMedia);
    styleMedia(innerMedia);
    styleVignette(outerVignette);
    styleVignette(innerVignette);
    if (activeKind === 'live') {
      ensureLiveEngine();
    } else {
      destroyLiveEngine();
    }
    updateClipPaths();
  };

  globalThis.__antigravityWallpaper = {
    applyMediaAndView(media, view, sig) {
      const next = media && typeof media === 'object' ? media : {};
      const nextKey = String(next.key || '');
      const shouldCrossfade = Boolean(rootEl && rootEl.isConnected && wallpaperKey && nextKey && nextKey !== wallpaperKey);
      clearTimeout(weLiveBlurTimer);
      weLiveBlurTimer = 0;
      weLiveFrozenDataUrl = '';
      weLiveFrozenForUrl = '';
      currentView = view && typeof view === 'object' ? view : null;
      currentSig = String(sig || 'off');
      mediaKind = next.kind === 'video' ? 'video' : 'image';
      activeKind = mediaKind;
      wallpaperKey = nextKey;
      wallpaperUrl = String(next.url || '');
      fallbackUrl = String(next.fallbackUrl || '');
      mediaStatus = mediaKind === 'video'
        ? 'video-loading'
        : (isWeLiveUrl(wallpaperUrl) ? 'we-live-loading' : 'image-loading');
      render({ crossfade: shouldCrossfade });
      return true;
    },
    applyMedia(media) {
      const next = media && typeof media === 'object' ? media : {};
      const nextKey = String(next.key || '');
      const shouldCrossfade = Boolean(rootEl && rootEl.isConnected && wallpaperKey && nextKey && nextKey !== wallpaperKey);
      clearTimeout(weLiveBlurTimer);
      weLiveBlurTimer = 0;
      weLiveFrozenDataUrl = '';
      weLiveFrozenForUrl = '';
      mediaKind = next.kind === 'video' ? 'video' : 'image';
      activeKind = mediaKind;
      wallpaperKey = nextKey;
      wallpaperUrl = String(next.url || '');
      fallbackUrl = String(next.fallbackUrl || '');
      mediaStatus = mediaKind === 'video'
        ? 'video-loading'
        : (isWeLiveUrl(wallpaperUrl) ? 'we-live-loading' : 'image-loading');
      render({ crossfade: shouldCrossfade });
      return true;
    },
    applyImage(key, url) {
      return this.applyMedia({ kind: 'image', key, url, fallbackUrl: '' });
    },
    applyView(view, sig) {
      currentView = view && typeof view === 'object' ? view : null;
      currentSig = String(sig || 'off');
      render();
      return true;
    },
    clear() {
      currentView = null;
      currentSig = 'off';
      wallpaperKey = '';
      wallpaperUrl = '';
      fallbackUrl = '';
      mediaKind = 'image';
      activeKind = 'image';
      fadeOutAndClear();
      return true;
    },
    state() {
      let width = 0;
      let height = 0;
      let fps = 0;
      if (activeKind === 'video' && outerMedia?.tagName === 'VIDEO') {
        width = outerMedia.videoWidth || 0;
        height = outerMedia.videoHeight || 0;
        fps = videoMirrorFps || 0;
      } else if (activeKind === 'live' && live) {
        width = outerMedia?.width || live.img?.naturalWidth || 0;
        height = outerMedia?.height || live.img?.naturalHeight || 0;
        fps = live.measuredFps || 0;
      } else if (outerMedia?.tagName === 'IMG') {
        width = outerMedia.naturalWidth || 0;
        height = outerMedia.naturalHeight || 0;
        fps = isWeLiveUrl(wallpaperUrl) && mediaStatus === 'we-live-streaming' ? 24 : 0;
      }
      return {
        sig: currentSig,
        wallpaperKey,
        mediaKind,
        activeKind,
        mediaStatus,
        paused: shouldPauseMotion(),
        autoPaused: isAutoPaused(),
        fps,
        width,
        height,
        singleDecoder: activeKind === 'video',
        mounted: Boolean(rootEl && rootEl.isConnected),
      };
    },
    dispose() {
      currentView = null;
      currentSig = 'off';
      wallpaperKey = '';
      wallpaperUrl = '';
      fallbackUrl = '';
      mediaKind = 'image';
      activeKind = 'image';
      clearDom();
      delete globalThis.__antigravityWallpaper;
      return true;
    },
  };
  return true;
})();`;
}
