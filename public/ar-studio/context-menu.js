// SPDX-License-Identifier: AGPL-3.0-or-later
// Menus de contexto com sub-menus aninhados para o Cast AR · Esportes (JS puro, paleta CastDeck).
'use strict';

(function () {
  const BROADCAST_COLORS = [
    ['#7c5cff', 'Violeta CastDeck'],
    ['#00d1ff', 'Ciano'],
    ['#17be80', 'Verde'],
    ['#f8a51b', 'Âmbar'],
    ['#ef3946', 'Vermelho'],
    ['#ff6fae', 'Rosa'],
    ['#f9fbff', 'Branco'],
  ];

  const TRACK_MODES = [
    ['fixed', 'Fixo'],
    ['plane', 'Área'],
    ['point', 'Ponto'],
    ['auto', 'Órbita'],
  ];

  let activeMenu = null;
  let lastTriggerEl = null;

  function close() {
    if (activeMenu) {
      activeMenu.remove();
      activeMenu = null;
    }
    lastTriggerEl = null;
  }

  function clampPosition(el, x, y) {
    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = el.getBoundingClientRect();
    let left = x;
    let top = y;
    if (left + rect.width > vw - pad) left = Math.max(pad, vw - rect.width - pad);
    if (top + rect.height > vh - pad) top = Math.max(pad, vh - rect.height - pad);
    if (left < pad) left = pad;
    if (top < pad) top = pad;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  function positionSubmenu(parentItem, subEl) {
    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pr = parentItem.getBoundingClientRect();
    subEl.classList.remove('open-left');
    subEl.style.top = '-5px';
    const sr = subEl.getBoundingClientRect();

    // Abre à esquerda se não couber à direita e houver mais espaço à esquerda
    const spaceRight = vw - pr.right - pad;
    const spaceLeft = pr.left - pad;
    if (sr.width > spaceRight && spaceLeft >= spaceRight) {
      subEl.classList.add('open-left');
    }

    // Ajuste vertical (edge-clamping)
    const overflowBottom = pr.top - 5 + sr.height - (vh - pad);
    if (overflowBottom > 0) {
      const shift = Math.min(overflowBottom, pr.top - pad);
      subEl.style.top = `${Math.round(-5 - shift)}px`;
    }
  }

  function buildList(container, items) {
    let openSubItem = null;
    const closeSiblingSub = () => {
      if (!openSubItem) return;
      openSubItem.classList.remove('is-open');
      openSubItem.querySelector(':scope > .cd-ctx-submenu')?.remove();
      openSubItem = null;
    };

    for (const item of items) {
      if (!item) continue;

      if (item.type === 'sep') {
        const sep = document.createElement('div');
        sep.className = 'cd-ctx-sep';
        sep.setAttribute('role', 'separator');
        container.appendChild(sep);
        continue;
      }

      if (item.type === 'header') {
        const h = document.createElement('div');
        h.className = 'cd-ctx-header';
        h.textContent = item.label || '';
        container.appendChild(h);
        continue;
      }

      if (item.type === 'empty') {
        const emp = document.createElement('div');
        emp.className = 'cd-ctx-empty';
        emp.textContent = item.label || 'Nenhuma opção disponível';
        container.appendChild(emp);
        continue;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cd-ctx-item';
      btn.setAttribute('role', 'menuitem');
      if (item.danger) btn.classList.add('danger');
      if (item.disabled) {
        btn.disabled = true;
        btn.classList.add('disabled');
      }

      const hasSub = Array.isArray(item.submenu) && item.submenu.length > 0;
      if (hasSub) btn.setAttribute('aria-haspopup', 'menu');

      if (item.swatch) {
        const sw = document.createElement('span');
        sw.className = 'cd-ctx-swatch';
        sw.style.background = item.swatch;
        btn.appendChild(sw);
      } else {
        const chk = document.createElement('span');
        chk.className = 'cd-ctx-check';
        chk.textContent = item.checked ? '✓' : '';
        btn.appendChild(chk);
      }

      const lbl = document.createElement('span');
      lbl.className = 'cd-ctx-label';
      lbl.textContent = item.label || '';
      if (item.swatch && item.checked) {
        lbl.textContent = `${item.label || ''} ✓`;
      }
      btn.appendChild(lbl);

      if (item.kbd) {
        const kbd = document.createElement('kbd');
        kbd.className = 'cd-ctx-kbd';
        kbd.textContent = item.kbd;
        btn.appendChild(kbd);
      }

      if (hasSub) {
        const arrow = document.createElement('span');
        arrow.className = 'cd-ctx-arrow';
        arrow.textContent = '▸';
        btn.appendChild(arrow);

        const showSub = () => {
          if (item.disabled) return;
          if (openSubItem === btn) return;
          closeSiblingSub();
          const sub = document.createElement('div');
          sub.className = 'cd-ctx-submenu';
          sub.setAttribute('role', 'menu');
          buildList(sub, item.submenu);
          btn.appendChild(sub);
          btn.classList.add('is-open');
          openSubItem = btn;
          positionSubmenu(btn, sub);
        };

        btn.addEventListener('mouseenter', showSub);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          showSub();
        });
      } else {
        btn.addEventListener('mouseenter', closeSiblingSub);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (item.disabled) return;
          close();
          try { item.action?.(); } catch (err) { console.error(err); }
        });
      }

      container.appendChild(btn);
    }
  }

  function open(x, y, items, triggerEl = null) {
    close();
    if (!Array.isArray(items) || !items.length) return;
    const menu = document.createElement('div');
    menu.className = 'cd-ctx-menu';
    menu.setAttribute('role', 'menu');
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;
    buildList(menu, items);
    menu.addEventListener('contextmenu', (e) => e.preventDefault());
    document.body.appendChild(menu);
    clampPosition(menu, x, y);
    activeMenu = menu;
    lastTriggerEl = triggerEl;
  }

  // Fecha ao clicar fora, pressionar Esc, rolar ou redimensionar
  document.addEventListener('mousedown', (e) => {
    if (activeMenu && !activeMenu.contains(e.target)) close();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeMenu) {
      e.preventDefault();
      e.stopPropagation();
      const prev = lastTriggerEl;
      close();
      prev?.focus?.();
    }
  }, true);
  window.addEventListener('scroll', close, true);
  window.addEventListener('resize', close);
  window.addEventListener('blur', close);

  // Helpers para consultar o estado do estúdio e da ponte CastDeck
  function getStudio() {
    return window.__castArStudio || null;
  }

  function getHostAr() {
    try {
      if (window.opener && !window.opener.closed && window.opener.__castdeck?.castAr) {
        return window.opener.__castdeck.castAr;
      }
    } catch {}
    try {
      if (window.parent && window.parent !== window && window.parent.__castdeck?.castAr) {
        return window.parent.__castdeck.castAr;
      }
    } catch {}
    return null;
  }

  function notify(msg) {
    try {
      if (typeof toast === 'function') toast(msg);
    } catch {}
  }

  function buildModeSubmenu(studio, targetIdx) {
    const curMode = studio?.mode || 'fixed';
    return TRACK_MODES.map(([m, label]) => ({
      label,
      checked: curMode === m,
      action: () => {
        if (typeof targetIdx === 'number' && targetIdx >= 0) {
          studio?.setScene?.(targetIdx);
        }
        studio?.setMode?.(m, true);
      },
    }));
  }

  function buildColorSubmenu(studio, targetIdx) {
    const scenes = studio?.getScenes?.() || [];
    const key = typeof targetIdx === 'number' ? scenes[targetIdx]?.key : scenes[studio?.which ?? 0]?.key;
    const activeColor = String(
      (key && studio?.getTemplateSettings?.(key)?.color) || studio?.project?.color || ''
    ).toLowerCase();

    return BROADCAST_COLORS.map(([hex, label]) => ({
      label,
      swatch: hex,
      checked: activeColor === hex.toLowerCase(),
      action: () => {
        if (typeof targetIdx === 'number' && targetIdx >= 0) {
          studio?.setScene?.(targetIdx);
        }
        studio?.setColor?.(hex);
      },
    }));
  }

  function buildSourceSubmenu(studio) {
    const ar = getHostAr();
    const list = (ar?.listInputs?.() || []).filter((o) => o.id !== 'demo');
    const dockSel = document.getElementById('cd-dock-src');
    const curVal = studio?.source === 'castdeck' ? (dockSel?.value || '') : 'demo';

    const items = [
      {
        label: 'Demonstração (sem câmera)',
        checked: studio?.source === 'demo',
        action: () => {
          if (dockSel) {
            dockSel.value = 'demo';
            dockSel.dispatchEvent(new Event('change'));
          } else {
            studio?.setSource?.('demo');
          }
        },
      },
    ];

    if (list.length) {
      items.push({ type: 'sep' });
      for (const opt of list) {
        items.push({
          label: opt.label || opt.id,
          checked: studio?.source === 'castdeck' && curVal === opt.id,
          action: () => {
            if (dockSel) {
              const exists = [...dockSel.options].some((o) => o.value === opt.id);
              if (exists) {
                dockSel.value = opt.id;
                dockSel.dispatchEvent(new Event('change'));
                return;
              }
            }
            ar?.setConfig?.({ inputId: opt.id });
            studio?.setSource?.('castdeck');
          },
        });
      }
    } else if (dockSel && dockSel.options.length > 1) {
      items.push({ type: 'sep' });
      for (const o of dockSel.options) {
        if (o.value === 'demo') continue;
        items.push({
          label: o.textContent || o.value,
          checked: studio?.source === 'castdeck' && curVal === o.value,
          action: () => {
            dockSel.value = o.value;
            dockSel.dispatchEvent(new Event('change'));
          },
        });
      }
    }
    return items;
  }

  function buildTemplateSubmenu(studio) {
    const scenes = studio?.getScenes?.() || [];
    const curIdx = studio?.which ?? -1;
    if (!scenes.length) return [{ type: 'empty', label: 'Sem templates' }];
    return scenes.map((s) => ({
      label: s.label,
      checked: s.idx === curIdx,
      kbd: String((s.idx + 1) % 10),
      action: () => studio?.setScene?.(s.idx),
    }));
  }

  // 1) Menu de contexto nos Tiles de Template (#scenes .tile)
  function openTileMenu(e, tile) {
    const studio = getStudio();
    if (!studio) return;
    const tiles = Array.from(document.querySelectorAll('#scenes .tile'));
    const idx = tiles.indexOf(tile);
    const key = tile.dataset.key || studio.getScenes?.()[idx]?.key || '';
    const scenes = studio.getScenes?.() || [];
    const meta = scenes[idx] || { idx, key, label: key || 'Template' };
    const isCustom = !!studio.hasCustomTemplateSettings?.(key);
    const otherCustom = scenes.filter(
      (s) => s.key !== key && studio.hasCustomTemplateSettings?.(s.key)
    );

    const copySub = otherCustom.length
      ? otherCustom.map((s) => ({
          label: s.label,
          action: () => {
            studio.copyTemplateSettings?.(s.key, key);
            notify(`Ajustes copiados de "${s.label}" para "${meta.label}".`);
          },
        }))
      : [{ type: 'empty', label: 'Nenhum outro template personalizado' }];

    open(
      e.clientX,
      e.clientY,
      [
        { type: 'header', label: meta.label },
        {
          label: 'Selecionar template',
          checked: studio.which === idx,
          kbd: String((idx + 1) % 10),
          action: () => studio.setScene?.(idx),
        },
        {
          label: studio.powered ? 'Ocultar no ar' : 'Exibir no ar',
          kbd: 'Espaço',
          action: () => studio.setPowered?.(!studio.powered),
        },
        { type: 'sep' },
        { label: 'Copiar ajustes de', submenu: copySub },
        {
          label: 'Aplicar estes ajustes em todos os templates',
          action: () => {
            const n = studio.applyTemplateSettingsAll?.(key) || 0;
            notify(`Ajustes de "${meta.label}" aplicados em ${n} templates.`);
          },
        },
        { label: 'Cor de destaque', submenu: buildColorSubmenu(studio, idx) },
        { label: 'Modo de tracking', submenu: buildModeSubmenu(studio, idx) },
        { type: 'sep' },
        {
          label: 'Redefinir ajustes deste template',
          disabled: !isCustom,
          action: () => {
            studio.resetTemplateSettings?.(key);
            notify(`Ajustes de "${meta.label}" redefinidos.`);
          },
        },
        {
          label: 'Salvar PNG deste template',
          action: () => {
            studio.setScene?.(idx);
            setTimeout(() => document.getElementById('png')?.click(), 60);
          },
        },
        ...(key === 'pitchCrest' && studio.project ? [
          { type: 'sep' },
          {
            label: 'Escudo no gramado',
            submenu: [
              {
                label: 'Mostrar gols no escudo',
                checked: studio.project.pitchGoals !== false,
                action: () => {
                  const chk = document.getElementById('pitchGoals');
                  if (chk) { chk.checked = !chk.checked; chk.dispatchEvent(new Event('change')); }
                },
              },
              { type: 'sep' },
              ...[['both', 'Ambos os escudos'], ['home', 'Só mandante'], ['away', 'Só visitante']].map(([m, lbl]) => ({
                label: lbl,
                checked: (studio.project.pitchMode || 'both') === m,
                action: () => {
                  document.querySelector(`[data-pmode="${m}"]`)?.click();
                },
              })),
            ],
          },
        ] : []),
      ],
      tile
    );
  }

  // 2b) Menu de contexto dedicado ao Modo Cenário Virtual 3D
  function openVirtualStageMenu(e) {
    const vs = window.CastArVirtualSet;
    if (!vs) return;
    const st = vs.getState?.() || {};
    const ar = getHostAr();
    const tally = ar?.getTally?.();
    const actions = window.__castArActions;
    const setCam = (idx) => {
      document.querySelector(`[data-cam="${idx}"]`)?.click();
    };
    const setTheme = (t) => {
      document.querySelector(`[data-theme="${t}"]`)?.click();
    };
    const isFull = !!st.screenFullscreen;
    const camItems = [
      [0, '1 · Geral'],
      [1, '2 · Aberta'],
      [2, '3 · Apresentador'],
      [3, '4 · Telão'],
    ].map(([i, label]) => ({
      label,
      checked: !isFull && st.camIdx === i,
      action: () => setCam(i),
    }));
    camItems.push({
      label: '5 · Tela cheia (VT)',
      checked: isFull,
      action: () => document.getElementById('vs-cam-full')?.click(),
    });

    const themeItems = [
      { type: 'header', label: 'Com bancada' },
      ...[
        [4, 'Arena VIP'],
        [5, 'São Paulo'],
        [6, 'Rio de Janeiro'],
        [7, 'Loft'],
      ].map(([t, label]) => ({ label, checked: st.theme === t, action: () => setTheme(t) })),
      { type: 'sep' },
      { type: 'header', label: 'Sem bancada' },
      ...[
        [8, 'Podcast'],
        [9, 'Talk Show'],
        [10, 'Estúdio Clean'],
        [11, 'Lounge Esportes'],
      ].map(([t, label]) => ({ label, checked: st.theme === t, action: () => setTheme(t) })),
    ];

    open(e.clientX, e.clientY, [
      { type: 'header', label: 'Cenário Virtual 3D' },
      {
        label: isFull ? 'Voltar ao estúdio' : 'Telão em tela cheia (VT)',
        checked: isFull,
        action: () => {
          vs.toggleScreenFullscreen?.(!isFull);
          window.__cdSyncScrFullUi?.();
        },
      },
      { label: 'Câmeras virtuais', submenu: camItems },
      { label: 'Trocar cenário', submenu: themeItems },
      {
        label: 'Abrir painel',
        submenu: [
          { label: '1 · Cenário', checked: st.step === 1, action: () => vs.showStep?.(1) },
          { label: '2 · Câmera e recorte IA', checked: st.step === 2, action: () => vs.showStep?.(2) },
          { label: '3 · Telão e playlist', checked: st.step === 3, action: () => vs.showStep?.(3) },
        ],
      },
      { type: 'sep' },
      {
        label: 'Playlist do telão',
        submenu: [
          { label: 'Próximo item', disabled: !st.playlistCount, action: () => vs.nextScreen?.() },
          { label: 'Item anterior', disabled: !st.playlistCount, action: () => vs.prevScreen?.() },
          { type: 'sep' },
          { label: 'Pausar / Reproduzir vídeo', action: () => document.getElementById('vs-vid-play')?.click() },
          { label: st.screenMuted ? 'Ativar áudio do vídeo' : 'Mutar áudio do vídeo', action: () => document.getElementById('vs-vid-mute')?.click() },
        ],
      },
      { type: 'sep' },
      { label: 'Enviar para Prévia', kbd: 'P', disabled: !ar, action: () => actions?.pvw?.() },
      { label: 'Cortar para PGM (Tela cheia)', kbd: '↵', disabled: !ar, action: () => actions?.cut?.() },
      { label: 'Transição AUTO', kbd: 'T', disabled: !ar, action: () => actions?.auto?.() },
      { label: 'Sair do ar', kbd: '⌫', danger: true, disabled: !tally?.onAir, action: () => actions?.exit?.() },
      { type: 'sep' },
      { label: 'Voltar para AR Esportes', action: () => vs.toggle?.(false) },
    ], document.getElementById('stage'));
  }

  // 2) Menu de contexto no Monitor / Stage (#stage)
  function openStageMenu(e, stage) {
    if (window.CastArVirtualSet?.isActive?.()) {
      openVirtualStageMenu(e);
      return;
    }
    const studio = getStudio();
    if (!studio) return;
    const freezeBtn = document.getElementById('freezePose');
    const isFrozen = freezeBtn && /retomar/i.test(freezeBtn.textContent || '');
    const ar = getHostAr();
    const tally = ar?.getTally?.();
    const directPgm = !!ar?.state?.config?.directPgm;
    const actions = window.__castArActions;

    open(
      e.clientX,
      e.clientY,
      [
        { type: 'header', label: 'Monitor / Stage' },
        {
          label: 'Fixar quadro',
          kbd: 'F',
          action: () => document.getElementById('allPlane')?.click(),
        },
        {
          label: 'Marcar área',
          action: () => document.getElementById('box')?.click(),
        },
        {
          label: '4 cantos',
          action: () => document.getElementById('quad')?.click(),
        },
        {
          label: isFrozen ? 'Retomar' : 'Congelar',
          kbd: 'C',
          disabled: !freezeBtn || freezeBtn.disabled,
          action: () => freezeBtn?.click(),
        },
        {
          label: 'Desfazer projeção',
          action: () => document.getElementById('unpin')?.click(),
        },
        { type: 'sep' },
        { label: 'Modo de tracking', submenu: buildModeSubmenu(studio) },
        { label: 'Sinal de entrada', submenu: buildSourceSubmenu(studio) },
        { label: 'Template', submenu: buildTemplateSubmenu(studio) },
        { type: 'sep' },
        {
          label: studio.powered ? 'Ocultar grafismo' : 'Exibir grafismo',
          kbd: 'Espaço',
          action: () => studio.setPowered?.(!studio.powered),
        },
        {
          label: 'Mesa de Corte',
          submenu: [
            {
              label: 'PRÉVIA',
              kbd: 'P',
              disabled: !ar,
              action: () => actions?.pvw?.(),
            },
            {
              label: 'CORTE',
              kbd: '↵',
              disabled: !ar,
              action: () => actions?.cut?.(),
            },
            {
              label: 'AUTO',
              kbd: 'T',
              disabled: !ar,
              action: () => actions?.auto?.(),
            },
            {
              label: 'SAIR',
              kbd: '⌫',
              danger: true,
              disabled: !ar || !tally?.onAir,
              action: () => actions?.exit?.(),
            },
            { type: 'sep' },
            {
              label: directPgm ? 'PGM α ON (desligar)' : 'PGM α OFF (ligar)',
              checked: directPgm,
              disabled: !ar,
              action: () => document.getElementById('cd-btn-ov')?.click(),
            },
          ],
        },
      ],
      stage
    );
  }

  // 3) Menu de contexto nos Chips de Luta/Jogo/Bateria (.cd-card-chip)
  function openCardChipMenu(e, chip) {
    const ops = window.__castArCardOps;
    const chips = Array.from(document.querySelectorAll('.cd-card-chip'));
    const domIdx = chips.indexOf(chip);
    const attrIdx = chip.dataset.idx ?? chip.dataset.index ?? chip.dataset.cardIndex;
    const idx = attrIdx !== undefined && attrIdx !== '' ? Number(attrIdx) : domIdx;
    const listInfo = ops?.list?.();
    const listArr = Array.isArray(listInfo)
      ? listInfo
      : Array.isArray(listInfo?.list)
      ? listInfo.list
      : Array.isArray(listInfo?.cards)
      ? listInfo.cards
      : chips;
    const total = listArr.length || chips.length;
    const label = (chip.textContent || '').trim() || `Item ${idx + 1}`;
    const noun = (ops?.noun || ops?.itemLabel || 'luta').toString();
    const hasOps = !!ops;

    open(
      e.clientX,
      e.clientY,
      [
        { type: 'header', label },
        {
          label: 'Renomear / Categoria',
          disabled: !hasOps || typeof ops.rename !== 'function',
          action: () => ops.rename?.(idx),
        },
        {
          label: 'Duplicar',
          disabled: !hasOps || typeof ops.duplicate !== 'function',
          action: () => ops.duplicate?.(idx),
        },
        { type: 'sep' },
        {
          label: 'Mover ←',
          disabled: !hasOps || typeof ops.move !== 'function' || idx <= 0,
          action: () => ops.move?.(idx, -1),
        },
        {
          label: 'Mover →',
          disabled: !hasOps || typeof ops.move !== 'function' || idx >= total - 1,
          action: () => ops.move?.(idx, 1),
        },
        { type: 'sep' },
        {
          label: 'Excluir',
          danger: true,
          disabled: !hasOps || typeof ops.remove !== 'function' || total <= 1,
          action: () => ops.remove?.(idx),
        },
        { type: 'sep' },
        {
          label: `+ Nova ${noun}`,
          disabled: !hasOps || typeof ops.add !== 'function',
          action: () => ops.add?.(),
        },
      ],
      chip
    );
  }

  // Delegação global de clique com botão direito
  document.addEventListener('contextmenu', (e) => {
    const chip = e.target.closest?.('.cd-card-chip');
    if (chip) {
      e.preventDefault();
      openCardChipMenu(e, chip);
      return;
    }

    const tile = e.target.closest?.('#scenes .tile');
    if (tile) {
      e.preventDefault();
      openTileMenu(e, tile);
      return;
    }

    const stage = e.target.closest?.('#stage');
    if (stage) {
      e.preventDefault();
      openStageMenu(e, stage);
      return;
    }
  });

  window.CastArContextMenu = { open, close };
})();
