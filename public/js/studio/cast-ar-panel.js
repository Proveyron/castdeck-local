// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Aba lateral "AR" (Realidade Aumentada): controle rápido integrado ao estúdio,
// sincronizado ao vivo com a janela separada do Cast AR.

import { AR_TYPES } from '../ar/graphics.js';

const SWATCHES = ['#7c5cff', '#00d4ff', '#16a34a', '#eab308', '#f97316', '#ef4444', '#ec4899', '#f8fafc'];
const ICO_POP = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/></svg>';
const ICO_REF = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7M21 4v4h-4"/></svg>';

export function createCastArPanel({ castAr, $, esc, toast }) {
  let host = null;
  let previewCv = null;
  let previewRaf = 0;
  let lastTallyAt = 0;

  const isVisible = () => !!(host && host.isConnected && host.classList.contains('active'));

  function drawMiniPreview() {
    previewRaf = 0;
    if (!isVisible() || !previewCv || !castAr) return;
    const ctx = previewCv.getContext('2d');
    if (ctx) {
      if (!castAr.isWindowOpen?.()) {
        ctx.clearRect(0, 0, previewCv.width, previewCv.height);
      } else {
        const src = castAr.getPreviewCanvas?.();
        if (src) {
          ctx.clearRect(0, 0, previewCv.width, previewCv.height);
          ctx.drawImage(src, 0, 0, previewCv.width, previewCv.height);
        }
      }
    }
    previewRaf = requestAnimationFrame(drawMiniPreview);
    // Tally também muda por cortes feitos na Mesa de Corte principal: ressincroniza a cada ~300 ms.
    const now = performance.now();
    if (now - lastTallyAt > 300) { lastTallyAt = now; sync(); }
  }

  function ensurePreviewLoop() {
    if (isVisible() && !previewRaf && typeof requestAnimationFrame === 'function') {
      previewRaf = requestAnimationFrame(drawMiniPreview);
    } else if (!isVisible() && previewRaf) {
      cancelAnimationFrame(previewRaf);
      previewRaf = 0;
    }
  }

  function fillInputs(sel) {
    if (!sel || !castAr?.listInputs) return;
    const st = castAr.state;
    const opts = castAr.listInputs();
    const groups = new Map();
    for (const o of opts) {
      if (!groups.has(o.group)) groups.set(o.group, []);
      groups.get(o.group).push(o);
    }
    sel.innerHTML = [...groups.entries()].map(([g, list]) =>
      `<optgroup label="${esc(g)}">${list.map((o) => `<option value="${esc(o.id)}"${o.id === st.inputId ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</optgroup>`
    ).join('');
  }

  function sync() {
    ensurePreviewLoop();
    if (!host || !host.querySelector('.carp-shell') || !castAr) return;
    const st = castAr.state;
    const pct = Math.round((st.confidence || 0) * 100);
    const winOpen = !!castAr.isWindowOpen?.();

    const closedWarn = host.querySelector('[data-el="closed-warn"]');
    if (closedWarn) closedWarn.hidden = winOpen;

    const airPill = host.querySelector('[data-el="air-pill"]');
    const tally = castAr.getTally?.() || { onAir: false, preview: false, windowOpen: winOpen };
    const isOnAir = winOpen && !!tally.onAir;
    const isPvw = winOpen && !isOnAir && !!tally.preview;
    if (airPill) {
      airPill.classList.toggle('is-air', isOnAir);
      airPill.classList.toggle('is-pvw', isPvw);
      airPill.innerHTML = `<i class="carp-dot"></i>${isOnAir ? 'NO AR' : isPvw ? 'PRÉVIA' : 'FORA DO AR'}`;
    }
    const exitBtn = host.querySelector('[data-act="ar-exit"]');
    if (exitBtn) exitBtn.disabled = !tally.onAir;
    for (const act of ['ar-preview', 'ar-cut', 'ar-auto']) {
      const b = host.querySelector(`[data-act="${act}"]`);
      if (b) b.disabled = !winOpen;
    }
    const airBtn = host.querySelector('[data-act="toggle-air"]');
    if (airBtn) {
      airBtn.disabled = !winOpen;
      airBtn.classList.toggle('is-air', winOpen && st.air);
      airBtn.innerHTML = `<i class="carp-dot"></i><span>${winOpen && st.air ? 'NO AR · Ocultar' : 'Colocar NO AR'}</span>`;
    }
    const ext = winOpen ? castAr.getExternalState?.() : null;
    const stPill = host.querySelector('[data-el="track-pill"]');
    if (stPill) {
      if (!winOpen) {
        stPill.dataset.state = 'FECHADO';
        stPill.textContent = 'JANELA FECHADA';
      } else if (ext) {
        const sportLbl = String(ext.sport || '').toUpperCase();
        const cardLbl = ext.cardLabel ? ` · ${ext.cardLabel}` : '';
        stPill.dataset.state = ext.status || st.status;
        stPill.textContent = `${ext.status || st.status}${sportLbl ? ' · ' + sportLbl : ''}${cardLbl}`;
      } else {
        stPill.dataset.state = st.status;
        stPill.textContent = `${st.status} · ${pct}%`;
      }
    }
    const scBox = host.querySelector('[data-el="ext-scenes"]');
    if (scBox) {
      if (ext?.scenes?.length) {
        scBox.hidden = false;
        scBox.innerHTML = `<div class="carp-sec-hd"><b>Templates ao vivo (${ext.scenes.length})</b></div><div class="carp-type-grid">${ext.scenes.map((sc) => `<button type="button" class="carp-type${sc.idx === ext.scene ? ' is-active' : ''}" data-ext-scene="${sc.idx}">${esc(sc.label)}</button>`).join('')}</div>`;
        scBox.querySelectorAll('[data-ext-scene]').forEach((b) => {
          b.onclick = () => castAr.extCall?.('setScene', Number(b.dataset.extScene));
        });
      } else {
        scBox.hidden = true;
      }
    }
    const wrap = host.querySelector('.carp-preview');
    if (wrap) wrap.classList.toggle('is-alpha', st.outputMode === 'overlay');

    const sel = host.querySelector('[data-el="input"]');
    if (sel && sel.value !== st.inputId) sel.value = st.inputId;

    const dp = host.querySelector('[data-cfg="directPgm"]');
    if (dp) {
      dp.checked = winOpen && !!st.config.directPgm;
      dp.disabled = !winOpen;
    }

    const pgmBtn = host.querySelector('[data-act="src-comp"]');
    const ovBtn = host.querySelector('[data-act="src-ov"]');
    const hasPgm = st.activeOutputs.includes('ar:pgm');
    const hasOv = st.activeOutputs.includes('ar:overlay');
    if (pgmBtn) {
      pgmBtn.classList.toggle('is-live', hasPgm);
      pgmBtn.textContent = hasPgm ? '✓ Composto ativo' : '＋ Composto';
    }
    if (ovBtn) {
      ovBtn.classList.toggle('is-live', hasOv);
      ovBtn.textContent = hasOv ? '✓ Overlay α ativo' : '＋ Overlay α';
    }

    host.querySelectorAll('[data-ar-type]').forEach((b) => b.classList.toggle('is-active', b.dataset.arType === st.type));
    host.querySelectorAll('[data-track-mode]').forEach((b) => b.classList.toggle('is-active', b.dataset.trackMode === st.trackMode));

    for (const k of ['grassOnly', 'perspective', 'fixedHud']) {
      const inp = host.querySelector(`[data-cfg="${k}"]`);
      if (inp) inp.checked = !!st.config[k];
    }
    const sm = host.querySelector('[data-el="smooth"]');
    const smVal = host.querySelector('[data-el="smooth-val"]');
    if (sm) sm.value = String(Math.round((st.config.smooth ?? 0.32) * 100));
    if (smVal) smVal.textContent = `${Math.round((st.config.smooth ?? 0.32) * 100)}%`;

    const titleInp = host.querySelector('[data-art="title"]');
    const subInp = host.querySelector('[data-art="headline"]');
    const colInp = host.querySelector('[data-art="color"]');
    if (titleInp && document.activeElement !== titleInp) titleInp.value = st.config.art?.title || '';
    if (subInp && document.activeElement !== subInp) subInp.value = st.config.art?.headline || '';
    if (colInp && document.activeElement !== colInp) colInp.value = st.config.art?.color || '#7c5cff';
    host.querySelectorAll('[data-swatch]').forEach((sw) => {
      sw.classList.toggle('is-active', sw.dataset.swatch.toLowerCase() === String(st.config.art?.color || '').toLowerCase());
    });
  }

  function render() {
    host = $('#panel-ar');
    if (!host || !castAr) return;
    const st = castAr.state;

    host.innerHTML = `
      <div class="carp-shell">
        <div class="carp-head">
          <div>
            <h4>AR · Realidade Aumentada</h4>
            <small>Tracking planar, logo 3D, placa no gramado e esportes</small>
          </div>
          <span class="carp-pill" data-el="air-pill"><i class="carp-dot"></i>FORA DO AR</span>
        </div>

        <div class="carp-closed-warn" data-el="closed-warn" hidden>
          <span class="carp-closed-warn-txt">Janela do Cast AR fechada — abra a janela para enviar ao ar.</span>
          <button type="button" class="btn sm primary" data-act="open-win">Abrir Cast AR</button>
        </div>

        <div class="carp-primary-row">
          <button type="button" class="car-air-btn carp-air-btn${st.air ? ' is-air' : ''}" data-act="toggle-air">
            <i class="carp-dot"></i>
            <span>${st.air ? 'NO AR · Ocultar' : 'Colocar NO AR'}</span>
          </button>
          <button type="button" class="btn sm carp-pop-btn" data-act="open-win" title="Abrir o editor completo em janela separada">
            ${ICO_POP}<span>Janela</span>
          </button>
        </div>

        <div class="carp-cut-row" role="group" aria-label="Corte para Cast AR na Mesa">
          <button type="button" class="btn sm" data-act="ar-preview" title="Enviar Cast AR para a PRÉVIA">Prévia</button>
          <button type="button" class="btn sm danger" data-act="ar-cut" title="Cortar direto para Cast AR no PGM">CORTE</button>
          <button type="button" class="btn sm" data-act="ar-auto" title="Transição AUTO para Cast AR">AUTO</button>
          <button type="button" class="btn sm carp-exit" data-act="ar-exit" title="Tirar Cast AR do ar e voltar o PGM para a fonte anterior" disabled>SAIR</button>
        </div>

        <div class="carp-preview${st.outputMode === 'overlay' ? ' is-alpha' : ''}" data-act="open-win" title="Clique para abrir a janela separada do Cast AR">
          <canvas width="480" height="270" data-el="mini-cv"></canvas>
          <span class="carp-track-pill" data-el="track-pill" data-state="${esc(st.status)}">${esc(st.status)} · ${Math.round((st.confidence || 0) * 100)}%</span>
          <span class="carp-preview-hint">Abrir estúdio completo ↗</span>
        </div>

        <section class="carp-sec">
          <div class="carp-sec-hd"><b>Sinal de entrada</b><button type="button" class="btn ghost sm icon" data-act="refresh-inputs" title="Atualizar lista">${ICO_REF}</button></div>
          <div class="carp-row">
            <select class="input carp-sel" data-el="input" aria-label="Sinal de entrada AR"></select>
            <button type="button" class="btn sm" data-act="lock-ref" title="Recapturar quadro de referência do tracking">Fixar</button>
          </div>
          <label class="carp-check">
            <span>Enviar direto ao PGM (overlay)</span>
            <input type="checkbox" data-cfg="directPgm"${st.config.directPgm ? ' checked' : ''}>
          </label>
          <div class="carp-grid-2">
            <button type="button" class="btn sm carp-src-btn" data-act="src-comp">＋ Composto</button>
            <button type="button" class="btn sm carp-src-btn" data-act="src-ov">＋ Overlay α</button>
          </div>
        </section>

        <section class="carp-sec" data-el="ext-scenes" hidden></section>

        <section class="carp-sec">
          <div class="carp-sec-hd"><b>Camada / Tipo AR</b></div>
          <div class="carp-type-grid">
            ${AR_TYPES.map((t) => `<button type="button" class="carp-type${t.id === 'sport' ? ' is-wide' : ''}${st.type === t.id ? ' is-active' : ''}" data-ar-type="${esc(t.id)}">${esc(t.label)}</button>`).join('')}
          </div>
        </section>

        <section class="carp-sec">
          <div class="carp-sec-hd"><b>Rastreamento</b></div>
          <div class="carp-seg">
            <button type="button" data-track-mode="fixed">Fixo</button>
            <button type="button" data-track-mode="point">Ponto</button>
            <button type="button" data-track-mode="plane">Área</button>
            <button type="button" data-track-mode="orbit">Órbita</button>
          </div>
          <label class="carp-check"><span>Perspectiva planar</span><input type="checkbox" data-cfg="perspective"${st.config.perspective ? ' checked' : ''}></label>
          <label class="carp-check"><span>Aplicar só no gramado</span><input type="checkbox" data-cfg="grassOnly"${st.config.grassOnly ? ' checked' : ''}></label>
          <label class="carp-check"><span>Placar e GC fixos na tela</span><input type="checkbox" data-cfg="fixedHud"${st.config.fixedHud ? ' checked' : ''}></label>
          <label class="carp-slider"><span>Suavização <b data-el="smooth-val">${Math.round((st.config.smooth ?? 0.32) * 100)}%</b></span><input type="range" min="0" max="90" step="1" data-el="smooth" value="${Math.round((st.config.smooth ?? 0.32) * 100)}"></label>
        </section>

        <section class="carp-sec">
          <div class="carp-sec-hd"><b>Arte rápida</b></div>
          <label class="carp-field"><span>Título / Marca</span><input class="input" data-art="title" value="${esc(st.config.art?.title || '')}" placeholder="Ex.: CAST AR"></label>
          <label class="carp-field"><span>Manchete</span><input class="input" data-art="headline" value="${esc(st.config.art?.headline || '')}" placeholder="Ex.: Ao vivo no estúdio"></label>
          <div class="carp-colors">
            <input type="color" class="car-color-input" data-art="color" value="${esc(st.config.art?.color || '#7c5cff')}" aria-label="Cor destaque AR">
            ${SWATCHES.map((h) => `<button type="button" class="car-swatch" style="background:${h}" data-swatch="${h}" title="${h}"></button>`).join('')}
          </div>
        </section>

        <button type="button" class="btn primary carp-full-btn" data-act="open-win">
          ${ICO_POP}<span>Abrir janela separada do Cast AR</span>
        </button>
      </div>`;

    previewCv = host.querySelector('[data-el="mini-cv"]');
    fillInputs(host.querySelector('[data-el="input"]'));

    host.querySelector('[data-el="input"]')?.addEventListener('change', (e) => {
      castAr.setConfig?.({ inputId: e.target.value });
    });
    host.querySelectorAll('[data-ar-type]').forEach((b) => {
      b.onclick = () => castAr.setConfig?.({ type: b.dataset.arType });
    });
    host.querySelectorAll('[data-track-mode]').forEach((b) => {
      b.onclick = () => castAr.setConfig?.({ trackMode: b.dataset.trackMode });
    });
    host.querySelectorAll('[data-cfg]').forEach((inp) => {
      inp.onchange = () => castAr.setConfig?.({ [inp.dataset.cfg]: inp.checked });
    });
    host.querySelector('[data-el="smooth"]')?.addEventListener('input', (e) => {
      castAr.setConfig?.({ smooth: Number(e.target.value) / 100 });
      const v = host.querySelector('[data-el="smooth-val"]');
      if (v) v.textContent = `${e.target.value}%`;
    });
    host.querySelectorAll('[data-art]').forEach((inp) => {
      inp.addEventListener('input', () => castAr.setConfig?.({ art: { [inp.dataset.art]: inp.value } }));
    });
    host.querySelectorAll('[data-swatch]').forEach((sw) => {
      sw.onclick = () => castAr.setConfig?.({ art: { color: sw.dataset.swatch } });
    });

    host.onclick = (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'toggle-air') {
        if (!castAr.isWindowOpen?.()) {
          toast?.('Abra a janela do Cast AR antes de enviar ao ar.', 'warn');
          return;
        }
        const on = castAr.toggleAir?.();
        toast?.(on ? 'Cast AR colocado NO AR.' : 'Cast AR fora do ar.', on ? 'ok' : undefined);
      } else if (act === 'open-win') {
        castAr.open?.();
      } else if (act === 'ar-preview') {
        castAr.previewAr?.(castAr.state.outputMode);
      } else if (act === 'ar-cut') {
        castAr.cutToAr?.(castAr.state.outputMode, { auto: false });
      } else if (act === 'ar-auto') {
        castAr.cutToAr?.(castAr.state.outputMode, { auto: true });
      } else if (act === 'ar-exit') {
        castAr.exitAr?.();
        sync();
      } else if (act === 'refresh-inputs') {
        fillInputs(host.querySelector('[data-el="input"]'));
        toast?.('Sinais atualizados.');
      } else if (act === 'lock-ref') {
        castAr.lockRef?.();
      } else if (act === 'src-comp') {
        castAr.addOutputSource?.('composite');
      } else if (act === 'src-ov') {
        castAr.addOutputSource?.('overlay');
      }
    };

    sync();
    castAr.ensureLoop?.();
    ensurePreviewLoop();
  }

  return { render, sync };
}
