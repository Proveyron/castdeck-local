// SPDX-License-Identifier: AGPL-3.0-or-later
// Modo Cenário Virtual 3D — Interface intuitiva em 3 passos:
//   1) Cenário (4 miniaturas reais + upload de fundo + baixar modelo PNG 1672×941 / JSON)
//   2) Apresentador (Exemplo / Webcam / CastDeck + recorte IA Longpipe 1-clique + Chroma Verde)
//   3) Telão e Marca (Arte / Img/Vídeo / CastDeck + título, nome e logo na bancada)
'use strict';

(function () {
  const LP_SDK = '/vendor/longpipe/dist/index.js';
  const LP_WEIGHTS = '/vendor/longpipe/models/v0.0.5/';

  let setsMod = null;
  let hostImg = null;
  let arenaImg = null;
  let loadingPromise = null;
  let active = false;
  let panelEl = null;
  let activeStep = 1;

  // Mídia local do usuário (playlist do telão, janela atrás do cenário PNG, fundo completo, logo na bancada, webcam)
  let screenMedia = null;
  let screenPlaylist = []; // [{ id, name, el, url, isVid }]
  let playlistSeq = 1;
  let playlistIdx = -1;
  let playlistTimer = 0;
  let windowBgMedia = null, windowBgUrl = '';
  let customBgMedia = null, customBgUrl = '';
  let brandImg = null, brandUrl = '';
  let webcamStream = null, webcamVideo = null;

  // Motor Longpipe IA HD (alpha nativo transparente, sem chroma intermediário → recorte de cabelo impecável!)
  let lpMod = null, lpPip = null, lpCanvas = null, lpClonedStream = null, lpActiveKey = '', lpStarting = false, lpStatus = 'idle', lpBackend = '';

  const state = {
    theme: 4, // 4=sport, 5=central, 6=rio, 7=loft
    camIdx: 0, // 0=Geral, 1=Aberta, 2=Apresentador, 3=Telão
    curCam: null,
    anim: null,
    driftOn: true,
    orbit: 0,
    zoomPct: 100,
    brand: 'CAST',
    line: '',
    title: '',
    subtitle: '',
    color: '#7c5cff',
    hostSource: 'sample', // sample | webcam | castdeck
    hostId: '',
    cutout: 'longpipe', // longpipe | chroma | none
    chromaTol: 52,
    hostX: 0,
    hostY: 0,
    hostScale: 100,
    hostMirror: false,
    showHost: true,
    screenSource: 'slate', // slate | upload | castdeck
    screenId: 'pgm',
    deskOn: true,
    drawArOnTop: false,
    screenFullscreen: false, // Corta o vídeo/imagem do telão direto para tela cheia 1280×720
    screenMuted: true,
    screenVol: 80,
    screenLoop: true,
    playlistAuto: true,
    playlistLoop: true,
    playlistImgSec: 8,
  };

  let hostCv = null, hostCtx = null;
  let slateCv = null, slateCtx = null, slateKey = '';
  let screenCv = null, screenCtx = null;
  let vsCanvas = null, vsCtx = null; // Canvas dedicado 1280×720 opaco da fonte "ar:virtual" (zero tracking!)
  let rafId = 0;

  async function ensureLoaded() {
    if (setsMod && hostImg?.naturalWidth) return;
    if (loadingPromise) return loadingPromise;
    loadingPromise = (async () => {
      setsMod = await import('/ar-studio/virtual/sets.js');
      await setsMod.loadSets();
      hostImg = new Image();
      hostImg.src = '/ar-studio/virtual/host.png';
      await hostImg.decode();
      arenaImg = new Image();
      arenaImg.src = '/ar-studio/arena.png';
      await arenaImg.decode().catch(() => {});
      state.curCam = setsMod.shot(state.theme, state.camIdx);
    })();
    return loadingPromise;
  }

  function getHostWin() {
    try { if (window.opener && !window.opener.closed && window.opener.__castdeck?.castAr) return window.opener; } catch {}
    try { if (window.parent && window.parent !== window && window.parent.__castdeck?.castAr) return window.parent; } catch {}
    return null;
  }
  const getCastDeckDrawable = (id) => getHostWin()?.__castdeck?.castAr?.getDrawableForId?.(id) || null;
  const getCastDeckInputs = () => (getHostWin()?.__castdeck?.castAr?.listInputs?.() || []).filter((o) => o.id !== 'demo');

  function releaseMedia(obj, url) {
    if (obj && obj.tagName === 'VIDEO') { try { obj.pause(); obj.srcObject?.getTracks?.().forEach((t) => t.stop()); obj.srcObject = null; obj.removeAttribute('src'); obj.load(); } catch {} }
    if (url) try { URL.revokeObjectURL(url); } catch {}
  }

  async function loadLocalMedia(file) {
    const url = URL.createObjectURL(file);
    const isVid = /^video\//i.test(file.type);
    const el = isVid ? document.createElement('video') : new Image();
    try {
      if (isVid) { el.muted = true; el.loop = true; el.playsInline = true; el.src = url; await el.play(); }
      else { el.src = url; await el.decode(); }
      return { el, url, isVid };
    } catch (e) { releaseMedia(el, url); throw e; }
  }

  // ---------- Remoção de fundo IA com Longpipe (100% offline via /vendor/longpipe/) ----------
  function setLpStatus(status, text) {
    lpStatus = status;
    const el = panelEl?.querySelector('#vs-cut-status');
    if (el) { el.textContent = text; el.dataset.state = status; }
  }

  function stopLongpipe() {
    try { lpPip?.destroy?.(); } catch {}
    lpPip = null;
    if (lpClonedStream) { try { lpClonedStream.getTracks().forEach((t) => t.stop()); } catch {} lpClonedStream = null; }
    lpCanvas = null;
    lpActiveKey = '';
    lpStarting = false;
    lpBackend = '';
  }

  function resolveCastDeckStream(id) {
    const hw = getHostWin();
    const s = hw?.__castdeck?.S?.sources?.get?.(id);
    const el = getCastDeckDrawable(id);
    const ms = (s?.stream instanceof MediaStream && s.stream.getVideoTracks().length ? s.stream : null)
      || (s?.el?.srcObject instanceof MediaStream && s.el.srcObject.getVideoTracks().length ? s.el.srcObject : null)
      || (el?.srcObject instanceof MediaStream && el.srcObject.getVideoTracks().length ? el.srcObject : null);
    if (ms) return { stream: ms.clone(), el };
    if (el && typeof el.captureStream === 'function') {
      try {
        const cap = el.captureStream(30);
        if (cap?.getVideoTracks?.().length) return { stream: cap, el };
      } catch {}
    }
    return { stream: null, el };
  }

  async function ensureLongpipe(sourceKey, sourceEl) {
    if (state.cutout !== 'longpipe' || state.hostSource === 'sample') return null;
    if (lpActiveKey === sourceKey && (lpCanvas || lpStarting)) return lpCanvas;

    stopLongpipe();
    lpActiveKey = sourceKey;
    lpStarting = true;

    let stream = null;
    if (sourceKey.startsWith('castdeck:')) {
      const id = sourceKey.slice(9);
      const r = resolveCastDeckStream(id);
      stream = r.stream;
    } else if (sourceEl?.srcObject instanceof MediaStream && sourceEl.srcObject.getVideoTracks().length) {
      stream = sourceEl.srcObject.clone();
    } else if (sourceEl && typeof sourceEl.captureStream === 'function') {
      try { stream = sourceEl.captureStream(30); } catch {}
    }

    if (!stream) {
      lpStarting = false;
      setLpStatus('warn', 'Fonte sem vídeo ao vivo — usando imagem normal.');
      return null;
    }
    lpClonedStream = stream;
    setLpStatus('loading', 'Carregando IA Longpipe HD (cabelo fino)…');
    try {
      if (!lpMod) lpMod = await import(LP_SDK);
      if (lpActiveKey !== sourceKey) { stream.getTracks().forEach((t) => t.stop()); return null; }
      const pip = new lpMod.EffectsPipeline(stream, {
        preset: 'small',
        model: 'longpipe',
        backend: 'auto',
        adaptive: false,
        audio: 'drop',
        outputResolution: { w: 1280, h: 720 },
        // Longpipe só aceita 'none', 'blur', { color }, { image } ou { video }.
        // Usamos verde digital puro #00ff00 (uniforme, sem sombra) + chroma HD fino p/ recorte de cabelo sem 404.
        background: { color: '#00ff00' },
        touchup: false,
        reframe: false,
        weightsBaseUrl: LP_WEIGHTS,
        onError: (e) => {
          if (lpPip !== pip) return;
          setLpStatus('err', `Longpipe: ${e?.message || e?.type || 'erro'}`);
        },
      });
      lpPip = pip;
      const info = await Promise.race([
        pip.ready,
        new Promise((_, rej) => setTimeout(() => rej(Error('Tempo esgotado.')), 25000)),
      ]);
      if (lpPip !== pip) return null;
      lpBackend = info?.backend || 'none';
      if (lpBackend === 'none') {
        setLpStatus('err', 'Sem WebGPU/WebGL2 neste PC. Use Chroma Verde.');
        stopLongpipe();
        return null;
      }
      const cv = document.createElement('canvas');
      cv.width = 1280; cv.height = 720;
      if (typeof pip.attachPreview === 'function') {
        await pip.attachPreview(cv);
        if (typeof pip.setPreview === 'function') await pip.setPreview({ background: { color: '#00ff00' }, fps: 30 });
        lpCanvas = cv;
      } else {
        // Fallback raro se a versão do SDK não tiver attachPreview
        const vid = document.createElement('video');
        vid.muted = true; vid.playsInline = true; vid.autoplay = true; vid.srcObject = pip.stream;
        await vid.play().catch(() => {});
        lpCanvas = vid;
      }
      lpStarting = false;
      setLpStatus('ok', `Recorte IA HD ativo (${lpBackend.toUpperCase()})`);
      return lpCanvas;
    } catch (err) {
      if (lpActiveKey === sourceKey) {
        setLpStatus('err', `IA indisponível: ${err?.message || err}`);
        stopLongpipe();
      }
    }
    return null;
  }

  async function startWebcam() {
    if (webcamStream && webcamVideo?.readyState >= 2) return webcamVideo;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Error('Webcam exige HTTPS ou localhost.');
      const st = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false });
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.autoplay = true; v.srcObject = st;
      await v.play();
      webcamStream = st; webcamVideo = v;
      return v;
    } catch (e) {
      setLpStatus('err', 'Não foi possível abrir a webcam: ' + (e.message || e.name));
      return null;
    }
  }

  function stopWebcam() {
    if (webcamStream) { webcamStream.getTracks().forEach((t) => t.stop()); webcamStream = null; }
    if (webcamVideo) { try { webcamVideo.pause(); webcamVideo.srcObject = null; } catch {} webcamVideo = null; }
  }

  // Recorte rápido para chroma verde (também usado para remover o fundo #00ff00 limpo do Longpipe!)
  function keyGreenToAlpha(srcEl, w, h, tol, tight = false) {
    if (!hostCv) { hostCv = document.createElement('canvas'); hostCtx = hostCv.getContext('2d', { willReadFrequently: true }); }
    if (hostCv.width !== w || hostCv.height !== h) { hostCv.width = w; hostCv.height = h; }
    hostCtx.clearRect(0, 0, w, h);
    const sw = srcEl.videoWidth || srcEl.naturalWidth || srcEl.width || 0;
    const sh = srcEl.videoHeight || srcEl.naturalHeight || srcEl.height || 0;
    if (!sw || !sh) return null;
    hostCtx.drawImage(srcEl, 0, 0, w, h);
    const fr = hostCtx.getImageData(0, 0, w, h);
    const d = fr.data;
    const softness = tight ? 18 : 26;
    const cutoff = tight ? 68 : tol;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const peak = r > b ? r : b;
      const diff = g - peak;
      if (diff > cutoff) {
        const a = Math.min(1, (diff - cutoff) / softness);
        d[i + 3] = 255 * (1 - a);
        d[i + 1] = g - diff * a * 0.92;
      } else if (diff > cutoff - 14) {
        // Despill suave nas bordas do cabelo/ombro
        d[i + 1] = Math.min(g, peak + (g - peak) * 0.35);
      }
    }
    hostCtx.putImageData(fr, 0, 0);
    return hostCv;
  }

  function drawFitCover(ctx, src, w, h, cover = true, fillBg = true) {
    const sw = src.videoWidth || src.naturalWidth || src.width || 0;
    const sh = src.videoHeight || src.naturalHeight || src.height || 0;
    if (!sw || !sh) return false;
    if (fillBg) {
      ctx.fillStyle = '#070b14';
      ctx.fillRect(0, 0, w, h);
    }
    const f = cover ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh);
    ctx.drawImage(src, (w - sw * f) / 2, (h - sh * f) / 2, sw * f, sh * f);
    return true;
  }

  // ---------- Playlist do telão (vídeos e imagens com avanço automático) ----------
  function clearPlaylistTimer() {
    if (playlistTimer) { clearTimeout(playlistTimer); playlistTimer = 0; }
  }

  function schedulePlaylistImage() {
    clearPlaylistTimer();
    const cur = screenPlaylist[playlistIdx];
    if (!cur || cur.isVid || !state.playlistAuto || screenPlaylist.length <= 1) return;
    playlistTimer = setTimeout(() => advancePlaylist(1), Math.max(2, state.playlistImgSec) * 1000);
  }

  function syncVideoLoop() {
    const cur = screenPlaylist[playlistIdx];
    if (!cur || !cur.isVid) return;
    // Se a playlist tem mais de 1 item e auto-avanço está ligado, deixa o vídeo disparar `ended`
    cur.el.loop = state.screenLoop && (!state.playlistAuto || screenPlaylist.length <= 1);
  }

  function renderPlaylist() {
    const box = panelEl?.querySelector('#vs-pl-list');
    const clearBtn = panelEl?.querySelector('#vs-scr-clear');
    const countEl = panelEl?.querySelector('#vs-pl-count');
    if (clearBtn) clearBtn.hidden = screenPlaylist.length === 0;
    if (countEl) countEl.textContent = screenPlaylist.length ? `${playlistIdx + 1}/${screenPlaylist.length}` : '0/0';
    if (!box) return;
    if (!screenPlaylist.length) {
      box.innerHTML = '<div class="vs-pl-empty">Nenhum arquivo na playlist.</div>';
      return;
    }
    box.innerHTML = screenPlaylist.map((it, i) => `
      <div class="vs-pl-item${i === playlistIdx ? ' active' : ''}" data-pl-play="${i}">
        <span class="vs-pl-ico">${it.isVid ? '🎬' : '🖼️'}</span>
        <span class="vs-pl-name" title="${String(it.name).replace(/"/g, '&quot;')}">${String(it.name).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</span>
        <button type="button" data-pl-up="${i}" title="Subir"${i === 0 ? ' disabled' : ''}>↑</button>
        <button type="button" data-pl-dn="${i}" title="Descer"${i === screenPlaylist.length - 1 ? ' disabled' : ''}>↓</button>
        <button type="button" data-pl-rm="${i}" title="Remover">✕</button>
      </div>
    `).join('');
    box.querySelectorAll('[data-pl-play]').forEach((row) => {
      row.onclick = (e) => { if (e.target.closest('button')) return; playPlaylistIndex(Number(row.dataset.plPlay)); };
    });
    box.querySelectorAll('[data-pl-up]').forEach((btn) => {
      btn.onclick = () => movePlaylistItem(Number(btn.dataset.plUp), -1);
    });
    box.querySelectorAll('[data-pl-dn]').forEach((btn) => {
      btn.onclick = () => movePlaylistItem(Number(btn.dataset.plDn), 1);
    });
    box.querySelectorAll('[data-pl-rm]').forEach((btn) => {
      btn.onclick = () => removePlaylistItem(Number(btn.dataset.plRm));
    });
  }

  function playPlaylistIndex(idx) {
    clearPlaylistTimer();
    if (!screenPlaylist.length) {
      screenMedia = null;
      playlistIdx = -1;
      renderPlaylist();
      return;
    }
    const target = ((idx % screenPlaylist.length) + screenPlaylist.length) % screenPlaylist.length;
    const prev = screenPlaylist[playlistIdx];
    if (prev && prev.isVid && prev !== screenPlaylist[target]) {
      try { prev.el.pause(); } catch {}
    }
    playlistIdx = target;
    const item = screenPlaylist[playlistIdx];
    screenMedia = item.el;
    if (item.isVid) {
      item.el.muted = !!state.screenMuted;
      item.el.volume = Math.max(0, Math.min(1, state.screenVol / 100));
      syncVideoLoop();
      item.el.onended = () => { if (state.playlistAuto && screenPlaylist.length > 1) advancePlaylist(1); };
      try { item.el.currentTime = 0; } catch {}
      item.el.play().catch(() => {});
      const playBtn = panelEl?.querySelector('#vs-vid-play');
      if (playBtn) playBtn.textContent = '⏸ Pausar';
    } else {
      schedulePlaylistImage();
    }
    renderPlaylist();
  }

  function advancePlaylist(step = 1) {
    if (!screenPlaylist.length) return;
    let next = playlistIdx + step;
    if (next >= screenPlaylist.length) {
      if (!state.playlistLoop) return;
      next = 0;
    } else if (next < 0) {
      next = state.playlistLoop ? screenPlaylist.length - 1 : 0;
    }
    playPlaylistIndex(next);
  }

  function movePlaylistItem(idx, dir) {
    const to = idx + dir;
    if (to < 0 || to >= screenPlaylist.length) return;
    const [item] = screenPlaylist.splice(idx, 1);
    screenPlaylist.splice(to, 0, item);
    if (playlistIdx === idx) playlistIdx = to;
    else if (playlistIdx === to) playlistIdx = idx;
    renderPlaylist();
  }

  function removePlaylistItem(idx) {
    const [item] = screenPlaylist.splice(idx, 1);
    if (item) {
      if (item.el === screenMedia) screenMedia = null;
      releaseMedia(item.el, item.url);
    }
    if (!screenPlaylist.length) {
      clearPlaylistTimer();
      playlistIdx = -1;
      screenMedia = null;
      renderPlaylist();
      return;
    }
    if (idx === playlistIdx) playPlaylistIndex(Math.min(idx, screenPlaylist.length - 1));
    else {
      if (idx < playlistIdx) playlistIdx -= 1;
      syncVideoLoop();
      renderPlaylist();
    }
  }

  function clearPlaylist() {
    clearPlaylistTimer();
    screenPlaylist.forEach((it) => releaseMedia(it.el, it.url));
    screenPlaylist = [];
    screenMedia = null;
    playlistIdx = -1;
    renderPlaylist();
  }

  async function addPlaylistFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => /^(image|video)\//i.test(f.type));
    if (!files.length) return 0;
    let added = 0;
    const wasEmpty = screenPlaylist.length === 0;
    for (const f of files) {
      try {
        const res = await loadLocalMedia(f);
        if (res.isVid) {
          res.el.pause();
          res.el.muted = !!state.screenMuted;
          res.el.volume = Math.max(0, Math.min(1, state.screenVol / 100));
        }
        screenPlaylist.push({ id: playlistSeq++, name: f.name || (res.isVid ? 'Vídeo' : 'Imagem'), el: res.el, url: res.url, isVid: res.isVid });
        added++;
      } catch {}
    }
    if (added > 0) {
      if (wasEmpty) playPlaylistIndex(0);
      else {
        syncVideoLoop();
        if (!screenPlaylist[playlistIdx]?.isVid) schedulePlaylistImage();
        renderPlaylist();
      }
      window.toast?.(added === 1 ? 'Arquivo adicionado à playlist do telão!' : `${added} arquivos adicionados à playlist do telão!`);
    }
    return added;
  }

  function getSlateCanvas(s) {
    const key = [s.id, state.brand, state.line, state.title, state.subtitle, state.color].join('|');
    if (slateCv && key === slateKey) return slateCv;
    if (!slateCv) { slateCv = document.createElement('canvas'); slateCv.width = 1080; slateCv.height = 620; slateCtx = slateCv.getContext('2d'); }
    slateKey = key;
    setsMod.slate(slateCtx, { brand: state.brand, line: state.line, title: state.title, subtitle: state.subtitle, color: state.color }, s, { arena: arenaImg || s.im });
    return slateCv;
  }

  // ---------- Template PNG 1672×941 para baixar e criar seu próprio cenário ----------
  function downloadStudioTemplate() {
    const W = 1672, H = 941;
    const s = setsMod?.sets?.[state.theme - 4] || setsMod?.sets?.[0];
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    // Fundo escuro com grade guia
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0f172a'); g.addColorStop(1, '#090d16');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(255,255,255,.06)'; c.lineWidth = 1;
    for (let x = 0; x < W; x += 64) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
    for (let y = 0; y < H; y += 64) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
    // Área do telão
    const q = s?.quad || [[934, 241], [1582, 232], [1581, 561], [934, 556]];
    c.save();
    c.beginPath(); q.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath();
    c.fillStyle = 'rgba(0,209,255,.16)'; c.fill();
    c.setLineDash([12, 8]); c.lineWidth = 4; c.strokeStyle = '#00d1ff'; c.stroke();
    c.restore();
    c.fillStyle = '#e0faff'; c.font = 'bold 34px Inter,Arial,sans-serif'; c.textAlign = 'center';
    c.fillText('ÁREA DO TELÃO (16:9)', (q[0][0] + q[1][0]) / 2, (q[0][1] + q[3][1]) / 2 - 12);
    c.font = '20px Inter,Arial,sans-serif'; c.fillStyle = '#7de8ff';
    c.fillText('A mídia enviada ou sinal ao vivo encaixa aqui', (q[0][0] + q[1][0]) / 2, (q[0][1] + q[3][1]) / 2 + 24);
    // Área do apresentador
    const hx = s?.host || 439;
    c.save();
    c.strokeStyle = '#7c5cff'; c.lineWidth = 4; c.setLineDash([10, 8]);
    c.beginPath(); c.ellipse(hx, 300, 120, 155, 0, 0, Math.PI * 2); c.stroke();
    c.fillStyle = 'rgba(124,92,255,.16)'; c.fill();
    c.restore();
    c.fillStyle = '#e4ddff'; c.font = 'bold 28px Inter,Arial,sans-serif';
    c.fillText('APRESENTADOR', hx, 290);
    c.font = '18px Inter,Arial,sans-serif'; c.fillStyle = '#c4b5fd';
    c.fillText('Câmera com IA Longpipe', hx, 322);
    // Curva da bancada
    const dk = s?.desk || [586, 553, 552, 582];
    c.save();
    c.beginPath(); c.moveTo(0, dk[0]); c.bezierCurveTo(83, dk[1], 825, dk[2], 953, dk[3]); c.lineTo(W, dk[3] + 20); c.lineTo(W, H); c.lineTo(0, H); c.closePath();
    c.fillStyle = 'rgba(23,190,128,.18)'; c.fill();
    c.lineWidth = 4; c.strokeStyle = '#17be80'; c.stroke();
    c.restore();
    c.fillStyle = '#bbf7d0'; c.font = 'bold 30px Inter,Arial,sans-serif';
    c.fillText('BANCADA (FRENTE DO APRESENTADOR)', 480, 670);
    // Local da logo
    const lg = s?.logo || [438, 737, -0.02];
    c.save(); c.translate(lg[0], lg[1]); c.rotate(lg[2]);
    c.strokeStyle = '#fbbf24'; c.lineWidth = 3; c.strokeRect(-210, -42, 420, 84);
    c.fillStyle = '#fde68a'; c.font = 'bold 24px Inter,Arial,sans-serif'; c.fillText('LOGO DA BANCADA (420×84)', 0, 8);
    c.restore();
    // Cabeçalho
    c.fillStyle = '#fff'; c.font = 'bold 32px Inter,Arial,sans-serif'; c.textAlign = 'left';
    c.fillText('CastDeck · Modelo de Cenário Virtual (1672 × 941 px)', 44, 58);
    c.fillStyle = '#94a3b8'; c.font = '20px Inter,Arial,sans-serif';
    c.fillText('Edite no Photoshop, Canva ou IA mantendo estas posições. Exporte em PNG/JPG e envie em "Enviar meu cenário".', 44, 92);

    cv.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'CastDeck-Modelo-Cenario-Virtual-1672x941.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      window.toast?.('Modelo PNG 1672×941 baixado!');
    }, 'image/png');
  }

  function downloadStudioJson() {
    const s = setsMod?.sets?.[state.theme - 4] || setsMod?.sets?.[0];
    const spec = {
      schema: 'castdeck-virtual-set-1',
      resolution: { width: 1672, height: 941 },
      id: 'meu-cenario',
      label: 'Meu Cenário',
      brand: state.brand,
      title: state.title || s?.name || 'MEU PROGRAMA',
      subtitle: state.subtitle || s?.suffix || 'AO VIVO',
      color: state.color,
      screenQuad: s?.quad || [[934, 241], [1582, 232], [1581, 561], [934, 556]],
      deskCurveY: s?.desk || [586, 553, 552, 582],
      deskLogo: s?.logo || [438, 737, -0.02],
      hostCenterX: s?.host || 439,
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }));
    a.download = 'CastDeck-Cenario-Virtual-Config.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ---------- Renderização ao vivo ----------
  function computeTargetCam() {
    const q = setsMod.shot(state.theme, state.camIdx);
    q[0] = 0; // sem órbita artificial
    q[6] /= Math.max(1, state.zoomPct / 100);
    return q;
  }

  function startCamAnim(nextTheme, nextCam) {
    const from = state.curCam ? [...state.curCam] : setsMod.shot(state.theme, state.camIdx);
    const changedSet = nextTheme !== state.theme;
    state.theme = nextTheme;
    state.camIdx = nextCam;
    const to = computeTargetCam(performance.now());
    if (changedSet) { state.curCam = [...to]; state.anim = null; }
    else state.anim = { from, to, start: performance.now(), dur: 1100 };
  }

  function putTalent(c, P, img) {
    if (!img || !state.showHost) return;
    const sw = img.videoWidth || img.naturalWidth || img.width || 0;
    const sh = img.videoHeight || img.naturalHeight || img.height || 0;
    if (!sw || !sh) return;
    const x = -0.775 + state.hostX / 100;
    const top = 2.18 + state.hostY / 100;
    const scale = (state.hostScale / 100) * 0.94;
    const a = P(x, top, 0), b = P(x, top - 1.56 * scale, 0);
    const ratio = sw / sh;
    const height = (b[1] - a[1]) * (img === hostImg ? 1 : 1.05);
    const width = height * ratio;
    c.save();
    c.translate(a[0], a[1]);
    c.scale(state.hostMirror ? -1 : 1, 1);
    c.drawImage(img, -width * 0.5, 0, width, height);
    c.restore();
  }

  function renderOnce(now) {
    const st = window.__castArStudio;
    if (!setsMod || !st?.out) return;

    const target = computeTargetCam(now);
    if (state.anim) {
      const u = Math.max(0, Math.min(1, (now - state.anim.start) / state.anim.dur));
      const ease = u * u * (3 - 2 * u);
      state.curCam = target.map((tv, i) => (i === 7 ? state.theme : state.anim.from[i] + (tv - state.anim.from[i]) * ease));
      if (u >= 1) state.anim = null;
    } else state.curCam = target;

    if (!vsCanvas) { vsCanvas = document.createElement('canvas'); vsCanvas.width = 1280; vsCanvas.height = 720; vsCtx = vsCanvas.getContext('2d', { alpha: false }); }
    const c = vsCtx;
    if (!c) return;
    const P = setsMod.lensPlate(state.curCam);

    // Modo Telão em tela cheia: exibe o vídeo/imagem/sinal do telão ocupando 1280×720 limpo!
    if (state.screenFullscreen) {
      let fullScr = null;
      if (state.screenSource === 'upload' && screenMedia && (!(screenMedia instanceof HTMLVideoElement) || screenMedia.readyState >= 2)) {
        fullScr = screenMedia;
      } else if (state.screenSource === 'castdeck' && state.screenId) {
        fullScr = getCastDeckDrawable(state.screenId);
      }
      c.clearRect(0, 0, 1280, 720);
      if (fullScr) drawFitCover(c, fullScr, 1280, 720, true);
      else c.drawImage(getSlateCanvas(P.set), 0, 0, 1280, 720);
      if (state.drawArOnTop && st.layer) c.drawImage(st.layer, 0, 0, 1280, 720);
      const outCtx = st.out.getContext('2d');
      if (outCtx) outCtx.drawImage(vsCanvas, 0, 0, 1280, 720);
      return;
    }

    // 1. Cenário / fundo (+ camada opcional da janela atrás de cenários PNG transparentes)
    c.clearRect(0, 0, 1280, 720);
    const hasWinBg = windowBgMedia && (!(windowBgMedia instanceof HTMLVideoElement) || windowBgMedia.readyState >= 2);
    if (hasWinBg) {
      drawFitCover(c, windowBgMedia, 1280, 720, true, true);
    }
    if (customBgMedia && (!(customBgMedia instanceof HTMLVideoElement) || customBgMedia.readyState >= 2)) {
      drawFitCover(c, customBgMedia, 1280, 720, true, !hasWinBg);
    } else {
      setsMod.coverPlate(c, P, false);
    }

    // 2. Telão em perspectiva
    let scr = null;
    if (state.screenSource === 'upload' && screenMedia && (!(screenMedia instanceof HTMLVideoElement) || screenMedia.readyState >= 2)) {
      if (!screenCv) { screenCv = document.createElement('canvas'); screenCv.width = 1080; screenCv.height = 620; screenCtx = screenCv.getContext('2d'); }
      if (drawFitCover(screenCtx, screenMedia, 1080, 620, true)) scr = screenCv;
    } else if (state.screenSource === 'castdeck' && state.screenId) {
      const ext = getCastDeckDrawable(state.screenId);
      if (ext) {
        if (!screenCv) { screenCv = document.createElement('canvas'); screenCv.width = 1080; screenCv.height = 620; screenCtx = screenCv.getContext('2d'); }
        if (drawFitCover(screenCtx, ext, 1080, 620, true)) scr = screenCv;
      }
    }
    if (!scr) scr = getSlateCanvas(P.set);
    if (!customBgMedia) setsMod.screenPlate(c, P, scr, false);

    // 3. Apresentador (Longpipe IA HD com verde digital puro #00ff00 → chroma fino sem HTTP 404)
    let presenter = null;
    if (state.hostSource === 'webcam' && webcamVideo?.readyState >= 2) {
      if (state.cutout === 'longpipe') {
        ensureLongpipe('webcam', webcamVideo);
        if (lpCanvas) presenter = keyGreenToAlpha(lpCanvas, 1280, 720, 48, true);
      } else if (state.cutout === 'chroma') {
        presenter = keyGreenToAlpha(webcamVideo, 960, 540, state.chromaTol, false);
      } else {
        presenter = webcamVideo;
      }
    } else if (state.hostSource === 'castdeck' && state.hostId) {
      const rawHost = getCastDeckDrawable(state.hostId);
      if (state.cutout === 'longpipe') {
        ensureLongpipe('castdeck:' + state.hostId, rawHost);
        if (lpCanvas) presenter = keyGreenToAlpha(lpCanvas, 1280, 720, 48, true);
      } else if (rawHost && state.cutout === 'chroma') {
        presenter = keyGreenToAlpha(rawHost, 960, 540, state.chromaTol, false);
      } else {
        presenter = rawHost;
      }
    }
    if (!presenter && hostImg?.naturalWidth && state.hostSource === 'sample') presenter = hostImg;
    putTalent(c, P, presenter);

    // 4. Bancada na frente + logo (oculta automaticamente em cenários sem bancada!)
    if (state.deskOn && !P.set.noDesk) {
      setsMod.decorate(c, P, { userBrand: !!brandImg, logo: brandImg }, { brand: state.brand || 'CAST', color: state.color });
    }
    if (state.drawArOnTop && st.layer) c.drawImage(st.layer, 0, 0, 1280, 720);
    // Espelha o quadro limpo da fonte "ar:virtual" para a prévia no monitor da janela.
    const outCtx = st.out.getContext('2d');
    if (outCtx) outCtx.drawImage(vsCanvas, 0, 0, 1280, 720);
  }

  function renderFrame(now) {
    if (!active) { rafId = 0; return; }
    rafId = requestAnimationFrame(renderFrame);
    renderOnce(now);
  }

  // ---------- Estilos limpos (wizard 3 passos + miniaturas) ----------
  function injectStyles() {
    if (document.getElementById('cd-vset-css')) return;
    const s = document.createElement('style');
    s.id = 'cd-vset-css';
    s.textContent = `
      body.cd-virtual-mode .tracking-dock,
      body.cd-virtual-mode .scene-head,
      body.cd-virtual-mode #scenes,
      body.cd-virtual-mode aside.panel > *:not(#cd-vset-panel){display:none!important}
      body.cd-virtual-mode #scope{opacity:0!important;pointer-events:none!important}
      body.cd-virtual-mode #hint{display:none!important}
      #cd-vset-panel{display:grid;gap:12px;padding:13px 14px;color:#f5f6fa;font-size:.82rem}
      #cd-vset-panel[hidden]{display:none!important}
      .vs-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .vs-head h3{margin:0;font-size:.98rem}
      .vs-steps{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;background:#0b0d14;border:1px solid #2b3145;border-radius:10px;padding:3px}
      .vs-steps button{height:34px;border:0;background:transparent;color:#9da6be;font-size:.77rem;font-weight:700;border-radius:7px;padding:0 4px}
      .vs-steps button.active{background:linear-gradient(135deg,#7c5cff,#6840ef);color:#fff}
      .vs-pane{display:grid;gap:10px}
      .vs-pane[hidden]{display:none!important}
      .vs-thumbs{display:grid;grid-template-columns:1fr 1fr;gap:8px}
      .vs-thumb{padding:0!important;height:auto!important;display:block!important;overflow:hidden;border-radius:9px;border:2px solid #2b3145;background:#0b0d14;text-align:left}
      .vs-thumb img{width:100%;aspect-ratio:16/9;object-fit:cover;display:block}
      .vs-thumb span{display:block;padding:6px 8px;font-size:.77rem;font-weight:700;color:#d8dceb}
      .vs-thumb.active{border-color:#00d1ff;box-shadow:0 0 0 1px rgba(0,209,255,.35)}
      .vs-seg3{display:grid;grid-template-columns:repeat(3,1fr);gap:5px}
      .vs-seg3 button{height:36px;font-size:.78rem;font-weight:700;padding:0 6px}
      .vs-seg3 button.active{background:rgba(124,92,255,.28);border-color:#7c5cff;color:#fff}
      .vs-status{padding:7px 10px;border-radius:8px;font-size:.76rem;background:#0e1320;border:1px solid #2f354a;color:#959cae}
      .vs-status[data-state="ok"]{border-color:rgba(23,190,128,.5);color:#a7f3d0;background:rgba(23,190,128,.12)}
      .vs-status[data-state="loading"]{border-color:rgba(0,209,255,.45);color:#b8f3ff;background:rgba(0,209,255,.1)}
      .vs-status[data-state="err"]{border-color:rgba(239,57,70,.5);color:#fecaca;background:rgba(239,57,70,.12)}
      .vs-row{display:flex;align-items:center;gap:6px}
      .vs-row select,.vs-row input[type=text]{height:34px;font-size:.8rem;flex:1;min-width:0}
      .vs-row .btn,.vs-row button{height:34px;padding:0 11px;font-size:.78rem;flex:none}
      .vs-sl{display:grid;grid-template-columns:72px 1fr 44px;align-items:center;gap:7px;font-size:.77rem;color:#c7cbd6}
      .vs-sl output{font-family:Consolas,monospace;text-align:right;color:#fff}
      .vs-checks{display:flex;gap:12px;flex-wrap:wrap;font-size:.78rem;color:#c7cbd6}
      .vs-checks label{display:inline-flex;align-items:center;gap:5px;cursor:pointer}
      .vs-checks input{width:15px;height:15px;accent-color:#7c5cff}
      .vs-hint{margin:0;font-size:.75rem;color:#8e96aa;line-height:1.4}
      #cd-vset-dock{display:none;margin-top:10px;padding:10px 14px;border:1px solid #2f354a;border-radius:12px;background:#141722}
      body.cd-virtual-mode #cd-vset-dock{display:grid;gap:8px}
      .cd-vset-camstrip{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}
      @media(max-width:760px){.cd-vset-camstrip{grid-template-columns:repeat(3,1fr)}}
      .cd-vset-camstrip button{height:38px;font-size:.82rem;font-weight:700;padding:0 6px;white-space:nowrap}
      .cd-vset-camstrip button.active{background:linear-gradient(135deg,#7c5cff,#6840ef);border-color:rgba(184,163,255,.55);color:#fff}
      .cd-vset-camstrip button.vs-cam-vt.active{background:linear-gradient(135deg,#00a6d6,#0284c7);border-color:#7de8ff;color:#fff}
      .vs-pl-box{padding:8px;border:1px solid #2b3145;border-radius:9px;background:#0b0d14;display:grid;gap:7px}
      .vs-pl-bar{display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:.74rem;color:#c7cbd6}
      .vs-pl-bar button{height:26px;padding:0 8px;font-size:.74rem}
      .vs-pl-bar input[type=number]{width:46px;height:26px;padding:0 4px;font-size:.74rem;text-align:center}
      .vs-pl-list{display:grid;gap:4px;max-height:142px;overflow:auto}
      .vs-pl-empty{font-size:.74rem;color:#7e879d;padding:6px 4px;text-align:center}
      .vs-pl-item{display:flex;align-items:center;gap:5px;padding:4px 6px;border-radius:7px;border:1px solid #23283a;background:#111522;cursor:pointer;font-size:.74rem;color:#d8dceb}
      .vs-pl-item.active{border-color:#00d1ff;background:rgba(0,209,255,.12);color:#fff}
      .vs-pl-ico{flex:none}
      .vs-pl-name{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .vs-pl-item button{height:22px;width:22px;padding:0!important;font-size:.7rem;flex:none;line-height:1}
    `;
    document.head.appendChild(s);
  }

  function showStep(n) {
    activeStep = n;
    panelEl?.querySelectorAll('[data-step]').forEach((b) => b.classList.toggle('active', Number(b.dataset.step) === n));
    panelEl?.querySelectorAll('.vs-pane').forEach((p) => { p.hidden = Number(p.dataset.pane) !== n; });
  }

  function buildPanel() {
    if (panelEl) return panelEl;
    injectStyles();
    const aside = document.querySelector('aside.panel');
    const left = document.querySelector('main .left');
    if (!aside) return null;

    if (left && !document.getElementById('cd-vset-dock')) {
      const dock = document.createElement('section');
      dock.id = 'cd-vset-dock';
      dock.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <strong style="font-size:.86rem">Câmeras Virtuais · Fonte em tela cheia (sem tracking)</strong>
          <div style="display:flex;align-items:center;gap:6px">
            <button type="button" id="vs-scr-full-dock" style="height:28px;padding:0 10px;font-size:.75rem;border-color:#00d1ff;color:#b8f3ff">Telão cheia</button>
            <button type="button" id="vs-pvw" style="height:28px;padding:0 9px;font-size:.75rem;border-color:#00d1ff;color:#b8f3ff">Prévia</button>
            <button type="button" id="vs-pgm" style="height:28px;padding:0 10px;font-size:.75rem;background:#ef3946;border-color:#ff6b76;color:#fff;font-weight:700">PGM (Tela cheia)</button>
          </div>
        </div>
        <div class="cd-vset-camstrip">
          <button data-cam="0" class="active">1 · Geral</button>
          <button data-cam="1">2 · Aberta</button>
          <button data-cam="2">3 · Apresentador</button>
          <button data-cam="3">4 · Telão</button>
          <button type="button" id="vs-cam-full" class="vs-cam-vt" title="Corta direto para o vídeo/imagem do telão em tela cheia (padrão jornalismo)">5 · Tela cheia</button>
        </div>
        <label class="vs-sl" style="max-width:340px"><span>Zoom</span><input type="range" id="vs-zoom" min="100" max="180" value="100"><output id="vs-zoom-o">100%</output></label>
      `;
      left.appendChild(dock);
      const syncScrFullUi = () => {
        const on = !!state.screenFullscreen;
        const b1 = document.getElementById('vs-scr-full-dock');
        const b2 = panelEl?.querySelector('#vs-scr-full');
        const b5 = document.getElementById('vs-cam-full');
        for (const b of [b1, b2]) {
          if (!b) continue;
          b.textContent = on ? 'Voltar ao estúdio' : 'Telão em tela cheia';
          b.classList.toggle('active', on);
          b.style.background = on ? '#7c5cff' : '';
          b.style.color = on ? '#fff' : '';
        }
        if (b5) b5.classList.toggle('active', on);
        dock.querySelectorAll('[data-cam]').forEach((x) => x.classList.toggle('active', !on && Number(x.dataset.cam) === state.camIdx));
      };
      dock.querySelectorAll('[data-cam]').forEach((b) => {
        b.onclick = () => {
          state.screenFullscreen = false;
          startCamAnim(state.theme, Number(b.dataset.cam));
          syncScrFullUi();
        };
      });
      dock.querySelector('#vs-cam-full').onclick = () => {
        state.screenFullscreen = true;
        syncScrFullUi();
      };
      dock.querySelector('#vs-scr-full-dock').onclick = () => { state.screenFullscreen = !state.screenFullscreen; syncScrFullUi(); };
      window.__cdSyncScrFullUi = syncScrFullUi;
      dock.querySelector('#vs-pvw').onclick = () => getHostWin()?.__castdeck?.castAr?.previewVirtual?.();
      dock.querySelector('#vs-pgm').onclick = () => getHostWin()?.__castdeck?.castAr?.cutToVirtual?.({ auto: false });
      dock.querySelector('#vs-zoom').oninput = (e) => { state.zoomPct = Number(e.target.value); dock.querySelector('#vs-zoom-o').textContent = e.target.value + '%'; };
    }

    const inputs = getCastDeckInputs();
    const optsHtml = inputs.map((o) => `<option value="${String(o.id).replace(/"/g, '&quot;')}">${String(o.label)}</option>`).join('') || '<option value="pgm">Programa (PGM)</option>';

    const div = document.createElement('div');
    div.id = 'cd-vset-panel';
    div.hidden = true;
    div.innerHTML = `
      <div class="vs-head">
        <h3>Cenário Virtual 3D</h3>
        <button type="button" id="vs-exit" style="height:30px;padding:0 10px;font-size:.76rem">← AR Esportes</button>
      </div>
      <div class="vs-steps">
        <button data-step="1" class="active">1 · Cenário</button>
        <button data-step="2">2 · Câmera</button>
        <button data-step="3">3 · Telão</button>
      </div>

      <!-- PASSO 1: ESCOLHER OU CRIAR CENÁRIO -->
      <div class="vs-pane" data-pane="1">
        <p class="vs-hint" style="margin-bottom:-4px">Com bancada:</p>
        <div class="vs-thumbs">
          <button type="button" class="vs-thumb active" data-theme="4"><img src="/ar-studio/virtual/sport-set.png" alt="Arena VIP"><span>Arena VIP</span></button>
          <button type="button" class="vs-thumb" data-theme="5"><img src="/ar-studio/virtual/central-set.png" alt="São Paulo"><span>São Paulo</span></button>
          <button type="button" class="vs-thumb" data-theme="6"><img src="/ar-studio/virtual/rio-set.png" alt="Rio de Janeiro"><span>Rio de Janeiro</span></button>
          <button type="button" class="vs-thumb" data-theme="7"><img src="/ar-studio/virtual/loft-set.png" alt="Loft"><span>Loft</span></button>
        </div>
        <p class="vs-hint" style="margin-top:2px;margin-bottom:-4px">Sem bancada / sem sofá (fundo aberto):</p>
        <div class="vs-thumbs">
          <button type="button" class="vs-thumb" data-theme="8"><img src="/ar-studio/virtual/podcast-set.jpg" alt="Podcast"><span>Podcast</span></button>
          <button type="button" class="vs-thumb" data-theme="9"><img src="/ar-studio/virtual/sofa-set.jpg" alt="Talk Show"><span>Talk Show</span></button>
          <button type="button" class="vs-thumb" data-theme="10"><img src="/ar-studio/virtual/minimal-set.jpg" alt="Clean"><span>Estúdio Clean</span></button>
          <button type="button" class="vs-thumb" data-theme="11"><img src="/ar-studio/virtual/lounge-set.jpg" alt="Lounge"><span>Lounge Esportes</span></button>
        </div>
        <div class="vs-row">
          <label class="btn primary" style="flex:1">Enviar meu cenário (img/vídeo)<input type="file" id="vs-bg-file" accept="image/*,video/*" hidden></label>
          <button type="button" id="vs-bg-clear" hidden>Padrão</button>
        </div>
        <div class="vs-row">
          <label class="btn" style="flex:1;border-color:#00d1ff;color:#b8f3ff">Imagem/vídeo da janela<input type="file" id="vs-win-file" accept="image/*,video/*" hidden></label>
          <button type="button" id="vs-win-clear" hidden>Limpar</button>
        </div>
        <div class="vs-row">
          <button type="button" id="vs-dl-tpl" style="flex:1">Baixar modelo PNG</button>
          <button type="button" id="vs-dl-json">Guia JSON</button>
        </div>
        <p class="vs-hint">Em cenários PNG com janela transparente, a imagem/vídeo da janela aparece ao fundo. Use o modelo PNG (1672×941) para criar o seu.</p>
      </div>

      <!-- PASSO 2: APRESENTADOR + RECORTE IA LONGPIPE -->
      <div class="vs-pane" data-pane="2" hidden>
        <p class="vs-hint" style="margin-bottom:-2px">De onde vem o apresentador:</p>
        <div class="vs-seg3" id="vs-hsrc">
          <button data-hsrc="sample" class="active">Exemplo</button>
          <button data-hsrc="webcam">Webcam</button>
          <button data-hsrc="castdeck">CastDeck</button>
        </div>
        <div class="vs-row" id="vs-host-id-row" hidden><select id="vs-host-id">${optsHtml}</select></div>

        <p class="vs-hint" style="margin-bottom:-2px">Remoção de fundo:</p>
        <div class="vs-seg3" id="vs-cutout">
          <button data-cut="longpipe" class="active">IA Longpipe</button>
          <button data-cut="chroma">Chroma Verde</button>
          <button data-cut="none">Sem recorte</button>
        </div>
        <div class="vs-status" id="vs-cut-status" data-state="idle">Escolha Webcam ou CastDeck para ativar a remoção de fundo IA.</div>
        <label class="vs-sl" id="vs-tol-row" hidden><span>Corte verde</span><input type="range" id="vs-tol" min="15" max="110" value="52"><output id="vs-tol-o">52</output></label>

        <div class="vs-checks">
          <label><input type="checkbox" id="vs-show-host" checked>Mostrar</label>
          <label><input type="checkbox" id="vs-mirror">Espelhar</label>
          <button type="button" id="vs-center" class="quiet" style="height:26px;font-size:.75rem;margin-left:auto">Centralizar</button>
        </div>
        <label class="vs-sl"><span>Tamanho</span><input type="range" id="vs-hs" min="60" max="140" value="100"><output id="vs-hs-o">100%</output></label>
        <label class="vs-sl"><span>Pos. X</span><input type="range" id="vs-hx" min="-80" max="80" value="0"><output id="vs-hx-o">0</output></label>
        <label class="vs-sl"><span>Pos. Y</span><input type="range" id="vs-hy" min="-60" max="60" value="0"><output id="vs-hy-o">0</output></label>
      </div>

      <!-- PASSO 3: TELÃO E MARCA NA BANCADA -->
      <div class="vs-pane" data-pane="3" hidden>
        <p class="vs-hint" style="margin-bottom:-2px">Conteúdo do telão:</p>
        <div class="vs-seg3" id="vs-ssrc">
          <button data-ssrc="slate" class="active">Arte</button>
          <button data-ssrc="upload">Img/Vídeo</button>
          <button data-ssrc="castdeck">CastDeck</button>
        </div>
        <div id="vs-scr-up-row" hidden style="display:grid;gap:7px">
          <div class="vs-row">
            <label class="btn primary" style="flex:1">+ Adicionar imgs/vídeos<input type="file" id="vs-scr-file" accept="image/*,video/*" multiple hidden></label>
            <button type="button" id="vs-scr-clear" hidden>Limpar</button>
          </div>
          <div class="vs-pl-box">
            <div class="vs-pl-bar">
              <button type="button" id="vs-pl-prev" title="Anterior">⏮</button>
              <button type="button" id="vs-pl-next" title="Próximo">⏭</button>
              <span id="vs-pl-count" style="font-family:Consolas,monospace;color:#fff">0/0</span>
              <label style="display:inline-flex;align-items:center;gap:3px;margin-left:auto" title="Segundos por imagem">Img(s)<input type="number" id="vs-pl-sec" min="2" max="120" value="8"></label>
              <label style="display:inline-flex;align-items:center;gap:3px;cursor:pointer"><input type="checkbox" id="vs-pl-auto" checked>Auto</label>
              <label style="display:inline-flex;align-items:center;gap:3px;cursor:pointer"><input type="checkbox" id="vs-pl-loop" checked>Loop</label>
            </div>
            <div class="vs-pl-list" id="vs-pl-list">
              <div class="vs-pl-empty">Nenhum arquivo na playlist.</div>
            </div>
          </div>
        </div>
        <div class="vs-row" id="vs-scr-id-row" hidden><select id="vs-scr-id">${optsHtml}</select></div>
        <div class="vs-row"><input type="text" id="vs-line" maxlength="24" placeholder="Texto de cima (ex: ESPORTES)"></div>
        <div class="vs-row"><input type="text" id="vs-title" maxlength="22" placeholder="Título do telão"><input type="text" id="vs-sub" maxlength="22" placeholder="Subtítulo"></div>

        <div class="vs-row">
          <button type="button" id="vs-scr-full" style="flex:1;border-color:#00d1ff;color:#b8f3ff;font-weight:700">Telão em tela cheia</button>
        </div>

        <div id="vs-audio-box" style="padding:9px 10px;border:1px solid #2b3145;border-radius:9px;background:#0b0d14;display:grid;gap:7px">
          <div style="display:flex;align-items:center;justify-content:space-between;font-size:.76rem;color:#c7cbd6">
            <b>Áudio do vídeo do telão</b>
            <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer"><input type="checkbox" id="vs-vid-loop" checked>Loop</label>
          </div>
          <div class="vs-row">
            <button type="button" id="vs-vid-play">⏸ Pausar</button>
            <button type="button" id="vs-vid-mute">🔇 Mutado</button>
            <span id="vs-vid-vol-o" style="font-family:Consolas,monospace;font-size:.76rem;margin-left:auto">80%</span>
          </div>
          <input type="range" id="vs-vid-vol" min="0" max="100" value="80" style="width:100%;accent-color:#7c5cff">
        </div>

        <p class="vs-hint" style="margin-top:4px;margin-bottom:-2px">Bancada:</p>
        <div class="vs-row">
          <input type="text" id="vs-brand" value="CAST" maxlength="16" placeholder="Nome na bancada">
          <label class="btn">Logo<input type="file" id="vs-brand-file" accept="image/png,image/webp,image/jpeg" hidden></label>
          <button type="button" id="vs-brand-clear" hidden>✕</button>
        </div>
        <div class="vs-checks">
          <label><input type="checkbox" id="vs-desk" checked>Bancada na frente</label>
          <label><input type="checkbox" id="vs-ar-top">Grafismos AR por cima</label>
        </div>
      </div>
    `;
    aside.appendChild(div);
    panelEl = div;

    // Navegação dos 3 passos
    div.querySelectorAll('[data-step]').forEach((b) => { b.onclick = () => showStep(Number(b.dataset.step)); });
    div.querySelector('#vs-exit').onclick = () => toggle(false);

    // Passo 1
    div.querySelectorAll('[data-theme]').forEach((b) => {
      b.onclick = () => {
        if (customBgMedia) { releaseMedia(customBgMedia, customBgUrl); customBgMedia = null; customBgUrl = ''; div.querySelector('#vs-bg-clear').hidden = true; }
        startCamAnim(Number(b.dataset.theme), state.camIdx);
        div.querySelectorAll('[data-theme]').forEach((x) => x.classList.toggle('active', x === b));
      };
    });
    div.querySelector('#vs-bg-file').onchange = async (e) => {
      const f = e.target.files?.[0]; if (!f) return; e.target.value = '';
      try {
        const res = await loadLocalMedia(f);
        releaseMedia(customBgMedia, customBgUrl);
        customBgMedia = res.el; customBgUrl = res.url;
        div.querySelector('#vs-bg-clear').hidden = false;
        window.toast?.('Seu cenário foi carregado!');
      } catch { window.toast?.('Formato inválido.'); }
    };
    div.querySelector('#vs-bg-clear').onclick = () => { releaseMedia(customBgMedia, customBgUrl); customBgMedia = null; customBgUrl = ''; div.querySelector('#vs-bg-clear').hidden = true; };
    div.querySelector('#vs-win-file').onchange = async (e) => {
      const f = e.target.files?.[0]; if (!f) return; e.target.value = '';
      try {
        const res = await loadLocalMedia(f);
        releaseMedia(windowBgMedia, windowBgUrl);
        windowBgMedia = res.el; windowBgUrl = res.url;
        div.querySelector('#vs-win-clear').hidden = false;
        window.toast?.('Imagem/vídeo da janela carregado!');
      } catch { window.toast?.('Formato inválido.'); }
    };
    div.querySelector('#vs-win-clear').onclick = () => { releaseMedia(windowBgMedia, windowBgUrl); windowBgMedia = null; windowBgUrl = ''; div.querySelector('#vs-win-clear').hidden = true; };
    div.querySelector('#vs-dl-tpl').onclick = downloadStudioTemplate;
    div.querySelector('#vs-dl-json').onclick = downloadStudioJson;

    // Passo 2
    div.querySelectorAll('[data-hsrc]').forEach((b) => {
      b.onclick = async () => {
        const src = b.dataset.hsrc;
        state.hostSource = src;
        div.querySelectorAll('[data-hsrc]').forEach((x) => x.classList.toggle('active', x === b));
        div.querySelector('#vs-host-id-row').hidden = src !== 'castdeck';
        stopLongpipe();
        if (src === 'sample') {
          stopWebcam();
          setLpStatus('idle', 'Usando apresentador de exemplo (recorte pronto).');
        } else if (src === 'webcam') {
          setLpStatus('loading', 'Abrindo webcam…');
          const v = await startWebcam();
          if (v && state.cutout === 'longpipe') ensureLongpipe('webcam', v);
        } else if (src === 'castdeck') {
          stopWebcam();
          if (!state.hostId) state.hostId = div.querySelector('#vs-host-id').value;
          const el = getCastDeckDrawable(state.hostId);
          if (state.cutout === 'longpipe') ensureLongpipe('castdeck:' + state.hostId, el);
          else setLpStatus('idle', 'Fonte selecionada — escolha IA Longpipe ou Chroma.');
        }
      };
    });
    div.querySelector('#vs-host-id').onchange = (e) => {
      state.hostId = e.target.value;
      stopLongpipe();
      const el = getCastDeckDrawable(state.hostId);
      if (state.cutout === 'longpipe') ensureLongpipe('castdeck:' + state.hostId, el);
    };
    div.querySelectorAll('[data-cut]').forEach((b) => {
      b.onclick = () => {
        state.cutout = b.dataset.cut;
        div.querySelectorAll('[data-cut]').forEach((x) => x.classList.toggle('active', x === b));
        div.querySelector('#vs-tol-row').hidden = state.cutout !== 'chroma';
        stopLongpipe();
        if (state.cutout === 'chroma') setLpStatus('ok', 'Chroma Verde ativo — ajuste "Corte verde" abaixo.');
        else if (state.cutout === 'none') setLpStatus('idle', 'Sem remoção de fundo.');
        else if (state.hostSource !== 'sample') setLpStatus('loading', 'Ativando IA Longpipe…');
      };
    });
    div.querySelector('#vs-tol').oninput = (e) => { state.chromaTol = Number(e.target.value); div.querySelector('#vs-tol-o').textContent = e.target.value; };
    div.querySelector('#vs-show-host').onchange = (e) => { state.showHost = e.target.checked; };
    div.querySelector('#vs-mirror').onchange = (e) => { state.hostMirror = e.target.checked; };
    div.querySelector('#vs-center').onclick = () => {
      state.hostX = 0; state.hostY = 0; state.hostScale = 100;
      div.querySelector('#vs-hx').value = '0'; div.querySelector('#vs-hx-o').textContent = '0';
      div.querySelector('#vs-hy').value = '0'; div.querySelector('#vs-hy-o').textContent = '0';
      div.querySelector('#vs-hs').value = '100'; div.querySelector('#vs-hs-o').textContent = '100%';
    };
    div.querySelector('#vs-hs').oninput = (e) => { state.hostScale = Number(e.target.value); div.querySelector('#vs-hs-o').textContent = e.target.value + '%'; };
    div.querySelector('#vs-hx').oninput = (e) => { state.hostX = Number(e.target.value); div.querySelector('#vs-hx-o').textContent = e.target.value; };
    div.querySelector('#vs-hy').oninput = (e) => { state.hostY = Number(e.target.value); div.querySelector('#vs-hy-o').textContent = e.target.value; };

    // Passo 3
    div.querySelectorAll('[data-ssrc]').forEach((b) => {
      b.onclick = () => {
        state.screenSource = b.dataset.ssrc;
        div.querySelectorAll('[data-ssrc]').forEach((x) => x.classList.toggle('active', x === b));
        div.querySelector('#vs-scr-up-row').hidden = state.screenSource !== 'upload';
        div.querySelector('#vs-scr-id-row').hidden = state.screenSource !== 'castdeck';
        if (state.screenSource === 'castdeck' && !state.screenId) state.screenId = div.querySelector('#vs-scr-id').value;
      };
    });
    div.querySelector('#vs-scr-file').onchange = async (e) => {
      const files = e.target.files;
      if (!files?.length) return;
      await addPlaylistFiles(files);
      e.target.value = '';
    };
    div.querySelector('#vs-scr-clear').onclick = clearPlaylist;
    div.querySelector('#vs-pl-prev').onclick = () => advancePlaylist(-1);
    div.querySelector('#vs-pl-next').onclick = () => advancePlaylist(1);
    div.querySelector('#vs-pl-sec').onchange = (e) => {
      state.playlistImgSec = Math.max(2, Math.min(120, Number(e.target.value) || 8));
      e.target.value = String(state.playlistImgSec);
      schedulePlaylistImage();
    };
    div.querySelector('#vs-pl-auto').onchange = (e) => {
      state.playlistAuto = e.target.checked;
      syncVideoLoop();
      if (state.playlistAuto) schedulePlaylistImage();
      else clearPlaylistTimer();
    };
    div.querySelector('#vs-pl-loop').onchange = (e) => { state.playlistLoop = e.target.checked; };
    div.querySelector('#vs-scr-id').onchange = (e) => { state.screenId = e.target.value; };
    div.querySelector('#vs-scr-full').onclick = () => {
      state.screenFullscreen = !state.screenFullscreen;
      window.__cdSyncScrFullUi?.();
    };
    div.querySelector('#vs-vid-loop').onchange = (e) => {
      state.screenLoop = e.target.checked;
      syncVideoLoop();
    };
    div.querySelector('#vs-vid-play').onclick = (e) => {
      if (!(screenMedia instanceof HTMLVideoElement)) return;
      if (screenMedia.paused) { screenMedia.play().catch(() => {}); e.target.textContent = '⏸ Pausar'; }
      else { screenMedia.pause(); e.target.textContent = '▶ Reproduzir'; }
    };
    div.querySelector('#vs-vid-mute').onclick = (e) => {
      state.screenMuted = !state.screenMuted;
      if (screenMedia instanceof HTMLVideoElement) screenMedia.muted = state.screenMuted;
      e.target.textContent = state.screenMuted ? '🔇 Mutado' : '🔊 Áudio ON';
      e.target.style.borderColor = state.screenMuted ? '' : '#17be80';
    };
    div.querySelector('#vs-vid-vol').oninput = (e) => {
      state.screenVol = Number(e.target.value);
      div.querySelector('#vs-vid-vol-o').textContent = state.screenVol + '%';
      if (screenMedia instanceof HTMLVideoElement) screenMedia.volume = Math.max(0, Math.min(1, state.screenVol / 100));
    };
    div.querySelector('#vs-line').oninput = (e) => { state.line = e.target.value; };
    div.querySelector('#vs-title').oninput = (e) => { state.title = e.target.value; };
    div.querySelector('#vs-sub').oninput = (e) => { state.subtitle = e.target.value; };
    div.querySelector('#vs-brand').oninput = (e) => { state.brand = e.target.value || 'CAST'; };
    div.querySelector('#vs-brand-file').onchange = async (e) => {
      const f = e.target.files?.[0]; if (!f) return; e.target.value = '';
      try { const res = await loadLocalMedia(f); releaseMedia(brandImg, brandUrl); brandImg = res.el; brandUrl = res.url; div.querySelector('#vs-brand-clear').hidden = false; } catch { window.toast?.('Logo inválida.'); }
    };
    div.querySelector('#vs-brand-clear').onclick = () => { releaseMedia(brandImg, brandUrl); brandImg = null; brandUrl = ''; div.querySelector('#vs-brand-clear').hidden = true; };
    div.querySelector('#vs-desk').onchange = (e) => { state.deskOn = e.target.checked; };
    div.querySelector('#vs-ar-top').onchange = (e) => { state.drawArOnTop = e.target.checked; };
    return div;
  }

  async function toggle(force) {
    const next = force === undefined ? !active : !!force;
    if (next) {
      await ensureLoaded();
      active = true;
      document.body.classList.add('cd-virtual-mode');
      const p = buildPanel();
      if (p) p.hidden = false;
      const btn = document.getElementById('cd-btn-vset');
      if (btn) { btn.classList.add('on'); btn.textContent = 'AR Esportes'; }
      const sc = document.getElementById('scope');
      if (sc) sc.style.opacity = '0';
      const hnt = document.getElementById('hint');
      if (hnt) { hnt.hidden = true; hnt.textContent = ''; }
      const lbl = document.getElementById('sourceLabel');
      if (lbl) lbl.textContent = 'Cenário Virtual 3D';
      if (!vsCanvas) { vsCanvas = document.createElement('canvas'); vsCanvas.width = 1280; vsCanvas.height = 720; vsCtx = vsCanvas.getContext('2d', { alpha: false }); }
      getHostWin()?.__castdeck?.castAr?.setVirtualSource?.(true, vsCanvas);
      if (!rafId) rafId = requestAnimationFrame(renderFrame);
    } else {
      active = false;
      document.body.classList.remove('cd-virtual-mode');
      if (panelEl) panelEl.hidden = true;
      getHostWin()?.__castdeck?.castAr?.setVirtualSource?.(false);
      stopLongpipe();
      stopWebcam();
      const btn = document.getElementById('cd-btn-vset');
      if (btn) { btn.classList.remove('on'); btn.textContent = 'Cenário'; }
      const sc = document.getElementById('scope');
      if (sc) sc.style.opacity = '';
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      window.__castArStartSports?.();
      window.__castArResumeSports?.();
    }
    return active;
  }

  window.CastArVirtualSet = {
    toggle,
    showStep,
    isActive: () => active,
    downloadTemplate: downloadStudioTemplate,
    setTheme: (t) => startCamAnim(Number(t) || 4, state.camIdx),
    setCam: (i) => startCamAnim(state.theme, Math.max(0, Math.min(3, Number(i) || 0))),
    toggleScreenFullscreen: (on) => { state.screenFullscreen = on === undefined ? !state.screenFullscreen : !!on; return state.screenFullscreen; },
    addPlaylistFiles,
    nextScreen: () => advancePlaylist(1),
    prevScreen: () => advancePlaylist(-1),
    renderBackgroundTick: (now) => { if (active) renderOnce(now || performance.now()); },
    getState: () => ({ active, step: activeStep, theme: state.theme, camIdx: state.camIdx, hostSource: state.hostSource, cutout: state.cutout, screenFullscreen: state.screenFullscreen, screenMuted: state.screenMuted, screenVol: state.screenVol, playlistCount: screenPlaylist.length, playlistIdx, hasWindowBg: !!windowBgMedia, lpStatus, lpBackend }),
  };
})();
