// SPDX-License-Identifier: AGPL-3.0-or-later
// Biblioteca local de templates do Designer (Cast AR): salvar, listar, duplicar, excluir,
// importar/exportar JSON e renderizar o template ativo sobre Esportes e Cenário Virtual 3D.
'use strict';

(function () {
  const KEY = 'castdeck.ar.customTemplates.v1';
  let library = load();
  let activeTpl = null;
  let activeStart = 0;
  let quickGc = { show: false, title: '', subtitle: '', startAt: 0 };
  let dlgEl = null;

  function load() {
    try {
      const arr = JSON.parse(localStorage.getItem(KEY) || '[]');
      if (!Array.isArray(arr)) return [];
      const out = [];
      for (const it of arr) {
        try { out.push(window.Designer?.validate ? window.Designer.validate(it) : it); } catch {}
      }
      return out;
    } catch { return []; }
  }

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(library)); } catch (e) {
      throw new Error('Sem espaço no navegador para salvar o template.');
    }
  }

  function syncHeaderDot() {
    document.getElementById('cd-nav-templates')?.classList.toggle('has-live', !!activeTpl || !!quickGc.show);
    try { window.dispatchEvent(new CustomEvent('cd-ar-overlay-change')); } catch {}
  }

  window.saveUserTemplate = async function saveUserTemplate(tpl) {
    if (!window.Designer?.validate) throw new Error('Designer indisponível.');
    const v = window.Designer.validate(tpl);
    await window.Designer.warm?.(v);
    const idx = library.findIndex((x) => x.id === v.id);
    if (idx >= 0) library[idx] = v;
    else library.unshift(v);
    persist();
    if (activeTpl?.id === v.id) activeTpl = v;
    window.toast?.(`Template "${v.name}" salvo!`);
    if (dlgEl?.open) renderList();
    return v;
  };

  function air(tpl) {
    if (!tpl) { clear(); return; }
    if (activeTpl?.id === tpl.id) { clear(); return; }
    activeTpl = tpl;
    activeStart = performance.now();
    window.Designer?.warm?.(tpl).catch(() => {});
    syncHeaderDot();
    window.toast?.(`Template no ar: ${tpl.name}`);
    if (dlgEl?.open) renderList();
  }

  function setQuickGc({ title, subtitle, show } = {}) {
    if (title !== undefined) quickGc.title = String(title || '').trim().slice(0, 60);
    if (subtitle !== undefined) quickGc.subtitle = String(subtitle || '').trim().slice(0, 80);
    if (show !== undefined) {
      quickGc.show = !!show && !!(quickGc.title || quickGc.subtitle);
      if (quickGc.show) quickGc.startAt = performance.now();
    }
    syncHeaderDot();
    return { ...quickGc };
  }

  function clear() {
    activeTpl = null;
    quickGc.show = false;
    syncHeaderDot();
    if (dlgEl?.open) renderList();
  }

  function drawQuickGc(ctx, now) {
    if (!quickGc.show || (!quickGc.title && !quickGc.subtitle)) return false;
    const t = Math.max(0, (now - quickGc.startAt) / 1000);
    const e = Math.min(1, t / 0.42);
    const ease = 1 - Math.pow(1 - e, 3);
    const title = quickGc.title || quickGc.subtitle;
    const sub = quickGc.title ? quickGc.subtitle : '';

    ctx.save();
    ctx.globalAlpha = ease;
    const slideX = (1 - ease) * -36;
    const x = 62 + slideX;
    const y = sub ? 598 : 614;
    ctx.font = '800 32px Inter, system-ui, sans-serif';
    const tw = ctx.measureText(title).width;
    ctx.font = '500 20px Inter, system-ui, sans-serif';
    const sw = sub ? ctx.measureText(sub).width : 0;
    const w = Math.max(240, Math.min(820, Math.max(tw, sw) + 58));
    const h = sub ? 86 : 56;

    // Painel escuro translúcido estilo broadcast com barra lateral gradiente CastDeck
    ctx.shadowColor = 'rgba(0,0,0,.48)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = 'rgba(11, 14, 24, 0.90)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    ctx.fill();
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;

    // Linha superior sutil + barra vertical esquerda
    const barG = ctx.createLinearGradient(0, y, 0, y + h);
    barG.addColorStop(0, '#00d1ff');
    barG.addColorStop(1, '#7c5cff');
    ctx.fillStyle = barG;
    ctx.beginPath();
    ctx.roundRect(x, y, 8, h, [10, 0, 0, 10]);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    ctx.stroke();

    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 32px Inter, system-ui, sans-serif';
    ctx.fillText(title, x + 24, y + (sub ? 13 : 12), w - 42);
    if (sub) {
      ctx.fillStyle = '#9eeeff';
      ctx.font = '600 20px Inter, system-ui, sans-serif';
      ctx.fillText(sub, x + 24, y + 52, w - 42);
    }
    ctx.restore();
    return true;
  }

  function draw(ctx, now = performance.now()) {
    let drew = false;
    if (activeTpl && window.Designer?.render) {
      const elapsed = Math.max(0, (now - activeStart) / 1000);
      const p = typeof project !== 'undefined' ? project : { sides: [{ list: [{}], active: 0 }, { list: [{}], active: 0 }], side: 0, color: '#7c5cff' };
      try {
        ctx.save();
        window.Designer.render(ctx, activeTpl, now / 1000, elapsed, p);
        ctx.restore();
        drew = true;
      } catch {}
    }
    if (drawQuickGc(ctx, now)) drew = true;
    return drew;
  }

  function ensureDialog() {
    if (dlgEl) return dlgEl;
    const d = document.createElement('dialog');
    d.id = 'cd-tpl-dlg';
    d.style.cssText = 'width:min(940px,96vw);max-height:90vh;padding:0;border-radius:14px;border:1px solid #323952;background:#111420;color:#eef2ff;box-shadow:0 28px 90px rgba(0,0,0,.72);font:14px/1.4 Inter,system-ui,sans-serif;overflow:auto';
    d.innerHTML = `
      <div class="cw-head">
        <h3 class="cw-title">Templates</h3>
        <span class="cw-status" id="ct-status">0 salvos</span>
        <div class="cw-head-acts">
          <button type="button" class="cw-btn danger" id="ct-clear" hidden>■ Tirar do ar</button>
          <label class="cw-btn sm">Importar JSON<input type="file" id="ct-imp" accept="application/json,.json" hidden></label>
          <button type="button" class="cw-btn primary" id="ct-new">+ Novo template</button>
          <button type="button" class="cw-btn sm" id="ct-close" aria-label="Fechar">✕</button>
        </div>
      </div>
      <div class="cw-body">
        <div id="ct-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(255px,1fr));gap:14px"></div>
      </div>
    `;
    document.body.appendChild(d);
    dlgEl = d;
    d.querySelector('#ct-close').onclick = () => d.close();
    d.onclick = (e) => { if (e.target === d) d.close(); };
    d.querySelector('#ct-clear').onclick = () => clear();
    d.querySelector('#ct-new').onclick = () => {
      d.close();
      const base = window.Designer?.presets?.()?.find?.((p) => p.name === (window.CastArVirtualSet?.isActive?.() ? 'Apresentador' : 'Placar compacto')) || window.Designer?.starter?.();
      window.Designer?.open?.(base);
    };
    d.querySelector('#ct-imp').onchange = async (e) => {
      const f = e.target.files?.[0]; if (!f) return; e.target.value = '';
      try {
        const raw = JSON.parse(await f.text());
        raw.id = window.Designer.starter().id;
        await window.saveUserTemplate(raw);
      } catch (err) { window.toast?.(err.message || 'JSON inválido.'); }
    };
    return d;
  }

  function renderList() {
    if (!dlgEl) return;
    const grid = dlgEl.querySelector('#ct-grid');
    const st = dlgEl.querySelector('#ct-status');
    const clr = dlgEl.querySelector('#ct-clear');
    st.textContent = activeTpl ? `No ar: ${activeTpl.name}` : `${library.length} salvo(s) · ${(window.Designer?.presets?.() || []).length} base(s)`;
    st.classList.toggle('live', !!activeTpl);
    clr.hidden = !activeTpl;
    const presets = stablePresets();
    const items = [
      ...library.map((o) => ({ o, custom: true })),
      ...presets.map((o) => ({ o, custom: false })),
    ];
    grid.innerHTML = '';
    const bg = document.getElementById('out');
    const p = typeof project !== 'undefined' ? project : { sides: [{ list: [{}], active: 0 }, { list: [{}], active: 0 }], side: 0, color: '#7c5cff' };
    for (const { o, custom } of items) {
      const isLive = activeTpl?.id === o.id;
      const card = document.createElement('article');
      card.style.cssText = `border-radius:10px;overflow:hidden;border:1px solid ${isLive ? '#00d1ff' : '#2d354c'};background:#161a28;display:grid;gap:0;${isLive ? 'box-shadow:0 0 0 1px rgba(0,209,255,.35)' : ''}`;
      card.innerHTML = `
        <canvas width="384" height="216" style="width:100%;aspect-ratio:16/9;display:block;background:#0b0f1a"></canvas>
        <div style="padding:10px;display:grid;gap:8px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
            <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${String(o.name || '').replace(/</g, '&lt;')}</strong>
            <span style="font:700 10px/1 system-ui;padding:3px 6px;border-radius:99px;background:${custom ? 'rgba(0,209,255,.16)' : 'rgba(124,92,255,.18)'};color:${custom ? '#9eeeff' : '#ddd6fe'}">${custom ? 'SALVO' : 'BASE'}</span>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap">
            <button type="button" class="cw-btn sm ${isLive ? 'danger' : 'cyan'}" data-act="air">${isLive ? 'Ocultar' : 'Exibir'}</button>
            <button type="button" class="cw-btn sm" data-act="edit">Editar</button>
            <button type="button" class="cw-btn sm" data-act="dup" title="Duplicar">⧉</button>
            ${custom ? `<button type="button" class="cw-btn sm" data-act="exp" title="Exportar JSON">⬇</button><button type="button" class="cw-btn sm danger" data-act="del" title="Excluir">✕</button>` : ''}
          </div>
        </div>
      `;
      grid.appendChild(card);
      const cv = card.querySelector('canvas');
      const c = cv.getContext('2d');
      if (bg && bg.width) c.drawImage(bg, 0, 0, cv.width, cv.height);
      window.Designer?.warm?.(o).then(() => {
        if (!card.isConnected) return;
        c.save();
        c.scale(cv.width / 1280, cv.height / 720);
        window.Designer.render(c, o, 0, 12, p);
        c.restore();
      }).catch(() => {});

      card.querySelector('[data-act="air"]').onclick = () => { air(o); };
      card.querySelector('[data-act="edit"]').onclick = () => { dlgEl.close(); window.Designer?.open?.(structuredClone(o)); };
      card.querySelector('[data-act="dup"]').onclick = async () => {
        const cloned = structuredClone(o);
        cloned.id = window.Designer.starter().id;
        cloned.name = (o.name || 'Template').slice(0, 54) + ' · cópia';
        await window.saveUserTemplate(cloned);
      };
      const expBtn = card.querySelector('[data-act="exp"]');
      if (expBtn) expBtn.onclick = () => {
        const blob = new Blob([JSON.stringify(o, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `${(o.name || 'template').replace(/[^a-z0-9_-]+/gi, '_')}.json`;
        a.click(); setTimeout(() => URL.revokeObjectURL(url), 1500);
      };
      const delBtn = card.querySelector('[data-act="del"]');
      if (delBtn) delBtn.onclick = () => {
        library = library.filter((x) => x.id !== o.id);
        if (activeTpl?.id === o.id) activeTpl = null;
        persist(); syncHeaderDot(); renderList();
      };
    }
  }

  function openManager() {
    const d = ensureDialog();
    renderList();
    if (!d.open) d.showModal();
  }

  function stablePresets() {
    const arr = (window.Designer?.presets?.() || []).filter((p) => p.layers?.length);
    return arr.map((p, i) => ({ ...p, id: `preset:${i}:${String(p.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}` }));
  }

  window.CastArTemplates = {
    openManager,
    air,
    clear,
    draw,
    setQuickGc,
    getQuickGc: () => ({ ...quickGc }),
    activeId: () => activeTpl?.id || null,
    isLive: () => !!activeTpl || !!quickGc.show,
    list: () => [...library],
    allPresets: stablePresets,
  };
})();
