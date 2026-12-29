// SPDX-License-Identifier: AGPL-3.0-or-later
// Roda de Logos (Patrocínio simples): carrossel visual de logos nos 4 cantos ou faixa inferior,
// renderizado diretamente em 1280×720 (out + alpha). Zero burocracia de cotas/PDF/CSV.
'use strict';

(function () {
  const KEY = 'castdeck.ar.sponsorWheel.v1';
  const POS_LABELS = {
    tl: 'Sup. Esq.',
    tr: 'Sup. Dir.',
    bl: 'Inf. Esq.',
    br: 'Inf. Dir.',
    bar: 'Faixa inf.',
  };
  const STYLE_LABELS = {
    dark: 'Escuro',
    light: 'Claro',
    clear: 'Transparente',
    accent: 'Cor do evento',
  };

  let state = load();
  let running = false;
  let manualIdx = -1; // > -1 quando usuário exibiu 1 logo manualmente
  let phase = 'idle'; // idle | show | gap
  let curIdx = 0;
  let phaseStart = 0;
  let dlgEl = null;
  let prevRaf = 0;
  const imgCache = new Map(); // dataUrl -> HTMLImageElement

  function defaults() {
    return {
      position: 'tr',
      style: 'dark',
      durationSec: 8,
      gapSec: 2,
      order: 'seq', // seq | rand
      size: 100, // 70..150%
      items: [], // [{ id, name, caption, image, enabled }]
    };
  }

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!raw || typeof raw !== 'object') return defaults();
      return {
        ...defaults(),
        ...raw,
        position: POS_LABELS[raw.position] ? raw.position : 'tr',
        style: STYLE_LABELS[raw.style] ? raw.style : 'dark',
        durationSec: Math.max(2, Math.min(120, Number(raw.durationSec) || 8)),
        gapSec: Math.max(0, Math.min(60, Number(raw.gapSec) || 0)),
        order: raw.order === 'rand' ? 'rand' : 'seq',
        size: Math.max(60, Math.min(160, Number(raw.size) || 100)),
        items: Array.isArray(raw.items) ? raw.items.filter((x) => x && (x.name || x.image)) : [],
      };
    } catch { return defaults(); }
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
    syncHeaderDot();
  }

  function ensureImg(dataUrl) {
    if (!dataUrl) return null;
    let im = imgCache.get(dataUrl);
    if (!im) {
      im = new Image();
      im.src = dataUrl;
      imgCache.set(dataUrl, im);
    }
    return im.complete && im.naturalWidth > 0 ? im : null;
  }

  function resizeLogoFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\/(png|webp|jpeg)$/i.test(file.type)) return reject(new Error('Use PNG, WebP ou JPG.'));
      if (file.size > 16e6) return reject(new Error('Imagem acima de 16 MB.'));
      const url = URL.createObjectURL(file);
      const im = new Image();
      im.onload = () => {
        try {
          const max = 512;
          const sc = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(im.naturalWidth * sc));
          c.height = Math.max(1, Math.round(im.naturalHeight * sc));
          c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/png'));
        } catch (e) { reject(e); } finally { URL.revokeObjectURL(url); }
      };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível ler a imagem.')); };
      im.src = url;
    });
  }

  function enabledItems() {
    return state.items.filter((x) => x.enabled !== false);
  }

  function syncHeaderDot() {
    const b = document.getElementById('cd-nav-sponsors');
    if (b) b.classList.toggle('has-live', running || manualIdx >= 0);
    try { window.dispatchEvent(new CustomEvent('cd-ar-overlay-change')); } catch {}
  }

  function start(now = performance.now()) {
    const en = enabledItems();
    if (!en.length) { window.toast?.('Adicione ao menos uma logo ativa.'); return false; }
    manualIdx = -1;
    running = true;
    curIdx = 0;
    phase = 'show';
    phaseStart = now;
    syncHeaderDot();
    refreshUI();
    return true;
  }

  function stop() {
    running = false;
    manualIdx = -1;
    phase = 'idle';
    syncHeaderDot();
    refreshUI();
  }

  function showOnly(idx, now = performance.now()) {
    if (idx < 0 || idx >= state.items.length) return;
    running = false;
    manualIdx = idx;
    phase = 'show';
    phaseStart = now;
    syncHeaderDot();
    refreshUI();
  }

  function activeEntry(now = performance.now()) {
    if (manualIdx >= 0 && state.items[manualIdx]) {
      const elapsed = (now - phaseStart) / 1000;
      const alpha = Math.min(1, elapsed / 0.35);
      return { item: state.items[manualIdx], alpha, progress: 1 };
    }
    if (!running) return null;
    const en = enabledItems();
    if (!en.length) { stop(); return null; }
    if (curIdx >= en.length) curIdx = 0;
    const elapsed = Math.max(0, (now - phaseStart) / 1000);
    const dur = state.durationSec;
    const gap = state.gapSec;

    if (phase === 'show') {
      if (elapsed >= dur) {
        if (gap > 0) {
          phase = 'gap';
          phaseStart = now;
          return null;
        }
        curIdx = pickNext(en.length);
        phaseStart = now;
        return { item: en[curIdx], alpha: 0, progress: 0 };
      }
      const fadeIn = Math.min(1, elapsed / 0.4);
      const fadeOut = Math.min(1, (dur - elapsed) / 0.4);
      return { item: en[curIdx], alpha: Math.min(fadeIn, fadeOut), progress: elapsed / dur };
    }
    if (phase === 'gap') {
      if (elapsed >= gap) {
        curIdx = pickNext(en.length);
        phase = 'show';
        phaseStart = now;
      }
      return null;
    }
    return null;
  }

  function pickNext(len) {
    if (len <= 1) return 0;
    if (state.order === 'rand') {
      let n = Math.floor(Math.random() * len);
      if (n === curIdx) n = (n + 1) % len;
      return n;
    }
    return (curIdx + 1) % len;
  }

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
  }

  function drawItem(ctx, item, alpha = 1, { preview = false } = {}) {
    if (!item || alpha <= 0.01) return;
    const W = 1280, H = 720;
    const sc = state.size / 100;
    const accent = (typeof project !== 'undefined' && project?.color) || '#7c5cff';
    const isDark = state.style === 'dark';
    const isLight = state.style === 'light';
    const isAccent = state.style === 'accent';
    const isClear = state.style === 'clear';
    const bg = isLight ? 'rgba(248,250,252,.95)' : isAccent ? accent : isDark ? 'rgba(13,17,29,.88)' : 'transparent';
    const fg = isLight ? '#0f172a' : '#f8fafc';
    const subFg = isLight ? '#475569' : isAccent ? 'rgba(255,255,255,.86)' : '#9eeeff';
    const im = ensureImg(item.image);

    ctx.save();
    ctx.globalAlpha *= Math.max(0, Math.min(1, alpha));
    const slide = (1 - Math.max(0, Math.min(1, alpha))) * 14;

    if (state.position === 'bar') {
      const bw = Math.min(640, (im ? 380 : 320) * sc + (item.caption ? 140 : 0));
      const bh = 68 * sc;
      const bx = (W - bw) / 2;
      const by = H - bh - 34 + slide;
      if (!isClear) {
        ctx.fillStyle = bg;
        ctx.shadowColor = 'rgba(0,0,0,.45)';
        ctx.shadowBlur = 18;
        rr(ctx, bx, by, bw, bh, 12);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = isLight ? 'rgba(15,23,42,.12)' : 'rgba(255,255,255,.16)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        // barra de destaque lateral
        ctx.fillStyle = isAccent ? '#ffffff' : '#00d1ff';
        rr(ctx, bx + 10, by + 13 * sc, 4, bh - 26 * sc, 2);
        ctx.fill();
      }
      let tx = bx + 26;
      if (im) {
        const mh = bh - 18 * sc;
        const mw = Math.min(150 * sc, (im.naturalWidth / Math.max(1, im.naturalHeight)) * mh);
        ctx.drawImage(im, tx, by + (bh - mh) / 2, mw, mh);
        tx += mw + 16;
      }
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      if (item.caption) {
        ctx.fillStyle = subFg;
        ctx.font = `700 ${Math.round(12 * sc)}px Inter,system-ui,sans-serif`;
        ctx.fillText(String(item.caption).toUpperCase(), tx, by + bh * 0.34, bx + bw - tx - 16);
      }
      ctx.fillStyle = fg;
      ctx.font = `800 ${Math.round((item.caption ? 22 : 24) * sc)}px Inter,system-ui,sans-serif`;
      ctx.fillText(String(item.name || ''), tx, by + bh * (item.caption ? 0.66 : 0.52), bx + bw - tx - 16);
    } else {
      const cw = Math.round(196 * sc);
      const ch = Math.round((item.caption ? 94 : 76) * sc);
      const padX = 42, padY = 34;
      const x = state.position.includes('l') ? padX : W - cw - padX;
      const y = (state.position.includes('t') ? padY : H - ch - padY) + (state.position.includes('t') ? -slide : slide);
      if (!isClear) {
        ctx.fillStyle = bg;
        ctx.shadowColor = 'rgba(0,0,0,.42)';
        ctx.shadowBlur = 16;
        rr(ctx, x, y, cw, ch, 11);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = isLight ? 'rgba(15,23,42,.12)' : 'rgba(255,255,255,.16)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      const capH = item.caption ? 22 * sc : 0;
      if (item.caption) {
        ctx.fillStyle = subFg;
        ctx.font = `800 ${Math.round(10.5 * sc)}px Inter,system-ui,sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(String(item.caption).toUpperCase(), x + cw / 2, y + 8 * sc, cw - 20);
      }
      const areaY = y + capH + 8 * sc;
      const areaH = ch - capH - 16 * sc;
      const areaW = cw - 24 * sc;
      if (im) {
        const ir = im.naturalWidth / Math.max(1, im.naturalHeight);
        let dw = areaW, dh = dw / ir;
        if (dh > areaH) { dh = areaH; dw = dh * ir; }
        ctx.drawImage(im, x + (cw - dw) / 2, areaY + (areaH - dh) / 2, dw, dh);
      } else {
        ctx.fillStyle = fg;
        ctx.font = `800 ${Math.round(20 * sc)}px Inter,system-ui,sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(item.name || ''), x + cw / 2, areaY + areaH / 2, areaW);
      }
    }
    ctx.restore();
    if (preview) return;
  }

  function draw(ctx, now = performance.now()) {
    const e = activeEntry(now);
    if (e) drawItem(ctx, e.item, e.alpha);
    return !!e;
  }

  function ensureDialog() {
    if (dlgEl) return dlgEl;
    const d = document.createElement('dialog');
    d.id = 'cd-wheel-dlg';
    d.innerHTML = `
      <div class="cw-head">
        <h3 class="cw-title">Roda de Logos</h3>
        <span class="cw-status" id="cw-status">Parada</span>
        <div class="cw-head-acts">
          <button type="button" class="cw-btn primary" id="cw-toggle">▶ Iniciar roda</button>
          <button type="button" class="cw-btn danger" id="cw-stop" hidden>■ Parar</button>
          <button type="button" class="cw-btn sm" id="cw-close" aria-label="Fechar">✕</button>
        </div>
      </div>
      <div class="cw-body">
        <div class="cw-top-grid">
          <div class="cw-card">
            <h4>Aparência e ritmo</h4>
            <div class="cw-fld">
              <span>Posição na tela</span>
              <div class="cw-pos-pills" id="cw-pos">
                ${Object.entries(POS_LABELS).map(([k, l]) => `<button type="button" data-pos="${k}">${l}</button>`).join('')}
              </div>
            </div>
            <div class="cw-grid3">
              <label class="cw-fld"><span>Fundo</span><select id="cw-style">${Object.entries(STYLE_LABELS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
              <label class="cw-fld"><span>Duração (s)</span><input type="number" id="cw-dur" min="2" max="120"></label>
              <label class="cw-fld"><span>Pausa (s)</span><input type="number" id="cw-gap" min="0" max="60"></label>
            </div>
            <div class="cw-grid2">
              <label class="cw-fld"><span>Ordem</span><select id="cw-order"><option value="seq">Sequência</option><option value="rand">Aleatória</option></select></label>
              <label class="cw-fld"><span>Tamanho (<b id="cw-size-o">100%</b>)</span><input type="range" id="cw-size" min="60" max="160" style="padding:0;height:26px;accent-color:#00d1ff"></label>
            </div>
          </div>
          <div class="cw-card">
            <h4>Prévia ao vivo</h4>
            <div class="cw-preview-box"><canvas id="cw-preview" width="640" height="360"></canvas></div>
            <div class="cw-prog"><i id="cw-prog-bar"></i></div>
          </div>
        </div>

        <div class="cw-card">
          <h4>Adicionar patrocinador</h4>
          <div class="cw-add-row">
            <input type="text" id="cw-add-name" placeholder="Nome da marca (ex: Cast Telecom)" maxlength="40">
            <input type="text" id="cw-add-cap" placeholder="Legenda opcional (ex: Apoio)" maxlength="24">
            <label class="cw-btn cyan">+ Logo (PNG/JPG)<input type="file" id="cw-add-file" accept="image/png,image/webp,image/jpeg" multiple hidden></label>
            <button type="button" class="cw-btn" id="cw-add-txt">+ Só texto</button>
          </div>
          <div class="cw-list" id="cw-list"></div>
        </div>
      </div>
    `;
    document.body.appendChild(d);
    dlgEl = d;

    d.querySelector('#cw-close').onclick = () => d.close();
    d.onclick = (e) => { if (e.target === d) d.close(); };
    d.querySelector('#cw-toggle').onclick = () => { if (running) stop(); else start(); };
    d.querySelector('#cw-stop').onclick = () => stop();
    d.querySelectorAll('#cw-pos button').forEach((b) => {
      b.onclick = () => { state.position = b.dataset.pos; save(); refreshUI(); };
    });
    d.querySelector('#cw-style').onchange = (e) => { state.style = e.target.value; save(); refreshUI(); };
    d.querySelector('#cw-dur').onchange = (e) => { state.durationSec = Math.max(2, Math.min(120, Number(e.target.value) || 8)); e.target.value = state.durationSec; save(); };
    d.querySelector('#cw-gap').onchange = (e) => { state.gapSec = Math.max(0, Math.min(60, Number(e.target.value) || 0)); e.target.value = state.gapSec; save(); };
    d.querySelector('#cw-order').onchange = (e) => { state.order = e.target.value; save(); };
    d.querySelector('#cw-size').oninput = (e) => { state.size = Number(e.target.value); d.querySelector('#cw-size-o').textContent = state.size + '%'; save(); };

    d.querySelector('#cw-add-txt').onclick = () => {
      const name = d.querySelector('#cw-add-name').value.trim();
      const caption = d.querySelector('#cw-add-cap').value.trim();
      if (!name) { window.toast?.('Digite o nome da marca.'); return; }
      state.items.push({ id: 'sp-' + Date.now().toString(36), name, caption, image: '', enabled: true });
      d.querySelector('#cw-add-name').value = '';
      d.querySelector('#cw-add-cap').value = '';
      save();
      refreshUI();
    };
    d.querySelector('#cw-add-file').onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      const defCap = d.querySelector('#cw-add-cap').value.trim();
      const defName = d.querySelector('#cw-add-name').value.trim();
      for (const f of files) {
        try {
          const dataUrl = await resizeLogoFile(f);
          const nm = (files.length === 1 && defName) ? defName : f.name.replace(/\.[^.]+$/, '').slice(0, 40);
          state.items.push({ id: 'sp-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: nm, caption: defCap, image: dataUrl, enabled: true });
        } catch (err) { window.toast?.(err.message); }
      }
      d.querySelector('#cw-add-name').value = '';
      save();
      refreshUI();
    };
    return d;
  }

  function refreshUI() {
    if (!dlgEl) return;
    dlgEl.querySelectorAll('#cw-pos button').forEach((b) => b.classList.toggle('on', b.dataset.pos === state.position));
    dlgEl.querySelector('#cw-style').value = state.style;
    dlgEl.querySelector('#cw-dur').value = state.durationSec;
    dlgEl.querySelector('#cw-gap').value = state.gapSec;
    dlgEl.querySelector('#cw-order').value = state.order;
    dlgEl.querySelector('#cw-size').value = state.size;
    dlgEl.querySelector('#cw-size-o').textContent = state.size + '%';
    const isLive = running || manualIdx >= 0;
    const tog = dlgEl.querySelector('#cw-toggle');
    tog.textContent = running ? '↻ Reiniciar' : '▶ Iniciar roda';
    dlgEl.querySelector('#cw-stop').hidden = !isLive;
    const st = dlgEl.querySelector('#cw-status');
    st.classList.toggle('live', isLive);
    st.textContent = running
      ? `No ar · ${enabledItems().length} logo(s) · ${state.durationSec}s / pausa ${state.gapSec}s`
      : manualIdx >= 0
        ? `Exibindo manualmente: ${state.items[manualIdx]?.name || ''}`
        : `${state.items.length} logo(s) cadastrada(s)`;

    const listEl = dlgEl.querySelector('#cw-list');
    if (!state.items.length) {
      listEl.innerHTML = '<div class="cw-empty">Nenhuma logo adicionada ainda. Envie PNG/JPG ou digite um nome acima.</div>';
      return;
    }
    const en = enabledItems();
    const liveItem = running ? en[curIdx] : manualIdx >= 0 ? state.items[manualIdx] : null;
    listEl.innerHTML = state.items.map((it, i) => `
      <div class="cw-item${liveItem?.id === it.id ? ' live' : ''}${it.enabled === false ? ' off' : ''}">
        <input type="checkbox" data-cw-en="${i}" ${it.enabled !== false ? 'checked' : ''} title="Incluir na roda">
        <div class="cw-thumb${state.style === 'light' ? ' light' : ''}">
          ${it.image ? `<img src="${it.image}" alt="">` : `<span>${String(it.name || '').replace(/</g, '&lt;')}</span>`}
        </div>
        <div class="cw-meta">
          <strong>${String(it.name || '').replace(/</g, '&lt;')}</strong>
          <small>${it.caption ? String(it.caption).replace(/</g, '&lt;') + ' · ' : ''}${it.enabled === false ? 'Pausada' : 'Ativa na roda'}</small>
        </div>
        <div class="cw-acts">
          <button type="button" class="cw-btn sm cyan" data-cw-now="${i}" title="Exibir só esta agora">Exibir</button>
          <button type="button" class="cw-btn sm" data-cw-up="${i}" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="cw-btn sm" data-cw-dn="${i}" ${i === state.items.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="cw-btn sm danger" data-cw-rm="${i}">✕</button>
        </div>
      </div>
    `).join('');
    listEl.querySelectorAll('[data-cw-en]').forEach((c) => {
      c.onchange = () => { state.items[+c.dataset.cwEn].enabled = c.checked; save(); refreshUI(); };
    });
    listEl.querySelectorAll('[data-cw-now]').forEach((b) => { b.onclick = () => showOnly(+b.dataset.cwNow); });
    listEl.querySelectorAll('[data-cw-up]').forEach((b) => {
      b.onclick = () => { const i = +b.dataset.cwUp; if (i > 0) { [state.items[i - 1], state.items[i]] = [state.items[i], state.items[i - 1]]; save(); refreshUI(); } };
    });
    listEl.querySelectorAll('[data-cw-dn]').forEach((b) => {
      b.onclick = () => { const i = +b.dataset.cwDn; if (i < state.items.length - 1) { [state.items[i + 1], state.items[i]] = [state.items[i], state.items[i + 1]]; save(); refreshUI(); } };
    });
    listEl.querySelectorAll('[data-cw-rm]').forEach((b) => {
      b.onclick = () => { const i = +b.dataset.cwRm; if (manualIdx === i) manualIdx = -1; state.items.splice(i, 1); save(); refreshUI(); };
    });
  }

  function renderPreviewLoop(now) {
    if (!dlgEl?.open) { prevRaf = 0; return; }
    prevRaf = requestAnimationFrame(renderPreviewLoop);
    const cv = dlgEl.querySelector('#cw-preview');
    if (!cv) return;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, cv.width, cv.height);
    const bg = document.getElementById('out');
    if (bg && bg.width) c.drawImage(bg, 0, 0, cv.width, cv.height);
    else {
      const g = c.createLinearGradient(0, 0, cv.width, cv.height);
      g.addColorStop(0, '#181f33'); g.addColorStop(1, '#0e1320');
      c.fillStyle = g; c.fillRect(0, 0, cv.width, cv.height);
    }
    const e = activeEntry(now) || (state.items[0] ? { item: state.items[0], alpha: 1, progress: 0 } : null);
    if (e) {
      c.save();
      c.scale(cv.width / 1280, cv.height / 720);
      drawItem(c, e.item, e.alpha, { preview: true });
      c.restore();
    }
    const bar = dlgEl.querySelector('#cw-prog-bar');
    if (bar) bar.style.width = `${Math.round((running ? (e?.progress || 0) : manualIdx >= 0 ? 1 : 0) * 100)}%`;
  }

  function open() {
    const d = ensureDialog();
    refreshUI();
    if (!d.open) d.showModal();
    if (!prevRaf) prevRaf = requestAnimationFrame(renderPreviewLoop);
  }

  window.CastArSponsorWheel = {
    open,
    start,
    stop,
    showOnly,
    draw,
    isLive: () => running || manualIdx >= 0,
    getState: () => ({ running, manualIdx, phase, curIdx, ...state }),
  };
})();
