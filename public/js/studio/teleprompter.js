// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Teleprompter / Pauta integrada (Pacote D):
//  - Texto salvo por estúdio (S.brand.prompterText).
//  - Rolagem suave com play/pause (Espaço), velocidade independente de FPS, tamanho da fonte e espelhamento.
//  - Sincronização bidirecional entre o modal do estúdio e a janela destacável do apresentador.
//  - Marcadores rápidos ([VINHETA], [GC], [CHAMAR REPÓRTER], [INTERVALO]).

const T = (s) => window.CDi18n?.t(s) ?? s;
const CFG_KEY = 'castdeck.prompter.cfg.v1';

export function createTeleprompter({ S, $, esc, toast, modal, saveStudio }) {
  let popWin = null;
  let cfg = (() => {
    try {
      const c = JSON.parse(localStorage.getItem(CFG_KEY) || '{}');
      return {
        speed: Math.max(0.5, Math.min(8, Number(c.speed) || 2.2)),
        fontSize: Math.max(24, Math.min(96, Number(c.fontSize) || 44)),
        mirror: !!c.mirror,
      };
    } catch { return { speed: 2.2, fontSize: 44, mirror: false }; }
  })();

  const saveCfg = () => {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch {}
  };

  function getText() {
    return String(S.brand.prompterText || '');
  }

  function setText(txt) {
    S.brand.prompterText = String(txt || '');
    saveStudio?.();
    syncPopout();
  }

  function formattedHtml(txt) {
    return esc(txt || T('Cole aqui sua pauta ou roteiro...'))
      .replace(/\[(VINHETA|GC|CHAMAR REPÓRTER|INTERVALO|AO VIVO|PLAY)[^\]]*\]/gi, '<mark class="tp-cue">$&</mark>')
      .replace(/\n/g, '<br>');
  }

  function syncPopout() {
    if (!popWin || popWin.closed) return;
    const d = popWin.document;
    const body = d.getElementById('tp-content');
    if (body) body.innerHTML = formattedHtml(getText());
    d.body.classList.toggle('mirror', !!cfg.mirror);
    const sc = d.getElementById('tp-stage');
    if (sc) sc.style.fontSize = `${cfg.fontSize}px`;
    const sz = d.getElementById('tp-sz');
    if (sz) sz.value = String(cfg.fontSize);
    const szv = d.getElementById('tp-szv');
    if (szv) szv.textContent = `${cfg.fontSize}px`;
    const spd = d.getElementById('tp-spd');
    if (spd) spd.value = String(cfg.speed);
    const spdv = d.getElementById('tp-spdv');
    if (spdv) spdv.textContent = cfg.speed.toFixed(1);
    const mir = d.getElementById('tp-mir');
    if (mir) mir.classList.toggle('on', !!cfg.mirror);
    try { popWin.__tpSetSpeed?.(cfg.speed); } catch {}
  }

  function applyCfgFromPopout(patch = {}) {
    if (Number.isFinite(patch.speed)) cfg.speed = Math.max(0.5, Math.min(8, patch.speed));
    if (Number.isFinite(patch.fontSize)) cfg.fontSize = Math.max(24, Math.min(96, patch.fontSize));
    if (typeof patch.mirror === 'boolean') cfg.mirror = patch.mirror;
    saveCfg();
    const spd = document.getElementById('tp-cfg-spd');
    if (spd) spd.value = String(cfg.speed);
    const spdv = document.getElementById('tp-cfg-spdv');
    if (spdv) spdv.textContent = cfg.speed.toFixed(1);
    const sz = document.getElementById('tp-cfg-sz');
    if (sz) sz.value = String(cfg.fontSize);
    const szv = document.getElementById('tp-cfg-szv');
    if (szv) szv.textContent = `${cfg.fontSize}px`;
    const mir = document.getElementById('tp-cfg-mir');
    if (mir) mir.checked = !!cfg.mirror;
  }

  function openPopout() {
    const w = Math.min(1100, (window.screen.availWidth || 1280) - 60);
    const h = Math.min(720, (window.screen.availHeight || 800) - 80);
    popWin = window.open('', 'CastDeckTeleprompter', `width=${w},height=${h},menubar=no,toolbar=no,location=no,status=no,resizable=yes`);
    if (!popWin) {
      toast?.(T('Permita pop-ups para abrir o Teleprompter em janela separada.'), 'warn');
      return;
    }
    popWin.__tpOnCfg = applyCfgFromPopout;
    const lang = esc(document.documentElement.lang || 'pt-BR');
    const lblPlay = esc(T('Play (Espaço)'));
    const lblPause = esc(T('Pausar (Espaço)'));
    const lblTop = esc(T('Topo'));
    const lblSpd = esc(T('Velocidade'));
    const lblFont = esc(T('Fonte'));
    const lblMir = esc(T('Espelhar'));
    const lblTitle = esc(T('Teleprompter — CastDeck'));
    const doc = popWin.document;
    doc.open();
    doc.write(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${lblTitle}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#07080d;color:#f8fafc;font-family:Inter,system-ui,sans-serif;overflow:hidden;height:100vh;display:flex;flex-direction:column}
  .bar{display:flex;align-items:center;gap:10px;padding:10px 16px;background:rgba(15,18,28,.95);border-bottom:1px solid rgba(255,255,255,.1);z-index:2;flex-wrap:wrap}
  .bar button{background:#1f2433;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:6px 12px;cursor:pointer;font-weight:600}
  .bar button.on{background:#7c5cff;border-color:#7c5cff}
  .bar label{font-size:12px;color:#cbd5e1;display:flex;align-items:center;gap:6px}
  .line{position:fixed;left:0;right:0;top:36%;height:2px;background:rgba(124,92,255,.55);pointer-events:none;z-index:1}
  .line:before{content:'▶';position:absolute;left:10px;top:-11px;color:#a78bfa;font-size:18px}
  #tp-stage{flex:1;overflow-y:auto;padding:34vh 10vw 60vh;line-height:1.45;font-weight:600;scroll-behavior:auto;font-size:${cfg.fontSize}px}
  body.mirror #tp-stage{transform:scaleX(-1)}
  .tp-cue{background:#d9a036;color:#111;border-radius:6px;padding:2px 8px;font-weight:800;font-size:.75em}
</style></head><body class="${cfg.mirror ? 'mirror' : ''}">
<div class="bar">
  <button id="tp-play">▶ ${lblPlay}</button>
  <button id="tp-top">↺ ${lblTop}</button>
  <label>${lblSpd} <input id="tp-spd" type="range" min="0.5" max="8" step="0.1" value="${cfg.speed}"><span id="tp-spdv">${cfg.speed.toFixed(1)}</span></label>
  <label>${lblFont} <input id="tp-sz" type="range" min="24" max="96" step="2" value="${cfg.fontSize}"><span id="tp-szv">${cfg.fontSize}px</span></label>
  <button id="tp-mir" class="${cfg.mirror ? 'on' : ''}">${lblMir}</button>
</div>
<div class="line"></div>
<div id="tp-stage"><div id="tp-content">${formattedHtml(getText())}</div></div>
<script>
  let playing = false, raf = 0, speed = ${cfg.speed}, y = 0, lastT = 0, programmatic = false;
  const stage = document.getElementById('tp-stage');
  const playBtn = document.getElementById('tp-play');
  const notify = (patch) => { try { window.__tpOnCfg?.(patch); } catch {} };
  window.__tpSetSpeed = (v) => { speed = v; };
  const setPlaying = (on) => {
    playing = !!on;
    playBtn.textContent = playing ? '⏸ ${lblPause}' : '▶ ${lblPlay}';
    playBtn.classList.toggle('on', playing);
    if (playing) { y = stage.scrollTop; lastT = performance.now(); loop(lastT); }
    else cancelAnimationFrame(raf);
  };
  const toggle = () => setPlaying(!playing);
  const loop = (now) => {
    if (!playing) return;
    const dt = Math.min(0.1, Math.max(0, (now - lastT) / 1000));
    lastT = now;
    const maxY = Math.max(0, stage.scrollHeight - stage.clientHeight);
    y = Math.min(maxY, y + speed * 27 * dt);
    programmatic = true;
    stage.scrollTop = y;
    programmatic = false;
    if (y >= maxY && maxY > 0) { setPlaying(false); return; }
    raf = requestAnimationFrame(loop);
  };
  stage.addEventListener('scroll', () => { if (!programmatic) y = stage.scrollTop; }, { passive: true });
  playBtn.onclick = toggle;
  document.getElementById('tp-top').onclick = () => { y = 0; programmatic = true; stage.scrollTop = 0; programmatic = false; };
  document.getElementById('tp-spd').oninput = (e) => { speed = +e.target.value; document.getElementById('tp-spdv').textContent = speed.toFixed(1); notify({ speed }); };
  document.getElementById('tp-sz').oninput = (e) => { const sz = +e.target.value; stage.style.fontSize = sz + 'px'; document.getElementById('tp-szv').textContent = sz + 'px'; notify({ fontSize: sz }); };
  document.getElementById('tp-mir').onclick = (e) => { const on = document.body.classList.toggle('mirror'); e.currentTarget.classList.toggle('on', on); notify({ mirror: on }); };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); y = Math.max(0, stage.scrollTop - 80); stage.scrollTop = y; }
    else if (e.key === 'ArrowDown') { e.preventDefault(); y = stage.scrollTop + 80; stage.scrollTop = y; }
  });
</script></body></html>`);
    doc.close();
    popWin.focus();
  }

  function open() {
    modal(`<div class="tp-modal">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px">
        <h3 style="margin:0">📜 ${esc(T('Teleprompter / Pauta'))}</h3>
        <div class="row" style="gap:6px">
          <button type="button" class="btn sm primary" id="tp-open-win">⧉ ${esc(T('Abrir janela do apresentador'))}</button>
        </div>
      </div>
      <div class="row" style="gap:6px;margin-bottom:8px;flex-wrap:wrap">
        <button type="button" class="btn sm ghost" data-tp-cue="[VINHETA] ">+ [VINHETA]</button>
        <button type="button" class="btn sm ghost" data-tp-cue="[GC] ">+ [GC]</button>
        <button type="button" class="btn sm ghost" data-tp-cue="[CHAMAR REPÓRTER] ">+ [CHAMAR REPÓRTER]</button>
        <button type="button" class="btn sm ghost" data-tp-cue="[INTERVALO] ">+ [INTERVALO]</button>
      </div>
      <textarea class="input" id="tp-text" rows="10" style="width:100%;font-size:15px;line-height:1.5;resize:vertical" placeholder="${esc(T('Escreva ou cole aqui o roteiro da transmissão…'))}">${esc(getText())}</textarea>
      <div class="row" style="gap:14px;margin-top:10px;align-items:center;flex-wrap:wrap">
        <label class="row" style="gap:6px;font-size:12px"><span>${esc(T('Velocidade'))}</span><input id="tp-cfg-spd" type="range" min="0.5" max="8" step="0.1" value="${cfg.speed}"><b id="tp-cfg-spdv">${cfg.speed.toFixed(1)}</b></label>
        <label class="row" style="gap:6px;font-size:12px"><span>${esc(T('Fonte'))}</span><input id="tp-cfg-sz" type="range" min="24" max="96" step="2" value="${cfg.fontSize}"><b id="tp-cfg-szv">${cfg.fontSize}px</b></label>
        <label class="check" style="gap:6px;font-size:12px"><input type="checkbox" id="tp-cfg-mir" ${cfg.mirror ? 'checked' : ''}><span>${esc(T('Espelhar (vidro)'))}</span></label>
      </div>
    </div>`, {
      onMount(m) {
        const ta = $('#tp-text', m);
        ta.addEventListener('input', () => setText(ta.value));
        m.querySelectorAll('[data-tp-cue]').forEach((b) => {
          b.onclick = () => {
            const s = ta.selectionStart ?? ta.value.length;
            const e = ta.selectionEnd ?? s;
            const cue = b.dataset.tpCue;
            ta.value = ta.value.slice(0, s) + cue + ta.value.slice(e);
            const caret = s + cue.length;
            ta.focus();
            ta.setSelectionRange(caret, caret);
            setText(ta.value);
          };
        });
        $('#tp-cfg-spd', m).oninput = (e) => { cfg.speed = +e.target.value; $('#tp-cfg-spdv', m).textContent = cfg.speed.toFixed(1); saveCfg(); syncPopout(); };
        $('#tp-cfg-sz', m).oninput = (e) => { cfg.fontSize = +e.target.value; $('#tp-cfg-szv', m).textContent = `${cfg.fontSize}px`; saveCfg(); syncPopout(); };
        $('#tp-cfg-mir', m).onchange = (e) => { cfg.mirror = e.target.checked; saveCfg(); syncPopout(); };
        $('#tp-open-win', m).onclick = () => { setText(ta.value); openPopout(); };
      },
    });
  }

  return { open, openPopout, getText, setText, syncPopout };
}
