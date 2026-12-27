// SPDX-License-Identifier: AGPL-3.0-or-later
// Ponte nativa Cast AR (FlueAR-Esportes) <-> CastDeck Local.
// Mantém 100% do layout, fontes, previews fotorrealistas e 13 exemplos CSV originais,
// adicionando entrada ao vivo do CastDeck, botões PRÉVIA/CORTE/AUTO e saída direta para ar:pgm/ar:overlay.
'use strict';

(function () {
  const EXAMPLES = [
    ['futebol-A.csv', 'Futebol · Time A', 'futebol', 0],
    ['futebol-B.csv', 'Futebol · Time B', 'futebol', 1],
    ['basquete-A.csv', 'Basquete · Time A', 'basquete', 0],
    ['basquete-B.csv', 'Basquete · Time B', 'basquete', 1],
    ['beisebol-A.csv', 'Beisebol · Time A', 'beisebol', 0],
    ['beisebol-B.csv', 'Beisebol · Time B', 'beisebol', 1],
    ['mma-A.csv', 'MMA · Lutador A', 'mma', 0],
    ['mma-B.csv', 'MMA · Lutador B', 'mma', 1],
    ['volei-A.csv', 'Vôlei · Time A', 'volei', 0],
    ['volei-B.csv', 'Vôlei · Time B', 'volei', 1],
    ['tenis-A.csv', 'Tênis · Atleta A', 'tenis', 0],
    ['tenis-B.csv', 'Tênis · Atleta B', 'tenis', 1],
    ['auto-A.csv', 'Automobilismo · Grid', 'auto', 0],
  ];

  function getHostWin() {
    try {
      if (window.opener && !window.opener.closed && window.opener.__castdeck?.castAr) return window.opener;
    } catch {}
    try {
      if (window.parent && window.parent !== window && window.parent.__castdeck?.castAr) return window.parent;
    } catch {}
    return null;
  }

  let hostWin = getHostWin();
  let cdAr = hostWin?.__castdeck?.castAr || null;
  let cdInputId = 'pgm';
  let bridgeAttached = false;

  const styles = document.createElement('style');
  styles.textContent = `
    .cd-bridge-bar{display:inline-flex;align-items:center;gap:5px;padding:3px 6px;border-radius:9px;border:1px solid #3c4460;background:#141722;margin-right:4px}
    .cd-bridge-bar button{height:31px;padding:0 10px;font-size:.78rem;font-weight:700;border-radius:6px;letter-spacing:.03em}
    .cd-bridge-cut{background:#ef3946!important;border-color:#ff6b76!important;color:#fff!important}
    .cd-bridge-cut:hover{background:#ff4b58!important}
    .cd-bridge-auto{background:#12382a!important;border-color:#17be80!important;color:#a7f3d0!important}
    .cd-bridge-auto:hover{background:#16523d!important}
    .cd-bridge-pvw{background:#171d2c!important;border-color:#00d1ff!important;color:#b8f3ff!important}
    .cd-bridge-ov{background:#1b1f2d!important;border-color:#3c4460!important;color:#c7cbd6!important}
    .cd-bridge-ov.on{background:#0e5c78!important;border-color:#00d1ff!important;color:#ecfeff!important}
    .cd-bridge-exit{background:#1b1f2d!important;border-color:#3c4460!important;color:#c7cbd6!important}
    .cd-bridge-exit:not(:disabled){background:#3a1218!important;border-color:#ef3946!important;color:#ffd5d9!important}
    .cd-bridge-bar kbd{font-size:.62rem;padding:0 4px;margin-left:5px;opacity:.75;background:transparent;border-color:currentColor;color:inherit}
    .cd-tally{display:inline-flex;align-items:center;gap:7px;height:31px;padding:0 11px;border-radius:6px;font-size:.76rem;font-weight:800;letter-spacing:.08em;background:#1b1f2d;border:1px solid #3c4460;color:#959cae;min-width:104px;justify-content:center}
    .cd-tally i{width:8px;height:8px;border-radius:50%;background:currentColor}
    .cd-tally.air{background:#ef3946;border-color:#ff6b76;color:#fff;animation:cdPulse 1.4s ease-in-out infinite}
    .cd-tally.pvw{background:#0f3a2a;border-color:#17be80;color:#a7f3d0}
    .cd-tally.off{color:#f8a51b;border-color:#5a4316}
    @keyframes cdPulse{50%{box-shadow:0 0 0 4px rgba(239,57,70,.28)}}
    .monitor.cd-onair{border-color:#ef3946;box-shadow:0 0 0 2px rgba(239,57,70,.55),0 12px 32px -18px rgba(2,4,12,.85)}
    .monitor.cd-onpvw{border-color:#17be80;box-shadow:0 0 0 2px rgba(23,190,128,.45)}
    .monitor.cd-onair .pgm{color:#fff}.monitor.cd-onpvw .pgm{color:#a7f3d0}.monitor.cd-onpvw .pgm i{background:#17be80;box-shadow:0 0 9px rgba(23,190,128,.6)}
    .monitor.cd-idle .pgm{color:#959cae}.monitor.cd-idle .pgm i{background:#5c6580;box-shadow:none}
    .td-src{display:flex;align-items:center;gap:8px;min-width:0}
    .td-src label{font-size:.78rem;color:#c7cbd6;white-space:nowrap}
    .td-src select{height:34px;font-size:.82rem;font-weight:600}
    .cd-keys{font-size:.72rem;color:#7d859c;margin-top:6px}
    .cd-keys kbd{font-size:.68rem;padding:1px 5px;margin:0 2px}
    header .brand{white-space:nowrap;flex-shrink:0}
    @media(max-width:1560px){header .sub,header .brandline{display:none}#guide{margin-right:0}}
    @media(max-width:1320px){.cd-bridge-bar kbd{display:none}#clean span{display:none}}
    .cd-src-wrap{margin-top:10px;display:flex;gap:6px;align-items:center}
    .cd-src-wrap[hidden]{display:none!important}
    .cd-src-wrap select{flex:1}
    .cd-examples-box{padding:10px 20px;border-bottom:1px solid var(--line)}
    .cd-examples-box details>summary{font-size:.82rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;user-select:none;padding:2px 0}
    .cd-examples-box details>summary::-webkit-details-marker{display:none}
    .cd-examples-box details>summary::after{content:'▸';font-size:.78rem;transition:transform .16s ease;opacity:.8}
    .cd-examples-box details[open]>summary::after{transform:rotate(90deg)}
    .cd-examples-box details[open]>summary{color:#e6e8f0;margin-bottom:8px}
    .cd-examples-row{display:flex;gap:6px;align-items:center}
    .cd-examples-row button{height:36px;padding:0 12px;font-size:.8rem;flex:none}
    #toast{top:82px!important;right:20px!important;left:auto!important;bottom:auto!important;transform:none!important;max-width:min(420px,calc(100vw - 40px))}
    .cd-lang-wrap{display:inline-flex;align-items:center;margin-right:4px}
    .cd-lang-wrap select{height:34px;padding:0 8px;font-size:.78rem;font-weight:600;border-radius:7px}
    @media(max-width:920px){.cd-bridge-bar .cd-hide-sm{display:none}}
  `;
  document.head.appendChild(styles);

  // Entrada de vídeo ao vivo do CastDeck (câmeras, cenas, convidados ou PGM limpo sem feedback loop)
  window.__castDeckGetInput = function () {
    const h = getHostWin();
    const ar = h?.__castdeck?.castAr;
    if (!ar || typeof ar.getDrawableForId !== 'function') return null;
    return ar.getDrawableForId(cdInputId);
  };

  function injectHeaderControls() {
    const bar = document.querySelector('header .bar');
    if (!bar) return;
    if (!document.getElementById('cd-lang-wrap') && typeof window.CDi18n?.selectHTML === 'function') {
      const langHtml = window.CDi18n.selectHTML({ short: true });
      if (langHtml) {
        const langWrap = document.createElement('div');
        langWrap.id = 'cd-lang-wrap';
        langWrap.className = 'cd-lang-wrap';
        langWrap.innerHTML = langHtml;
        const projBtn = document.getElementById('project');
        bar.insertBefore(langWrap, projBtn || bar.firstChild);
        const langSel = langWrap.querySelector('select');
        if (langSel && typeof window.CDi18n.setLocale === 'function') {
          langSel.onchange = (e) => {
            try { window.CDi18n.setLocale(e.target.value); } catch {}
          };
        }
      }
    }
    if (document.getElementById('cd-bridge-bar')) return;
    const anchor = document.getElementById('clean') || document.getElementById('rtc');
    const wrap = document.createElement('div');
    wrap.id = 'cd-bridge-bar';
    wrap.className = 'cd-bridge-bar';
    wrap.title = 'Controle direto da Mesa de Corte do CastDeck';
    wrap.innerHTML = `
      <span class="cd-tally" id="cd-tally" title="Estado do Cast AR na Mesa de Corte do CastDeck"><i></i><span>FORA</span></span>
      <button type="button" class="cd-bridge-pvw" id="cd-btn-pvw" title="Enviar Cast AR para a PRÉVIA da Mesa de Corte (P)">PRÉVIA<kbd>P</kbd></button>
      <button type="button" class="cd-bridge-cut" id="cd-btn-cut" title="Cortar PGM do CastDeck direto para Cast AR (Enter)">CORTE<kbd>↵</kbd></button>
      <button type="button" class="cd-bridge-auto cd-hide-sm" id="cd-btn-auto" title="Transição suave (AUTO) para Cast AR no CastDeck (T)">AUTO<kbd>T</kbd></button>
      <button type="button" class="cd-bridge-exit" id="cd-btn-exit" title="Tirar o Cast AR do ar e voltar o PGM para a fonte anterior (Backspace)" disabled>SAIR<kbd>⌫</kbd></button>
      <button type="button" class="cd-bridge-ov cd-hide-sm" id="cd-btn-ov" title="Sobrepor gráficos transparentes direto no PGM do CastDeck">PGM α</button>
    `;
    bar.insertBefore(wrap, anchor || null);

    const syncOvBtn = () => {
      const btn = document.getElementById('cd-btn-ov');
      if (!btn || !cdAr) return;
      const on = !!cdAr.state?.config?.directPgm;
      btn.classList.toggle('on', on);
      btn.textContent = on ? 'PGM α ON' : 'PGM α OFF';
    };

    // Tally ao vivo: pill no cabeçalho, borda do monitor, rótulo PROGRAMA e título da janela.
    const BASE_TITLE = document.title;
    let lastTally = '';
    const syncTally = () => {
      hostWin = getHostWin();
      cdAr = hostWin?.__castdeck?.castAr || null;
      const t = cdAr?.getTally?.();
      const key = !cdAr ? 'off' : t?.onAir ? 'air' : t?.preview ? 'pvw' : 'idle';
      const exitBtn = document.getElementById('cd-btn-exit');
      if (exitBtn) exitBtn.disabled = key !== 'air';
      for (const id of ['cd-btn-pvw', 'cd-btn-cut', 'cd-btn-auto', 'cd-btn-ov']) {
        const b = document.getElementById(id);
        if (b) b.disabled = !cdAr;
      }
      if (key === lastTally) return;
      lastTally = key;
      const pill = document.getElementById('cd-tally');
      const label = { air: t?.overlay && !t?.program ? 'NO AR · α' : 'NO AR', pvw: 'PRÉVIA', idle: 'FORA DO AR', off: 'DESCONECTADO' }[key];
      if (pill) {
        pill.className = `cd-tally ${key}`;
        pill.querySelector('span').textContent = label;
        pill.title = key === 'off' ? 'Abra o Cast AR pelo CastDeck (aba AR ou Fontes) para controlar a Mesa de Corte.' : 'Estado do Cast AR na Mesa de Corte do CastDeck';
      }
      const mon = document.querySelector('.monitor');
      if (mon) {
        mon.classList.toggle('cd-onair', key === 'air');
        mon.classList.toggle('cd-onpvw', key === 'pvw');
        mon.classList.toggle('cd-idle', key === 'idle' || key === 'off');
      }
      const pgm = document.querySelector('.monitor .pgm');
      if (pgm) pgm.innerHTML = `<i></i>${key === 'air' ? 'NO AR' : key === 'pvw' ? 'NA PRÉVIA' : 'MONITOR'}`;
      document.title = key === 'air' ? `● NO AR · ${BASE_TITLE}` : key === 'pvw' ? `PRÉVIA · ${BASE_TITLE}` : BASE_TITLE;
    };

    const need = () => {
      hostWin = getHostWin();
      cdAr = hostWin?.__castdeck?.castAr || null;
      if (!cdAr) toast?.('Conecte abrindo o Cast AR pelo CastDeck.');
      return cdAr;
    };
    const warnIfLost = () => {
      const st = String(window.__castArStudio?.status || '');
      if (/perdido|pouca textura|sem refer/i.test(st)) toast?.(`Atenção: tracking "${st}". Clique em Fixar quadro antes de cortar.`);
    };
    const actions = {
      pvw() { if (!need()) return; cdAr.previewAr?.('composite'); syncTally(); },
      cut() { if (!need()) return; warnIfLost(); window.__castArStudio?.setPowered?.(true); cdAr.cutToAr?.('composite', { auto: false }); syncTally(); },
      auto() { if (!need()) return; warnIfLost(); window.__castArStudio?.setPowered?.(true); cdAr.cutToAr?.('composite', { auto: true }); syncTally(); },
      exit() { if (!need()) return; cdAr.exitAr?.(); syncOvBtn(); syncTally(); },
    };
    window.__castArActions = actions;

    document.getElementById('cd-btn-pvw').onclick = actions.pvw;
    document.getElementById('cd-btn-cut').onclick = actions.cut;
    document.getElementById('cd-btn-auto').onclick = actions.auto;
    document.getElementById('cd-btn-exit').onclick = actions.exit;
    document.getElementById('cd-btn-ov').onclick = () => {
      if (!need()) return;
      const next = !cdAr.state?.config?.directPgm;
      cdAr.setConfig?.({ directPgm: next });
      syncOvBtn();
      syncTally();
      toast?.(next ? 'Overlay transparente enviado direto ao PGM.' : 'Overlay direto no PGM desligado.');
    };
    syncOvBtn();
    syncTally();
    setInterval(syncOvBtn, 1000);
    setInterval(syncTally, 250);
  }

  // Atalhos do operador (mesma lógica do CastDeck: T = AUTO). Espaço e 1–0 continuam no estúdio original.
  function bindShortcuts() {
    if (window.__cdKeysBound) return;
    window.__cdKeysBound = true;
    window.addEventListener('keydown', (e) => {
      if (document.getElementById('modal')?.open) return;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || e.target.isContentEditable) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      const a = window.__castArActions;
      const k = e.key.toLowerCase();
      let hit = true;
      if (e.key === 'Enter') { if (e.target.tagName === 'BUTTON') return; a?.cut(); }
      else if (k === 't') a?.auto();
      else if (k === 'p') a?.pvw();
      else if (e.key === 'Backspace') a?.exit();
      else if (k === 'f') document.getElementById('allPlane')?.click();
      else if (k === 'c') { const b = document.getElementById('freezePose'); if (b && !b.disabled) b.click(); }
      else hit = false;
      if (hit) e.preventDefault();
    });
  }

  // Seletor de sinal sempre visível no dock de tracking: Demo ou qualquer câmera/cena/PGM do CastDeck em 1 clique.
  const LAST_INPUT_KEY = 'castar.lastInput';
  function injectDockSource() {
    const grid = document.querySelector('.tracking-dock .td-grid');
    if (!grid || document.getElementById('cd-dock-src')) return;
    const box = document.createElement('div');
    box.className = 'td-src';
    box.innerHTML = `<label for="cd-dock-src">Sinal</label><select id="cd-dock-src" aria-label="Sinal de vídeo do Cast AR"></select>`;
    grid.insertBefore(box, grid.firstChild);
    const keys = document.createElement('p');
    keys.className = 'cd-keys';
    keys.innerHTML = 'Atalhos: <kbd>F</kbd> fixar quadro · <kbd>C</kbd> congelar · <kbd>Espaço</kbd> mostrar/ocultar · <kbd>1</kbd>–<kbd>0</kbd> templates · <kbd>P</kbd> prévia · <kbd>↵</kbd> corte · <kbd>T</kbd> auto · <kbd>⌫</kbd> sair do ar';
    document.querySelector('.tracking-dock')?.appendChild(keys);

    const sel = document.getElementById('cd-dock-src');
    const fill = () => {
      hostWin = getHostWin();
      cdAr = hostWin?.__castdeck?.castAr || null;
      const list = (cdAr?.listInputs?.() || []).filter((o) => o.id !== 'demo');
      const studio = window.__castArStudio;
      const cur = studio?.source === 'castdeck' ? cdInputId : 'demo';
      const groups = new Map();
      for (const o of list) {
        const g = o.group || 'CastDeck';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(o);
      }
      const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      if (list.length) {
        sel.innerHTML = [...groups.entries()].map(([g, items]) => `<optgroup label="${esc(g)}">${items.map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('')}</optgroup>`).join('');
        sel.value = [...sel.options].some((o) => o.value === cur) ? cur : (list[0]?.id || 'pgm');
      } else {
        sel.innerHTML = `<option value="demo">Sem sinais ao vivo (use Teste em Projeto)</option>`;
      }
    };
    const apply = (id, { save = true } = {}) => {
      const studio = window.__castArStudio;
      if (!studio) return;
      if (id === 'demo') {
        studio.setSource?.('demo');
      } else {
        cdInputId = id;
        studio.setSource?.('castdeck');
        cdAr?.setConfig?.({ inputId: id });
        const inner = document.getElementById('cd-src-sel');
        if (inner) inner.value = id;
        const lbl = document.getElementById('sourceLabel');
        const optText = [...sel.options].find((o) => o.value === id)?.textContent;
        if (lbl && optText) lbl.textContent = `CastDeck · ${optText}`;
      }
      if (save) { try { localStorage.setItem(LAST_INPUT_KEY, id); } catch {} }
    };
    sel.onchange = () => apply(sel.value);
    sel.onfocus = fill; // atualiza a lista quando o operador abre o seletor (câmeras novas aparecem)
    fill();
    // Padrão em operação real: puxar o PGM do CastDeck em modo Área (tracking planar já travado no quadro).
    // Se o operador escolheu outro sinal antes e ele ainda existe, restaura esse sinal.
    let saved = '';
    try { saved = localStorage.getItem(LAST_INPUT_KEY) || ''; } catch {}
    const has = (id) => [...sel.options].some((o) => o.value === id);
    const start = saved && saved !== 'demo' && has(saved) ? saved : has('pgm') ? 'pgm' : '';
    if (start) {
      sel.value = start;
      apply(start, { save: false });
      window.__castArStudio?.setMode?.('plane');
    }
    // Em operação real conectada ao CastDeck, tira o botão "Teste (Demo)" do fluxo principal da aba Vídeo e 3D.
    const demoTabBtn = document.querySelector('#src [data-src="demo"]');
    if (demoTabBtn && cdAr) demoTabBtn.hidden = true;
    window.__castArDockSrcFill = fill;
  }

  function injectCastDeckSource() {
    const srcTabs = document.getElementById('src');
    if (!srcTabs || srcTabs.querySelector('[data-src="castdeck"]')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.src = 'castdeck';
    btn.textContent = 'CastDeck';
    btn.title = 'Usar qualquer câmera, cena ou PGM do CastDeck como entrada de vídeo';
    srcTabs.appendChild(btn);

    const wrap = document.createElement('div');
    wrap.id = 'cd-src-wrap';
    wrap.className = 'cd-src-wrap';
    wrap.hidden = true;
    wrap.innerHTML = `<select id="cd-src-sel" aria-label="Fonte do CastDeck"></select><button type="button" id="cd-src-ref" title="Atualizar sinais do CastDeck" style="height:36px;padding:0 10px">↻</button>`;
    const camerasEl = document.getElementById('cameras');
    camerasEl?.parentNode?.insertBefore(wrap, camerasEl.nextSibling);

    const fillList = () => {
      const sel = document.getElementById('cd-src-sel');
      if (!sel) return;
      hostWin = getHostWin();
      cdAr = hostWin?.__castdeck?.castAr || null;
      const list = cdAr?.listInputs?.().filter((o) => o.id !== 'demo') || [{ id: 'pgm', label: 'Programa (PGM sem loop)' }];
      sel.innerHTML = list.map((o) => `<option value="${String(o.id).replace(/"/g, '&quot;')}"${o.id === cdInputId ? ' selected' : ''}>${String(o.label)}</option>`).join('');
      if (!list.some((o) => o.id === cdInputId)) cdInputId = list[0]?.id || 'pgm';
    };

    btn.onclick = () => {
      fillList();
      window.__castArStudio?.setSource?.('castdeck');
      wrap.hidden = false;
      cdAr?.setConfig?.({ inputId: cdInputId });
    };
    document.getElementById('cd-src-sel').onchange = (e) => {
      cdInputId = e.target.value;
      cdAr?.setConfig?.({ inputId: cdInputId });
      try { localStorage.setItem('castar.lastInput', cdInputId); } catch {}
      window.__castArDockSrcFill?.();
    };
    document.getElementById('cd-src-ref').onclick = () => {
      fillList();
      toast?.('Sinais do CastDeck atualizados.');
    };
    window.__castArOnSourceUI = (cur) => {
      wrap.hidden = cur !== 'castdeck';
      if (cur === 'castdeck') fillList();
      window.__castArDockSrcFill?.();
    };
    fillList();
  }

  function injectExamplesLoader() {
    const aside = document.querySelector('aside.panel');
    if (!aside || document.getElementById('cd-examples-box')) return;
    const box = document.createElement('section');
    box.id = 'cd-examples-box';
    box.className = 'cd-examples-box';
    box.innerHTML = `
      <details>
        <summary>Exemplos CSV prontos (${EXAMPLES.length})</summary>
        <div class="cd-examples-row">
          <select id="cd-ex-sel" aria-label="Escolher exemplo CSV">
            ${EXAMPLES.map(([file, label]) => `<option value="${file}">${label}</option>`).join('')}
          </select>
          <button type="button" id="cd-ex-load" class="primary">Carregar</button>
        </div>
      </details>
    `;
    const matchPanel = document.getElementById('match');
    if (matchPanel) matchPanel.appendChild(box);
    else aside.appendChild(box);

    document.getElementById('cd-ex-load').onclick = async () => {
      const file = document.getElementById('cd-ex-sel')?.value;
      const meta = EXAMPLES.find((x) => x[0] === file);
      if (!meta) return;
      const st = window.__castArStudio;
      if (!st) return;
      try {
        const res = await fetch(`./exemplos/${file}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const csv = await res.text();
        if (st.project.sport !== meta[2]) {
          await st.setSport(meta[2]);
          await new Promise((r) => setTimeout(r, 250));
        }
        const n = st.applyCsv(csv, meta[3]);
        toast?.(`Exemplo "${meta[1]}" carregado (${n} atletas).`);
      } catch (e) {
        toast?.(`Falha ao carregar exemplo CSV: ${e.message || e}`);
      }
    };
  }

  function attachToHost() {
    hostWin = getHostWin();
    cdAr = hostWin?.__castdeck?.castAr || null;
    const studio = window.__castArStudio;
    if (!cdAr || !studio || typeof cdAr.attachExternalStudio !== 'function') return;
    if (bridgeAttached) return;
    bridgeAttached = true;
    cdAr.attachExternalStudio(window, {
      get outCanvas() { return studio.out; },
      get layerCanvas() { return studio.layer; },
      isAir: () => !!studio.powered,
      setAir: (on) => studio.setPowered(on),
      setScene: (i) => studio.setScene(i),
      setBack: (b) => studio.setBack(b),
      setColor: (hex) => studio.setColor(hex),
      setSport: (id) => studio.setSport(id),
      setMode: (m) => studio.setMode(m),
      getState: () => {
        const card = studio.getCardInfo?.() || (() => {
          try {
            const ops = window.__castArCardOps;
            const info = ops?.list?.();
            if (!info) return { cardLabel: '', cardIndex: -1, cardCount: 0 };
            if (Array.isArray(info)) {
              const idx = typeof ops?.getActive === 'function' ? ops.getActive() : 0;
              const item = info[idx];
              return {
                cardLabel: typeof item === 'string' ? item : (item?.label || item?.name || ''),
                cardIndex: idx,
                cardCount: info.length,
              };
            }
            const list = Array.isArray(info.list) ? info.list : Array.isArray(info.cards) ? info.cards : [];
            const cardIndex = Number.isInteger(info.active) ? info.active : Number.isInteger(info.index) ? info.index : -1;
            const activeItem = list[cardIndex];
            return {
              cardLabel: info.label || info.cardLabel || (typeof activeItem === 'string' ? activeItem : activeItem?.label || activeItem?.name || ''),
              cardIndex,
              cardCount: Number.isInteger(info.count) ? info.count : list.length,
            };
          } catch { return { cardLabel: '', cardIndex: -1, cardCount: 0 }; }
        })();
        return {
          air: !!studio.powered,
          sport: studio.project?.sport || 'futebol',
          scene: studio.which || 0,
          back: studio.back || 'stadium',
          source: studio.source || 'demo',
          mode: studio.mode || 'fixed',
          status: studio.status || 'LIVE',
          color: studio.project?.color || '#7c5cff',
          scenes: studio.getScenes(),
          sports: studio.getSports(),
          inputId: cdInputId,
          cardLabel: card.cardLabel || '',
          cardIndex: Number.isInteger(card.cardIndex) ? card.cardIndex : -1,
          cardCount: Number.isInteger(card.cardCount) ? card.cardCount : 0,
        };
      },
    });
    window.addEventListener('pagehide', () => {
      try { cdAr?.detachExternalStudio?.(window); } catch {}
    });
  }

  window.__castArStudioReady = function () {
    injectHeaderControls();
    injectCastDeckSource();
    injectExamplesLoader();
    attachToHost();
    injectDockSource();
    bindShortcuts();
  };
  // Se o evento Ready já rodou ou falhar algum decode externo, injeta mesmo assim ao carregar o DOM.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      injectHeaderControls();
      injectCastDeckSource();
      injectExamplesLoader();
    });
  } else {
    injectHeaderControls();
    injectCastDeckSource();
    injectExamplesLoader();
  }
})();
