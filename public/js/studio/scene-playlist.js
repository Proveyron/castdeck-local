// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Fonte dedicada "Playlist" (1..N vídeos) para o Modo Cenas / Mesa de Corte:
// - 1 único player <video> e 1 único canal no Mixer por fonte Playlist
// - Painel flutuante NÃO bloqueante (arrastável, minimizável, lembra posição, sem backdrop escuro)
// - Drag-and-drop de vídeos direto no painel + reordenação por arraste na lista
// - Volume/Mute integrados ao Mixer, renomear/excluir playlist, status AO VIVO/PRÉVIA, duração total/restante
// - NÃO polui a lista de Mídias nem a fila do PLAYOUT!

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function nextPlaylistIndex(curIdx, length, loopMode = 'all', step = 1, { auto = false } = {}) {
  const n = Math.max(0, Math.floor(Number(length) || 0));
  if (!n) return -1;
  if (auto && loopMode === 'one') return Math.max(0, Math.min(n - 1, curIdx));
  const next = curIdx + step;
  if (next >= n) return loopMode === 'all' ? 0 : -1;
  if (next < 0) return loopMode === 'all' ? n - 1 : 0;
  return next;
}

export function effectiveDuration(item, rawDur = 0) {
  const dur = Math.max(0, Number(rawDur) || Number(item?.duration) || 0);
  const inSec = Math.max(0, Number(item?.inSec) || 0);
  const outSec = Number(item?.outSec) || 0;
  if (outSec > inSec) return Math.max(0, (dur > 0 ? Math.min(dur, outSec) : outSec) - inSec);
  if (dur > 0 && inSec > 0) return Math.max(0, dur - inSec);
  return dur;
}

export function normalizePlaylist(raw = {}) {
  const items = Array.isArray(raw.items)
    ? raw.items.filter((x) => x && (x.url || x.file || x.blobKey || x.persistUrl)).map((x, i) => {
      const inSec = Math.max(0, Number(x.inSec) || 0);
      const rawOut = Number(x.outSec) || 0;
      const outSec = rawOut > inSec ? rawOut : 0;
      return {
        id: String(x.id || `pli-${i + 1}`),
        name: String(x.name || `Vídeo ${i + 1}`),
        url: String(x.url || ''),
        persistUrl: String(x.persistUrl || ''),
        blobKey: String(x.blobKey || ''),
        missing: !!x.missing,
        type: String(x.type || 'video/mp4'),
        duration: Number(x.duration) || 0,
        inSec,
        outSec,
        volume: Number.isFinite(Number(x.volume)) ? Math.max(0, Math.min(1.5, Number(x.volume))) : 1,
        ownedUrl: !!x.ownedUrl,
        file: x.file || null,
      };
    })
    : [];
  const activeIdx = items.length ? Math.max(0, Math.min(items.length - 1, Math.floor(Number(raw.activeIdx) || 0))) : -1;
  const loopMode = ['none', 'one', 'all'].includes(raw.loopMode) ? raw.loopMode : 'all';
  const autoplay = raw.autoplay !== false;
  const onEnter = raw.onEnter === 'restart' ? 'restart' : 'resume';
  const onLeave = raw.onLeave === 'keep' ? 'keep' : 'pause';
  const onEnd = ['hold', 'clear', 'cutScene'].includes(raw.onEnd) ? raw.onEnd : 'hold';
  return {
    items,
    activeIdx,
    loopMode,
    autoplay,
    onEnter,
    onLeave,
    onEnd,
    endSceneId: String(raw.endSceneId || ''),
  };
}

const POS_KEY = 'cd.pl.floatPos';
const MIN_KEY = 'cd.pl.floatMin';
const IDB_NAME = 'castdeck-playlists-v1';
const IDB_STORE = 'files';

function openPlDb() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

async function idbPutFile(key, blob) {
  if (!key || !blob) return false;
  const db = await openPlDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(blob, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch { resolve(false); }
  });
}

async function idbGetFile(key) {
  if (!key) return null;
  const db = await openPlDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

async function idbDeleteFile(key) {
  if (!key) return false;
  const db = await openPlDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch { resolve(false); }
  });
}

function isDurableUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  return !/^blob:/i.test(url);
}

export function serializePlaylistItem(item) {
  const inSec = Math.max(0, Number(item?.inSec) || 0);
  const rawOut = Number(item?.outSec) || 0;
  return {
    id: String(item?.id || ''),
    name: String(item?.name || 'Vídeo'),
    type: String(item?.type || 'video/mp4'),
    duration: Number(item?.duration) || 0,
    inSec,
    outSec: rawOut > inSec ? rawOut : 0,
    volume: Number.isFinite(Number(item?.volume)) ? Math.max(0, Math.min(1.5, Number(item.volume))) : 1,
    blobKey: item?.blobKey ? String(item.blobKey) : '',
    persistUrl: isDurableUrl(item?.persistUrl || item?.url) ? String(item?.persistUrl || item?.url) : '',
  };
}

export function createScenePlaylists({ S, comp, mixer, esc, toast, api, saveStudio, setAutoplay, renderTiles, onSceneCut, addNewSourceToScene, removeSource, onRestored, onAudioChange, studioId = 'default' } = {}) {
  let seq = 1;
  let itemSeq = 1;
  const preloaders = new Map();
  const thumbCache = new Map(); // url -> dataUrl
  const thumbPending = new Set();
  let storageLabel = '';
  let floatEl = null;
  let floatSrcId = null;
  let progressTimer = 0;
  let dragItemIdx = -1;
  let dlTimer = 0;
  let dlBusy = false;
  let dlStatusText = '';
  let dlStatusKind = '';
  let isMin = (() => { try { return localStorage.getItem(MIN_KEY) === '1'; } catch { return false; } })();
  const t = (s) => window.CDi18n?.t?.(s) ?? s;
  const isAutoplayOn = () => S?.brand?.autoPlayMedia !== false;
  const makeBlobKey = (itemId) => `${studioId || 'default'}:${itemId}`;

  function ensureStyles() {
    if (document.getElementById('cd-pl-float-css')) return;
    const st = document.createElement('style');
    st.id = 'cd-pl-float-css';
    st.textContent = `
      #cd-pl-float{
        position:fixed;right:18px;bottom:68px;width:min(440px,calc(100vw - 24px));max-height:min(580px,calc(100vh - 96px));
        z-index:85;display:flex;flex-direction:column;border-radius:12px;border:1px solid #3c4868;
        background:rgba(13,17,28,.97);backdrop-filter:blur(12px);color:#eef1f8;
        box-shadow:0 20px 54px rgba(0,0,0,.64),0 0 0 1px rgba(0,209,255,.08);overflow:hidden;font-size:12px;
        transition:border-color .15s ease,box-shadow .15s ease;
      }
      #cd-pl-float[hidden]{display:none!important}
      #cd-pl-float.drop-active{border-color:#00d1ff!important;box-shadow:0 0 0 2px rgba(0,209,255,.45),0 20px 54px rgba(0,0,0,.7)!important}
      .cd-plf-head{display:flex;align-items:center;gap:6px;padding:7px 9px;background:linear-gradient(180deg,#1a2135,#151a2b);border-bottom:1px solid #2b344d;cursor:move;user-select:none;flex:none}
      .cd-plf-tag{padding:2px 6px;border-radius:5px;background:rgba(0,209,255,.18);border:1px solid rgba(0,209,255,.48);color:#b8f3ff;font:800 9px system-ui,sans-serif;letter-spacing:.07em;flex:none}
      .cd-plf-st{padding:2px 6px;border-radius:999px;font:800 9px system-ui,sans-serif;letter-spacing:.05em;flex:none;background:rgba(255,255,255,.08);color:#b4bdd4}
      .cd-plf-st.live{background:rgba(239,68,68,.24);border:1px solid rgba(239,68,68,.55);color:#fecaca}
      .cd-plf-st.pvw{background:rgba(34,197,94,.2);border:1px solid rgba(34,197,94,.5);color:#bbf7d0}
      .cd-plf-st.play{background:rgba(0,209,255,.2);border:1px solid rgba(0,209,255,.48);color:#b8f3ff}
      .cd-plf-head select{flex:1;min-width:0;height:26px;font-size:11.5px;padding:0 6px}
      .cd-plf-hbtn{width:24px;height:24px;padding:0!important;display:inline-flex;align-items:center;justify-content:center;font-size:12px!important;flex:none}
      .cd-plf-body{display:flex;flex-direction:column;gap:7px;padding:9px 10px;overflow:hidden;min-height:0;flex:1 1 auto}
      #cd-pl-float.is-min .cd-plf-body{display:none!important}
      .cd-plf-mini{display:none;align-items:center;gap:6px;padding:6px 9px;background:#101423}
      #cd-pl-float.is-min .cd-plf-mini{display:flex}
      .cd-plf-mini .now{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;color:#dbe4f8}
      .cd-plf-bar{display:flex;align-items:center;gap:5px;flex:none}
      .cd-plf-bar .btn{height:28px;padding:0 9px;font-size:11.5px;flex:none}
      .cd-plf-seek-wrap{display:grid;gap:3px;padding:7px 9px;border-radius:8px;background:#0b0f1a;border:1px solid #20283d;flex:none}
      .cd-plf-seek-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;font:600 10.5px Consolas,monospace;color:#9ea8c2;min-width:0}
      .cd-plf-seek-meta .now{flex:1;min-width:0;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#eef2ff;font-family:system-ui,sans-serif;font-weight:700;font-size:11.5px}
      .cd-plf-seek-track{position:relative;display:flex;align-items:center}
      .cd-plf-trim-win{position:absolute;top:50%;transform:translateY(-50%);height:6px;border-radius:3px;background:rgba(0,209,255,.38);pointer-events:none;z-index:0}
      .cd-plf-seek{position:relative;z-index:1;width:100%;height:5px;accent-color:#00d1ff;cursor:pointer}
      .cd-plf-compact-row{display:flex;align-items:center;gap:6px;padding:4px 7px;border-radius:7px;background:#0d121f;border:1px solid #20283d;font-size:10.5px;flex:none;min-width:0}
      .cd-plf-compact-row .btn{height:22px;padding:0 6px;font:700 10px Consolas,monospace;flex:none}
      .cd-plf-compact-row .btn.on{border-color:#00d1ff;background:rgba(0,209,255,.18);color:#c8f7ff}
      .cd-plf-compact-row .sep{width:1px;height:16px;background:#26304a;flex:none}
      .cd-plf-compact-row input[type=range]{flex:1;min-width:48px;height:4px;accent-color:#7c5cff;cursor:pointer}
      .cd-plf-compact-row .pct{font:700 10px Consolas,monospace;color:#b8c2dc;min-width:30px;text-align:right;flex:none}
      .cd-plf-auto-btn.on{border-color:#00d1ff!important;background:rgba(0,209,255,.2)!important;color:#c8f7ff!important}
      .cd-plf-foot{display:flex;align-items:center;gap:5px;padding-top:6px;border-top:1px solid #232c44;flex:none;flex-wrap:wrap}
      .cd-plf-foot .btn{height:26px;padding:0 8px;font-size:11px}
      .cd-plf-foot .btn.on{border-color:#00d1ff;background:rgba(0,209,255,.16);color:#c8f7ff}
      .cd-plf-url-row{display:flex;align-items:center;gap:5px;flex:none}
      .cd-plf-url-row[hidden]{display:none!important}
      .cd-plf-url-row input{flex:1;min-width:0;height:28px;font-size:11.5px;padding:0 8px}
      .cd-plf-url-row .btn{height:28px;min-width:30px;padding:0 8px;flex:none}
      .cd-plf-dl-status{font-size:10.5px;padding:4px 8px;border-radius:6px;background:rgba(255,255,255,.04);color:#b4bdd4;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:none}
      .cd-plf-dl-status[hidden]{display:none!important}
      .cd-plf-dl-status.busy{color:#b8f3ff;background:rgba(0,209,255,.12);border:1px solid rgba(0,209,255,.32)}
      .cd-plf-dl-status.ok{color:#bbf7d0;background:rgba(34,197,94,.14);border:1px solid rgba(34,197,94,.38)}
      .cd-plf-dl-status.err{color:#fecaca;background:rgba(239,68,68,.15);border:1px solid rgba(239,68,68,.4)}
      .cd-plf-rows-head{display:flex;align-items:center;justify-content:space-between;font-size:10.5px;color:#8e9ab8;padding:0 2px;flex:none}
      .cd-plf-rows{display:flex;flex-direction:column;gap:4px;min-height:132px;max-height:245px;overflow-x:hidden;overflow-y:auto;padding-right:2px;flex:1 1 auto}
      .cd-plf-row{display:flex;align-items:center;gap:5px;padding:6px 7px;border-radius:7px;border:1px solid #222a40;background:#0d111d;cursor:pointer;transition:border-color .12s,background .12s;min-width:0;max-width:100%;box-sizing:border-box}
      .cd-plf-row:hover{border-color:#445075;background:#121728}
      .cd-plf-row.active{border-color:#00d1ff;background:rgba(0,209,255,.12);color:#fff}
      .cd-plf-row.dragging{opacity:.45}
      .cd-plf-row.drop-top{box-shadow:0 -2px 0 #00d1ff}
      .cd-plf-row .grip{opacity:.38;font-size:11px;cursor:grab;user-select:none;flex:none}
      .cd-plf-row .thumb{width:38px;height:22px;border-radius:4px;object-fit:cover;background:#141a2b;border:1px solid #26304b;flex:none;display:block}
      .cd-plf-row .thumb-ph{width:38px;height:22px;border-radius:4px;background:linear-gradient(135deg,#182036,#101524);border:1px solid #26304b;flex:none;display:inline-flex;align-items:center;justify-content:center;font-size:9px;color:#5e6c8f}
      .cd-plf-row .vol-tag{font:700 9px Consolas,monospace;padding:1px 4px;border-radius:4px;background:rgba(124,92,255,.18);color:#ddd6fe;border:1px solid rgba(124,92,255,.38);flex:none;white-space:nowrap}
      .cd-plf-row .nm{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px}
      .cd-plf-row .trim{font:700 9px Consolas,monospace;padding:1px 4px;border-radius:4px;background:rgba(0,209,255,.14);color:#9eeeff;border:1px solid rgba(0,209,255,.3);flex:none;white-space:nowrap}
      .cd-plf-row .dur{font:600 10px Consolas,monospace;color:#8e9ab8;flex:none;white-space:nowrap}
      .cd-plf-row.active .dur{color:#b8f3ff}
      .cd-plf-row .btn{height:21px;width:21px;padding:0;font-size:10px;flex:none}
      .cd-plf-empty{padding:18px 12px;text-align:center;border:1px dashed #2e3854;border-radius:9px;color:#8e9ab8;background:rgba(255,255,255,.02);line-height:1.45}
      .cd-plf-rules{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding-top:6px;border-top:1px solid #252d43;font-size:10.5px;color:#b4bdd4;flex:none}
      .cd-plf-rules[hidden]{display:none!important}
      .cd-plf-rules label{display:grid;gap:2px}
      .cd-plf-rules select{height:25px;font-size:11px}
    `;
    document.head.appendChild(st);
  }

  function ensurePlaylist(s) {
    if (!s) return null;
    if (!s.playlist) {
      const first = s.url
        ? [{ id: `pli-${itemSeq++}`, name: (s.label || 'Vídeo').replace(/^♪\s*/, ''), url: s.url, type: s.file?.type || 'video/mp4', duration: Number(s.el?.duration) || 0, ownedUrl: false, file: s.file || null }]
        : [];
      s.playlist = normalizePlaylist({ items: first, activeIdx: first.length ? 0 : -1 });
      s.isPlaylist = true;
    } else {
      s.playlist = normalizePlaylist(s.playlist);
      s.isPlaylist = true;
    }
    return s.playlist;
  }

  function listPlaylists() {
    const out = [];
    for (const s of (S?.sources?.values?.() || [])) {
      if (s?.isPlaylist && s?.kind === 'media') out.push(s);
    }
    return out;
  }

  function pickFiles(accept = 'video/*', multiple = true) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = accept;
      inp.multiple = multiple;
      inp.style.display = 'none';
      document.body.appendChild(inp);
      let done = false;
      const finish = (files) => {
        if (done) return;
        done = true;
        inp.remove();
        resolve(files);
      };
      inp.onchange = () => finish(Array.from(inp.files || []));
      inp.oncancel = () => finish([]);
      setTimeout(() => { if (!done && document.hasFocus()) finish([]); }, 60000);
      inp.click();
    });
  }

  function releaseItemUrl(item) {
    if (item?.ownedUrl && item.url && /^blob:/i.test(item.url)) {
      try { URL.revokeObjectURL(item.url); } catch {}
    }
  }

  function preloadNext(s) {
    const pl = s?.playlist;
    if (!pl || pl.items.length <= 1) return;
    const nextIdx = nextPlaylistIndex(pl.activeIdx, pl.items.length, pl.loopMode, 1, { auto: true });
    if (nextIdx < 0 || nextIdx === pl.activeIdx) return;
    const nextItem = pl.items[nextIdx];
    if (!nextItem?.url) return;
    let pv = preloaders.get(s.id);
    if (!pv) {
      pv = document.createElement('video');
      pv.muted = true;
      pv.preload = 'metadata';
      pv.playsInline = true;
      preloaders.set(s.id, pv);
    }
    if (pv.dataset.url !== nextItem.url) {
      pv.dataset.url = nextItem.url;
      pv.src = nextItem.url;
      try { pv.load(); } catch {}
    }
  }

  function advanceFromEnd(s) {
    const pl = s?.playlist;
    if (!pl || !pl.items.length || s._plAdvancing) return;
    s._plAdvancing = true;
    try {
      const cur = pl.items[pl.activeIdx];
      if (pl.loopMode === 'one' && s.el) {
        try { s.el.currentTime = Math.max(0, Number(cur?.inSec) || 0); } catch {}
        if (isAutoplayOn()) s.el.play?.().catch?.(() => {});
        else s.el.pause?.();
        return;
      }
      const nextIdx = nextPlaylistIndex(pl.activeIdx, pl.items.length, pl.loopMode, 1, { auto: true });
      if (nextIdx >= 0) {
        playIndex(s.id, nextIdx, { autoplay: isAutoplayOn() });
        return;
      }
      try { s.el?.pause?.(); } catch {}
      if (pl.onEnd === 'clear') {
        s.camOff = true;
        comp?.upsertSource?.(s.id, { kind: 'media', label: s.label, el: s.el, url: s.url, camOff: true, adjust: s.adjust || null });
      } else if (pl.onEnd === 'cutScene' && pl.endSceneId) {
        onSceneCut?.(pl.endSceneId);
      }
      renderTiles?.();
      if (floatSrcId === s.id) refreshFloat();
    } finally {
      setTimeout(() => { if (s) s._plAdvancing = false; }, 120);
    }
  }

  function attachVideoEvents(s) {
    const el = s?.el;
    if (!el || el._cdPlBound) return;
    el._cdPlBound = true;
    el.addEventListener('loadedmetadata', () => {
      const pl = s.playlist;
      const cur = pl?.items?.[pl.activeIdx];
      if (cur && Number.isFinite(el.duration) && el.duration > 0) cur.duration = el.duration;
      if (cur && cur.inSec > 0 && el.currentTime < cur.inSec - 0.1) {
        try { el.currentTime = cur.inSec; } catch {}
      }
      if (s.camOff && el.videoWidth > 0) {
        s.camOff = false;
        comp?.upsertSource?.(s.id, { kind: 'media', label: s.label, el, url: s.url, camOff: false, adjust: s.adjust || null });
      }
      preloadNext(s);
      if (floatSrcId === s.id) refreshFloat();
    });
    el.addEventListener('timeupdate', () => {
      const pl = s.playlist;
      const cur = pl?.items?.[pl.activeIdx];
      if (!cur || !el || el.paused || el.ended) return;
      const out = Number(cur.outSec) || 0;
      const inn = Number(cur.inSec) || 0;
      if (out > inn && el.currentTime >= out - 0.04) advanceFromEnd(s);
    });
    el.addEventListener('ended', () => advanceFromEnd(s));
    el.addEventListener('play', () => {
      mixer?.resume?.();
      const cur = s.playlist?.items?.[s.playlist?.activeIdx];
      const inn = Number(cur?.inSec) || 0;
      const out = Number(cur?.outSec) || 0;
      if (inn > 0 && el.currentTime < inn - 0.1) { try { el.currentTime = inn; } catch {} }
      else if (out > inn && el.currentTime >= out - 0.05) { try { el.currentTime = inn; } catch {} }
      if (floatSrcId === s.id) refreshFloat();
    });
    el.addEventListener('pause', () => { if (floatSrcId === s.id) refreshFloat(); });
  }

  function syncSourceMeta(s) {
    const pl = s.playlist;
    const base = s.playlistLabel || (s.label || 'Playlist').replace(/\s*\(\d+\/\d+\)$/, '');
    s.playlistLabel = base;
    s.label = base;
    const cur = pl?.items?.[pl.activeIdx];
    s.url = cur?.url || '';
    comp?.upsertSource?.(s.id, { kind: 'media', label: s.label, el: s.el, url: s.url, camOff: !!s.camOff, adjust: s.adjust || null });
  }

  function attachPlaylistAudio(id, el) {
    if (!mixer || !el) return;
    el.muted = false;
    el.volume = 1;
    mixer.addElement?.(id, el, { ownerId: 'host', stageKey: id, monitor: true });
    // Por padrão, Playlist já nasce com PGM + Monitoramento (MON) LIGADOS (respeitando overrides manuais salvos!)
    const savedPref = mixer.prefs?.get?.(id);
    const savedRoute = savedPref?.route;
    if (!savedRoute || typeof savedRoute !== 'object') {
      mixer.setRoute?.(id, { program: true, monitor: true }, { save: false });
    } else {
      const patch = {};
      if (typeof savedRoute.program !== 'boolean') patch.program = true;
      if (typeof savedRoute.monitor !== 'boolean') patch.monitor = true;
      if (Object.keys(patch).length) mixer.setRoute?.(id, patch, { save: false });
    }
    if (typeof savedPref?.cc !== 'boolean') {
      mixer.setCc?.(id, true, { save: false });
    }
  }

  function applyMediaSrc(el, url) {
    if (!el || !url) return;
    const isExternalHttp = /^https?:\/\//i.test(url) && !url.startsWith(location.origin);
    if (isExternalHttp) el.crossOrigin = 'anonymous';
    else el.removeAttribute('crossorigin');
    el.src = url;
    el.load();
  }

  function ensureThumb(url) {
    if (!url || thumbCache.has(url) || thumbPending.has(url)) return;
    if (/^https?:\/\//i.test(url) && !url.startsWith(location.origin)) return;
    if (thumbPending.size >= 2) return;
    thumbPending.add(url);
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'metadata';
    let done = false;
    const finish = (dataUrl = '') => {
      if (done) return;
      done = true;
      thumbPending.delete(url);
      thumbCache.set(url, dataUrl);
      try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
      if (dataUrl && floatEl && !floatEl.hidden) {
        const img = floatEl.querySelector(`[data-thumb-url="${CSS.escape(url)}"]`);
        if (img) {
          const elImg = document.createElement('img');
          elImg.className = 'thumb';
          elImg.src = dataUrl;
          elImg.alt = '';
          img.replaceWith(elImg);
        }
      }
    };
    const timer = setTimeout(() => finish(''), 4500);
    v.onloadedmetadata = () => {
      const seekT = Number.isFinite(v.duration) && v.duration > 0 ? Math.min(1.0, Math.max(0.1, v.duration * 0.2)) : 0.1;
      try { v.currentTime = seekT; } catch { clearTimeout(timer); finish(''); }
    };
    v.onseeked = () => {
      clearTimeout(timer);
      try {
        const c = document.createElement('canvas');
        c.width = 76; c.height = 44;
        const ctx = c.getContext('2d');
        ctx.drawImage(v, 0, 0, c.width, c.height);
        finish(c.toDataURL('image/jpeg', 0.65));
      } catch { finish(''); }
    };
    v.onerror = () => { clearTimeout(timer); finish(''); };
    v.src = url;
  }

  async function refreshStorageInfo() {
    try {
      let bytes = 0;
      for (const pl of listPlaylists()) {
        for (const it of (pl.playlist?.items || [])) {
          if (it?.file?.size) bytes += Number(it.file.size) || 0;
        }
      }
      if (bytes > 0) {
        storageLabel = `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
      } else if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        storageLabel = est?.usage ? `${(est.usage / (1024 * 1024)).toFixed(1)} MB` : '';
      }
      const el = floatEl?.querySelector('#cd-plf-summary');
      if (el && storageLabel && !el.textContent.includes('MB')) el.textContent += ` · ${storageLabel}`;
    } catch {}
  }

  function applyItemVolume(srcId, item) {
    const v = Number.isFinite(Number(item?.volume)) ? Math.max(0, Math.min(1.5, Number(item.volume))) : 1;
    if (mixer?.sources?.has?.(srcId)) mixer.setVolume?.(srcId, v, { save: false });
    else {
      const s = S?.sources?.get?.(srcId);
      if (s?.el) s.el.volume = Math.min(1, v);
    }
  }

  function playIndex(srcId, idx, { autoplay = true } = {}) {
    const s = S?.sources?.get?.(srcId);
    if (!s) return false;
    const pl = ensurePlaylist(s);
    if (!pl.items.length) {
      try { s.el?.pause?.(); } catch {}
      pl.activeIdx = -1;
      syncSourceMeta(s);
      renderTiles?.();
      onAudioChange?.(srcId);
      if (floatSrcId === srcId) refreshFloat();
      return false;
    }
    const target = ((idx % pl.items.length) + pl.items.length) % pl.items.length;
    const item = pl.items[target];
    pl.activeIdx = target;
    s.camOff = false;
    const el = s.el;
    attachVideoEvents(s);
    const inTarget = Math.max(0, Number(item.inSec) || 0);
    if (el && item.url) {
      if (el.src !== item.url && el.currentSrc !== item.url) {
        applyMediaSrc(el, item.url);
      } else {
        try { el.currentTime = inTarget; } catch {}
      }
      el.loop = pl.loopMode === 'one' && !(item.outSec > inTarget);
      if (autoplay) {
        mixer?.resume?.();
        el.play?.().catch?.(() => {});
      }
    }
    applyItemVolume(srcId, item);
    syncSourceMeta(s);
    preloadNext(s);
    saveStudio?.();
    renderTiles?.();
    onAudioChange?.(srcId);
    if (floatSrcId === srcId) refreshFloat();
    return true;
  }

  function step(srcId, delta = 1) {
    const s = S?.sources?.get?.(srcId);
    if (!s) return false;
    const pl = ensurePlaylist(s);
    if (!pl.items.length) return false;
    const nextIdx = nextPlaylistIndex(pl.activeIdx, pl.items.length, pl.loopMode === 'none' ? 'all' : pl.loopMode, delta, { auto: false });
    return playIndex(srcId, nextIdx < 0 ? 0 : nextIdx, { autoplay: true });
  }

  function restart(srcId) {
    const s = S?.sources?.get?.(srcId);
    if (!s) return false;
    const pl = ensurePlaylist(s);
    if (!pl.items.length) return false;
    return playIndex(srcId, 0, { autoplay: true });
  }

  function togglePlay(srcId) {
    const s = S?.sources?.get?.(srcId);
    if (!s?.el) return false;
    if (s.el.paused) {
      mixer?.resume?.();
      s.el.play?.().catch?.(() => {});
      return true;
    }
    s.el.pause?.();
    return false;
  }

  function addItemsToSource(srcId, fileList) {
    const s = S?.sources?.get?.(srcId);
    if (!s || s.kind !== 'media') return 0;
    const files = Array.from(fileList || []).filter((f) => f && (f.type?.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|ogv)$/i.test(f.name || '') || f.url));
    if (!files.length) return 0;
    const pl = ensurePlaylist(s);
    const wasEmpty = pl.items.length === 0;
    let added = 0;
    for (const f of files) {
      const isObj = !(f instanceof File) && f.url;
      const url = isObj ? f.url : URL.createObjectURL(f);
      const itemId = `pli-${Date.now().toString(36)}-${itemSeq++}`;
      const fileObj = isObj ? (f.file || null) : f;
      const blobKey = fileObj ? makeBlobKey(itemId) : '';
      const persistUrl = isDurableUrl(isObj ? f.url : '') ? String(f.url) : '';
      const name = String(f.name || `Vídeo ${pl.items.length + 1}`).replace(/\.[^.]+$/, '').slice(0, 56);
      const inSec = Math.max(0, Number(f.inSec) || 0);
      const rawOut = Number(f.outSec) || 0;
      pl.items.push({
        id: itemId,
        name,
        url,
        persistUrl,
        blobKey,
        missing: false,
        type: f.type || 'video/mp4',
        duration: Number(f.duration) || 0,
        inSec,
        outSec: rawOut > inSec ? rawOut : 0,
        volume: Number.isFinite(Number(f.volume)) ? Math.max(0, Math.min(1.5, Number(f.volume))) : 1,
        ownedUrl: !isObj,
        file: fileObj,
      });
      if (blobKey && fileObj) {
        idbPutFile(blobKey, fileObj).then((ok) => {
          if (!ok) toast?.(t('Aviso: não foi possível salvar o arquivo localmente (limite de espaço?).'), 'warn');
        });
      }
      added++;
    }
    if (added > 0) {
      attachVideoEvents(s);
      if (wasEmpty) playIndex(srcId, 0, { autoplay: false });
      else {
        preloadNext(s);
        syncSourceMeta(s);
        renderTiles?.();
      }
      saveStudio?.();
      if (floatSrcId === srcId) refreshFloat();
      toast?.(added === 1 ? t('Vídeo adicionado à playlist!') : `${added} ${t('vídeos adicionados à playlist!')}`, 'ok');
    }
    return added;
  }

  function moveItemTo(srcId, fromIdx, toIdx) {
    const s = S?.sources?.get?.(srcId);
    const pl = s?.playlist;
    if (!pl || fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= pl.items.length || toIdx >= pl.items.length) return false;
    const activeId = pl.items[pl.activeIdx]?.id;
    const [it] = pl.items.splice(fromIdx, 1);
    pl.items.splice(toIdx, 0, it);
    if (activeId) pl.activeIdx = Math.max(0, pl.items.findIndex((x) => x.id === activeId));
    preloadNext(s);
    saveStudio?.();
    renderTiles?.();
    if (floatSrcId === srcId) refreshFloat();
    return true;
  }

  function moveItem(srcId, idx, dir) {
    return moveItemTo(srcId, idx, idx + dir);
  }

  function removeItem(srcId, idx) {
    const s = S?.sources?.get?.(srcId);
    const pl = s?.playlist;
    if (!pl || idx < 0 || idx >= pl.items.length) return false;
    const [removed] = pl.items.splice(idx, 1);
    releaseItemUrl(removed);
    if (removed?.blobKey) idbDeleteFile(removed.blobKey).catch(() => {});
    if (!pl.items.length) {
      try { s.el?.pause?.(); s.el?.removeAttribute?.('src'); s.el?.load?.(); } catch {}
      pl.activeIdx = -1;
      syncSourceMeta(s);
      saveStudio?.();
      renderTiles?.();
      if (floatSrcId === srcId) refreshFloat();
      return true;
    }
    if (idx === pl.activeIdx) playIndex(srcId, Math.min(idx, pl.items.length - 1), { autoplay: !s.el?.paused });
    else if (idx < pl.activeIdx) pl.activeIdx -= 1;
    preloadNext(s);
    saveStudio?.();
    renderTiles?.();
    if (floatSrcId === srcId) refreshFloat();
    return true;
  }

  function getTrim(srcId, idx = null) {
    const s = S?.sources?.get?.(srcId);
    const pl = s?.playlist;
    if (!pl?.items?.length) return null;
    const i = idx == null ? pl.activeIdx : idx;
    const it = pl.items[i];
    if (!it) return null;
    const inSec = Math.max(0, Number(it.inSec) || 0);
    const outSec = Number(it.outSec) || 0;
    return (inSec > 0 || outSec > inSec) ? { inSec, outSec: outSec > inSec ? outSec : 0 } : null;
  }

  function setTrim(srcId, idx, { inSec, outSec } = {}) {
    const s = S?.sources?.get?.(srcId);
    const pl = s?.playlist;
    if (!pl?.items?.length) return false;
    const i = idx == null ? pl.activeIdx : idx;
    const it = pl.items[i];
    if (!it) return false;
    const nextIn = inSec !== undefined ? Math.max(0, Number(inSec) || 0) : (Number(it.inSec) || 0);
    const rawOut = outSec !== undefined ? Math.max(0, Number(outSec) || 0) : (Number(it.outSec) || 0);
    it.inSec = nextIn;
    it.outSec = rawOut > nextIn ? rawOut : 0;
    if (s.el && i === pl.activeIdx) s.el.loop = pl.loopMode === 'one' && !(it.outSec > it.inSec);
    saveStudio?.();
    renderTiles?.();
    if (floatSrcId === srcId) refreshFloat();
    return true;
  }

  function markIn(srcId, idx = null) {
    const s = S?.sources?.get?.(srcId);
    const pl = s?.playlist;
    if (!pl?.items?.length) return false;
    const i = idx == null ? pl.activeIdx : idx;
    const curT = Math.max(0, Number(s.el?.currentTime) || 0);
    const it = pl.items[i];
    const ok = setTrim(srcId, i, { inSec: curT, outSec: it?.outSec > curT ? it.outSec : 0 });
    if (ok) toast?.(`IN ${formatTime(curT)}`, 'ok');
    return ok;
  }

  function markOut(srcId, idx = null) {
    const s = S?.sources?.get?.(srcId);
    const pl = s?.playlist;
    if (!pl?.items?.length) return false;
    const i = idx == null ? pl.activeIdx : idx;
    const curT = Math.max(0, Number(s.el?.currentTime) || 0);
    const inn = Math.max(0, Number(pl.items[i]?.inSec) || 0);
    if (curT <= inn) {
      toast?.(t('OUT precisa ser depois do IN.'), 'warn');
      return false;
    }
    const ok = setTrim(srcId, i, { outSec: curT });
    if (ok) toast?.(`OUT ${formatTime(curT)}`, 'ok');
    return ok;
  }

  function clearTrim(srcId, idx = null) {
    const ok = setTrim(srcId, idx, { inSec: 0, outSec: 0 });
    if (ok) toast?.(t('Corte IN/OUT removido.'), 'info');
    return ok;
  }

  function renamePlaylist(srcId, newName) {
    const s = S?.sources?.get?.(srcId);
    if (!s?.isPlaylist) return false;
    const clean = String(newName || '').trim().slice(0, 48);
    if (!clean) return false;
    s.playlistLabel = clean;
    s.label = clean;
    comp?.upsertSource?.(s.id, { kind: 'media', label: s.label, el: s.el, url: s.url, camOff: !!s.camOff, adjust: s.adjust || null });
    saveStudio?.();
    renderTiles?.();
    if (floatSrcId === srcId) refreshFloat();
    return true;
  }

  function cleanupSourceBlobs(srcId, srcObj = null) {
    const s = srcObj || S?.sources?.get?.(srcId);
    if (!s?.isPlaylist) return;
    for (const it of (s.playlist?.items || [])) {
      releaseItemUrl(it);
      if (it?.blobKey) idbDeleteFile(it.blobKey).catch(() => {});
    }
    const pv = preloaders.get(srcId);
    if (pv) { try { pv.pause(); pv.removeAttribute('src'); } catch {} preloaders.delete(srcId); }
  }

  function deletePlaylist(srcId) {
    const s = S?.sources?.get?.(srcId);
    if (!s?.isPlaylist) return false;
    cleanupSourceBlobs(srcId);
    for (const sc of (S?.brand?.scenes || [])) {
      if (Array.isArray(sc.stage)) sc.stage = sc.stage.filter((it) => it?.id !== srcId);
    }
    if (removeSource) removeSource(srcId);
    else {
      try { s.el?.pause?.(); s.el?.removeAttribute?.('src'); } catch {}
      mixer?.remove?.(srcId);
      comp?.removeSource?.(srcId);
      S?.sources?.delete?.(srcId);
      renderTiles?.();
    }
    saveStudio?.();
    if (floatSrcId === srcId) {
      const rest = listPlaylists();
      floatSrcId = rest[0]?.id || null;
      if (!floatSrcId) closeFloat();
      else refreshFloat();
    }
    return true;
  }

  function syncAutoplayUi() {
    const autoBtn = floatEl?.querySelector('#cd-plf-auto');
    if (autoBtn) {
      const ap = isAutoplayOn();
      autoBtn.classList.toggle('on', ap);
      autoBtn.setAttribute('aria-pressed', String(ap));
    }
  }

  function toggleAutoplay() {
    const next = !isAutoplayOn();
    if (typeof setAutoplay === 'function') {
      setAutoplay(next);
    } else if (S?.brand) {
      S.brand.autoPlayMedia = next;
      saveStudio?.();
    }
    syncAutoplayUi();
    toast?.(next ? t('Autoplay global ativado.') : t('Autoplay global desativado.'), 'info');
    return next;
  }

  let dlClearTimer = 0;
  function setDlStatus(text, kind = '') {
    clearTimeout(dlClearTimer);
    dlStatusText = text || '';
    dlStatusKind = kind || '';
    const el = floatEl?.querySelector('#cd-plf-dl-status');
    if (el) {
      el.hidden = !dlStatusText;
      el.textContent = dlStatusText;
      el.title = dlStatusText;
      el.className = `cd-plf-dl-status ${dlStatusKind}`.trim();
    }
    if (kind === 'ok' && text) {
      dlClearTimer = setTimeout(() => setDlStatus('', ''), 4000);
    }
  }

  async function downloadUrlToPlaylist(rawUrl, srcId = null) {
    const url = String(rawUrl || '').trim();
    if (!/^https?:\/\/\S+/i.test(url)) {
      setDlStatus(t('Cole um link válido (http:// ou https://).'), 'err');
      return false;
    }
    if (dlBusy) {
      setDlStatus(t('Aguarde o download atual terminar.'), 'busy');
      return false;
    }
    if (S?.system?.platform === 'android') {
      setDlStatus(t('Download por link está disponível apenas no PC.'), 'err');
      return false;
    }
    if (!api) {
      setDlStatus(t('API de download indisponível.'), 'err');
      return false;
    }
    let targetId = srcId || floatSrcId;
    if (!targetId || !S?.sources?.has?.(targetId)) {
      const created = createPlaylistSource({ addToSceneId: S?.previewSceneId || S?.programSceneId || null });
      targetId = created.id;
      floatSrcId = targetId;
      refreshFloat();
    }
    dlBusy = true;
    const dlBtn = floatEl?.querySelector('#cd-plf-dl');
    if (dlBtn) dlBtn.disabled = true;
    setDlStatus(t('Preparando yt-dlp e FFmpeg…'), 'busy');
    try {
      const startJob = await api('/media/ytdl', { method: 'POST', body: { url } });
      if (!startJob?.id) throw new Error(t('Servidor não iniciou o download.'));
      const jobId = startJob.id;
      clearInterval(dlTimer);
      await new Promise((resolve, reject) => {
        const t0 = Date.now();
        dlTimer = setInterval(async () => {
          if (Date.now() - t0 > 15 * 60 * 1000) {
            clearInterval(dlTimer); dlTimer = 0;
            return reject(new Error(t('Tempo limite do download excedido.')));
          }
          try {
            const j = await api('/media/ytdl/' + encodeURIComponent(jobId));
            if (j.status === 'error') {
              clearInterval(dlTimer); dlTimer = 0;
              return reject(new Error(j.error || t('Falha no download.')));
            }
            if (j.status === 'cancelled') {
              clearInterval(dlTimer); dlTimer = 0;
              return reject(new Error(t('Download cancelado.')));
            }
            if (j.status === 'done') {
              clearInterval(dlTimer); dlTimer = 0;
              return resolve(j);
            }
            const pct = Number(j.progress || j.percent);
            const title = j.title ? ` · ${String(j.title).slice(0, 32)}` : '';
            setDlStatus(Number.isFinite(pct) && pct > 0 ? `${t('Baixando')} ${Math.round(pct)}%${title}` : `${t('Baixando vídeo…')}${title}`, 'busy');
          } catch (e) {
            clearInterval(dlTimer); dlTimer = 0;
            reject(e);
          }
        }, 1200);
      }).then(async (j) => {
        const cleanName = String(j.title || j.filename || 'Vídeo').replace(/\.[^.]+$/, '').trim().slice(0, 56) || 'Vídeo';
        if (j.recordingName) {
          addItemsToSource(targetId, [{
            name: cleanName,
            url: '/recordings/' + encodeURIComponent(j.recordingName),
            type: j.mime || 'video/mp4',
            duration: Number(j.duration) || 0,
          }]);
        } else {
          const r = await fetch('/api/media/ytdl/' + encodeURIComponent(j.id) + '/file', { cache: 'no-store' });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const blob = await r.blob();
          const ext = (String(j.filename || '').match(/\.[a-z0-9]{2,5}$/i) || ['.mp4'])[0];
          const file = new File([blob], `${cleanName}${ext}`, { type: j.mime || blob.type || 'video/mp4' });
          addItemsToSource(targetId, [file]);
        }
        api('/media/ytdl/' + encodeURIComponent(j.id), { method: 'DELETE' }).catch(() => {});
        const inp = floatEl?.querySelector('#cd-plf-url');
        if (inp) inp.value = '';
        setDlStatus(`✓ ${cleanName} ${t('adicionado à playlist!')}`, 'ok');
      });
      return true;
    } catch (e) {
      setDlStatus(`${t('Erro no download')}: ${e.message || e}`, 'err');
      toast?.(`${t('Erro no download')}: ${e.message || e}`, 'err');
      return false;
    } finally {
      clearInterval(dlTimer);
      dlTimer = 0;
      dlBusy = false;
      if (dlBtn) dlBtn.disabled = false;
    }
  }

  function serialize() {
    const out = [];
    for (const s of listPlaylists()) {
      const pl = ensurePlaylist(s);
      out.push({
        id: s.id,
        label: s.playlistLabel || s.label || t('Playlist'),
        activeIdx: pl.activeIdx,
        loopMode: pl.loopMode,
        autoplay: pl.autoplay !== false,
        onEnter: pl.onEnter,
        onLeave: pl.onLeave,
        onEnd: pl.onEnd,
        endSceneId: pl.endSceneId,
        items: pl.items.map(serializePlaylistItem),
      });
    }
    return out;
  }

  async function restore(savedList = []) {
    if (!Array.isArray(savedList) || !savedList.length) return 0;
    let restoredCount = 0;
    for (const raw of savedList) {
      if (!raw || !raw.id || S?.sources?.has?.(raw.id)) continue;
      const m = /^media:pl-(\d+)$/.exec(String(raw.id));
      if (m) seq = Math.max(seq, Number(m[1]) + 1);
      const el = document.createElement('video');
      el.playsInline = true;
      el.preload = 'metadata';
      const cleanLabel = String(raw.label || t('Playlist')).slice(0, 48);
      const items = [];
      for (const it of (Array.isArray(raw.items) ? raw.items : [])) {
        if (!it) continue;
        let url = isDurableUrl(it.persistUrl) ? String(it.persistUrl) : '';
        let file = null;
        let ownedUrl = false;
        let missing = false;
        if (!url && it.blobKey) {
          const blob = await idbGetFile(it.blobKey);
          if (blob) {
            file = blob;
            url = URL.createObjectURL(blob);
            ownedUrl = true;
          } else {
            missing = true;
          }
        }
        items.push({
          id: String(it.id || `pli-r-${itemSeq++}`),
          name: String(it.name || 'Vídeo'),
          url,
          persistUrl: isDurableUrl(it.persistUrl) ? String(it.persistUrl) : '',
          blobKey: String(it.blobKey || ''),
          missing,
          type: String(it.type || 'video/mp4'),
          duration: Number(it.duration) || 0,
          inSec: Math.max(0, Number(it.inSec) || 0),
          outSec: Number(it.outSec) > Math.max(0, Number(it.inSec) || 0) ? Number(it.outSec) : 0,
          volume: Number.isFinite(Number(it.volume)) ? Math.max(0, Math.min(1.5, Number(it.volume))) : 1,
          ownedUrl,
          file,
        });
      }
      const pl = normalizePlaylist({
        items,
        activeIdx: Number(raw.activeIdx) || 0,
        loopMode: raw.loopMode,
        autoplay: raw.autoplay,
        onEnter: raw.onEnter,
        onLeave: raw.onLeave,
        onEnd: raw.onEnd,
        endSceneId: raw.endSceneId,
      });
      const s = {
        id: String(raw.id),
        el,
        url: '',
        kind: 'media',
        isPlaylist: true,
        playlistLabel: cleanLabel,
        label: cleanLabel,
        ownerId: 'host',
        camOff: false,
        playlist: pl,
      };
      S?.sources?.set?.(s.id, s);
      comp?.upsertSource?.(s.id, { kind: 'media', label: s.label, el, url: '', camOff: false });
      attachPlaylistAudio(s.id, el);
      attachVideoEvents(s);
      if (pl.items.length) {
        const idx = Math.max(0, Math.min(pl.items.length - 1, pl.activeIdx));
        const curIt = pl.items[idx];
        if (curIt?.url) {
          s.url = curIt.url;
          applyMediaSrc(el, curIt.url);
          el.loop = pl.loopMode === 'one' && !(curIt.outSec > curIt.inSec);
          comp?.upsertSource?.(s.id, { kind: 'media', label: s.label, el, url: s.url, camOff: false });
        }
      }
      restoredCount++;
    }
    if (restoredCount > 0) {
      renderTiles?.();
      onRestored?.(restoredCount);
      if (floatEl && !floatEl.hidden) refreshFloat();
    }
    return restoredCount;
  }

  function createPlaylistSource({ label = '', files = [], items = [], addToSceneId = null } = {}) {
    let id = `media:pl-${seq++}`;
    while (S?.sources?.has?.(id)) id = `media:pl-${seq++}`;
    const el = document.createElement('video');
    el.playsInline = true;
    el.preload = 'metadata';
    const cleanLabel = (label || `${t('Playlist')} ${seq - 1}`).slice(0, 48);
    const s = {
      id,
      el,
      url: '',
      kind: 'media',
      isPlaylist: true,
      playlistLabel: cleanLabel,
      label: cleanLabel,
      ownerId: 'host',
      camOff: false,
      playlist: normalizePlaylist({ items: [] }),
    };
    S?.sources?.set?.(id, s);
    comp?.upsertSource?.(id, { kind: 'media', label: s.label, el, url: '', camOff: false });
    attachPlaylistAudio(id, el);
    attachVideoEvents(s);
    if (files.length) addItemsToSource(id, files);
    else if (items.length) addItemsToSource(id, items);
    if (addToSceneId) addNewSourceToScene?.(addToSceneId, id);
    renderTiles?.();
    onAudioChange?.(id);
    saveStudio?.();
    return s;
  }

  function importFromPlayout(addToSceneId = null) {
    const queue = Array.isArray(S?.playlist?.order) ? S.playlist.order : [];
    const items = [];
    for (const qid of queue) {
      const src = S?.sources?.get?.(qid);
      if (src && src.kind === 'media' && !src.isPlaylist && src.url && !src.audioOnly) {
        items.push({ name: src.label || 'Vídeo', url: src.url, type: src.file?.type || 'video/mp4', duration: Number(src.el?.duration) || 0, file: src.file || null });
      }
    }
    if (!items.length) {
      toast?.(t('Nenhum vídeo na fila do PLAYOUT para importar.'), 'warn');
      return null;
    }
    const created = createPlaylistSource({ label: t('Playlist do Playout'), items, addToSceneId });
    toast?.(`${items.length} ${t('vídeos importados para a nova Playlist!')}`, 'ok');
    openManager(created.id);
    return created;
  }

  function onSceneTransition(prevScene, nextScene) {
    // Edição na mesma cena (duplo clique tela cheia/restaurar, mover, trocar slot, sombra, forma...):
    // NUNCA reinicia nem pausa o vídeo da Playlist!
    if (prevScene?.id && nextScene?.id && prevScene.id === nextScene.id) return;
    const prevIds = new Set((prevScene?.stage || []).map((x) => x?.id).filter(Boolean));
    const nextIds = new Set((nextScene?.stage || []).map((x) => x?.id).filter(Boolean));

    for (const id of prevIds) {
      if (nextIds.has(id)) continue;
      const s = S?.sources?.get?.(id);
      if (!s?.isPlaylist || !s.playlist) continue;
      if (s.playlist.onLeave === 'pause') {
        try { s.el?.pause?.(); } catch {}
      }
    }
    for (const id of nextIds) {
      // Se já estava na cena anterior, não reinicia ao trocar/editar cena!
      if (prevIds.has(id)) continue;
      const s = S?.sources?.get?.(id);
      if (!s?.isPlaylist || !s.playlist?.items?.length) continue;
      const pl = s.playlist;
      if (s.camOff) {
        s.camOff = false;
        comp?.upsertSource?.(s.id, { kind: 'media', label: s.label, el: s.el, url: s.url, camOff: false, adjust: s.adjust || null });
      }
      if (pl.onEnter === 'restart') {
        const curIt = pl.items[pl.activeIdx];
        try { s.el.currentTime = Math.max(0, Number(curIt?.inSec) || 0); } catch {}
      }
      if (isAutoplayOn()) {
        s.el?.play?.().catch?.(() => {});
      }
    }
  }

  function getBadgeText(s) {
    const pl = s?.playlist;
    if (!pl || !pl.items?.length) return '';
    return `${pl.activeIdx + 1}/${pl.items.length}`;
  }

  function getStatusInfo(s) {
    if (!s?.playlist?.items?.length) return { cls: '', text: t('VAZIA') };
    if (S?.take === s.id || mixer?.isOnAir?.(s.id)) return { cls: 'live', text: t('NO AR') };
    if (S?.pvw === s.id) return { cls: 'pvw', text: t('PRÉVIA') };
    if (s.el && !s.el.paused && !s.el.ended) return { cls: 'play', text: t('TOCANDO') };
    return { cls: '', text: t('PAUSADO') };
  }

  // ---------- Painel Flutuante NÃO Bloqueante (vê PRÉVIA, PGM e mesa ao vivo!) ----------
  function closeFloat() {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = 0; }
    if (floatEl) floatEl.hidden = true;
    floatSrcId = null;
  }

  function savePos(el) {
    const r = el.getBoundingClientRect();
    try { localStorage.setItem(POS_KEY, JSON.stringify({ left: Math.round(r.left), top: Math.round(r.top) })); } catch {}
  }

  function restorePos(el) {
    try {
      const raw = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
      if (raw && Number.isFinite(raw.left) && Number.isFinite(raw.top)) {
        const x = Math.max(8, Math.min(window.innerWidth - 180, raw.left));
        const y = Math.max(8, Math.min(window.innerHeight - 64, raw.top));
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
      }
    } catch {}
  }

  function bindDrag(el, handle) {
    let drag = null;
    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, select, input')) return;
      const r = el.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      el.style.left = `${Math.round(r.left)}px`;
      el.style.top = `${Math.round(r.top)}px`;
      try { handle.setPointerCapture(e.pointerId); } catch {}
    });
    handle.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const x = Math.max(8, Math.min(window.innerWidth - 140, e.clientX - drag.dx));
      const y = Math.max(8, Math.min(window.innerHeight - 52, e.clientY - drag.dy));
      el.style.left = `${Math.round(x)}px`;
      el.style.top = `${Math.round(y)}px`;
    });
    const end = () => { if (drag) { drag = null; savePos(el); } };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  function applyMinUi() {
    if (!floatEl) return;
    floatEl.classList.toggle('is-min', isMin);
    const btn = floatEl.querySelector('#cd-plf-min');
    if (btn) {
      btn.textContent = isMin ? '⤢' : '—';
      btn.title = isMin ? t('Expandir painel') : t('Minimizar painel');
    }
  }

  function ensureFloatEl() {
    ensureStyles();
    if (floatEl) return floatEl;
    floatEl = document.createElement('section');
    floatEl.id = 'cd-pl-float';
    floatEl.hidden = true;
    floatEl.innerHTML = `
      <div class="cd-plf-head" id="cd-plf-head" title="${esc(t('Arraste para mover sem cobrir a mesa'))}">
        <span class="cd-plf-tag">PLAYLIST</span>
        <span class="cd-plf-st" id="cd-plf-st"></span>
        <select id="cd-plf-sel" class="input sm" aria-label="${esc(t('Playlist ativa'))}"></select>
        <button type="button" class="btn sm ghost cd-plf-hbtn" id="cd-plf-ren" title="${esc(t('Renomear Playlist'))}">✎</button>
        <button type="button" class="btn sm ghost cd-plf-hbtn" id="cd-plf-new" title="${esc(t('Nova Playlist'))}">+</button>
        <button type="button" class="btn sm ghost cd-plf-hbtn" id="cd-plf-del" title="${esc(t('Excluir Playlist'))}">🗑</button>
        <button type="button" class="btn sm ghost cd-plf-hbtn" id="cd-plf-min" title="${esc(t('Minimizar painel'))}">—</button>
        <button type="button" class="btn sm ghost cd-plf-hbtn" id="cd-plf-close" aria-label="${esc(t('Fechar'))}" title="${esc(t('Fechar'))}">✕</button>
      </div>
      <div class="cd-plf-mini">
        <span class="now" id="cd-plf-mini-now">—</span>
        <button type="button" class="btn sm" id="cd-plf-mini-play">▶</button>
        <button type="button" class="btn sm" id="cd-plf-mini-next" title="${esc(t('Próximo'))}">⏭</button>
        <span id="cd-plf-mini-cnt" style="font:700 10.5px Consolas,monospace;color:#b8f3ff">0/0</span>
      </div>
      <div class="cd-plf-body">
        <div class="cd-plf-seek-wrap">
          <div class="cd-plf-seek-track">
            <span class="cd-plf-trim-win" id="cd-plf-trim-win" hidden></span>
            <input type="range" class="cd-plf-seek" id="cd-plf-seek" min="0" max="100" value="0">
          </div>
          <div class="cd-plf-seek-meta"><span id="cd-plf-cur">00:00</span><span class="now" id="cd-plf-now">—</span><span id="cd-plf-dur">00:00</span></div>
        </div>
        <div class="cd-plf-bar">
          <button type="button" class="btn sm" id="cd-plf-prev" title="${esc(t('Anterior'))}">⏮</button>
          <button type="button" class="btn sm primary" id="cd-plf-play">▶ ${esc(t('Tocar'))}</button>
          <button type="button" class="btn sm" id="cd-plf-next" title="${esc(t('Próximo'))}">⏭</button>
          <button type="button" class="btn sm ghost" id="cd-plf-rst" title="${esc(t('Recomeçar'))}">↺</button>
          <button type="button" class="btn sm ghost cd-plf-auto-btn on" id="cd-plf-auto" aria-pressed="true" title="${esc(t('Autoplay global (sincronizado com o estúdio): inicia e avança vídeos automaticamente'))}">${esc(t('Autoplay'))}</button>
          <span id="cd-plf-count" style="margin-left:auto;font:700 11.5px Consolas,monospace;color:#b8f3ff">0/0</span>
        </div>
        <div class="cd-plf-compact-row">
          <button type="button" class="btn sm ghost" id="cd-plf-in" title="${esc(t('Marcar ponto IN na posição atual'))}">IN 00:00</button>
          <button type="button" class="btn sm ghost" id="cd-plf-out" title="${esc(t('Marcar ponto OUT na posição atual'))}">OUT --:--</button>
          <button type="button" class="btn sm ghost" id="cd-plf-trim-clr" title="${esc(t('Limpar IN/OUT'))}" hidden>✕</button>
          <span id="cd-plf-trim-len" style="font:600 9.5px Consolas,monospace;color:#8e9ab8" hidden></span>
          <span class="sep"></span>
          <button type="button" class="btn sm ghost cd-plf-hbtn" id="cd-plf-mute" title="${esc(t('Silenciar / Ativar áudio'))}">🔊</button>
          <input type="range" id="cd-plf-vol" min="0" max="150" value="100" aria-label="${esc(t('Volume'))}">
          <span class="pct" id="cd-plf-vol-pct">100%</span>
        </div>
        <div class="cd-plf-rows-head">
          <span id="cd-plf-summary">0 ${esc(t('vídeos'))}</span>
          <span id="cd-plf-rem"></span>
        </div>
        <div class="cd-plf-rows" id="cd-plf-rows"></div>
        <div class="cd-plf-dl-status" id="cd-plf-dl-status" hidden></div>
        <div class="cd-plf-url-row" id="cd-plf-url-wrap" hidden>
          <input type="url" class="input sm" id="cd-plf-url" placeholder="${esc(t('Cole um link (YouTube, etc.) para baixar…'))}" autocomplete="off">
          <button type="button" class="btn sm primary" id="cd-plf-dl" title="${esc(t('Baixar link para a playlist'))}">⬇</button>
        </div>
        <div class="cd-plf-foot">
          <button type="button" class="btn primary sm" id="cd-plf-add">${esc(t('+ Vídeos'))}</button>
          ${S?.system?.platform === 'android' ? '' : `<button type="button" class="btn sm ghost" id="cd-plf-url-tog" aria-expanded="false" title="${esc(t('Baixar vídeo por link (YouTube, etc.)'))}">⬇ ${esc(t('Link'))}</button>`}
          <button type="button" class="btn sm ghost" id="cd-plf-rules-tog" aria-expanded="false" style="margin-left:auto" title="${esc(t('Configurar regras de loop e cenas'))}">⚙ ${esc(t('Regras'))}</button>
        </div>
        <div class="cd-plf-rules" id="cd-plf-rules-wrap" hidden>
          <label>${esc(t('Loop'))}
            <select class="input sm" id="cd-plf-loop">
              <option value="all">${esc(t('Lista inteira'))}</option>
              <option value="one">${esc(t('Item atual'))}</option>
              <option value="none">${esc(t('Sem loop'))}</option>
            </select>
          </label>
          <label>${esc(t('Ao entrar na cena'))}
            <select class="input sm" id="cd-plf-enter">
              <option value="resume">${esc(t('Continuar de onde parou'))}</option>
              <option value="restart">${esc(t('Recomeçar do início'))}</option>
            </select>
          </label>
          <label>${esc(t('Ao sair da cena'))}
            <select class="input sm" id="cd-plf-leave">
              <option value="pause">${esc(t('Pausar vídeo'))}</option>
              <option value="keep">${esc(t('Continuar tocando'))}</option>
            </select>
          </label>
          <label>${esc(t('Ao terminar a playlist'))}
            <select class="input sm" id="cd-plf-end">
              <option value="hold">${esc(t('Congelar último quadro'))}</option>
              <option value="clear">${esc(t('Ocultar (transparente)'))}</option>
              <option value="cutScene">${esc(t('Cortar para cena…'))}</option>
            </select>
          </label>
          <label id="cd-plf-endsc-wrap" style="grid-column:1/-1;display:none">${esc(t('Cena de destino'))}
            <select class="input sm" id="cd-plf-endsc"></select>
          </label>
        </div>
      </div>`;
    document.body.appendChild(floatEl);
    restorePos(floatEl);
    bindDrag(floatEl, floatEl.querySelector('#cd-plf-head'));

    // Drag-and-drop de arquivos direto no painel flutuante
    floatEl.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        floatEl.classList.add('drop-active');
      }
    });
    floatEl.addEventListener('dragleave', (e) => {
      if (!floatEl.contains(e.relatedTarget)) floatEl.classList.remove('drop-active');
    });
    floatEl.addEventListener('drop', (e) => {
      floatEl.classList.remove('drop-active');
      const files = e.dataTransfer?.files;
      if (!files?.length) return;
      e.preventDefault();
      if (!floatSrcId) {
        const created = createPlaylistSource({ files, addToSceneId: S?.previewSceneId || S?.programSceneId || null });
        openManager(created.id);
      } else {
        addItemsToSource(floatSrcId, files);
      }
    });

    floatEl.querySelector('#cd-plf-close').onclick = closeFloat;
    floatEl.querySelector('#cd-plf-min').onclick = () => {
      isMin = !isMin;
      try { localStorage.setItem(MIN_KEY, isMin ? '1' : '0'); } catch {}
      applyMinUi();
    };
    floatEl.querySelector('#cd-plf-ren').onclick = async () => {
      const s = S?.sources?.get?.(floatSrcId);
      if (!s) return;
      const next = window.__castdeckDialog?.prompt
        ? await window.__castdeckDialog.prompt(t('Novo nome da Playlist:'), s.label || '')
        : window.prompt(t('Novo nome da Playlist:'), s.label || '');
      if (next != null) renamePlaylist(s.id, next);
    };
    floatEl.querySelector('#cd-plf-del').onclick = async () => {
      const s = S?.sources?.get?.(floatSrcId);
      if (!s) return;
      const ok = window.__castdeckDialog?.confirm
        ? await window.__castdeckDialog.confirm(`${t('Excluir a Playlist')} "${s.label}"?`, { ok: t('Excluir'), danger: true })
        : window.confirm(`${t('Excluir a Playlist')} "${s.label}"?`);
      if (ok) deletePlaylist(s.id);
    };
    const urlWrap = floatEl.querySelector('#cd-plf-url-wrap');
    const urlTog = floatEl.querySelector('#cd-plf-url-tog');
    if (urlTog && urlWrap) {
      urlTog.onclick = () => {
        const show = urlWrap.hidden;
        urlWrap.hidden = !show;
        urlTog.classList.toggle('on', show);
        urlTog.setAttribute('aria-expanded', String(show));
        if (show) floatEl.querySelector('#cd-plf-url')?.focus();
      };
    }
    const rulesWrap = floatEl.querySelector('#cd-plf-rules-wrap');
    const rulesTog = floatEl.querySelector('#cd-plf-rules-tog');
    if (rulesTog && rulesWrap) {
      rulesTog.onclick = () => {
        const show = rulesWrap.hidden;
        rulesWrap.hidden = !show;
        rulesTog.classList.toggle('on', show);
        rulesTog.setAttribute('aria-expanded', String(show));
      };
    }
    floatEl.querySelector('#cd-plf-new').onclick = () => {
      const created = createPlaylistSource({ addToSceneId: S?.previewSceneId || S?.programSceneId || null });
      openManager(created.id);
    };
    floatEl.querySelector('#cd-plf-sel').onchange = (e) => { floatSrcId = e.target.value; refreshFloat(); };
    floatEl.querySelector('#cd-plf-add').onclick = async () => {
      if (!floatSrcId) return;
      const files = await pickFiles('video/*', true);
      if (files.length) addItemsToSource(floatSrcId, files);
    };
    floatEl.querySelector('#cd-plf-prev').onclick = () => { if (floatSrcId) step(floatSrcId, -1); };
    floatEl.querySelector('#cd-plf-next').onclick = () => { if (floatSrcId) step(floatSrcId, 1); };
    floatEl.querySelector('#cd-plf-mini-next').onclick = () => { if (floatSrcId) step(floatSrcId, 1); };
    floatEl.querySelector('#cd-plf-rst').onclick = () => { if (floatSrcId) restart(floatSrcId); };
    floatEl.querySelector('#cd-plf-play').onclick = () => { if (floatSrcId) togglePlay(floatSrcId); refreshFloat(); };
    floatEl.querySelector('#cd-plf-mini-play').onclick = () => { if (floatSrcId) togglePlay(floatSrcId); refreshFloat(); };
    floatEl.querySelector('#cd-plf-auto').onclick = () => { if (floatSrcId) toggleAutoplay(floatSrcId); };
    const urlInp = floatEl.querySelector('#cd-plf-url');
    const dlBtn = floatEl.querySelector('#cd-plf-dl');
    const startDl = () => {
      const val = urlInp?.value?.trim() || '';
      if (val) downloadUrlToPlaylist(val, floatSrcId);
    };
    if (dlBtn) dlBtn.onclick = startDl;
    if (urlInp) {
      urlInp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); startDl(); }
      });
      urlInp.addEventListener('paste', (e) => {
        const pasted = (e.clipboardData?.getData('text') || '').trim();
        if (/^https?:\/\/\S+/i.test(pasted)) {
          setTimeout(() => downloadUrlToPlaylist(pasted, floatSrcId), 40);
        }
      });
    }
    floatEl.querySelector('#cd-plf-seek').oninput = (e) => {
      const s = S?.sources?.get?.(floatSrcId);
      const dur = Number(s?.el?.duration) || 0;
      if (s?.el && dur > 0) s.el.currentTime = (Number(e.target.value) / 100) * dur;
    };
    floatEl.querySelector('#cd-plf-in').onclick = () => { if (floatSrcId) markIn(floatSrcId); };
    floatEl.querySelector('#cd-plf-out').onclick = () => { if (floatSrcId) markOut(floatSrcId); };
    floatEl.querySelector('#cd-plf-trim-clr').onclick = () => { if (floatSrcId) clearTrim(floatSrcId); };
    floatEl.querySelector('#cd-plf-vol').oninput = (e) => {
      const s = S?.sources?.get?.(floatSrcId);
      if (!s) return;
      const v = Math.max(0, Math.min(1.5, Number(e.target.value) / 100));
      const curIt = s.playlist?.items?.[s.playlist?.activeIdx];
      if (curIt) { curIt.volume = v; saveStudio?.(); }
      if (mixer?.sources?.has?.(s.id)) mixer.setVolume?.(s.id, v);
      else if (s.el) s.el.volume = Math.min(1, v);
      const pctEl = floatEl.querySelector('#cd-plf-vol-pct');
      if (pctEl) pctEl.textContent = `${Math.round(v * 100)}%`;
    };
    floatEl.querySelector('#cd-plf-mute').onclick = () => {
      const s = S?.sources?.get?.(floatSrcId);
      if (!s) return;
      const ms = mixer?.sources?.get?.(s.id);
      if (ms) mixer.setMuted?.(s.id, !ms.muted);
      else if (s.el) s.el.muted = !s.el.muted;
      refreshFloat();
    };
    floatEl.querySelector('#cd-plf-loop').onchange = (e) => {
      const s = S?.sources?.get?.(floatSrcId);
      if (!s?.playlist) return;
      s.playlist.loopMode = e.target.value;
      if (s.el) s.el.loop = s.playlist.loopMode === 'one';
      saveStudio?.();
    };
    floatEl.querySelector('#cd-plf-enter').onchange = (e) => { const s = S?.sources?.get?.(floatSrcId); if (s?.playlist) { s.playlist.onEnter = e.target.value; saveStudio?.(); } };
    floatEl.querySelector('#cd-plf-leave').onchange = (e) => { const s = S?.sources?.get?.(floatSrcId); if (s?.playlist) { s.playlist.onLeave = e.target.value; saveStudio?.(); } };
    floatEl.querySelector('#cd-plf-end').onchange = (e) => {
      const s = S?.sources?.get?.(floatSrcId);
      if (!s?.playlist) return;
      s.playlist.onEnd = e.target.value;
      floatEl.querySelector('#cd-plf-endsc-wrap').style.display = s.playlist.onEnd === 'cutScene' ? 'grid' : 'none';
      saveStudio?.();
    };
    floatEl.querySelector('#cd-plf-endsc').onchange = (e) => { const s = S?.sources?.get?.(floatSrcId); if (s?.playlist) { s.playlist.endSceneId = e.target.value; saveStudio?.(); } };
    applyMinUi();
    return floatEl;
  }

  function updateProgress() {
    if (!floatEl || floatEl.hidden || !floatSrcId) return;
    const s = S?.sources?.get?.(floatSrcId);
    const el = s?.el;
    const cur = Number(el?.currentTime) || 0;
    const dur = Number(el?.duration) || Number(s?.playlist?.items?.[s?.playlist?.activeIdx]?.duration) || 0;
    const seek = floatEl.querySelector('#cd-plf-seek');
    if (seek && dur > 0 && document.activeElement !== seek) seek.value = String(Math.min(100, (cur / dur) * 100));
    const curEl = floatEl.querySelector('#cd-plf-cur');
    const durEl = floatEl.querySelector('#cd-plf-dur');
    if (curEl) curEl.textContent = formatTime(cur);
    if (durEl) durEl.textContent = formatTime(dur);
    const pl = s?.playlist;
    const curIt = pl?.items?.[pl?.activeIdx];
    const inn = Math.max(0, Number(curIt?.inSec) || 0);
    const out = Number(curIt?.outSec) || 0;
    const winEl = floatEl.querySelector('#cd-plf-trim-win');
    if (winEl) {
      if (dur > 0 && (inn > 0 || out > inn)) {
        const leftPct = Math.max(0, Math.min(100, (inn / dur) * 100));
        const rightPct = out > inn ? Math.max(leftPct, Math.min(100, (out / dur) * 100)) : 100;
        winEl.style.left = `${leftPct}%`;
        winEl.style.width = `${Math.max(0.5, rightPct - leftPct)}%`;
        winEl.hidden = false;
      } else {
        winEl.hidden = true;
      }
    }
    // Fallback de segurança para o corte OUT mesmo se o timeupdate atrasar
    if (el && !el.paused && !el.ended && out > inn && cur >= out - 0.04) {
      advanceFromEnd(s);
    }
    const remEl = floatEl.querySelector('#cd-plf-rem');
    if (remEl && pl?.items?.length) {
      const endPoint = out > inn ? (dur > 0 ? Math.min(dur, out) : out) : dur;
      let rem = Math.max(0, endPoint - Math.max(cur, inn));
      for (let i = Math.max(0, pl.activeIdx) + 1; i < pl.items.length; i++) rem += effectiveDuration(pl.items[i]);
      remEl.textContent = rem > 0 ? `${t('Restante')}: ${formatTime(rem)}` : '';
    }
    const st = getStatusInfo(s);
    const stEl = floatEl.querySelector('#cd-plf-st');
    if (stEl) { stEl.textContent = st.text; stEl.className = `cd-plf-st ${st.cls}`; }
  }

  function refreshFloat() {
    if (!floatEl || floatEl.hidden) return;
    const pls = listPlaylists();
    const sel = floatEl.querySelector('#cd-plf-sel');
    if (!floatSrcId || !S?.sources?.has?.(floatSrcId)) floatSrcId = pls[0]?.id || null;
    sel.innerHTML = pls.map((p) => `<option value="${esc(p.id)}"${p.id === floatSrcId ? ' selected' : ''}>${esc(p.label)} (${getBadgeText(p) || '0'})</option>`).join('');
    const s = floatSrcId ? S?.sources?.get?.(floatSrcId) : null;
    const rowsEl = floatEl.querySelector('#cd-plf-rows');
    const cntEl = floatEl.querySelector('#cd-plf-count');
    const miniCnt = floatEl.querySelector('#cd-plf-mini-cnt');
    const playBtn = floatEl.querySelector('#cd-plf-play');
    const miniPlay = floatEl.querySelector('#cd-plf-mini-play');
    const nowEl = floatEl.querySelector('#cd-plf-now');
    const miniNow = floatEl.querySelector('#cd-plf-mini-now');
    const sumEl = floatEl.querySelector('#cd-plf-summary');
    const volInp = floatEl.querySelector('#cd-plf-vol');
    const volPct = floatEl.querySelector('#cd-plf-vol-pct');
    const muteBtn = floatEl.querySelector('#cd-plf-mute');
    const stEl = floatEl.querySelector('#cd-plf-st');
    if (!s) {
      rowsEl.innerHTML = `<div class="cd-plf-empty">${esc(t('Nenhuma Playlist criada. Clique em + acima.'))}</div>`;
      cntEl.textContent = '0/0';
      if (miniCnt) miniCnt.textContent = '0/0';
      if (sumEl) sumEl.textContent = `0 ${t('vídeos')}`;
      if (stEl) { stEl.textContent = ''; stEl.className = 'cd-plf-st'; }
      return;
    }
    const pl = ensurePlaylist(s);
    const cntTxt = pl.items.length ? `${pl.activeIdx + 1}/${pl.items.length}` : '0/0';
    cntEl.textContent = cntTxt;
    if (miniCnt) miniCnt.textContent = cntTxt;
    const paused = !!s.el?.paused;
    playBtn.textContent = paused ? `▶ ${t('Tocar')}` : `⏸ ${t('Pausar')}`;
    if (miniPlay) miniPlay.textContent = paused ? '▶' : '⏸';
    const curIt = pl.items[pl.activeIdx];
    const nowTxt = curIt ? curIt.name : '—';
    if (nowEl) nowEl.textContent = nowTxt.slice(0, 28);
    if (miniNow) miniNow.textContent = `${s.label}: ${nowTxt}`;
    const totalDur = pl.items.reduce((acc, it) => acc + effectiveDuration(it), 0);
    if (sumEl) {
      const noun = pl.items.length === 1 ? t('vídeo') : t('vídeos');
      sumEl.textContent = `${pl.items.length} ${noun}${totalDur > 0 ? ` · ${t('Total')} ${formatTime(totalDur)}` : ''}`;
    }
    const inBtn = floatEl.querySelector('#cd-plf-in');
    const outBtn = floatEl.querySelector('#cd-plf-out');
    const clrBtn = floatEl.querySelector('#cd-plf-trim-clr');
    const lenEl = floatEl.querySelector('#cd-plf-trim-len');
    const cIn = Math.max(0, Number(curIt?.inSec) || 0);
    const cOut = Number(curIt?.outSec) || 0;
    const hasTrim = cIn > 0 || cOut > cIn;
    if (inBtn) {
      inBtn.textContent = `IN ${formatTime(cIn)}`;
      inBtn.classList.toggle('on', cIn > 0);
    }
    if (outBtn) {
      outBtn.textContent = `OUT ${cOut > cIn ? formatTime(cOut) : '--:--'}`;
      outBtn.classList.toggle('on', cOut > cIn);
    }
    if (clrBtn) clrBtn.hidden = !hasTrim;
    if (lenEl) {
      const eff = curIt ? effectiveDuration(curIt, Number(s.el?.duration) || 0) : 0;
      lenEl.textContent = hasTrim && eff > 0 ? `${formatTime(eff)}` : '';
    }
    const ms = mixer?.sources?.get?.(s.id);
    const curVol = ms ? Number(ms.volume ?? 1) : Number(s.el?.volume ?? 1);
    const curMute = ms ? !!ms.muted : !!s.el?.muted;
    if (volInp && document.activeElement !== volInp) volInp.value = String(Math.round(curVol * 100));
    if (volPct) volPct.textContent = curMute ? 'MUTE' : `${Math.round(curVol * 100)}%`;
    if (muteBtn) muteBtn.textContent = curMute ? '🔇' : '🔊';

    syncAutoplayUi();
    const dlStEl = floatEl.querySelector('#cd-plf-dl-status');
    if (dlStEl) {
      dlStEl.hidden = !dlStatusText;
      dlStEl.textContent = dlStatusText;
      dlStEl.className = `cd-plf-dl-status ${dlStatusKind}`.trim();
    }
    floatEl.querySelector('#cd-plf-loop').value = pl.loopMode;
    floatEl.querySelector('#cd-plf-enter').value = pl.onEnter;
    floatEl.querySelector('#cd-plf-leave').value = pl.onLeave;
    floatEl.querySelector('#cd-plf-end').value = pl.onEnd;
    const scenes = (S?.brand?.scenes || []).filter((x) => x && x.id);
    const endScSel = floatEl.querySelector('#cd-plf-endsc');
    endScSel.innerHTML = scenes.map((sc) => `<option value="${esc(sc.id)}"${sc.id === pl.endSceneId ? ' selected' : ''}>${esc(sc.name)}</option>`).join('');
    floatEl.querySelector('#cd-plf-endsc-wrap').style.display = pl.onEnd === 'cutScene' ? 'grid' : 'none';

    if (!pl.items.length) {
      rowsEl.innerHTML = `<div class="cd-plf-empty">${esc(t('Arraste vídeos aqui ou clique em "+ Vídeos".'))}</div>`;
    } else {
      rowsEl.innerHTML = pl.items.map((it, i) => {
        const eff = effectiveDuration(it);
        const trimmed = (Number(it.inSec) || 0) > 0 || (Number(it.outSec) || 0) > (Number(it.inSec) || 0);
        const iv = Number.isFinite(Number(it.volume)) ? Math.round(Number(it.volume) * 100) : 100;
        const th = it.url ? thumbCache.get(it.url) : '';
        if (it.url && !thumbCache.has(it.url)) ensureThumb(it.url);
        const thumbHtml = th
          ? `<img class="thumb" src="${esc(th)}" alt="">`
          : `<span class="thumb-ph" data-thumb-url="${esc(it.url || '')}">▶</span>`;
        return `
        <div class="cd-plf-row${i === pl.activeIdx ? ' active' : ''}" data-pl-idx="${i}" draggable="true">
          <span class="grip" title="${esc(t('Arraste para reordenar'))}">⠿</span>
          <span style="font:700 10.5px Consolas,monospace;opacity:.7;min-width:14px">${i === pl.activeIdx && !paused ? '▶' : i + 1}</span>
          ${thumbHtml}
          <span class="nm" title="${esc(it.name)}">${it.missing ? '⚠ ' : ''}${esc(it.name)}</span>
          ${iv !== 100 ? `<span class="vol-tag" title="${esc(t('Volume deste vídeo'))}">${iv}%</span>` : ''}
          ${it.missing ? `<span class="trim" style="border-color:rgba(245,158,11,.5);color:#fde68a;background:rgba(245,158,11,.16)" title="${esc(t('Arquivo local não encontrado — adicione novamente'))}">${esc(t('Faltando'))}</span>` : ''}
          ${trimmed ? `<span class="trim" title="${esc(t('Corte IN/OUT ativo'))}">✂ ${formatTime(it.inSec)}–${it.outSec > it.inSec ? formatTime(it.outSec) : 'FIM'}</span>` : ''}
          <span class="dur">${eff > 0 ? formatTime(eff) : '--:--'}</span>
          <button type="button" class="btn sm ghost" data-pl-up="${i}" title="${esc(t('Subir'))}" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="btn sm ghost" data-pl-dn="${i}" title="${esc(t('Descer'))}" ${i === pl.items.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="btn sm ghost" data-pl-rm="${i}" title="${esc(t('Remover'))}">✕</button>
        </div>`;
      }).join('');
      refreshStorageInfo();
      rowsEl.querySelectorAll('[data-pl-idx]').forEach((row) => {
        const idx = Number(row.dataset.plIdx);
        row.onclick = (e) => { if (e.target.closest('button')) return; playIndex(s.id, idx, { autoplay: true }); };
        row.ondragstart = () => { dragItemIdx = idx; row.classList.add('dragging'); };
        row.ondragend = () => { dragItemIdx = -1; rowsEl.querySelectorAll('.drop-top,.dragging').forEach((r) => r.classList.remove('drop-top', 'dragging')); };
        row.ondragover = (e) => { if (dragItemIdx >= 0 && dragItemIdx !== idx) { e.preventDefault(); row.classList.add('drop-top'); } };
        row.ondragleave = () => row.classList.remove('drop-top');
        row.ondrop = (e) => {
          row.classList.remove('drop-top');
          if (dragItemIdx >= 0 && dragItemIdx !== idx) {
            e.preventDefault();
            e.stopPropagation();
            const from = dragItemIdx;
            dragItemIdx = -1;
            moveItemTo(s.id, from, idx);
          }
        };
      });
      rowsEl.querySelectorAll('[data-pl-up]').forEach((b) => { b.onclick = () => moveItem(s.id, Number(b.dataset.plUp), -1); });
      rowsEl.querySelectorAll('[data-pl-dn]').forEach((b) => { b.onclick = () => moveItem(s.id, Number(b.dataset.plDn), 1); });
      rowsEl.querySelectorAll('[data-pl-rm]').forEach((b) => { b.onclick = () => removeItem(s.id, Number(b.dataset.plRm)); });
    }
    updateProgress();
  }

  function openManager(srcId) {
    ensureFloatEl();
    if (srcId && S?.sources?.has?.(srcId)) {
      ensurePlaylist(S.sources.get(srcId));
      floatSrcId = srcId;
    } else if (!floatSrcId) {
      floatSrcId = listPlaylists()[0]?.id || null;
    }
    isMin = false;
    applyMinUi();
    floatEl.hidden = false;
    refreshFloat();
    if (!progressTimer) progressTimer = setInterval(updateProgress, 250);
  }

  return {
    createPlaylistSource,
    addItemsToSource,
    ensurePlaylist,
    listPlaylists,
    playIndex,
    step,
    restart,
    togglePlay,
    moveItem,
    moveItemTo,
    removeItem,
    renamePlaylist,
    deletePlaylist,
    importFromPlayout,
    onSceneTransition,
    openManager,
    closeManager: closeFloat,
    pickFiles,
    getBadgeText,
    getTrim,
    setTrim,
    markIn,
    markOut,
    clearTrim,
    serialize,
    restore,
    cleanupSourceBlobs,
    toggleAutoplay,
    syncAutoplayUi,
    downloadUrlToPlaylist,
  };
}
