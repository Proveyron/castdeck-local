// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Módulo de estúdio nativo Cast AR: rastreamento planar/ponto em tempo real, overlay RGBA transparente,
// recorte só no gramado, logo 3D em relevo e integração direta com o pack esportivo (31 modalidades).

import { Plane, map, mul, inv, resized, homography, boxCorners, I } from '../ar/planar.js';
import { PointTracker } from '../ar/point-tracker.js';
import { createWarpProjector, grassKey, createDemoFieldCanvas, safeHomographyArea } from '../ar/warp.js';
import { buildEmblem, drawRelief } from '../ar/emblem3d.js';
import { CATALOG, FORMATIONS, INCIDENTS, isSoccer, scenesFor, preset, validProject, clockText, importRoster } from '../ar/sports-pack.js';
import { AR_W, AR_H, AR_TYPES, isHudType, drawArGraphic, readCastDeckSports } from '../ar/graphics.js';

const W = AR_W || 1280;
const H = AR_H || 720;
const PLANE_W = 448;
const PLANE_H = 252;
const POINT_W = 320;
const POINT_H = 180;
const GRASS_W = 448;
const GRASS_H = 252;
const DEMO_W = 1440;
const DEMO_H = 810;
const MIN_BOX_W = 120;
const MIN_BOX_H = 68;
const HOLD_MS = 120;
const FADE_MS = 130;
const SAVE_DEBOUNCE_MS = 280;

const AR_SRC_PGM = 'ar:pgm';
const AR_SRC_OVERLAY = 'ar:overlay';
const AR_SRC_VIRTUAL = 'ar:virtual';

const SWATCHES = ['#7c5cff', '#00d4ff', '#16a34a', '#eab308', '#f97316', '#ef4444', '#ec4899', '#f8fafc'];

const clamp = (v, min, max, fallback = min) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const createElCanvas = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

const isIdent = (m) => {
  if (!Array.isArray(m) || m.length !== 9) return true;
  const ref = I();
  for (let i = 0; i < 9; i++) {
    if (Math.abs(m[i] - ref[i]) > 1e-4) return false;
  }
  return true;
};

// Valida se 4 cantos formam um quadrilátero convexo horário com área segura para homografia.
function isValidQuad(pts) {
  if (!Array.isArray(pts) || pts.length !== 4) return false;
  const clean = pts.map((p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p?.x), Number(p?.y)]));
  if (clean.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return false;
  return safeHomographyArea(clean) >= 2400;
}

// Reordena no sentido horário se o operador clicou fora de ordem e rejeita quads côncavos/degenerados.
function normalizeQuad(pts) {
  const clean = pts.map((p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p?.x), Number(p?.y)]));
  if (isValidQuad(clean)) return clean;
  const cx = clean.reduce((s, p) => s + p[0], 0) / 4;
  const cy = clean.reduce((s, p) => s + p[1], 0) / 4;
  const sorted = [...clean].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  return isValidQuad(sorted) ? sorted : null;
}

function iterSources(sources) {
  if (!sources) return [];
  if (sources instanceof Map) return [...sources.values()];
  if (Array.isArray(sources)) return sources;
  if (typeof sources === 'object') return Object.values(sources);
  return [];
}

function hasAnyArSource(S) {
  return iterSources(S?.sources).some((s) => s && String(s.id || '').startsWith('ar:'));
}

function listScenes(S) {
  const seen = new Set();
  const out = [];
  for (const pool of [S?.brand?.productionScenes, S?.brand?.scenes, S?.scenes]) {
    if (!Array.isArray(pool)) continue;
    for (const sc of pool) {
      if (!sc || !sc.id || seen.has(sc.id)) continue;
      seen.add(sc.id);
      out.push(sc);
    }
  }
  return out;
}

function getCatalogList() {
  return Object.values(CATALOG || {});
}

function getScenesList(sportId) {
  const def = CATALOG[sportId] || CATALOG.futebol;
  return scenesFor(def).map(([key, label], idx) => ({ idx, key, label }));
}

function cloneProject(p) {
  return structuredClone(p);
}

function createDefaultSport() {
  return preset('futebol');
}

function defaultConfig() {
  return {
    inputId: 'demo',
    outputMode: 'composite',
    directPgm: false,
    type: 'logo3d',
    trackMode: 'plane',
    perspective: true,
    smooth: 0.32,
    lossProtect: true,
    fixedHud: true,
    grassOnly: false,
    grassThreshold: 24,
    showGuides: true,
    region: null,
    quad: null,
    point: null,
    art: {
      title: 'CAST AR',
      headline: 'Ao vivo no estúdio',
      subtitle: 'Grafismo em realidade aumentada',
      sponsor: 'FLUE.LIVE',
      tag: 'AO VIVO',
      color: '#7c5cff',
      logo: '',
      shape: 'shield',
      spin: -18,
      depth: 34,
      autoSpin: true,
      scale: 1,
      x: 0,
      y: 0,
      rot: 0,
    },
    sport: createDefaultSport(),
  };
}

function hydrateConfig(raw) {
  const base = defaultConfig();
  if (!raw || typeof raw !== 'object') return base;
  const art = { ...base.art, ...(raw.art && typeof raw.art === 'object' ? raw.art : {}) };
  let sport = base.sport;
  if (raw.sport && typeof raw.sport === 'object') {
    try {
      sport = validProject(cloneProject(raw.sport));
    } catch {
      sport = base.sport;
    }
  }
  const region = raw.region && Number.isFinite(raw.region.w) && raw.region.w >= MIN_BOX_W && Number.isFinite(raw.region.h) && raw.region.h >= MIN_BOX_H
    ? { x: clamp(raw.region.x, 0, W - MIN_BOX_W, 0), y: clamp(raw.region.y, 0, H - MIN_BOX_H, 0), w: clamp(raw.region.w, MIN_BOX_W, W, W), h: clamp(raw.region.h, MIN_BOX_H, H, H) }
    : null;
  const quad = Array.isArray(raw.quad) && raw.quad.length === 4 && isValidQuad(raw.quad)
    ? raw.quad.map((p) => [Number(p[0]), Number(p[1])])
    : null;
  const point = raw.point && Number.isFinite(raw.point.x) && Number.isFinite(raw.point.y)
    ? { x: clamp(raw.point.x, 0, W, W / 2), y: clamp(raw.point.y, 0, H, H / 2) }
    : null;
  return {
    inputId: String(raw.inputId || 'demo'),
    outputMode: raw.outputMode === 'overlay' ? 'overlay' : 'composite',
    // Por segurança broadcast, o envio direto ao PGM sempre inicia desativado ao abrir o estúdio.
    directPgm: false,
    type: AR_TYPES.some((t) => t.id === raw.type) ? raw.type : 'logo3d',
    trackMode: ['fixed', 'point', 'plane', 'orbit'].includes(raw.trackMode) ? raw.trackMode : 'plane',
    perspective: raw.perspective !== false,
    smooth: clamp(raw.smooth, 0, 0.9, 0.32),
    lossProtect: raw.lossProtect !== false,
    fixedHud: raw.fixedHud !== false,
    grassOnly: !!raw.grassOnly,
    grassThreshold: clamp(raw.grassThreshold, 6, 60, 24),
    showGuides: raw.showGuides !== false,
    region,
    quad,
    point,
    art,
    sport,
  };
}

function lumaFromRgba(bytes, outBuf) {
  const n = bytes.length >> 2;
  const gray = outBuf && outBuf.length === n ? outBuf : new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    gray[i] = (bytes[j] * 77 + bytes[j + 1] * 150 + bytes[j + 2] * 29) >> 8;
  }
  return gray;
}

function safeIcon(icons, key, fallbackSvg) {
  return icons?.[key] || fallbackSvg;
}

const shortTypeDesc = {
  logo3d: 'Relevo em perspectiva',
  banner: 'Marca presa no piso',
  scoreboard: 'Placar ao vivo',
  lower: 'Tarja informativa',
  versus: 'Cartão de duelo',
  image: 'PNG/WebP rastreado',
  sport: '31 modalidades e 17 cenas',
};

export function createCastAr({ S, comp, $, $$, esc, toast, icons, modal, saveStudio, readImage, pickFile, addArSource, removeSource, onChange, switcherPreview, switcherCut, switcherAuto } = {}) {
  const brand = () => (S ? (S.brand ||= {}) : {});
  const cfg = hydrateConfig(brand().castAr);

  // Nunca inicia no ar automaticamente ao carregar o estúdio.
  let air = false;
  let isOpen = false;
  let hostMode = null; // null | 'popout' | 'float' | 'modal'
  let hostWin = null;
  let hostDoc = null;
  let popWin = null;
  let floatEl = null;
  let floatDragClean = null;
  let extWin = null;
  let extBridge = null;
  let extLastPush = 0;
  let lastAutoLockAt = 0;
  let arenaImg = null;
  let cageImg = null;
  let arenaLoaded = false;
  let cageLoaded = false;
  let activeTab = 'tracking';
  let frozen = false;
  let clockRunning = false;
  let pickMode = null; // null | 'region' | 'quad'
  let dragStart = null;
  let dragCur = null;
  let quadDraft = [];
  let needRefCapture = true;
  let saveTimer = 0;
  let rafId = 0;
  let lastFrameAt = 0;
  let simTime = 0;
  let clockTickAt = 0;
  let modalCard = null;
  let closeModalFn = null;
  let guidesCanvas = null;
  let guidesCtx = null;
  let previewHost = null;
  let onKeyCapture = null;
  let onFsChange = null;
  let pgmFeedbackWarn = false;
  let lastUiSync = 0;
  let lastRosterMsg = '';
  let lastClosedToastAt = 0;
  let lastBlockedToastAt = 0;

  const isArId = (v) => typeof v === 'string' && v.startsWith('ar:');
  const isActiveWindow = () => !!((extWin && !extWin.closed && extBridge) || (popWin && !popWin.closed) || floatEl || (isOpen && hostMode === 'modal'));

  function warnNeedWindow() {
    const now = Date.now();
    if (now - lastBlockedToastAt < 1200) return;
    lastBlockedToastAt = now;
    toast?.('Abra a janela do Cast AR antes de enviar ao ar.', 'warn');
  }

  function clearOutputCanvases() {
    compOutCtx.clearRect(0, 0, W, H);
    overlayCtx.clearRect(0, 0, W, H);
  }

  const activeOutputs = new Set();
  const listeners = new Set();
  let userRemovedPgm = false;

  // Canvases persistentes de saída (1280×720) — zero alocação por frame.
  const compOutCanvas = createElCanvas(W, H);
  const compOutCtx = compOutCanvas.getContext('2d', { alpha: false });
  const overlayCanvas = createElCanvas(W, H);
  const overlayCtx = overlayCanvas.getContext('2d', { alpha: true });
  const virtualOutCanvas = createElCanvas(W, H);
  const virtualOutCtx = virtualOutCanvas.getContext('2d', { alpha: false });
  let extVirtualCanvas = null;

  // Camadas intermediárias de entrada, arte e warp.
  const inputCanvas = createElCanvas(W, H);
  const inputCtx = inputCanvas.getContext('2d');
  const artCanvas = createElCanvas(W, H);
  const artCtx = artCanvas.getContext('2d', { alpha: true });
  const layerCanvas = createElCanvas(W, H);
  const layerCtx = layerCanvas.getContext('2d', { alpha: true });

  // Buffers reduzidos para tracking (448×252 / 320×180) e chave de gramado.
  const planeCanvas = createElCanvas(PLANE_W, PLANE_H);
  const planeCtx = planeCanvas.getContext('2d', { willReadFrequently: true });
  const pointCanvas = createElCanvas(POINT_W, POINT_H);
  const pointCtx = pointCanvas.getContext('2d', { willReadFrequently: true });
  const grassSrcCanvas = createElCanvas(GRASS_W, GRASS_H);
  const grassSrcCtx = grassSrcCanvas.getContext('2d', { willReadFrequently: true });
  const grassMaskCanvas = createElCanvas(GRASS_W, GRASS_H);
  const grassMaskCtx = grassMaskCanvas.getContext('2d', { alpha: true });
  const grassMaskData = grassMaskCtx.createImageData(GRASS_W, GRASS_H);

  let planeGray = new Uint8Array(PLANE_W * PLANE_H);

  // Motores nativos de rastreamento, projeção homográfica e campo demo procedural.
  const planeTracker = new Plane(PLANE_W, PLANE_H);
  const pointTracker = new PointTracker(POINT_W, POINT_H);
  const warpProjector = createWarpProjector(W, H);
  // Carrega os cenários fotorrealistas reais (/ar-studio/arena.png e /ar-studio/cage.png) p/ prévia rica antes mesmo de abrir a janela.
  function ensureBackdropAssets() {
    if (typeof Image === 'undefined') return;
    if (!arenaImg) {
      arenaImg = new Image();
      arenaImg.onload = () => { arenaLoaded = true; if (!rafId) renderFrame(); };
      arenaImg.src = '/ar-studio/arena.png';
    }
    if (!cageImg) {
      cageImg = new Image();
      cageImg.onload = () => { cageLoaded = true; if (!rafId) renderFrame(); };
      cageImg.src = '/ar-studio/cage.png';
    }
  }
  ensureBackdropAssets();

  // Cache de imagem/emblema 3D para evitar rebuild por frame.
  let logoImg = null;
  let logoSrcLoaded = '';
  let emblemCache = null;
  let emblemSig = '';

  const tele = {
    status: 'FIXO',
    conf: 1,
    inliers: 0,
    total: 0,
    ms: 0,
    rms: 0,
    points: [],
    pointPos: null,
    H: I(),
    lostAt: 0,
    opacity: 1,
    hasRef: false,
  };

  // --- Persistência suave em S.brand.castAr (sem nunca salvar air: true) ---
  function persistNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (!S) return;
    brand().castAr = {
      inputId: cfg.inputId,
      outputMode: cfg.outputMode,
      directPgm: false,
      type: cfg.type,
      trackMode: cfg.trackMode,
      perspective: cfg.perspective,
      smooth: cfg.smooth,
      lossProtect: cfg.lossProtect,
      fixedHud: cfg.fixedHud,
      grassOnly: cfg.grassOnly,
      grassThreshold: cfg.grassThreshold,
      showGuides: cfg.showGuides,
      region: cfg.region ? { ...cfg.region } : null,
      quad: cfg.quad ? cfg.quad.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]) : null,
      point: cfg.point ? { x: Math.round(cfg.point.x), y: Math.round(cfg.point.y) } : null,
      art: { ...cfg.art },
      sport: cloneProject(cfg.sport),
    };
    try { saveStudio?.(); } catch { /* noop fora do navegador */ }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNow, SAVE_DEBOUNCE_MS);
  }

  function notify() {
    const snap = getPublicState();
    for (const fn of listeners) {
      try { fn(snap); } catch { /* isola falhas */ }
    }
    try { onChange?.(snap); } catch { /* isola falhas de ouvintes */ }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // Liga o overlay direto no compositor do PGM (zero feedback loop via _arCleanCanvas).
  if (comp && typeof comp === 'object') {
    comp.arOverlay = {
      get active() { return isActiveWindow() && air && !!cfg.directPgm && tele.opacity > 0.01; },
      get canvas() { return overlayCanvas; },
      wantClean: () => isActiveWindow() && cfg.inputId === 'pgm' && (air || isOpen || activeOutputs.size > 0),
    };
  }

  // --- Carregamento e cache de logo PNG/WebP + emblema 3D ---
  function ensureLogoImage(src) {
    const clean = String(src || '');
    if (!clean) {
      logoImg = null;
      logoSrcLoaded = '';
      emblemCache = null;
      emblemSig = '';
      return null;
    }
    if (clean === logoSrcLoaded) return logoImg;
    logoSrcLoaded = clean;
    logoImg = null;
    emblemCache = null;
    emblemSig = '';
    if (typeof Image === 'undefined') return null;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (logoSrcLoaded !== clean) return;
      logoImg = img;
      emblemCache = null;
      emblemSig = '';
    };
    img.onerror = () => {
      if (logoSrcLoaded !== clean) return;
      logoImg = null;
      toast?.('Não foi possível carregar a imagem do logo AR.', 'err');
    };
    img.src = clean;
    return logoImg;
  }

  function getCachedEmblem() {
    const label = String(cfg.art.title || 'AR').trim().slice(0, 8) || 'AR';
    const shape = cfg.art.shape === 'plate' ? 'plate' : 'shield';
    const color = cfg.art.color || '#7c5cff';
    const imgToken = logoImg?.naturalWidth ? `${logoSrcLoaded.length}:${logoImg.naturalWidth}` : 'vec';
    const sig = `${imgToken}|${label}|${shape}|${color}`;
    if (emblemCache && emblemSig === sig) return emblemCache;
    emblemSig = sig;
    try {
      emblemCache = buildEmblem({
        img: logoImg || null,
        label,
        color,
        accent: '#22d3ee',
        shape,
        size: 224,
      });
    } catch {
      emblemCache = null;
    }
    return emblemCache;
  }

  // --- Resolução de entradas (demo, pgm, fontes ao vivo exceto ar:*, cenas) ---
  function listInputOptions() {
    const opts = [
      { id: 'demo', label: 'Demo (Campo 3D Procedural)', group: 'Simulação' },
      { id: 'pgm', label: 'Programa (PGM)', group: 'Saída principal' },
    ];
    for (const s of iterSources(S?.sources)) {
      if (!s || !s.id || String(s.id).startsWith('ar:')) continue;
      opts.push({ id: s.id, label: s.label || s.name || s.id, group: 'Fontes ao vivo' });
    }
    for (const sc of listScenes(S)) {
      opts.push({ id: 'scene:' + sc.id, label: `Cena · ${sc.name || sc.id}`, group: 'Cenas' });
    }
    return opts;
  }

  function isPgmOnlyCastAr() {
    if (!comp) return false;
    if (comp.solo) return String(comp.solo).startsWith('ar:');
    if (comp.take && String(comp.take).startsWith('ar:')) {
      const stageList = Array.isArray(comp.stage) ? comp.stage.filter(Boolean) : [];
      if (!stageList.length || stageList.every((id) => String(id).startsWith('ar:'))) return true;
    }
    const activeIds = comp.freeScene
      ? (Array.isArray(comp.sceneIds) ? comp.sceneIds.filter(Boolean) : [])
      : (Array.isArray(comp.stage) ? comp.stage.filter(Boolean) : []);
    return activeIds.length > 0 && activeIds.every((id) => String(id).startsWith('ar:'));
  }

  function resolveInputDrawable(inputId) {
    if (!inputId || inputId === 'demo') return { kind: 'demo', el: null };
    if (inputId === 'pgm') {
      // Se o compositor já capturou o quadro limpo pré-AR, usa ele (ZERO feedback loop mesmo com AR no ar!).
      const cleanCv = comp?._arCleanCanvas;
      if (cleanCv && cleanCv.width > 0 && cleanCv.height > 0) return { kind: 'pgm', el: cleanCv };
      if (isPgmOnlyCastAr()) return { kind: 'feedback', el: null };
      return { kind: 'pgm', el: comp?.canvas || null };
    }
    if (String(inputId).startsWith('scene:')) {
      const scSrc = comp?.getSceneSource?.(inputId) || comp?.getRenderSource?.(inputId) || comp?.resolveSource?.(inputId);
      const el = scSrc?.el || scSrc?.canvas || (typeof HTMLCanvasElement !== 'undefined' && scSrc instanceof HTMLCanvasElement ? scSrc : null);
      return { kind: 'scene', el };
    }
    const s = S?.sources instanceof Map ? S.sources.get(inputId) : iterSources(S?.sources).find((x) => x?.id === inputId);
    const compSrc = comp?.sources instanceof Map ? comp.sources.get(inputId) : null;
    const src = s || compSrc;
    return { kind: 'source', el: src?.canvasEl || src?.el || src?.video || null };
  }

  function drawCover(ctx, el, tw, th) {
    if (!el) return false;
    const sw = el.videoWidth || el.naturalWidth || el.width || 0;
    const sh = el.videoHeight || el.naturalHeight || el.height || 0;
    if (!sw || !sh) return false;
    if (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement && el.readyState < 2) return false;
    const scale = Math.max(tw / sw, th / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.drawImage(el, (tw - dw) * 0.5, (th - dh) * 0.5, dw, dh);
    return true;
  }

  function drawFallbackBackdrop(ctx, msg) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0f172a');
    g.addColorStop(1, '#090d16');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
    ctx.font = '600 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg, W * 0.5, H * 0.5);
  }

  const demoFieldCanvas = createDemoFieldCanvas(DEMO_W, DEMO_H);
  function renderInputFrame(nowSec) {
    const resolved = resolveInputDrawable(cfg.inputId);
    pgmFeedbackWarn = resolved.kind === 'feedback';
    if (resolved.kind === 'demo') {
      const spId = String(cfg.sport?.sport || '');
      const isFightSp = ['mma', 'boxe', 'muay', 'kick', 'bjj', 'judo', 'wrestling'].includes(spId);
      const photoBg = (isFightSp && cageLoaded && cageImg?.naturalWidth) ? cageImg : (arenaLoaded && arenaImg?.naturalWidth ? arenaImg : null);
      if (photoBg) {
        drawCover(inputCtx, photoBg, W, H);
        return true;
      }
      if (demoFieldCanvas && demoFieldCanvas.width && demoFieldCanvas.height) {
        const pan = cfg.trackMode === 'orbit' ? Math.sin(nowSec * 0.55) * 62 : 0;
        const tilt = cfg.trackMode === 'orbit' ? Math.cos(nowSec * 0.37) * 28 : 0;
        const zoom = cfg.trackMode === 'orbit' ? 1.02 + Math.sin(nowSec * 0.28) * 0.04 : 1;
        const sw = W / zoom;
        const sh = H / zoom;
        const sx = clamp((DEMO_W - sw) * 0.5 + pan, 0, DEMO_W - sw, 0);
        const sy = clamp((DEMO_H - sh) * 0.5 + tilt, 0, DEMO_H - sh, 0);
        inputCtx.drawImage(demoFieldCanvas, sx, sy, sw, sh, 0, 0, W, H);
        return true;
      }
      drawFallbackBackdrop(inputCtx, 'Campo demo procedural indisponível');
      return false;
    }
    if (resolved.kind === 'feedback') {
      drawFallbackBackdrop(inputCtx, 'Aviso: PGM contém apenas Cast AR (evitado espelho infinito)');
      return false;
    }
    inputCtx.clearRect(0, 0, W, H);
    if (drawCover(inputCtx, resolved.el, W, H)) return true;
    drawFallbackBackdrop(inputCtx, 'Aguardando sinal de entrada…');
    return false;
  }

  // --- Pipeline de rastreamento ---
  function getActiveRegion448() {
    const reg = cfg.region || { x: 0, y: 0, w: W, h: H };
    const sx = PLANE_W / W;
    const sy = PLANE_H / H;
    return [
      Math.max(0, Math.round(reg.x * sx)),
      Math.max(0, Math.round(reg.y * sy)),
      Math.min(PLANE_W, Math.round((reg.x + reg.w) * sx)),
      Math.min(PLANE_H, Math.round((reg.y + reg.h) * sy)),
    ];
  }

  function buildOrbitH(nowSec) {
    const dx = Math.sin(nowSec * 0.55) * 58;
    const dy = Math.cos(nowSec * 0.37) * 18;
    const sc = 1 + Math.sin(nowSec * 0.28) * 0.05;
    const sk = Math.sin(nowSec * 0.55) * 0.00016;
    const cx = W * 0.5;
    const cy = H * 0.56;
    const T1 = [1, 0, -cx, 0, 1, -cy, 0, 0, 1];
    const P = [sc, sk * 220, dx, 0, sc * 0.96, dy, sk, 0.00009, 1];
    const T2 = [1, 0, cx, 0, 1, cy, 0, 0, 1];
    return mul(mul(T2, P), T1);
  }

  function initTrackerRef(hasVideo) {
    if (!hasVideo) return;
    if (cfg.trackMode === 'plane') {
      planeTracker.smooth = cfg.smooth;
      planeTracker.perspective = cfg.perspective;
      planeCtx.drawImage(inputCanvas, 0, 0, PLANE_W, PLANE_H);
      planeGray = lumaFromRgba(planeCtx.getImageData(0, 0, PLANE_W, PLANE_H).data, planeGray);
      const res = planeTracker.lock(planeGray, getActiveRegion448());
      tele.hasRef = !!res;
      tele.total = res?.total || 0;
      tele.inliers = res?.pts?.length || 0;
      tele.points = res?.pts ? res.pts.map((p) => ({ x: (p[2] / PLANE_W) * W, y: (p[3] / PLANE_H) * H, ok: true })) : [];
      tele.H = I();
      tele.conf = res ? 1 : 0;
      tele.status = res ? 'RASTREANDO' : 'BUSCANDO';
    } else if (cfg.trackMode === 'point') {
      pointCtx.drawImage(inputCanvas, 0, 0, POINT_W, POINT_H);
      const gray = pointTracker.gray(pointCtx.getImageData(0, 0, POINT_W, POINT_H).data);
      const pt = cfg.point || { x: W * 0.5, y: H * 0.55 };
      const px = (pt.x / W) * POINT_W;
      const py = (pt.y / H) * POINT_H;
      tele.hasRef = pointTracker.lock(gray, px, py);
      tele.pointPos = { x: (pointTracker.x / POINT_W) * W, y: (pointTracker.y / POINT_H) * H };
      tele.H = I();
      tele.status = tele.hasRef ? 'RASTREANDO' : 'BUSCANDO';
    }
    needRefCapture = false;
  }

  function updateLossState(status, conf, nowMs) {
    tele.status = status;
    tele.conf = clamp(conf, 0, 1, 0);
    if (status === 'PERDIDO') {
      if (!tele.lostAt) tele.lostAt = nowMs;
      if (!cfg.lossProtect) {
        tele.opacity = 0;
      } else {
        const dt = nowMs - tele.lostAt;
        if (dt <= HOLD_MS) tele.opacity = 1;
        else if (dt < HOLD_MS + FADE_MS) tele.opacity = 1 - (dt - HOLD_MS) / FADE_MS;
        else tele.opacity = 0;
      }
    } else {
      tele.lostAt = 0;
      tele.opacity = status === 'BUSCANDO' ? 0.85 : 1;
    }
  }

  function stepTracking(nowMs, nowSec, hasVideo) {
    if (frozen) {
      tele.status = 'CONGELADO';
      return;
    }
    if (cfg.trackMode === 'fixed') {
      tele.status = 'FIXO';
      tele.conf = 1;
      tele.inliers = 0;
      tele.total = 0;
      tele.rms = 0;
      tele.ms = 0;
      tele.points = [];
      tele.pointPos = null;
      tele.H = I();
      tele.lostAt = 0;
      tele.opacity = 1;
      return;
    }
    if (cfg.trackMode === 'orbit') {
      tele.status = 'SIMULADO';
      tele.conf = 1;
      tele.inliers = 4;
      tele.total = 4;
      tele.rms = 0;
      tele.ms = 0.2;
      tele.points = [];
      tele.pointPos = null;
      tele.H = buildOrbitH(nowSec);
      tele.lostAt = 0;
      tele.opacity = 1;
      return;
    }
    if (!hasVideo) {
      updateLossState('PERDIDO', 0, nowMs);
      return;
    }
    if (needRefCapture) {
      initTrackerRef(true);
      lastAutoLockAt = nowMs;
    } else if (!tele.hasRef && nowMs - lastAutoLockAt >= 650) {
      // Auto-lock suave quando a câmera/vídeo ganha textura após iniciar em tela escura ou borrada.
      initTrackerRef(true);
      lastAutoLockAt = nowMs;
    } else if (tele.status === 'PERDIDO' && tele.lostAt && nowMs - tele.lostAt >= 1400 && nowMs - lastAutoLockAt >= 650) {
      initTrackerRef(true);
      lastAutoLockAt = nowMs;
    }

    const t0 = performance.now();
    if (cfg.trackMode === 'point') {
      if (!tele.hasRef) {
        updateLossState('BUSCANDO', 0, nowMs);
        return;
      }
      pointCtx.drawImage(inputCanvas, 0, 0, POINT_W, POINT_H);
      const gray = pointTracker.gray(pointCtx.getImageData(0, 0, POINT_W, POINT_H).data);
      const delta = pointTracker.match(gray);
      tele.ms = Math.max(0, performance.now() - t0);
      if (delta) {
        const dx = (delta.dx / POINT_W) * W;
        const dy = (delta.dy / POINT_H) * H;
        tele.pointPos = { x: (pointTracker.x / POINT_W) * W, y: (pointTracker.y / POINT_H) * H };
        tele.points = [{ x: tele.pointPos.x, y: tele.pointPos.y, ok: true }];
        tele.H = [1, 0, dx, 0, 1, dy, 0, 0, 1];
        const conf = clamp(pointTracker.score, 0, 1, 0.85);
        tele.inliers = 1;
        tele.total = 1;
        tele.rms = 0;
        updateLossState(conf >= 0.72 ? 'RASTREANDO' : 'INSTÁVEL', conf, nowMs);
      } else {
        tele.inliers = 0;
        tele.total = 1;
        tele.points = [];
        updateLossState('PERDIDO', Math.max(0, pointTracker.score || 0), nowMs);
      }
      return;
    }

    if (cfg.trackMode === 'plane') {
      planeTracker.smooth = cfg.smooth;
      planeTracker.perspective = cfg.perspective;
      if (!tele.hasRef) {
        updateLossState('BUSCANDO', 0, nowMs);
        return;
      }
      planeCtx.drawImage(inputCanvas, 0, 0, PLANE_W, PLANE_H);
      planeGray = lumaFromRgba(planeCtx.getImageData(0, 0, PLANE_W, PLANE_H).data, planeGray);
      const res = planeTracker.update(planeGray);
      tele.ms = Math.max(0, performance.now() - t0);
      if (res && Array.isArray(res.m)) {
        const sx = W / PLANE_W;
        const sy = H / PLANE_H;
        tele.H = resized(res.m, sx);
        tele.points = (res.pts || []).map((p) => ({ x: p[2] * sx, y: p[3] * sy, ok: true }));
        tele.inliers = res.pts?.length || 0;
        tele.total = res.total || tele.inliers;
        tele.rms = Number(res.rms || 0) * sx;
        const conf = clamp(res.confidence, 0, 1, 0);
        updateLossState(conf >= 0.58 && tele.inliers >= 9 ? 'RASTREANDO' : 'INSTÁVEL', conf, nowMs);
      } else {
        tele.inliers = 0;
        tele.points = [];
        updateLossState('PERDIDO', 0, nowMs);
      }
    }
  }

  // --- Renderização da arte AR (via drawArGraphic + logo 3D em cache) ---
  function renderGraphicToArtCanvas(nowSec) {
    artCtx.clearRect(0, 0, W, H);
    const customImg = ensureLogoImage(cfg.art.logo);
    const emblem = cfg.type === 'logo3d' ? getCachedEmblem() : null;
    const castDeckSports = readCastDeckSports(S);
    const hudLocked = cfg.fixedHud && isHudType(cfg.type);
    const gfxState = {
      type: cfg.type,
      title: cfg.art.title,
      logoLabel: cfg.art.title,
      bannerText: cfg.art.title,
      headline: cfg.art.headline,
      subtitle: cfg.art.subtitle,
      sponsor: cfg.art.sponsor,
      tag: cfg.art.tag,
      color: cfg.art.color,
      accent: cfg.art.color,
      shape: cfg.art.shape === 'plate' ? 'plate' : 'shield',
      angle: clamp(cfg.art.spin, -65, 65, -18),
      depth: clamp(cfg.art.depth, 0, 80, 34),
      motion: !!cfg.art.autoSpin,
      logoSize: clamp(cfg.art.scale * 100, 40, 160, 100),
      bannerStyle: cfg.grassOnly ? 'turf' : 'arena',
      customImg: cfg.art.logo,
      customImgKey: cfg.art.logo ? cfg.art.logo.slice(0, 64) : '',
      placement: {
        size: clamp(cfg.art.scale * 100, 25, 220, 100),
        x: clamp((cfg.art.x / 100) * W, -640, 640, 0),
        y: clamp((cfg.art.y / 100) * H, -360, 360, 0),
        yaw: clamp(cfg.art.rot, -65, 65, 0),
      },
    };
    drawArGraphic(artCtx, gfxState, nowSec, {
      emblem,
      customImg,
      castDeckSports,
      sportProject: cfg.sport,
      sportSceneIdx: cfg.sport.scene || 0,
      grassMode: cfg.grassOnly && !hudLocked,
      entry: 2,
      fade: 1,
      turn: 0,
      S,
    });
    // Caso um emblema customizado seja renderizado diretamente (ex.: prévia isolada com falha de canvas interno).
    if (cfg.type === 'logo3d' && emblem && !cfg.grassOnly && artCtx.canvas.width === 0) {
      drawRelief(artCtx, emblem, W * 0.5, H * 0.5, 440, cfg.art.spin, cfg.art.depth);
    }
  }

  function applyGrassKeyMask() {
    grassSrcCtx.drawImage(inputCanvas, 0, 0, GRASS_W, GRASS_H);
    const srcRgba = grassSrcCtx.getImageData(0, 0, GRASS_W, GRASS_H).data;
    grassKey(srcRgba, grassMaskData, clamp(cfg.grassThreshold, 6, 60, 24));
    grassMaskCtx.putImageData(grassMaskData, 0, 0);
    layerCtx.save();
    layerCtx.globalCompositeOperation = 'destination-in';
    layerCtx.drawImage(grassMaskCanvas, 0, 0, W, H);
    layerCtx.restore();
  }

  function composeArLayer(nowSec, hasVideo) {
    layerCtx.clearRect(0, 0, W, H);
    if (!air || tele.opacity <= 0.01) return;

    renderGraphicToArtCanvas(nowSec);
    const hudLocked = cfg.fixedHud && isHudType(cfg.type);
    const useQuad = !hudLocked && Array.isArray(cfg.quad) && isValidQuad(cfg.quad);
    let Hfinal = I();

    if (!hudLocked) {
      let baseH = I();
      if (useQuad) {
        const srcCorners = boxCorners([0, 0, W, H]);
        const pairs = srcCorners.map((c, i) => [c[0], c[1], cfg.quad[i][0], cfg.quad[i][1]]);
        const qH = homography(pairs);
        if (qH && qH.every(Number.isFinite)) baseH = qH;
      }
      if (cfg.trackMode !== 'fixed') {
        const trackH = cfg.perspective ? tele.H : [1, 0, tele.H[2] || 0, 0, 1, tele.H[5] || 0, 0, 0, 1];
        const prod = mul(trackH, baseH);
        Hfinal = prod.every(Number.isFinite) ? prod : baseH;
      } else {
        Hfinal = baseH;
      }
    }

    layerCtx.save();
    layerCtx.globalAlpha = clamp(tele.opacity, 0, 1, 1);
    if (hudLocked || isIdent(Hfinal)) {
      layerCtx.drawImage(artCanvas, 0, 0, W, H);
    } else if (!cfg.perspective && !useQuad) {
      layerCtx.drawImage(artCanvas, Hfinal[2] || 0, Hfinal[5] || 0, W, H);
    } else {
      const ok = warpProjector.draw(layerCtx, artCanvas, Hfinal);
      if (!ok) {
        const p0 = map(Hfinal, 0, 0);
        const p1 = map(Hfinal, W, 0);
        const p2 = map(Hfinal, 0, H);
        if (inv(Hfinal).every(Number.isFinite)) {
          layerCtx.transform((p1[0] - p0[0]) / W, (p1[1] - p0[1]) / W, (p2[0] - p0[0]) / H, (p2[1] - p0[1]) / H, p0[0], p0[1]);
        }
        layerCtx.drawImage(artCanvas, 0, 0, W, H);
      }
    }
    layerCtx.restore();

    if (cfg.grassOnly && !hudLocked && hasVideo) {
      applyGrassKeyMask();
    }
  }

  // --- Guias do operador (canvas DOM separado, NUNCA vai ao ar ou ao PNG!) ---
  function renderGuides() {
    if (!guidesCtx || !guidesCanvas) return;
    guidesCtx.clearRect(0, 0, W, H);
    if (!cfg.showGuides && !pickMode) return;

    if (cfg.trackMode === 'point' && (tele.pointPos || cfg.point)) {
      const p = tele.pointPos || cfg.point;
      guidesCtx.save();
      guidesCtx.strokeStyle = '#00e5ff';
      guidesCtx.lineWidth = 2;
      guidesCtx.beginPath();
      guidesCtx.arc(p.x, p.y, 16, 0, Math.PI * 2);
      guidesCtx.moveTo(p.x - 24, p.y); guidesCtx.lineTo(p.x + 24, p.y);
      guidesCtx.moveTo(p.x, p.y - 24); guidesCtx.lineTo(p.x, p.y + 24);
      guidesCtx.stroke();
      guidesCtx.restore();
    } else if (tele.points.length) {
      guidesCtx.save();
      for (const p of tele.points) {
        guidesCtx.fillStyle = p.ok ? '#4ade80' : 'rgba(248, 113, 113, 0.7)';
        guidesCtx.beginPath();
        guidesCtx.arc(p.x, p.y, p.ok ? 3.2 : 2.5, 0, Math.PI * 2);
        guidesCtx.fill();
      }
      guidesCtx.restore();
    }

    if (cfg.region) {
      const r = cfg.region;
      guidesCtx.save();
      guidesCtx.strokeStyle = tele.status === 'PERDIDO' || tele.status === 'INSTÁVEL' ? '#fb7185' : '#a3e635';
      guidesCtx.lineWidth = 2;
      guidesCtx.setLineDash([8, 6]);
      guidesCtx.strokeRect(r.x, r.y, r.w, r.h);
      guidesCtx.restore();
    }

    const activeQuad = pickMode === 'quad' ? quadDraft : cfg.quad;
    if (Array.isArray(activeQuad) && activeQuad.length) {
      guidesCtx.save();
      guidesCtx.strokeStyle = '#22d3ee';
      guidesCtx.fillStyle = 'rgba(34, 211, 238, 0.12)';
      guidesCtx.lineWidth = 2.2;
      guidesCtx.beginPath();
      activeQuad.forEach((p, idx) => {
        if (idx === 0) guidesCtx.moveTo(p[0], p[1]);
        else guidesCtx.lineTo(p[0], p[1]);
      });
      if (activeQuad.length === 4) {
        guidesCtx.closePath();
        guidesCtx.fill();
      }
      guidesCtx.stroke();
      activeQuad.forEach((p, idx) => {
        guidesCtx.fillStyle = '#0891b2';
        guidesCtx.beginPath();
        guidesCtx.arc(p[0], p[1], 9, 0, Math.PI * 2);
        guidesCtx.fill();
        guidesCtx.strokeStyle = '#ecfeff';
        guidesCtx.lineWidth = 1.5;
        guidesCtx.stroke();
        guidesCtx.fillStyle = '#ffffff';
        guidesCtx.font = '700 11px system-ui, sans-serif';
        guidesCtx.textAlign = 'center';
        guidesCtx.textBaseline = 'middle';
        guidesCtx.fillText(String(idx + 1), p[0], p[1]);
      });
      guidesCtx.restore();
    }

    if (pickMode === 'region' && dragStart && dragCur) {
      const rx = Math.min(dragStart.x, dragCur.x);
      const ry = Math.min(dragStart.y, dragCur.y);
      const rw = Math.abs(dragCur.x - dragStart.x);
      const rh = Math.abs(dragCur.y - dragStart.y);
      const ok = rw >= MIN_BOX_W && rh >= MIN_BOX_H;
      guidesCtx.save();
      guidesCtx.strokeStyle = ok ? '#a3e635' : '#fb7185';
      guidesCtx.fillStyle = ok ? 'rgba(163, 230, 53, 0.14)' : 'rgba(251, 113, 133, 0.14)';
      guidesCtx.lineWidth = 2.5;
      guidesCtx.strokeRect(rx, ry, rw, rh);
      guidesCtx.fillRect(rx, ry, rw, rh);
      guidesCtx.restore();
    }
  }

  // --- Loop principal de renderização (só roda com janela/modal do Cast AR aberto) ---
  function renderFrame(nowMs = performance.now()) {
    if ((extWin && extWin.closed) || (popWin && popWin.closed)) {
      handleWindowClosed({ notifyUser: true });
      return;
    }
    if (!isActiveWindow()) {
      clearOutputCanvases();
      stopLoop();
      return;
    }
    // Quando a janela separada /ar-studio/index.html está conectada, espelha os frames fotorrealistas reais (ZERO custo duplo).
    if (extBridge && extWin && !extWin.closed) {
      try {
        const oc = extBridge.outCanvas;
        const lc = extBridge.layerCanvas;
        if (oc && oc.width > 0 && oc.height > 0) compOutCtx.drawImage(oc, 0, 0, W, H);
        if (lc && lc.width > 0 && lc.height > 0) {
          overlayCtx.clearRect(0, 0, W, H);
          overlayCtx.drawImage(lc, 0, 0, W, H);
        }
        if (extVirtualCanvas && extVirtualCanvas.width > 0 && extVirtualCanvas.height > 0) {
          virtualOutCtx.drawImage(extVirtualCanvas, 0, 0, W, H);
        }
        const extAir = !!extBridge.isAir?.();
        if (extAir !== air) {
          air = extAir;
          notify();
        } else if (nowMs - extLastPush >= 260) {
          extLastPush = nowMs;
          notify();
        }
        return;
      } catch {
        handleWindowClosed({ notifyUser: true });
        return;
      }
    }
    const dt = lastFrameAt ? Math.min(0.1, (nowMs - lastFrameAt) / 1000) : 1 / 60;
    lastFrameAt = nowMs;
    simTime += dt;

    if (clockRunning) {
      if (!clockTickAt) clockTickAt = nowMs;
      if (nowMs - clockTickAt >= 1000) {
        const steps = Math.floor((nowMs - clockTickAt) / 1000);
        clockTickAt += steps * 1000;
        if (cfg.sport.countDown) cfg.sport.clock = Math.max(0, (cfg.sport.clock || 0) - steps);
        else cfg.sport.clock = Math.min(359999, (cfg.sport.clock || 0) + steps);
        if (isOpen) syncClockReadout();
      }
    } else {
      clockTickAt = 0;
    }

    const hasVideo = renderInputFrame(simTime);
    stepTracking(nowMs, simTime, hasVideo);
    composeArLayer(simTime, hasVideo);

    // Saída 1: Overlay Alpha transparente (ZERO vídeo, ZERO guias).
    overlayCtx.clearRect(0, 0, W, H);
    overlayCtx.drawImage(layerCanvas, 0, 0, W, H);

    // Saída 2: Composto (vídeo de entrada + arte AR rastreada, ZERO guias).
    compOutCtx.drawImage(inputCanvas, 0, 0, W, H);
    compOutCtx.drawImage(layerCanvas, 0, 0, W, H);

    if (isOpen && previewHost) {
      const pCtx = previewHost.getContext('2d');
      if (pCtx) {
        pCtx.clearRect(0, 0, W, H);
        pCtx.drawImage(cfg.outputMode === 'overlay' ? overlayCanvas : compOutCanvas, 0, 0, W, H);
      }
      renderGuides();
      if (nowMs - lastUiSync >= 95) {
        lastUiSync = nowMs;
        syncTelemetryUi();
      }
    }
  }

  function isArOnStageOrPreview() {
    if (!S) return false;
    const isAr = (id) => typeof id === 'string' && id.startsWith('ar:');
    if (isAr(S.take) || isAr(S.pvw) || isAr(S.solo)) return true;
    if (Array.isArray(S.stage) && S.stage.some(isAr)) return true;
    if (Array.isArray(comp?.sceneIds) && comp.sceneIds.some(isAr)) return true;
    return false;
  }

  function shouldRunLoop() {
    return isActiveWindow();
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrameAt = 0;
  }

  function loopTick(ts) {
    rafId = 0;
    if (!shouldRunLoop()) return;
    renderFrame(ts);
    if (shouldRunLoop()) rafId = requestAnimationFrame(loopTick);
  }

  function syncLoop() {
    if (shouldRunLoop()) {
      if (!rafId && typeof requestAnimationFrame === 'function') {
        lastFrameAt = 0;
        rafId = requestAnimationFrame(loopTick);
      }
    } else {
      stopLoop();
    }
  }

  // Retira do ar imediatamente e limpa os canvases quando a janela do Cast AR é fechada.
  function handleWindowClosed({ notifyUser = true } = {}) {
    const hadAir = air || !!cfg.directPgm || isArId(S?.take);
    if (popWin && popWin.closed) popWin = null;
    extWin = null;
    extBridge = null;
    if (hostMode === 'popout') {
      isOpen = false;
      hostMode = null;
    }
    air = false;
    if (cfg.directPgm) {
      cfg.directPgm = false;
      scheduleSave();
    }
    clearOutputCanvases();
    if (isArId(S?.take)) {
      exitAr({ silent: true });
    }
    // Remove as fontes Cast AR quando a janela é fechada — só voltam a aparecer ao abrir/ativar novamente.
    for (const id of [AR_SRC_PGM, AR_SRC_OVERLAY, AR_SRC_VIRTUAL]) {
      activeOutputs.delete(id);
      if (S?.sources?.has?.(id)) removeSource?.(id);
    }
    userRemovedPgm = false;
    stopLoop();
    syncAllOpenUi();
    if (notifyUser && hadAir) {
      const now = Date.now();
      if (now - lastClosedToastAt >= 1500) {
        lastClosedToastAt = now;
        toast?.('Cast AR fechado — retirado do ar automaticamente. Abra o Cast AR para voltar a usar.', 'warn');
      }
    }
    notify();
  }

  // --- API pública ---
  function setAir(on) {
    const next = !!on;
    if (next && !isActiveWindow()) {
      warnNeedWindow();
      return false;
    }
    if (next && !userRemovedPgm) ensurePrimarySource();
    if (extBridge && extWin && !extWin.closed) {
      try { extBridge.setAir?.(next); } catch {}
    }
    if (air === next) return air;
    air = next;
    syncLoop();
    if (air) renderFrame();
    else clearOutputCanvases();
    syncAirUi();
    notify();
    return air;
  }

  function toggleAir() {
    if (!air && !isActiveWindow()) {
      warnNeedWindow();
      return false;
    }
    return setAir(!air);
  }

  function clearAir() {
    return setAir(false);
  }

  let prevTake; // fonte do PGM antes do último corte para o Cast AR (undefined = desconhecida)

  function addOutputSource(mode = cfg.outputMode, { silent = false, auto = false } = {}) {
    const isOverlay = mode === 'overlay';
    const id = isOverlay ? AR_SRC_OVERLAY : AR_SRC_PGM;
    const canvas = isOverlay ? overlayCanvas : compOutCanvas;
    const label = isOverlay ? 'Cast AR · Overlay Alpha' : 'Cast AR · Composto';
    if (typeof addArSource !== 'function') {
      if (!silent) toast?.('Integração de saída AR não está disponível neste estúdio.', 'err');
      return null;
    }
    if (!isOverlay) userRemovedPgm = false;
    addArSource(id, canvas, { kind: 'ar', label, transparent: isOverlay, auto });
    activeOutputs.add(id);
    // Garante thumbnail vivo imediato mesmo com o loop ocioso.
    renderFrame();
    syncLoop();
    syncOutputUi();
    if (!silent) toast?.(`${label} adicionado às fontes do estúdio.`, 'ok');
    notify();
    return id;
  }

  // Registra ar:pgm silenciosamente como fonte cortável na Mesa de Corte/Fontes (zero consumo ocioso).
  function ensurePrimarySource() {
    if (userRemovedPgm || typeof addArSource !== 'function') return null;
    if (iterSources(S?.sources).some((s) => s?.id === AR_SRC_PGM)) {
      activeOutputs.add(AR_SRC_PGM);
      return AR_SRC_PGM;
    }
    return addOutputSource('composite', { silent: true, auto: true });
  }

  function removeOutputSource(mode) {
    const id = mode === 'overlay' ? AR_SRC_OVERLAY : AR_SRC_PGM;
    if (id === AR_SRC_PGM) userRemovedPgm = true;
    activeOutputs.delete(id);
    try { removeSource?.(id); } catch { /* noop */ }
    syncLoop();
    syncOutputUi();
    notify();
  }

  function onSourceRemoved(id) {
    if (!id) return;
    if (id === AR_SRC_PGM) userRemovedPgm = true;
    if (activeOutputs.delete(id) || String(id).startsWith('ar:')) {
      syncLoop();
      syncOutputUi();
      notify();
    }
  }

  // Tally real da Mesa de Corte: o operador sempre sabe se o Cast AR está NO AR, na PRÉVIA ou fora.
  function getTally() {
    const windowOpen = isActiveWindow();
    const program = windowOpen && isArId(S?.take);
    const overlay = windowOpen && !!(air && cfg.directPgm);
    const preview = windowOpen && !program && S?.pvwMode === 'source' && isArId(S?.pvw);
    return { onAir: program || overlay, program, overlay, preview, windowOpen, switcher: !!S?.switcher, status: tele.status };
  }

  // Sai do ar com segurança: desliga o overlay direto e devolve o PGM à fonte que estava antes do corte.
  function exitAr({ silent = false } = {}) {
    let did = false;
    if (cfg.directPgm) { cfg.directPgm = false; scheduleSave(); did = true; }
    const sw = typeof window !== 'undefined' ? window.__castdeck?.switcher : null;
    if (sw && isArId(S?.take)) {
      const back = prevTake !== undefined && !isArId(prevTake) && (prevTake === null || S.sources?.has?.(prevTake)) ? prevTake : null;
      sw.cutTo?.(back);
      did = true;
    }
    prevTake = undefined;
    syncAllOpenUi();
    notify();
    if (!silent) toast?.(did ? 'Cast AR fora do ar — PGM voltou para a fonte anterior.' : 'Cast AR já está fora do ar.', did ? 'ok' : undefined);
    return did;
  }

  function setVirtualSource(active, srcCanvas = null) {
    if (active && srcCanvas) {
      if (typeof addArSource !== 'function') return null;
      extVirtualCanvas = srcCanvas;
      try { virtualOutCtx.drawImage(srcCanvas, 0, 0, W, H); } catch {}
      addArSource(AR_SRC_VIRTUAL, virtualOutCanvas, { kind: 'ar', label: 'Estúdio Virtual', transparent: false, auto: false });
      activeOutputs.add(AR_SRC_VIRTUAL);
      syncLoop();
      toast?.('Fonte "Estúdio Virtual" ativada no CastDeck (tela cheia, sem tracking).', 'ok');
      notify();
      return AR_SRC_VIRTUAL;
    }
    extVirtualCanvas = null;
    if (S?.take === AR_SRC_VIRTUAL) exitAr({ silent: true });
    activeOutputs.delete(AR_SRC_VIRTUAL);
    try { removeSource?.(AR_SRC_VIRTUAL); } catch {}
    syncLoop();
    notify();
    return null;
  }

  function cutToVirtual({ auto = false } = {}) {
    if (!isActiveWindow()) { warnNeedWindow(); return false; }
    if (!activeOutputs.has(AR_SRC_VIRTUAL) && !S?.sources?.has?.(AR_SRC_VIRTUAL)) {
      toast?.('Ative o Estúdio Virtual primeiro.', 'warn');
      return false;
    }
    if (!isArId(S?.take)) prevTake = S?.take ?? null;
    if (auto && typeof switcherAuto === 'function') switcherAuto(AR_SRC_VIRTUAL);
    else if (typeof switcherCut === 'function') switcherCut(AR_SRC_VIRTUAL);
    toast?.(auto ? 'Transição AUTO para Estúdio Virtual iniciada.' : 'Estúdio Virtual no ar em tela cheia.', 'ok');
    notify();
    return true;
  }

  function previewVirtual() {
    if (!isActiveWindow()) { warnNeedWindow(); return false; }
    if (!activeOutputs.has(AR_SRC_VIRTUAL) && !S?.sources?.has?.(AR_SRC_VIRTUAL)) {
      toast?.('Ative o Estúdio Virtual primeiro.', 'warn');
      return false;
    }
    if (typeof switcherPreview === 'function') switcherPreview(AR_SRC_VIRTUAL);
    toast?.('Estúdio Virtual enviado para a PRÉVIA.', 'ok');
    notify();
    return true;
  }

  function cutToAr(mode = 'composite', { auto = false } = {}) {
    if (!isActiveWindow()) {
      warnNeedWindow();
      return false;
    }
    if (!isArId(S?.take)) prevTake = S?.take ?? null;
    const id = addOutputSource(mode, { silent: true, auto: false }) || (mode === 'overlay' ? AR_SRC_OVERLAY : AR_SRC_PGM);
    if (!air) {
      air = true;
      syncAirUi();
    }
    syncLoop();
    renderFrame();
    if (auto && typeof switcherAuto === 'function') switcherAuto(id);
    else if (typeof switcherCut === 'function') switcherCut(id);
    toast?.(auto ? 'Transição AUTO para Cast AR iniciada.' : 'Corte para Cast AR no ar.', 'ok');
    notify();
    return true;
  }

  function previewAr(mode = 'composite') {
    if (!isActiveWindow()) {
      warnNeedWindow();
      return false;
    }
    const id = addOutputSource(mode, { silent: true, auto: false }) || (mode === 'overlay' ? AR_SRC_OVERLAY : AR_SRC_PGM);
    syncLoop();
    renderFrame();
    if (typeof switcherPreview === 'function') switcherPreview(id);
    toast?.('Cast AR enviado para a PRÉVIA.', 'ok');
    notify();
    return true;
  }

  function exportTransparentPng() {
    const prevAir = air;
    const prevOpacity = tele.opacity;
    air = true;
    if (tele.opacity < 0.05) tele.opacity = 1;
    composeArLayer(simTime, false);
    overlayCtx.clearRect(0, 0, W, H);
    overlayCtx.drawImage(layerCanvas, 0, 0, W, H);
    air = prevAir;
    tele.opacity = prevOpacity;

    const fname = `cast-ar-overlay-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`;
    const downloadUrl = (url, revoke = false) => {
      const a = document.createElement('a');
      a.href = url;
      a.download = fname;
      document.body.append(a);
      a.click();
      a.remove();
      if (revoke) setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast?.('PNG transparente 1280×720 exportado.', 'ok');
    };
    if (typeof overlayCanvas.toBlob === 'function') {
      overlayCanvas.toBlob((blob) => {
        if (!blob) return downloadUrl(overlayCanvas.toDataURL('image/png'), false);
        downloadUrl(URL.createObjectURL(blob), true);
      }, 'image/png');
    } else {
      downloadUrl(overlayCanvas.toDataURL('image/png'), false);
    }
  }

  function getSourcesInfo() {
    return {
      composite: { id: AR_SRC_PGM, label: 'Cast AR · Composto', active: activeOutputs.has(AR_SRC_PGM), width: W, height: H, transparent: false, canvas: compOutCanvas },
      overlay: { id: AR_SRC_OVERLAY, label: 'Cast AR · Overlay Alpha', active: activeOutputs.has(AR_SRC_OVERLAY), width: W, height: H, transparent: true, canvas: overlayCanvas },
    };
  }

  function getPublicState() {
    return {
      air,
      isOpen,
      inputId: cfg.inputId,
      outputMode: cfg.outputMode,
      type: cfg.type,
      trackMode: cfg.trackMode,
      status: tele.status,
      confidence: tele.conf,
      activeOutputs: [...activeOutputs],
      config: cloneProject(cfg),
    };
  }

  // --- Atualização cirúrgica da UI do modal ---
  const qEl = (sel) => modalCard?.querySelector(sel) || null;
  const qAll = (sel) => (modalCard ? [...modalCard.querySelectorAll(sel)] : []);

  function syncAirUi() {
    if (!modalCard) return;
    const btn = qEl('[data-act="toggle-air"]');
    if (btn) {
      btn.classList.toggle('is-air', air);
      btn.innerHTML = `<i class="car-air-dot"></i><span>${air ? 'NO AR · Ocultar' : 'Colocar NO AR'}</span>`;
    }
    const chip = qEl('[data-el="air-chip"]');
    if (chip) {
      chip.classList.toggle('is-air', air);
      chip.innerHTML = `<i class="car-dot"></i>${air ? 'NO AR' : 'FORA DO AR'}`;
    }
  }

  function syncOutputUi() {
    if (!modalCard) return;
    const pgmOn = activeOutputs.has(AR_SRC_PGM) || iterSources(S?.sources).some((s) => s?.id === AR_SRC_PGM);
    const ovOn = activeOutputs.has(AR_SRC_OVERLAY) || iterSources(S?.sources).some((s) => s?.id === AR_SRC_OVERLAY);
    const pgmPill = qEl('[data-el="out-pgm-pill"]');
    const ovPill = qEl('[data-el="out-ov-pill"]');
    if (pgmPill) {
      pgmPill.classList.toggle('is-live', pgmOn);
      pgmPill.querySelector('span').textContent = pgmOn ? 'Ativo' : 'Inativo';
    }
    if (ovPill) {
      ovPill.classList.toggle('is-live', ovOn);
      ovPill.querySelector('span').textContent = ovOn ? 'Ativo' : 'Inativo';
    }
    const dpChk = qEl('[data-cfg="directPgm"]');
    if (dpChk) dpChk.checked = !!cfg.directPgm;
    const headOut = qEl('[data-el="out-chip"]');
    if (headOut) {
      const n = (pgmOn ? 1 : 0) + (ovOn ? 1 : 0);
      const viaDirect = air && !!cfg.directPgm && !n;
      headOut.classList.toggle('is-out', n > 0 || viaDirect);
      headOut.innerHTML = `<i class="car-dot"></i>${viaDirect ? 'Direto no PGM' : n ? `${n} saída${n > 1 ? 's' : ''} ativa${n > 1 ? 's' : ''}` : cfg.directPgm ? 'PGM direto pronto' : 'Modo Fonte (PGM off)'}`;
    }
    const wrap = qEl('.car-monitor-wrap');
    if (wrap) wrap.classList.toggle('is-alpha', cfg.outputMode === 'overlay');
    qAll('[data-out-mode]').forEach((b) => b.classList.toggle('is-active', b.dataset.outMode === cfg.outputMode));
  }

  function syncTelemetryUi() {
    if (!modalCard) return;
    const pct = Math.round(clamp(tele.conf, 0, 1, 0) * 100);
    const pill = qEl('[data-el="status-pill"]');
    if (pill) {
      pill.dataset.state = tele.status;
      pill.innerHTML = `<i class="car-sdot"></i>${esc(tele.status)} · ${pct}%`;
    }
    const stats = qEl('[data-el="hud-stats"]');
    if (stats) {
      stats.innerHTML = `<span><b>${tele.inliers}/${tele.total}</b> pts</span><span><b>${tele.ms.toFixed(1)}</b> ms</span><span><b>${tele.rms.toFixed(2)}</b> px</span>`;
    }
    const bar = qEl('[data-el="tele-bar"]');
    if (bar) {
      bar.style.width = `${pct}%`;
      bar.style.background = tele.status === 'PERDIDO' ? 'var(--live)' : tele.status === 'INSTÁVEL' ? 'var(--warn)' : 'var(--ok)';
    }
    const setT = (k, v) => { const el = qEl(`[data-tele="${k}"]`); if (el) el.textContent = v; };
    setT('status', tele.status);
    setT('conf', `${pct}%`);
    setT('inliers', `${tele.inliers}/${tele.total}`);
    setT('ms', `${tele.ms.toFixed(1)} ms`);
    setT('rms', `${tele.rms.toFixed(2)} px`);
    setT('input', cfg.inputId === 'demo' ? 'Demo 3D' : cfg.inputId);

    const warn = qEl('[data-el="pgm-warn"]');
    if (warn) warn.hidden = !pgmFeedbackWarn;
  }

  function syncHint() {
    const hint = qEl('[data-el="hint"]');
    if (!hint) return;
    if (pickMode === 'region') {
      hint.innerHTML = `<strong>Marcar área:</strong> arraste sobre o monitor (mín. ${MIN_BOX_W}×${MIN_BOX_H} px). Pressione <strong>Esc</strong> para cancelar.`;
    } else if (pickMode === 'quad') {
      hint.innerHTML = `<strong>4 cantos (${quadDraft.length}/4):</strong> clique no sentido horário sobre o plano no vídeo. <strong>Esc</strong> cancela.`;
    } else if (cfg.trackMode === 'point') {
      hint.innerHTML = 'Modo <strong>Ponto</strong>: use <strong>Marcar área</strong> ou <strong>Fixar quadro</strong> para travar o alvo ZNCC (320×180).';
    } else if (cfg.trackMode === 'orbit') {
      hint.innerHTML = 'Modo <strong>Órbita</strong>: câmera virtual suave sobre o campo 3D procedural para testar perspectiva.';
    } else if (cfg.trackMode === 'plane') {
      hint.innerHTML = 'Use <strong>Marcar área</strong> para restringir os pontos ou <strong>4 cantos</strong> para calibrar perspectiva no piso/parede.';
    } else {
      hint.innerHTML = 'Modo <strong>Fixo</strong>: grafismos estabilizados na tela. Atalho <strong>Espaço</strong> alterna NO AR.';
    }
    const wrap = qEl('.car-monitor-wrap');
    if (wrap) wrap.classList.toggle('is-pick', !!pickMode);
    qAll('[data-act="pick-region"]').forEach((b) => b.classList.toggle('is-active', pickMode === 'region'));
    qAll('[data-act="pick-quad"]').forEach((b) => b.classList.toggle('is-active', pickMode === 'quad'));
  }

  function syncClockReadout() {
    const el = qEl('[data-el="sport-clock"]');
    if (el) el.textContent = clockText(cfg.sport.clock || 0);
  }

  function refreshInputSelect() {
    const sel = qEl('[data-el="input-select"]');
    if (!sel) return;
    const opts = listInputOptions();
    const groups = new Map();
    for (const o of opts) {
      if (!groups.has(o.group)) groups.set(o.group, []);
      groups.get(o.group).push(o);
    }
    sel.innerHTML = [...groups.entries()].map(([g, list]) =>
      `<optgroup label="${esc(g)}">${list.map((o) => `<option value="${esc(o.id)}"${o.id === cfg.inputId ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</optgroup>`
    ).join('');
    if (!opts.some((o) => o.id === cfg.inputId)) {
      cfg.inputId = 'demo';
      sel.value = 'demo';
    }
  }

  function refreshScenesSelect() {
    const sel = qEl('[data-el="sport-scene"]');
    if (!sel) return;
    const list = getScenesList(cfg.sport.sport);
    if ((cfg.sport.scene || 0) >= list.length) cfg.sport.scene = 0;
    sel.innerHTML = list.map((sc) => `<option value="${sc.idx}"${sc.idx === (cfg.sport.scene || 0) ? ' selected' : ''}>${esc(sc.label)}</option>`).join('');
  }

  function syncScoreboardUi() {
    const home = cfg.sport.sides?.[0] || {};
    const away = cfg.sport.sides?.[1] || {};
    const set = (sel, val) => { const el = qEl(sel); if (el) el.textContent = val; };
    set('[data-el="home-name"]', home.name || 'Mandante');
    set('[data-el="away-name"]', away.name || 'Visitante');
    set('[data-el="home-score"]', String(home.score ?? 0));
    set('[data-el="away-score"]', String(away.score ?? 0));
    const hCol = qEl('[data-sport="homeColor"]');
    const aCol = qEl('[data-sport="awayColor"]');
    if (hCol && home.color) hCol.value = home.color;
    if (aCol && away.color) aCol.value = away.color;
    const roundInp = qEl('[data-sport="round"]');
    if (roundInp) roundInp.value = cfg.sport.subtitle || '';
    const formRow = qEl('[data-el="formation-row"]');
    if (formRow) formRow.hidden = !isSoccer(cfg.sport.sport);
    syncClockReadout();
    const rs = qEl('[data-el="roster-summary"]');
    if (rs) {
      const hc = home.list?.length || 0;
      const ac = away.list?.length || 0;
      rs.textContent = lastRosterMsg || `Elenco atual · ${home.short || 'Casa'}: ${hc} · ${away.short || 'Visit.'}: ${ac}`;
    }
  }

  function syncLogoPreview() {
    const box = qEl('[data-el="logo-preview"]');
    if (!box) return;
    box.innerHTML = cfg.art.logo ? `<img src="${esc(cfg.art.logo)}" alt="Logo AR">` : '<span>Sem PNG</span>';
  }

  function pointerTo720(ev) {
    if (!guidesCanvas) return { x: 0, y: 0 };
    const rect = guidesCanvas.getBoundingClientRect();
    return {
      x: clamp(((ev.clientX - rect.left) / Math.max(1, rect.width)) * W, 0, W, 0),
      y: clamp(((ev.clientY - rect.top) / Math.max(1, rect.height)) * H, 0, H, 0),
    };
  }

  function bindGuidesEvents() {
    if (!guidesCanvas) return;
    guidesCanvas.addEventListener('pointerdown', (ev) => {
      if (!pickMode || ev.button !== 0) return;
      const p = pointerTo720(ev);
      if (pickMode === 'quad') {
        quadDraft.push([p.x, p.y]);
        if (quadDraft.length === 4) {
          const valid = normalizeQuad(quadDraft);
          if (!valid) {
            toast?.('Quad inválido: marque 4 cantos convexos e sem cruzamento.', 'err');
            quadDraft = [];
          } else {
            cfg.quad = valid;
            pickMode = null;
            quadDraft = [];
            scheduleSave();
            toast?.('Calibração de 4 cantos aplicada.', 'ok');
          }
        }
        syncHint();
        renderGuides();
        return;
      }
      if (pickMode === 'region') {
        dragStart = p;
        dragCur = p;
        guidesCanvas.setPointerCapture?.(ev.pointerId);
      }
    });

    guidesCanvas.addEventListener('pointermove', (ev) => {
      if (pickMode === 'region' && dragStart) {
        dragCur = pointerTo720(ev);
        renderGuides();
      }
    });

    guidesCanvas.addEventListener('pointerup', (ev) => {
      if (pickMode !== 'region' || !dragStart) return;
      const p = pointerTo720(ev);
      const rx = Math.min(dragStart.x, p.x);
      const ry = Math.min(dragStart.y, p.y);
      const rw = Math.abs(p.x - dragStart.x);
      const rh = Math.abs(p.y - dragStart.y);
      dragStart = null;
      dragCur = null;
      if (rw >= MIN_BOX_W && rh >= MIN_BOX_H) {
        cfg.region = { x: Math.round(rx), y: Math.round(ry), w: Math.round(rw), h: Math.round(rh) };
        cfg.point = { x: Math.round(rx + rw * 0.5), y: Math.round(ry + rh * 0.5) };
        needRefCapture = true;
        pickMode = null;
        scheduleSave();
        toast?.('Área de rastreamento definida.', 'ok');
      } else {
        toast?.(`Área muito pequena (mín. ${MIN_BOX_W}×${MIN_BOX_H} px).`, 'err');
      }
      syncHint();
      renderGuides();
    });
  }

  function buildModalHtml() {
    const sportsCat = getCatalogList();
    const scenes = getScenesList(cfg.sport.sport);
    const home = cfg.sport.sides?.[0] || {};
    const away = cfg.sport.sides?.[1] || {};
    const grassPct = Math.round(((cfg.grassThreshold - 6) / 54) * 100);

    const icoRefresh = safeIcon(icons, 'refresh', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-3-6.7M21 4v4h-4"/></svg>');
    const icoFs = safeIcon(icons, 'expand', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>');

    return `
      <div class="car-shell">
        <header class="car-head">
          <div class="car-brand">
            <div class="car-badge-ico">AR</div>
            <div>
              <h3>Cast AR</h3>
              <div class="car-head-sub">Rastreamento planar, overlay transparente e pack esportivo nativo</div>
            </div>
          </div>
          <div class="car-head-meta">
            <span class="car-chip" data-el="out-chip"><i class="car-dot"></i>Sem saída no palco</span>
            <span class="car-chip${air ? ' is-air' : ''}" data-el="air-chip"><i class="car-dot"></i>${air ? 'NO AR' : 'FORA DO AR'}</span>
          </div>
        </header>

        <div class="car-body">
          <aside class="car-rail">
            <section class="car-section">
              <div class="car-sec-head"><span class="car-sec-title">Sinal de entrada</span></div>
              <div class="car-row">
                <select class="car-select" data-el="input-select" aria-label="Sinal de entrada"></select>
                <button type="button" class="car-btn is-icon" data-act="refresh-inputs" title="Atualizar sinais">${icoRefresh}</button>
              </div>
              <p class="car-note">Qualquer câmera, convidado, tela, mídia, cena ou campo 3D demo.</p>
            </section>

            <section class="car-section">
              <div class="car-sec-head"><span class="car-sec-title">Modo de saída</span></div>
              <div class="car-seg">
                <button type="button" data-out-mode="composite" class="${cfg.outputMode === 'composite' ? 'is-active' : ''}">Composto</button>
                <button type="button" data-out-mode="overlay" class="${cfg.outputMode === 'overlay' ? 'is-active' : ''}">Overlay Alpha</button>
              </div>
              <label class="car-check"><span>Enviar direto ao PGM (NO AR)</span><input type="checkbox" data-cfg="directPgm"${cfg.directPgm ? ' checked' : ''}></label>
              <div class="car-grid-2">
                <button type="button" class="car-btn is-primary" data-act="use-in-studio">Usar como fonte</button>
                <button type="button" class="car-btn" data-act="save-png">Salvar PNG</button>
              </div>
              <div class="car-cut-row" role="group" aria-label="Corte para Cast AR na Mesa">
                <button type="button" class="car-btn" data-act="ar-preview" title="Enviar Cast AR para a PRÉVIA da Mesa">Prévia</button>
                <button type="button" class="car-btn is-danger" data-act="ar-cut" title="Cortar direto para a fonte Cast AR no PGM">CORTE</button>
                <button type="button" class="car-btn is-ok" data-act="ar-auto" title="Transição suave (AUTO) para Cast AR">AUTO</button>
              </div>
              <div class="car-out-status">
                <div class="car-out-pill" data-el="out-pgm-pill"><strong>ar:pgm</strong><span>Inativo</span></div>
                <div class="car-out-pill" data-el="out-ov-pill"><strong>ar:overlay</strong><span>Inativo</span></div>
              </div>
            </section>

            <section class="car-section">
              <div class="car-sec-head"><span class="car-sec-title">Camada / Tipo AR</span></div>
              <div class="car-type-grid">
                ${AR_TYPES.map((t) => `
                  <button type="button" class="car-type-card${t.id === 'sport' ? ' is-wide' : ''}${cfg.type === t.id ? ' is-active' : ''}" data-ar-type="${esc(t.id)}">
                    <strong>${esc(t.label)}</strong>
                    <small>${esc(shortTypeDesc[t.id] || '')}</small>
                  </button>
                `).join('')}
              </div>
            </section>

            <button type="button" class="car-air-btn${air ? ' is-air' : ''}" data-act="toggle-air">
              <i class="car-air-dot"></i>
              <span>${air ? 'NO AR · Ocultar' : 'Colocar NO AR'}</span>
            </button>
          </aside>

          <main class="car-stage-col">
            <div class="car-warn-banner" data-el="pgm-warn" hidden>
              <strong>Aviso de realimentação:</strong> o Programa (PGM) está exibindo apenas o Cast AR. Escolha outra entrada ou use Overlay Alpha.
            </div>
            <div class="car-monitor-wrap${cfg.outputMode === 'overlay' ? ' is-alpha' : ''}">
              <div class="car-canvas-stage">
                <canvas data-el="preview-canvas" width="${W}" height="${H}"></canvas>
                <canvas data-el="guides-canvas" class="car-guides" width="${W}" height="${H}"></canvas>
              </div>
              <div class="car-hud-top">
                <span class="car-status-pill" data-el="status-pill" data-state="${esc(tele.status)}"><i class="car-sdot"></i>${esc(tele.status)} · 100%</span>
                <span class="car-hud-stats" data-el="hud-stats"><span><b>0/0</b> pts</span><span><b>0.0</b> ms</span><span><b>0.00</b> px</span></span>
              </div>
            </div>
            <div class="car-toolbar">
              <button type="button" class="car-btn" data-act="pick-region">Marcar área</button>
              <button type="button" class="car-btn" data-act="pick-quad">4 cantos</button>
              <button type="button" class="car-btn" data-act="clear-quad">Limpar cantos</button>
              <button type="button" class="car-btn" data-act="full-region">Área inteira</button>
              <button type="button" class="car-btn" data-act="lock-ref">Fixar quadro</button>
              <button type="button" class="car-btn" data-act="toggle-freeze">${frozen ? 'Retomar' : 'Congelar'}</button>
              <button type="button" class="car-btn${cfg.showGuides ? ' is-active' : ''}" data-act="toggle-guides">Guias</button>
              <button type="button" class="car-btn" data-act="fullscreen" title="Tela cheia">${icoFs}<span>Tela cheia</span></button>
            </div>
            <p class="car-hint" data-el="hint"></p>
          </main>

          <aside class="car-inspector">
            <nav class="car-tabs" role="tablist">
              <button type="button" class="car-tab${activeTab === 'tracking' ? ' is-active' : ''}" data-tab="tracking" role="tab">Tracking</button>
              <button type="button" class="car-tab${activeTab === 'art' ? ' is-active' : ''}" data-tab="art" role="tab">Arte</button>
              <button type="button" class="car-tab${activeTab === 'sports' ? ' is-active' : ''}" data-tab="sports" role="tab">Esportes</button>
            </nav>

            <div class="car-pane${activeTab === 'tracking' ? ' is-active' : ''}" data-pane="tracking">
              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Modo de rastreamento</span></div>
                <div class="car-seg">
                  <button type="button" data-track-mode="fixed" class="${cfg.trackMode === 'fixed' ? 'is-active' : ''}">Fixo</button>
                  <button type="button" data-track-mode="point" class="${cfg.trackMode === 'point' ? 'is-active' : ''}">Ponto</button>
                  <button type="button" data-track-mode="plane" class="${cfg.trackMode === 'plane' ? 'is-active' : ''}">Área</button>
                  <button type="button" data-track-mode="orbit" class="${cfg.trackMode === 'orbit' ? 'is-active' : ''}">Órbita</button>
                </div>
                <label class="car-check"><span>Perspectiva planar</span><input type="checkbox" data-cfg="perspective"${cfg.perspective ? ' checked' : ''}></label>
                <label class="car-check"><span>Proteção em perda (120 + 130 ms)</span><input type="checkbox" data-cfg="lossProtect"${cfg.lossProtect ? ' checked' : ''}></label>
                <label class="car-check"><span>Placar e GC fixos na tela</span><input type="checkbox" data-cfg="fixedHud"${cfg.fixedHud ? ' checked' : ''}></label>
                <label class="car-label">
                  <span>Suavização <b class="car-val" data-val="smooth">${Math.round(cfg.smooth * 100)}%</b></span>
                  <input type="range" class="car-range" min="0" max="90" step="1" value="${Math.round(cfg.smooth * 100)}" data-range="smooth">
                </label>
              </section>

              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Chave de gramado</span></div>
                <label class="car-check"><span>Aplicar só no gramado</span><input type="checkbox" data-cfg="grassOnly"${cfg.grassOnly ? ' checked' : ''}></label>
                <label class="car-label">
                  <span>Verde (limiar) <b class="car-val" data-val="grassThreshold">${Math.round(cfg.grassThreshold)}</b></span>
                  <input type="range" class="car-range" min="6" max="60" step="1" value="${Math.round(cfg.grassThreshold)}" data-range="grassThreshold" title="${grassPct}%">
                </label>
                <p class="car-note">Aplica recorte destination-in sobre a camada transparente para manter jogadores e linhas à frente da marca.</p>
              </section>

              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Telemetria ao vivo</span></div>
                <div class="car-tele-bar"><i data-el="tele-bar"></i></div>
                <div class="car-tele-grid">
                  <div class="car-tele-cell"><small>Estado</small><strong data-tele="status">${esc(tele.status)}</strong></div>
                  <div class="car-tele-cell"><small>Confiança</small><strong data-tele="conf">100%</strong></div>
                  <div class="car-tele-cell"><small>Inliers</small><strong data-tele="inliers">0/0</strong></div>
                  <div class="car-tele-cell"><small>Processamento</small><strong data-tele="ms">0.0 ms</strong></div>
                  <div class="car-tele-cell"><small>Erro RMS</small><strong data-tele="rms">0.00 px</strong></div>
                  <div class="car-tele-cell"><small>Entrada</small><strong data-tele="input">${esc(cfg.inputId)}</strong></div>
                </div>
              </section>
            </div>

            <div class="car-pane${activeTab === 'art' ? ' is-active' : ''}" data-pane="art">
              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Textos</span></div>
                <label class="car-label"><span>Título</span><input class="car-input" data-art="title" value="${esc(cfg.art.title)}"></label>
                <label class="car-label"><span>Manchete</span><input class="car-input" data-art="headline" value="${esc(cfg.art.headline)}"></label>
                <label class="car-label"><span>Subtítulo</span><input class="car-input" data-art="subtitle" value="${esc(cfg.art.subtitle)}"></label>
                <div class="car-grid-2">
                  <label class="car-label"><span>Patrocinador</span><input class="car-input" data-art="sponsor" value="${esc(cfg.art.sponsor)}"></label>
                  <label class="car-label"><span>Etiqueta</span><input class="car-input" data-art="tag" value="${esc(cfg.art.tag)}"></label>
                </div>
              </section>

              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Cor destaque</span></div>
                <div class="car-color-row">
                  <input type="color" class="car-color-input" data-art="color" value="${esc(cfg.art.color)}">
                  ${SWATCHES.map((hex) => `<button type="button" class="car-swatch${cfg.art.color.toLowerCase() === hex ? ' is-active' : ''}" style="background:${hex}" data-swatch="${hex}" title="${hex}"></button>`).join('')}
                </div>
              </section>

              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Logo / Imagem PNG</span></div>
                <div class="car-logo-preview">
                  <div class="car-logo-thumb" data-el="logo-preview"></div>
                  <div class="car-grid-2" style="flex:1">
                    <button type="button" class="car-btn" data-act="upload-logo">Enviar PNG</button>
                    <button type="button" class="car-btn is-danger" data-act="clear-logo">Limpar</button>
                    <button type="button" class="car-btn" data-act="pull-team-logo" data-side="home">Escudo Casa</button>
                    <button type="button" class="car-btn" data-act="pull-team-logo" data-side="away">Escudo Visit.</button>
                  </div>
                </div>
              </section>

              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Relevo 3D</span></div>
                <div class="car-seg">
                  <button type="button" data-shape="shield" class="${cfg.art.shape === 'shield' ? 'is-active' : ''}">Escudo</button>
                  <button type="button" data-shape="plate" class="${cfg.art.shape === 'plate' ? 'is-active' : ''}">Placa</button>
                </div>
                <label class="car-check"><span>Animação automática</span><input type="checkbox" data-art-check="autoSpin"${cfg.art.autoSpin ? ' checked' : ''}></label>
                <label class="car-label"><span>Giro <b class="car-val" data-val="spin">${Math.round(cfg.art.spin)}°</b></span><input type="range" class="car-range" min="-65" max="65" step="1" value="${Math.round(cfg.art.spin)}" data-art-range="spin"></label>
                <label class="car-label"><span>Espessura <b class="car-val" data-val="depth">${Math.round(cfg.art.depth)}</b></span><input type="range" class="car-range" min="0" max="80" step="1" value="${Math.round(cfg.art.depth)}" data-art-range="depth"></label>
              </section>

              <section class="car-section">
                <div class="car-sec-head">
                  <span class="car-sec-title">Posição e escala</span>
                  <button type="button" class="car-btn" data-act="reset-transform">Resetar posição</button>
                </div>
                <label class="car-label"><span>Escala <b class="car-val" data-val="scale">${Number(cfg.art.scale).toFixed(2)}×</b></span><input type="range" class="car-range" min="35" max="160" step="1" value="${Math.round(cfg.art.scale * 100)}" data-art-range="scale"></label>
                <label class="car-label"><span>Posição X <b class="car-val" data-val="x">${Math.round(cfg.art.x)}%</b></span><input type="range" class="car-range" min="-45" max="45" step="1" value="${Math.round(cfg.art.x)}" data-art-range="x"></label>
                <label class="car-label"><span>Posição Y <b class="car-val" data-val="y">${Math.round(cfg.art.y)}%</b></span><input type="range" class="car-range" min="-45" max="45" step="1" value="${Math.round(cfg.art.y)}" data-art-range="y"></label>
                <label class="car-label"><span>Rotação <b class="car-val" data-val="rot">${Math.round(cfg.art.rot)}°</b></span><input type="range" class="car-range" min="-45" max="45" step="1" value="${Math.round(cfg.art.rot)}" data-art-range="rot"></label>
              </section>
            </div>

            <div class="car-pane${activeTab === 'sports' ? ' is-active' : ''}" data-pane="sports">
              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Modalidade e cena</span></div>
                <label class="car-label">
                  <span>Modalidade (${sportsCat.length})</span>
                  <select class="car-select" data-el="sport-select">
                    ${sportsCat.map((c) => `<option value="${esc(c.id)}"${c.id === cfg.sport.sport ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}
                  </select>
                </label>
                <label class="car-label">
                  <span>Cena esportiva</span>
                  <select class="car-select" data-el="sport-scene">
                    ${scenes.map((sc) => `<option value="${sc.idx}"${sc.idx === (cfg.sport.scene || 0) ? ' selected' : ''}>${esc(sc.label)}</option>`).join('')}
                  </select>
                </label>
                <button type="button" class="car-btn is-ok" data-act="sync-sports">Sincronizar com Esportes do CastDeck</button>
              </section>

              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Placar e cronômetro</span></div>
                <div class="car-score-card">
                  <div class="car-team-box">
                    <strong data-el="home-name">${esc(home.name || 'Mandante')}</strong>
                    <div class="car-score-num" data-el="home-score">${home.score ?? 0}</div>
                    <div class="car-score-btns">
                      <button type="button" class="car-btn" data-score="0:-1">−</button>
                      <button type="button" class="car-btn" data-score="0:1">+</button>
                    </div>
                  </div>
                  <div class="car-score-sep">
                    <span>×</span>
                    <span data-el="sport-clock">${esc(clockText(cfg.sport.clock || 0))}</span>
                  </div>
                  <div class="car-team-box">
                    <strong data-el="away-name">${esc(away.name || 'Visitante')}</strong>
                    <div class="car-score-num" data-el="away-score">${away.score ?? 0}</div>
                    <div class="car-score-btns">
                      <button type="button" class="car-btn" data-score="1:-1">−</button>
                      <button type="button" class="car-btn" data-score="1:1">+</button>
                    </div>
                  </div>
                </div>
                <div class="car-grid-2">
                  <button type="button" class="car-btn" data-act="clock-toggle">${clockRunning ? 'Pausar relógio' : 'Iniciar relógio'}</button>
                  <button type="button" class="car-btn" data-act="clock-reset">Zerar relógio</button>
                </div>
                <div class="car-grid-2">
                  <label class="car-label"><span>Cor Mandante</span><input type="color" class="car-color-input" style="width:100%" data-sport="homeColor" value="${esc(home.color || '#27d9c5')}"></label>
                  <label class="car-label"><span>Cor Visitante</span><input type="color" class="car-color-input" style="width:100%" data-sport="awayColor" value="${esc(away.color || '#977bff')}"></label>
                </div>
              </section>

              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Formação, evento e fase</span></div>
                <label class="car-label" data-el="formation-row">
                  <span>Formação tática</span>
                  <select class="car-select" data-sport="formation">
                    ${FORMATIONS.map((f) => `<option value="${esc(f)}"${f === cfg.sport.formation ? ' selected' : ''}>${esc(f)}</option>`).join('')}
                  </select>
                </label>
                <div class="car-grid-2">
                  <label class="car-label">
                    <span>Evento / Lance</span>
                    <select class="car-select" data-sport="incident">
                      ${INCIDENTS.map((it, idx) => `<option value="${idx}"${idx === (cfg.sport.incident || 0) ? ' selected' : ''}>${esc(it)}</option>`).join('')}
                    </select>
                  </label>
                  <label class="car-label">
                    <span>Rodada / Fase</span>
                    <input class="car-input" data-sport="round" value="${esc(cfg.sport.subtitle || '')}">
                  </label>
                </div>
              </section>

              <section class="car-section">
                <div class="car-sec-head"><span class="car-sec-title">Importador de elenco CSV</span></div>
                <div class="car-row">
                  <select class="car-select" data-el="roster-side">
                    <option value="0">Mandante</option>
                    <option value="1">Visitante</option>
                  </select>
                  <button type="button" class="car-btn" data-act="pick-csv">Abrir CSV</button>
                </div>
                <textarea class="car-textarea" data-el="roster-csv" placeholder="numero;nome;posicao&#10;10;Gabriel;Atacante"></textarea>
                <button type="button" class="car-btn is-primary" data-act="import-csv">Importar elenco</button>
                <div class="car-roster-summary" data-el="roster-summary"></div>
              </section>
            </div>
          </aside>
        </div>
      </div>
    `;
  }

  function bindModalEvents(card, closeFn, { win = null } = {}) {
    modalCard = card;
    closeModalFn = closeFn;
    hostWin = win || (typeof window !== 'undefined' ? window : null);
    hostDoc = card?.ownerDocument || (typeof document !== 'undefined' ? document : null);
    previewHost = qEl('[data-el="preview-canvas"]');
    guidesCanvas = qEl('[data-el="guides-canvas"]');
    guidesCtx = guidesCanvas?.getContext('2d') || null;

    if (hostMode === 'modal') {
      card.classList.add('cast-ar-modal');
      card.closest?.('.modal-back')?.classList.add('cast-ar-back');
    }

    refreshInputSelect();
    syncLogoPreview();
    syncScoreboardUi();
    syncOutputUi();
    syncAirUi();
    syncHint();
    syncTelemetryUi();
    bindGuidesEvents();

    onKeyCapture = (e) => {
      if (!isOpen) return;
      if (e.key === 'Escape' && pickMode) {
        e.preventDefault();
        e.stopPropagation();
        pickMode = null;
        dragStart = null;
        dragCur = null;
        quadDraft = [];
        syncHint();
        renderGuides();
        return;
      }
      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tg = e.target;
        const typing = tg && (tg.matches?.('input, textarea, select') || tg.isContentEditable);
        if (!typing) {
          e.preventDefault();
          toggleAir();
        }
      }
    };
    hostDoc?.addEventListener('keydown', onKeyCapture, true);

    onFsChange = () => {
      const wrap = qEl('.car-monitor-wrap');
      if (wrap) wrap.classList.toggle('is-fs', hostDoc?.fullscreenElement === wrap);
    };
    hostDoc?.addEventListener('fullscreenchange', onFsChange);

    qEl('[data-el="input-select"]')?.addEventListener('change', (e) => {
      cfg.inputId = e.target.value;
      needRefCapture = true;
      scheduleSave();
      notify();
    });

    qAll('[data-tab]').forEach((btn) => btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      qAll('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === activeTab));
      qAll('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === activeTab));
    }));

    qAll('[data-out-mode]').forEach((btn) => btn.addEventListener('click', () => {
      cfg.outputMode = btn.dataset.outMode === 'overlay' ? 'overlay' : 'composite';
      syncOutputUi();
      scheduleSave();
      notify();
    }));

    qAll('[data-ar-type]').forEach((btn) => btn.addEventListener('click', () => {
      cfg.type = btn.dataset.arType;
      qAll('[data-ar-type]').forEach((b) => b.classList.toggle('is-active', b.dataset.arType === cfg.type));
      scheduleSave();
      notify();
    }));

    qAll('[data-track-mode]').forEach((btn) => btn.addEventListener('click', () => {
      cfg.trackMode = btn.dataset.trackMode;
      needRefCapture = true;
      frozen = false;
      const frBtn = qEl('[data-act="toggle-freeze"]');
      if (frBtn) frBtn.textContent = 'Congelar';
      qAll('[data-track-mode]').forEach((b) => b.classList.toggle('is-active', b.dataset.trackMode === cfg.trackMode));
      syncHint();
      scheduleSave();
      notify();
    }));

    qAll('[data-cfg]').forEach((inp) => inp.addEventListener('change', () => {
      cfg[inp.dataset.cfg] = inp.checked;
      scheduleSave();
      syncOutputUi();
      notify();
    }));

    qAll('[data-range]').forEach((inp) => inp.addEventListener('input', () => {
      const k = inp.dataset.range;
      if (k === 'smooth') {
        cfg.smooth = Number(inp.value) / 100;
        const v = qEl('[data-val="smooth"]');
        if (v) v.textContent = `${inp.value}%`;
      } else if (k === 'grassThreshold') {
        cfg.grassThreshold = Number(inp.value);
        const v = qEl('[data-val="grassThreshold"]');
        if (v) v.textContent = String(Math.round(cfg.grassThreshold));
      }
      scheduleSave();
    }));

    qAll('[data-art]').forEach((inp) => inp.addEventListener('input', () => {
      const k = inp.dataset.art;
      cfg.art[k] = inp.value;
      if (k === 'color') {
        qAll('[data-swatch]').forEach((sw) => sw.classList.toggle('is-active', sw.dataset.swatch.toLowerCase() === inp.value.toLowerCase()));
      }
      scheduleSave();
    }));

    qAll('[data-swatch]').forEach((sw) => sw.addEventListener('click', () => {
      cfg.art.color = sw.dataset.swatch;
      const ci = qEl('[data-art="color"]');
      if (ci) ci.value = cfg.art.color;
      qAll('[data-swatch]').forEach((b) => b.classList.toggle('is-active', b === sw));
      scheduleSave();
    }));

    qAll('[data-shape]').forEach((btn) => btn.addEventListener('click', () => {
      cfg.art.shape = btn.dataset.shape;
      qAll('[data-shape]').forEach((b) => b.classList.toggle('is-active', b.dataset.shape === cfg.art.shape));
      scheduleSave();
    }));

    qAll('[data-art-check]').forEach((inp) => inp.addEventListener('change', () => {
      cfg.art[inp.dataset.artCheck] = inp.checked;
      scheduleSave();
    }));

    qAll('[data-art-range]').forEach((inp) => inp.addEventListener('input', () => {
      const k = inp.dataset.artRange;
      const val = k === 'scale' ? Number(inp.value) / 100 : Number(inp.value);
      cfg.art[k] = val;
      const v = qEl(`[data-val="${k}"]`);
      if (v) {
        if (k === 'scale') v.textContent = `${val.toFixed(2)}×`;
        else if (k === 'spin' || k === 'rot') v.textContent = `${Math.round(val)}°`;
        else if (k === 'x' || k === 'y') v.textContent = `${Math.round(val)}%`;
        else v.textContent = String(Math.round(val));
      }
      scheduleSave();
    }));

    qEl('[data-el="sport-select"]')?.addEventListener('change', (e) => {
      const nextP = preset(e.target.value);
      if (cfg.sport.marks) nextP.marks = [...cfg.sport.marks];
      cfg.sport = nextP;
      clockRunning = false;
      const tb = qEl('[data-act="clock-toggle"]');
      if (tb) tb.textContent = 'Iniciar relógio';
      refreshScenesSelect();
      syncScoreboardUi();
      scheduleSave();
    });

    qEl('[data-el="sport-scene"]')?.addEventListener('change', (e) => {
      cfg.sport.scene = Math.max(0, Number(e.target.value) || 0);
      scheduleSave();
    });

    qAll('[data-score]').forEach((btn) => btn.addEventListener('click', () => {
      const [sideStr, dStr] = btn.dataset.score.split(':');
      const side = cfg.sport.sides?.[Number(sideStr)];
      if (!side) return;
      side.score = Math.max(0, (Number(side.score) || 0) + Number(dStr));
      syncScoreboardUi();
      scheduleSave();
    }));

    qEl('[data-sport="homeColor"]')?.addEventListener('input', (e) => {
      if (cfg.sport.sides?.[0]) cfg.sport.sides[0].color = e.target.value;
      scheduleSave();
    });
    qEl('[data-sport="awayColor"]')?.addEventListener('input', (e) => {
      if (cfg.sport.sides?.[1]) cfg.sport.sides[1].color = e.target.value;
      scheduleSave();
    });
    qEl('[data-sport="formation"]')?.addEventListener('change', (e) => {
      cfg.sport.formation = e.target.value;
      scheduleSave();
    });
    qEl('[data-sport="incident"]')?.addEventListener('change', (e) => {
      cfg.sport.incident = Math.max(0, Number(e.target.value) || 0);
      scheduleSave();
    });
    qEl('[data-sport="round"]')?.addEventListener('input', (e) => {
      cfg.sport.subtitle = e.target.value.slice(0, 120);
      scheduleSave();
    });

    card.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'refresh-inputs') {
        refreshInputSelect();
        toast?.('Lista de sinais atualizada.');
      } else if (act === 'use-in-studio') {
        addOutputSource(cfg.outputMode);
      } else if (act === 'ar-preview') {
        previewAr(cfg.outputMode);
      } else if (act === 'ar-cut') {
        cutToAr(cfg.outputMode, { auto: false });
      } else if (act === 'ar-auto') {
        cutToAr(cfg.outputMode, { auto: true });
      } else if (act === 'save-png') {
        exportTransparentPng();
      } else if (act === 'toggle-air') {
        toggleAir();
      } else if (act === 'pick-region') {
        pickMode = pickMode === 'region' ? null : 'region';
        quadDraft = [];
        syncHint();
        renderGuides();
      } else if (act === 'pick-quad') {
        pickMode = pickMode === 'quad' ? null : 'quad';
        quadDraft = [];
        syncHint();
        renderGuides();
      } else if (act === 'clear-quad') {
        if (pickMode === 'quad' && quadDraft.length) {
          quadDraft.pop();
        } else {
          cfg.quad = null;
          quadDraft = [];
          scheduleSave();
          toast?.('Calibração de 4 cantos removida.');
        }
        syncHint();
        renderGuides();
      } else if (act === 'full-region') {
        cfg.region = null;
        cfg.point = { x: W * 0.5, y: H * 0.55 };
        needRefCapture = true;
        scheduleSave();
        toast?.('Área restaurada para o quadro inteiro.');
      } else if (act === 'lock-ref') {
        needRefCapture = true;
        frozen = false;
        const frBtn = qEl('[data-act="toggle-freeze"]');
        if (frBtn) frBtn.textContent = 'Congelar';
        toast?.('Quadro de referência atualizado.', 'ok');
      } else if (act === 'toggle-freeze') {
        frozen = !frozen;
        btn.textContent = frozen ? 'Retomar' : 'Congelar';
        syncTelemetryUi();
      } else if (act === 'toggle-guides') {
        cfg.showGuides = !cfg.showGuides;
        btn.classList.toggle('is-active', cfg.showGuides);
        renderGuides();
        scheduleSave();
      } else if (act === 'fullscreen') {
        const wrap = qEl('.car-monitor-wrap');
        if (!wrap) return;
        const d = hostDoc || document;
        if (d.fullscreenElement === wrap) await d.exitFullscreen?.().catch(() => {});
        else await wrap.requestFullscreen?.().catch(() => {});
      } else if (act === 'upload-logo') {
        const file = await pickFile?.('image/png,image/webp,image/svg+xml,image/*');
        if (!file) return;
        try {
          const dataUrl = readImage ? await readImage(file, 1024, 'image/png', 0.92) : null;
          if (!dataUrl) throw new Error('Leitor de imagem indisponível');
          cfg.art.logo = dataUrl;
          ensureLogoImage(dataUrl);
          syncLogoPreview();
          scheduleSave();
          toast?.('Logo transparente carregado.', 'ok');
        } catch (err) {
          toast?.(`Falha ao ler imagem: ${err.message || err}`, 'err');
        }
      } else if (act === 'clear-logo') {
        cfg.art.logo = '';
        ensureLogoImage('');
        syncLogoPreview();
        scheduleSave();
      } else if (act === 'pull-team-logo') {
        const side = btn.dataset.side === 'away' ? 'away' : 'home';
        const sp = readCastDeckSports(S);
        const logo = sp?.[side]?.logo || '';
        if (!logo) {
          toast?.(`Nenhum escudo cadastrado para o ${side === 'home' ? 'mandante' : 'visitante'}.`, 'err');
          return;
        }
        cfg.art.logo = logo;
        ensureLogoImage(logo);
        syncLogoPreview();
        scheduleSave();
        toast?.(`Escudo de ${sp[side].name} aplicado no AR.`, 'ok');
      } else if (act === 'reset-transform') {
        Object.assign(cfg.art, { scale: 1, x: 0, y: 0, rot: 0, spin: -18 });
        const vals = { scale: ['100', '1.00×'], x: ['0', '0%'], y: ['0', '0%'], rot: ['0', '0°'], spin: ['-18', '-18°'] };
        for (const [k, [raw, txt]] of Object.entries(vals)) {
          const inp = qEl(`[data-art-range="${k}"]`);
          const v = qEl(`[data-val="${k}"]`);
          if (inp) inp.value = raw;
          if (v) v.textContent = txt;
        }
        scheduleSave();
      } else if (act === 'sync-sports') {
        const sp = readCastDeckSports(S);
        const home = cfg.sport.sides?.[0];
        const away = cfg.sport.sides?.[1];
        if (home && sp.home) {
          home.name = sp.home.name;
          home.short = sp.home.abbr;
          home.color = sp.home.color;
          home.score = sp.home.score;
          if (sp.home.logo && /^data:image\/(png|webp|jpeg);base64,/.test(sp.home.logo)) cfg.sport.marks[1] = sp.home.logo;
        }
        if (away && sp.away) {
          away.name = sp.away.name;
          away.short = sp.away.abbr;
          away.color = sp.away.color;
          away.score = sp.away.score;
          if (sp.away.logo && /^data:image\/(png|webp|jpeg);base64,/.test(sp.away.logo)) cfg.sport.marks[2] = sp.away.logo;
        }
        if (sp.comp) cfg.sport.subtitle = sp.comp.slice(0, 120);
        syncScoreboardUi();
        scheduleSave();
        toast?.('Placar sincronizado com o módulo Esportes.', 'ok');
      } else if (act === 'clock-toggle') {
        clockRunning = !clockRunning;
        btn.textContent = clockRunning ? 'Pausar relógio' : 'Iniciar relógio';
      } else if (act === 'clock-reset') {
        clockRunning = false;
        cfg.sport.clock = cfg.sport.countDown ? (CATALOG[cfg.sport.sport]?.seconds || 0) : 0;
        const tb = qEl('[data-act="clock-toggle"]');
        if (tb) tb.textContent = 'Iniciar relógio';
        syncClockReadout();
        scheduleSave();
      } else if (act === 'pick-csv') {
        const file = await pickFile?.('.csv,.txt,text/csv,text/plain');
        if (!file) return;
        const text = (await file.text()).replace(/^\uFEFF/, '');
        const ta = qEl('[data-el="roster-csv"]');
        if (ta) ta.value = text;
        toast?.(`Arquivo "${file.name}" carregado.`);
      } else if (act === 'import-csv') {
        const ta = qEl('[data-el="roster-csv"]');
        const sideIdx = Number(qEl('[data-el="roster-side"]')?.value) === 1 ? 1 : 0;
        const rawText = String(ta?.value || '').trim();
        if (!rawText) {
          toast?.('Cole ou carregue um arquivo CSV com o elenco.', 'err');
          return;
        }
        try {
          const def = CATALOG[cfg.sport.sport] || CATALOG.futebol;
          const list = importRoster(rawText, def, sideIdx);
          cfg.sport.sides[sideIdx].list = list;
          cfg.sport.sides[sideIdx].active = 0;
          lastRosterMsg = `${list.length} atleta(s) importado(s) para ${cfg.sport.sides[sideIdx].name}.`;
          syncScoreboardUi();
          scheduleSave();
          toast?.(lastRosterMsg, 'ok');
        } catch (err) {
          toast?.(`Erro ao importar CSV: ${err.message || err}`, 'err');
        }
      }
    });
  }

  function cleanupModal() {
    isOpen = false;
    hostMode = null;
    pickMode = null;
    dragStart = null;
    dragCur = null;
    quadDraft = [];
    if (onKeyCapture) {
      hostDoc?.removeEventListener('keydown', onKeyCapture, true);
      onKeyCapture = null;
    }
    if (onFsChange) {
      hostDoc?.removeEventListener('fullscreenchange', onFsChange);
      onFsChange = null;
    }
    if (floatDragClean) {
      floatDragClean();
      floatDragClean = null;
    }
    if (floatEl) {
      floatEl.remove();
      floatEl = null;
    }
    if (saveTimer) persistNow();
    modalCard = null;
    closeModalFn = null;
    hostWin = null;
    hostDoc = null;
    previewHost = null;
    guidesCanvas = null;
    guidesCtx = null;
    if (!isActiveWindow()) {
      const hadAir = air || !!cfg.directPgm || isArId(S?.take);
      air = false;
      if (cfg.directPgm) {
        cfg.directPgm = false;
        scheduleSave();
      }
      clearOutputCanvases();
      if (isArId(S?.take)) exitAr({ silent: true });
      if (hadAir) {
        const now = Date.now();
        if (now - lastClosedToastAt >= 1500) {
          lastClosedToastAt = now;
          toast?.('Cast AR fechado — retirado do ar automaticamente. Abra o Cast AR para voltar a usar.', 'warn');
        }
      }
    }
    syncLoop();
    notify();
  }

  function syncAllOpenUi() {
    if (!modalCard) return;
    const sel = qEl('[data-el="input-select"]');
    if (sel && sel.value !== cfg.inputId) sel.value = cfg.inputId;
    qAll('[data-ar-type]').forEach((b) => b.classList.toggle('is-active', b.dataset.arType === cfg.type));
    qAll('[data-track-mode]').forEach((b) => b.classList.toggle('is-active', b.dataset.trackMode === cfg.trackMode));
    for (const k of ['perspective', 'lossProtect', 'fixedHud', 'grassOnly', 'directPgm']) {
      const inp = qEl(`[data-cfg="${k}"]`);
      if (inp) inp.checked = !!cfg[k];
    }
    const smInp = qEl('[data-range="smooth"]');
    const smV = qEl('[data-val="smooth"]');
    if (smInp) smInp.value = String(Math.round(cfg.smooth * 100));
    if (smV) smV.textContent = `${Math.round(cfg.smooth * 100)}%`;
    for (const k of ['title', 'headline', 'subtitle', 'sponsor', 'tag', 'color']) {
      const inp = qEl(`[data-art="${k}"]`);
      if (inp && hostDoc?.activeElement !== inp) inp.value = cfg.art[k] || '';
    }
    qAll('[data-swatch]').forEach((sw) => sw.classList.toggle('is-active', sw.dataset.swatch.toLowerCase() === String(cfg.art.color || '').toLowerCase()));
    syncOutputUi();
    syncAirUi();
    syncHint();
  }

  function setConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') return getPublicState();
    let relock = false;
    if ('inputId' in patch && patch.inputId !== cfg.inputId) { cfg.inputId = String(patch.inputId || 'demo'); relock = true; }
    if ('outputMode' in patch) cfg.outputMode = patch.outputMode === 'overlay' ? 'overlay' : 'composite';
    if ('directPgm' in patch) {
      const wantDirect = !!patch.directPgm;
      if (wantDirect && !isActiveWindow()) {
        warnNeedWindow();
      } else {
        cfg.directPgm = wantDirect;
      }
    }
    if ('type' in patch && AR_TYPES.some((t) => t.id === patch.type)) cfg.type = patch.type;
    if ('trackMode' in patch && ['fixed', 'point', 'plane', 'orbit'].includes(patch.trackMode)) { cfg.trackMode = patch.trackMode; relock = true; frozen = false; }
    if ('perspective' in patch) cfg.perspective = !!patch.perspective;
    if ('lossProtect' in patch) cfg.lossProtect = !!patch.lossProtect;
    if ('fixedHud' in patch) cfg.fixedHud = !!patch.fixedHud;
    if ('grassOnly' in patch) cfg.grassOnly = !!patch.grassOnly;
    if ('grassThreshold' in patch) cfg.grassThreshold = clamp(patch.grassThreshold, 6, 60, 24);
    if ('smooth' in patch) cfg.smooth = clamp(patch.smooth, 0, 0.9, 0.32);
    if (patch.art && typeof patch.art === 'object') Object.assign(cfg.art, patch.art);
    if (relock) needRefCapture = true;
    scheduleSave();
    syncLoop();
    if (isOpen || air) renderFrame();
    syncAllOpenUi();
    notify();
    return getPublicState();
  }

  function lockRef() {
    needRefCapture = true;
    frozen = false;
    syncLoop();
    renderFrame();
    toast?.('Quadro de referência atualizado.', 'ok');
    notify();
  }

  // Monta a UI completa dentro da janela separada (/ar-popout.html) mantendo o motor no estúdio principal.
  function mountPopout(rootEl, win) {
    if (!rootEl) return () => {};
    if (floatEl || (isOpen && hostMode !== 'popout')) close();
    isOpen = true;
    hostMode = 'popout';
    rootEl.innerHTML = buildModalHtml();
    const shellEl = rootEl.querySelector('.car-shell');
    bindModalEvents(shellEl, () => { try { win?.close?.(); } catch {} }, { win });
    syncLoop();
    renderFrame();
    notify();
    return () => {
      if (hostMode === 'popout') cleanupModal();
    };
  }

  function attachExternalStudio(win, bridge) {
    if (!win || !bridge) return;
    extWin = win;
    extBridge = bridge;
    isOpen = true;
    hostMode = 'popout';
    ensurePrimarySource();
    syncLoop();
    renderFrame();
    notify();
  }

  function detachExternalStudio(win) {
    if (win && extWin && win !== extWin) return;
    handleWindowClosed({ notifyUser: true });
  }

  function getExternalState() {
    if (!extBridge || !extWin || extWin.closed) return null;
    try { return extBridge.getState?.() || null; } catch { return null; }
  }

  function extCall(method, ...args) {
    if (!extBridge || !extWin || extWin.closed) return false;
    try {
      const fn = extBridge[method];
      if (typeof fn === 'function') { fn(...args); notify(); return true; }
    } catch {}
    return false;
  }

  function getDrawableForId(inputId) {
    const res = resolveInputDrawable(inputId || cfg.inputId || 'pgm');
    return res?.el || null;
  }

  function tryOpenNativePopout() {
    if (typeof window === 'undefined' || typeof window.open !== 'function') return null;
    if (popWin && !popWin.closed) {
      try { popWin.focus(); } catch {}
      return popWin;
    }
    const sw = window.screen?.availWidth || 1920;
    const sh = window.screen?.availHeight || 1080;
    const pw = Math.min(1460, sw - 40);
    const ph = Math.min(880, sh - 60);
    const pl = Math.max(0, Math.round((sw - pw) / 2));
    const pt = Math.max(0, Math.round((sh - ph) / 2));
    try {
      const w = window.open(
        '/ar-studio/index.html',
        'cd_cast_ar',
        `width=${pw},height=${ph},left=${pl},top=${pt},menubar=no,toolbar=no,location=no,status=no,resizable=yes`,
      );
      if (w && !w.closed) {
        popWin = w;
        try { w.focus(); } catch {}
        return w;
      }
    } catch { /* popup bloqueado */ }
    return null;
  }

  function openFloatingFallback() {
    if (typeof document === 'undefined' || !document.body) return false;
    if (floatEl) {
      floatEl.style.zIndex = String(180 + (Date.now() % 30));
      return true;
    }
    const fw = document.createElement('div');
    fw.className = 'car-floatwin';
    fw.setAttribute('role', 'dialog');
    fw.setAttribute('aria-label', 'Cast AR');
    const Ww = Math.min(1380, Math.max(820, window.innerWidth - 40));
    const Wh = Math.min(840, Math.max(540, window.innerHeight - 56));
    const L = Math.max(16, Math.round((window.innerWidth - Ww) / 2));
    const T = Math.max(16, Math.round((window.innerHeight - Wh) / 2));
    fw.style.cssText = `left:${L}px;top:${T}px;width:${Ww}px;height:${Wh}px;`;
    fw.innerHTML = `
      <div class="car-fw-bar" data-fw-drag>
        <span class="car-fw-title"><b>Cast AR · Esportes</b> — Estúdio completo (arrastável)</span>
        <div class="car-fw-acts">
          <button type="button" class="car-btn" data-fw-popout title="Destacar em janela separada do sistema (Monitor 2)">⧉ Janela separada</button>
          <button type="button" class="car-btn" data-fw-close title="Fechar janela">✕</button>
        </div>
      </div>
      <div class="car-fw-body"><iframe src="/ar-studio/index.html" class="car-fw-iframe" title="Cast AR · Esportes"></iframe></div>`;
    document.body.appendChild(fw);
    floatEl = fw;
    isOpen = true;
    hostMode = 'float';

    const closeFloat = () => {
      detachExternalStudio(fw.querySelector('iframe')?.contentWindow);
      cleanupModal();
    };
    fw.querySelector('[data-fw-close]')?.addEventListener('click', closeFloat);
    fw.querySelector('[data-fw-popout]')?.addEventListener('click', () => {
      const w = tryOpenNativePopout();
      if (w) closeFloat();
      else toast?.('O navegador bloqueou popup. Permita janelas popup para localhost para destacar em outro monitor.', 'warn');
    });

    const bar = fw.querySelector('[data-fw-drag]');
    let dx = 0, dy = 0, dragging = false;
    const onDown = (ev) => {
      if (ev.target.closest('button')) return;
      dragging = true;
      dx = ev.clientX - fw.offsetLeft;
      dy = ev.clientY - fw.offsetTop;
      fw.style.zIndex = String(180 + (Date.now() % 30));
    };
    const onMove = (ev) => {
      if (!dragging) return;
      fw.style.left = `${Math.max(0, Math.min(window.innerWidth - 180, ev.clientX - dx))}px`;
      fw.style.top = `${Math.max(0, Math.min(window.innerHeight - 60, ev.clientY - dy))}px`;
    };
    const onUp = () => { dragging = false; };
    bar?.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    floatDragClean = () => {
      bar?.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    notify();
    return true;
  }

  function open({ mode = 'auto' } = {}) {
    if (!userRemovedPgm) ensurePrimarySource();
    if (popWin && !popWin.closed) {
      try { popWin.focus(); } catch {}
      return;
    }
    if (floatEl) {
      floatEl.style.zIndex = String(180 + (Date.now() % 30));
      return;
    }
    if (isOpen && hostMode === 'modal') return;

    // 1. Janela separada real (/ar-popout.html) — funciona em outro monitor e não bloqueia o estúdio.
    if (mode !== 'modal' && mode !== 'float' && tryOpenNativePopout()) {
      return;
    }
    // 2. Fallback não-bloqueante (janela flutuante arrastável/redimensionável sem backdrop escuro).
    if (mode !== 'modal' && openFloatingFallback()) {
      return;
    }
    // 3. Fallback modal (ambiente sem window.open / testes unitários).
    if (typeof modal !== 'function') return;
    isOpen = true;
    hostMode = 'modal';
    const html = buildModalHtml();
    const p = modal(html, {
      cls: 'cast-ar-modal',
      sticky: true,
      onMount: (card, closeFn) => {
        bindModalEvents(card, closeFn);
        syncLoop();
        renderFrame();
      },
    });
    if (p && typeof p.then === 'function') p.then(() => cleanupModal());
    notify();
  }

  function close() {
    if (popWin && !popWin.closed) {
      try { popWin.close(); } catch {}
      popWin = null;
      return;
    }
    if (!isOpen) return;
    const fn = closeModalFn;
    if (typeof fn === 'function') fn(null);
    else cleanupModal();
  }

  return {
    attachExternalStudio,
    detachExternalStudio,
    getExternalState,
    extCall,
    getDrawableForId,
    open,
    close,
    mountPopout,
    subscribe,
    setConfig,
    lockRef,
    listInputs: listInputOptions,
    getPreviewCanvas: () => (cfg.outputMode === 'overlay' ? overlayCanvas : compOutCanvas),
    ensureLoop: () => {
      syncLoop();
      if (!isActiveWindow()) clearOutputCanvases();
      else if (!rafId) renderFrame();
    },
    toggleAir,
    setAir,
    isAir: () => air,
    isWindowOpen: isActiveWindow,
    addOutputSource,
    ensurePrimarySource,
    removeOutputSource,
    previewAr,
    cutToAr,
    setVirtualSource,
    cutToVirtual,
    previewVirtual,
    exitAr,
    getTally,
    clearAir,
    onSourceRemoved,
    getSourcesInfo,
    get state() { return getPublicState(); },
  };
}
