// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Stinger customizável estilo OBS entre cenas e no Replay (WebM/MOV/MP4 + Track Matte ou PNG/GIF/WebP).
//  - Slots independentes ('scene', 'replay', 'preview') preservam os nós do mixer (`stinger:out` / `stinger:replay`).
//  - Áudio do stinger entra com `bypassSceneFade: true`, permitindo `fade_out_in` no áudio das cenas sem cortar a vinheta.

const T = (s) => window.CDi18n?.t(s) ?? s;

export const DEFAULT_PLATFORM_STINGER = {
  url: '/assets/stingers/castdeck-3d.webm',
  name: 'CastDeck 3D (padrão)',
  kind: 'video',
  enabled: true,
  cutMode: 'frame',
  cutFrame: 19,
  cutMs: 633,
  fps: 30,
  durationMs: 1300,
  volume: 0.7,
  audioFadeStyle: 'fade_out_in',
  matte: { mode: 'none', type: 'alpha', url: '', name: '', invert: false },
  matteTransition: false,
  meta: { width: 1280, height: 720, fps: 30, durationMs: 1300, hasAlphaHint: true, hasAudio: true },
};

const DEFAULT_REPLAY_STINGER = {
  mode: 'builtin',     // 'builtin' | 'studio' | 'custom' | 'none'
  builtinMs: 520,
  enabledIn: true,
  enabledOut: true,
  cfg: null,
  in: null,
  out: null,
};

function normCfg(raw) {
  if (!raw || typeof raw !== 'object' || !raw.url) return null;
  const matteRaw = raw.matte && typeof raw.matte === 'object' ? raw.matte : {};
  const matteMode = ['none', 'side_by_side', 'stacked', 'separate'].includes(matteRaw.mode) ? matteRaw.mode : 'none';
  const cutMode = raw.cutMode === 'frame' ? 'frame' : 'time';
  const fps = Math.max(1, Math.min(120, Number(raw.fps) || Number(raw.meta?.fps) || 30));
  const cutFrame = Math.max(0, Math.round(Number(raw.cutFrame) || 0));
  const cutMs = Math.max(0, Math.min(8000, Number(raw.cutMs) || 350));
  const effCutMs = cutMode === 'frame' ? Math.round((cutFrame / fps) * 1000) : cutMs;
  const durationMs = Math.max(effCutMs + 100, Math.min(10000, Number(raw.durationMs) || 900));
  return {
    url: String(raw.url),
    name: String(raw.name || ''),
    kind: raw.kind === 'image' ? 'image' : 'video',
    enabled: raw.enabled !== false,
    cutMode,
    cutMs,
    cutFrame,
    fps,
    durationMs,
    volume: Math.max(0, Math.min(1, Number(raw.volume ?? 0.8))),
    audioFadeStyle: ['cut', 'fade_out_in', 'crossfade'].includes(raw.audioFadeStyle) ? raw.audioFadeStyle : 'fade_out_in',
    matte: {
      mode: matteMode,
      type: matteRaw.type === 'luma' ? 'luma' : 'alpha',
      url: matteMode === 'separate' ? String(matteRaw.url || '') : '',
      name: matteMode === 'separate' ? String(matteRaw.name || '') : '',
      invert: !!matteRaw.invert,
    },
    matteTransition: !!raw.matteTransition,
    meta: raw.meta && typeof raw.meta === 'object' ? { ...raw.meta } : null,
  };
}

function mergePartial(base, partial) {
  if (!base) return null;
  if (!partial || typeof partial !== 'object') return base;
  return normCfg({
    ...base,
    ...partial,
    matte: { ...(base.matte || {}), ...(partial.matte || {}) },
    url: base.url,
    name: base.name,
    kind: base.kind,
  });
}

function effectiveCutMs(cfg) {
  if (!cfg) return 350;
  if (cfg.cutMode === 'frame') {
    const fps = Math.max(1, Number(cfg.fps) || Number(cfg.meta?.fps) || 30);
    return Math.max(0, Math.round((Math.max(0, Number(cfg.cutFrame) || 0) / fps) * 1000));
  }
  return Math.max(0, Math.min(8000, Number(cfg.cutMs) || 350));
}

function formatMeta(meta) {
  if (!meta || typeof meta !== 'object') return '';
  const parts = [];
  if (meta.width && meta.height) parts.push(`${meta.width}×${meta.height}`);
  if (meta.fps) parts.push(`${meta.fps} fps`);
  if (meta.durationMs) parts.push(`${(meta.durationMs / 1000).toFixed(2)}s`);
  if (meta.hasAlphaHint) parts.push('Alpha');
  if (meta.hasAudio) parts.push(T('Áudio'));
  return parts.join(' · ');
}

export function createStinger({ S, comp, mixer, $, esc, toast, modal, saveStudio }) {
  const attachedEls = { scene: null, replay: null };
  const pendingTimers = { scene: 0, replay: 0, preview: 0 };
  const gens = { scene: 0, replay: 0, preview: 0 };
  const fadingSlots = new Set();

  function mixerKeyOf(slot) {
    return slot === 'replay' ? 'stinger:replay' : 'stinger:out';
  }

  function getCfg() {
    // Se o usuário removeu explicitamente (null ou disabled), respeita; caso contrário usa o CastDeck 3D padrão!
    if (S.brand && Object.prototype.hasOwnProperty.call(S.brand, 'stinger')) {
      if (S.brand.stinger === null || S.brand.stinger?.disabled === true) return null;
      const st = normCfg(S.brand.stinger);
      if (st && st.url) return st;
    }
    return normCfg(DEFAULT_PLATFORM_STINGER);
  }

  function getReplayState() {
    const rs = S.brand?.replayStinger;
    if (!rs || typeof rs !== 'object') return { ...DEFAULT_REPLAY_STINGER };
    const mode = ['builtin', 'studio', 'custom', 'none'].includes(rs.mode) ? rs.mode : 'builtin';
    return {
      mode,
      builtinMs: Math.max(200, Math.min(3000, Number(rs.builtinMs) || 520)),
      enabledIn: rs.enabledIn !== false,
      enabledOut: rs.enabledOut !== false,
      cfg: normCfg(rs.cfg),
      in: rs.in && typeof rs.in === 'object' ? { ...rs.in } : null,
      out: rs.out && typeof rs.out === 'object' ? { ...rs.out } : null,
    };
  }

  function syncAudioNode(slot = 'scene', cfg = null) {
    if (slot === 'preview') return;
    const key = mixerKeyOf(slot);
    const slotObj = comp?._stingerSlots?.[slot];
    const el = slotObj?.el || (slot === 'scene' ? comp?._stingerEl : null);
    if (!mixer || !el || el.tagName !== 'VIDEO') return;
    if (attachedEls[slot] === el) return;
    if (attachedEls[slot]) {
      try { mixer.remove?.(key); } catch {}
      attachedEls[slot] = null;
    }
    try {
      el.muted = false;
      el.volume = 1;
      mixer.addElement(key, el, { ownerId: 'host', stageKey: key, monitor: true, bypassSceneFade: true });
      mixer.setRoute(key, { program: true, monitor: true }, { save: false });
      const vol = Math.max(0, Math.min(1, Number(cfg?.volume ?? getCfg()?.volume ?? 0.8)));
      mixer.setVolume(key, vol, { save: false });
      attachedEls[slot] = el;
    } catch (e) {
      console.warn('[stinger] erro ao rotear áudio no mixer:', e?.message || e);
    }
  }

  function applyConfig(cfg = getCfg(), slot = 'scene') {
    if (!comp?.setCustomStinger) return;
    const norm = normCfg(cfg);
    if (!norm?.url) {
      if (slot !== 'preview' && attachedEls[slot]) {
        try { mixer?.remove?.(mixerKeyOf(slot)); } catch {}
        attachedEls[slot] = null;
      }
      comp.setCustomStinger(null, slot);
      return;
    }
    comp.setCustomStinger(norm, slot);
    syncAudioNode(slot, norm);
  }

  function releaseFade(slot) {
    if (fadingSlots.delete(slot) && fadingSlots.size === 0) {
      try { mixer?.setSceneFade?.(1, 50); } catch {}
    }
  }

  function cancelPending(slot) {
    const slots = slot ? [slot] : ['scene', 'replay', 'preview'];
    for (const sk of slots) {
      gens[sk]++;
      if (pendingTimers[sk]) {
        clearTimeout(pendingTimers[sk]);
        pendingTimers[sk] = 0;
      }
      comp?.cancelStinger?.(sk);
      releaseFade(sk);
    }
  }

  function runSlot(slot, cfg, onCut, { fallbackWipeKind = null, builtinMs = 520 } = {}) {
    const norm = normCfg(cfg);
    if (!norm?.url) {
      onCut?.();
      return false;
    }
    const gen = ++gens[slot];
    if (pendingTimers[slot]) {
      clearTimeout(pendingTimers[slot]);
      pendingTimers[slot] = 0;
    }
    comp?.setCustomStinger?.(norm, slot);
    if (slot !== 'preview') {
      syncAudioNode(slot, norm);
      try {
        if (mixer && norm.kind !== 'image') {
          mixer.resume?.();
          mixer.setVolume(mixerKeyOf(slot), Math.max(0, Math.min(1, Number(norm.volume ?? 0.8))), { save: false });
        }
      } catch {}
    }

    const cutMs = effectiveCutMs(norm);
    const durMs = norm.durationMs;
    const fadeAudio = slot !== 'preview' && norm.audioFadeStyle === 'fade_out_in';
    const crossfadeAudio = slot !== 'preview' && norm.audioFadeStyle === 'crossfade';
    let cutCalled = false;

    const safeCut = () => {
      if (cutCalled || gen !== gens[slot]) return;
      cutCalled = true;
      try { onCut?.(); } catch {}
      if (crossfadeAudio) {
        try { mixer?.setStage?.(S.stage || [], { crossfadeMs: Math.max(120, durMs) }); } catch {}
      }
      if (fadeAudio) {
        try { mixer?.setSceneFade?.(1, Math.max(80, durMs - cutMs)); } catch {}
        fadingSlots.delete(slot);
      }
    };

    const handle = comp.triggerCustomStinger(
      safeCut,
      slot === 'preview' ? norm : { ...norm, volume: 1 },
      {
        slot,
        onState(ev) {
          if (ev === 'start' && fadeAudio && gen === gens[slot]) {
            fadingSlots.add(slot);
            try { mixer?.setSceneFade?.(0, Math.max(40, cutMs)); } catch {}
          }
        },
        onEnd() {
          if (gen === gens[slot]) releaseFade(slot);
        },
        onFallback() {
          if (gen !== gens[slot]) return;
          releaseFade(slot);
          if (fallbackWipeKind) {
            comp?.triggerReplayWipe?.(fallbackWipeKind, builtinMs);
          } else {
            toast?.(T('Vídeo do stinger não está pronto; aplicando transição alternativa.'));
          }
          safeCut();
        },
      }
    );

    if (handle === false) {
      releaseFade(slot);
      return false;
    }
    return {
      cancel: () => {
        if (gen === gens[slot]) cancelPending(slot);
      },
    };
  }

  function trigger(onCut, overrideCfg = null) {
    const cfg = overrideCfg ? normCfg(overrideCfg) : getCfg();
    if (!cfg?.url || (!overrideCfg && cfg.enabled === false)) {
      onCut?.();
      return false;
    }
    return runSlot('scene', cfg, onCut);
  }

  function testDraft(draft, onCut) {
    const cfg = normCfg(draft);
    if (!cfg?.url) {
      onCut?.();
      return false;
    }
    return runSlot('preview', cfg, onCut);
  }

  function resolveReplayStinger(kind = 'in') {
    const dir = kind === 'out' ? 'out' : 'in';
    const rs = getReplayState();
    if (rs.mode === 'none') return null;
    if (dir === 'in' && !rs.enabledIn) return null;
    if (dir === 'out' && !rs.enabledOut) return null;
    if (rs.mode === 'builtin') {
      return { type: 'builtin', ms: rs.builtinMs, cfg: null };
    }
    const base = rs.mode === 'studio' ? getCfg() : rs.cfg;
    const merged = mergePartial(base, rs[dir]);
    if (merged?.url && merged.enabled !== false) {
      return { type: 'custom', ms: merged.durationMs, cfg: merged };
    }
    return { type: 'builtin', ms: rs.builtinMs, cfg: null };
  }

  function hasReplayStinger(kind = 'in') {
    return resolveReplayStinger(kind)?.type === 'custom';
  }

  function triggerForReplay(kind = 'in', onCut, overrideCfg = null) {
    const dir = kind === 'out' ? 'out' : 'in';
    if (overrideCfg?.url) {
      return runSlot('replay', overrideCfg, onCut, { fallbackWipeKind: dir, builtinMs: 520 });
    }
    const res = resolveReplayStinger(dir);
    if (!res) return false;
    if (res.type === 'builtin') {
      const gen = ++gens.replay;
      if (pendingTimers.replay) clearTimeout(pendingTimers.replay);
      comp?.triggerReplayWipe?.(dir, res.ms);
      const cutDelay = Math.max(80, Math.round(res.ms * 0.5));
      pendingTimers.replay = setTimeout(() => {
        pendingTimers.replay = 0;
        if (gen !== gens.replay) return;
        try { onCut?.(); } catch {}
      }, cutDelay);
      return {
        cancel: () => {
          if (gen === gens.replay) cancelPending('replay');
        },
      };
    }
    return runSlot('replay', res.cfg, onCut, { fallbackWipeKind: dir, builtinMs: getReplayState().builtinMs });
  }

  async function uploadStingerFile(file, labelEl) {
    if (!file) return null;
    if (file.size > 50 * 1024 * 1024) {
      toast?.(T('Arquivo muito grande (máx. 50 MB).'), 'err');
      return null;
    }
    if (labelEl) labelEl.textContent = T('Enviando…');
    const resp = await fetch('/api/stinger/upload', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
      },
      body: file,
    });
    const j = await resp.json();
    if (!resp.ok || !j?.url) throw new Error(j?.error || `HTTP ${resp.status}`);
    return {
      url: j.url,
      name: file.name,
      kind: /^image\//i.test(file.type) || /\.(png|gif|webp)$/i.test(file.name) ? 'image' : 'video',
      meta: j.meta || null,
    };
  }

  function openModal({ section = 'scene' } = {}) {
    const baseEmpty = {
      url: '', name: '', kind: 'video', enabled: true,
      cutMode: 'time', cutMs: 350, cutFrame: 10, fps: 30,
      durationMs: 900, volume: 0.8, audioFadeStyle: 'fade_out_in',
      matte: { mode: 'none', type: 'alpha', url: '', name: '', invert: false },
      matteTransition: false, meta: null,
    };
    const cur = getCfg() || { ...baseEmpty, matte: { ...baseEmpty.matte } };
    const rs = getReplayState();
    const rsCustom = rs.cfg || { ...baseEmpty, matte: { ...baseEmpty.matte } };

    modal(`<div class="stg-modal">
      <div class="row stg-head" style="justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap">
        <h3 style="margin:0">${esc(T('Stinger de transição'))}</h3>
        <label class="check" style="gap:6px;font-size:12px"><input type="checkbox" id="stg-on" ${cur.url && cur.enabled !== false ? 'checked' : ''}><span>${esc(T('Ativo nas transições'))}</span></label>
      </div>
      <p class="hint" style="margin:0 0 10px">${esc(T('Envie um vídeo WebM/MOV com transparência, MP4 + Track Matte ou PNG/GIF animado. O áudio do stinger entra direto no mixer.'))}</p>

      <div class="stg-section">
        <div class="stg-file-row">
          <span id="stg-fname" class="hint" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${cur.url ? esc(cur.name || cur.url.split('/').pop()) : esc(T('Nenhum arquivo selecionado'))}</span>
          <button type="button" class="btn sm ghost" id="stg-use-default" title="${esc(T('Usar o stinger 3D oficial do CastDeck'))}">${esc(T('Usar padrão CastDeck 3D'))}</button>
          <button type="button" class="btn sm primary" id="stg-pick">${esc(T('Escolher arquivo…'))}</button>
          <input type="file" id="stg-file" class="file-input-offscreen" accept="video/webm,video/quicktime,video/mp4,image/png,image/gif,image/webp">
        </div>
        <div class="stg-meta hint" id="stg-meta">${esc(formatMeta(cur.meta))}</div>

        <div class="stg-grid">
          <label class="field"><span>${esc(T('Modo do ponto de corte'))}</span>
            <select class="input sm" id="stg-cut-mode">
              <option value="time" ${cur.cutMode !== 'frame' ? 'selected' : ''}>${esc(T('Tempo (ms)'))}</option>
              <option value="frame" ${cur.cutMode === 'frame' ? 'selected' : ''}>${esc(T('Número do frame'))}</option>
            </select>
          </label>
          <label class="field" id="stg-cut-ms-wrap" ${cur.cutMode === 'frame' ? 'style="display:none"' : ''}><span>${esc(T('Ponto de corte (ms)'))}</span><input class="input sm" type="number" id="stg-cut" min="0" max="8000" step="25" value="${Number(cur.cutMs) || 350}"></label>
          <label class="field" id="stg-cut-fr-wrap" ${cur.cutMode === 'frame' ? '' : 'style="display:none"'}><span>${esc(T('Número do frame'))}</span><input class="input sm" type="number" id="stg-cut-frame" min="0" max="600" step="1" value="${Number(cur.cutFrame) || 0}"></label>
          <label class="field" id="stg-fps-wrap" ${cur.cutMode === 'frame' ? '' : 'style="display:none"'}><span>${esc(T('FPS do vídeo'))}</span><input class="input sm" type="number" id="stg-fps" min="1" max="120" step="1" value="${Number(cur.fps) || 30}"></label>
          <label class="field"><span>${esc(T('Duração total (ms)'))}</span><input class="input sm" type="number" id="stg-dur" min="150" max="10000" step="50" value="${Number(cur.durationMs) || 900}"></label>
          <label class="field"><span>${esc(T('Volume (%)'))}</span><input class="input sm" type="number" id="stg-vol" min="0" max="100" step="5" value="${Math.round((Number(cur.volume ?? 0.8)) * 100)}"></label>
          <label class="field"><span>${esc(T('Áudio da transição'))}</span>
            <select class="input sm" id="stg-audio-fade">
              <option value="cut" ${cur.audioFadeStyle === 'cut' ? 'selected' : ''}>${esc(T('Corte seco'))}</option>
              <option value="fade_out_in" ${cur.audioFadeStyle !== 'cut' && cur.audioFadeStyle !== 'crossfade' ? 'selected' : ''}>${esc(T('Fade out → Fade in'))}</option>
              <option value="crossfade" ${cur.audioFadeStyle === 'crossfade' ? 'selected' : ''}>${esc(T('Crossfade'))}</option>
            </select>
          </label>
        </div>

        <div class="stg-matte-row">
          <label class="field"><span>${esc(T('Track Matte'))}</span>
            <select class="input sm" id="stg-matte-mode">
              <option value="none" ${cur.matte.mode === 'none' ? 'selected' : ''}>${esc(T('Nenhum'))}</option>
              <option value="side_by_side" ${cur.matte.mode === 'side_by_side' ? 'selected' : ''}>${esc(T('Lado a lado'))}</option>
              <option value="stacked" ${cur.matte.mode === 'stacked' ? 'selected' : ''}>${esc(T('Empilhado'))}</option>
              <option value="separate" ${cur.matte.mode === 'separate' ? 'selected' : ''}>${esc(T('Arquivo separado'))}</option>
            </select>
          </label>
          <label class="field" id="stg-matte-type-wrap" ${cur.matte.mode === 'none' ? 'style="display:none"' : ''}><span>${esc(T('Tipo'))}</span>
            <select class="input sm" id="stg-matte-type">
              <option value="alpha" ${cur.matte.type !== 'luma' ? 'selected' : ''}>Alpha</option>
              <option value="luma" ${cur.matte.type === 'luma' ? 'selected' : ''}>Luma</option>
            </select>
          </label>
          <label class="check" id="stg-matte-inv-wrap" style="gap:6px;font-size:12px;align-self:end;padding-bottom:6px;${cur.matte.mode === 'none' ? 'display:none' : ''}">
            <input type="checkbox" id="stg-matte-inv" ${cur.matte.invert ? 'checked' : ''}><span>${esc(T('Inverter máscara'))}</span>
          </label>
        </div>
        <div class="stg-file-row" id="stg-matte-file-row" ${cur.matte.mode === 'separate' ? '' : 'style="display:none"'}>
          <span id="stg-matte-fname" class="hint" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${cur.matte.url ? esc(cur.matte.name || cur.matte.url.split('/').pop()) : esc(T('Nenhuma máscara'))}</span>
          <button type="button" class="btn sm" id="stg-matte-pick">${esc(T('Escolher máscara…'))}</button>
          <input type="file" id="stg-matte-file" class="file-input-offscreen" accept="video/webm,video/quicktime,video/mp4,image/png,image/gif,image/webp">
        </div>
      </div>

      <details class="stg-section stg-replay-box" ${section === 'replay' ? 'open' : ''}>
        <summary>${esc(T('Stinger do Replay'))}</summary>
        <div class="stg-grid" style="margin-top:8px">
          <label class="field"><span>${esc(T('Modo'))}</span>
            <select class="input sm" id="stg-rp-mode">
              <option value="builtin" ${rs.mode === 'builtin' ? 'selected' : ''}>${esc(T('Painéis padrão'))}</option>
              <option value="studio" ${rs.mode === 'studio' ? 'selected' : ''}>${esc(T('Mesmo do estúdio'))}</option>
              <option value="custom" ${rs.mode === 'custom' ? 'selected' : ''}>${esc(T('Personalizado'))}</option>
              <option value="none" ${rs.mode === 'none' ? 'selected' : ''}>${esc(T('Nenhum'))}</option>
            </select>
          </label>
          <label class="field"><span>${esc(T('Duração padrão (ms)'))}</span><input class="input sm" type="number" id="stg-rp-ms" min="200" max="3000" step="20" value="${rs.builtinMs}"></label>
          <label class="check" style="gap:6px;font-size:12px;align-self:end;padding-bottom:6px"><input type="checkbox" id="stg-rp-in" ${rs.enabledIn ? 'checked' : ''}><span>${esc(T('Na entrada'))}</span></label>
          <label class="check" style="gap:6px;font-size:12px;align-self:end;padding-bottom:6px"><input type="checkbox" id="stg-rp-out" ${rs.enabledOut ? 'checked' : ''}><span>${esc(T('Na saída'))}</span></label>
        </div>
        <div id="stg-rp-custom-wrap" style="margin-top:8px;${rs.mode === 'custom' ? '' : 'display:none'}">
          <div class="stg-file-row">
            <span id="stg-rp-fname" class="hint" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${rsCustom.url ? esc(rsCustom.name || rsCustom.url.split('/').pop()) : esc(T('Nenhum arquivo selecionado'))}</span>
            <button type="button" class="btn sm" id="stg-rp-pick">${esc(T('Escolher arquivo…'))}</button>
            <input type="file" id="stg-rp-file" class="file-input-offscreen" accept="video/webm,video/quicktime,video/mp4,image/png,image/gif,image/webp">
          </div>
          <div class="stg-grid">
            <label class="field"><span>${esc(T('Ponto de corte (ms)'))}</span><input class="input sm" type="number" id="stg-rp-cut" min="0" max="8000" step="25" value="${Number(rsCustom.cutMs) || 350}"></label>
            <label class="field"><span>${esc(T('Duração total (ms)'))}</span><input class="input sm" type="number" id="stg-rp-dur" min="150" max="10000" step="50" value="${Number(rsCustom.durationMs) || 900}"></label>
            <label class="field"><span>${esc(T('Volume (%)'))}</span><input class="input sm" type="number" id="stg-rp-vol" min="0" max="100" step="5" value="${Math.round((Number(rsCustom.volume ?? 0.8)) * 100)}"></label>
          </div>
        </div>
      </details>

      <div class="row" style="gap:8px;justify-content:space-between;margin-top:12px;flex-wrap:wrap">
        <button type="button" class="btn sm danger ghost" id="stg-clear" ${cur.url ? '' : 'disabled'}>${esc(T('Remover stinger'))}</button>
        <div class="row" style="gap:8px">
          <button type="button" class="btn sm" id="stg-test" ${cur.url ? '' : 'disabled'}>${esc(T('Testar no ar'))}</button>
          <button type="button" class="btn sm primary" id="stg-save">${esc(T('Salvar'))}</button>
        </div>
      </div>
    </div>`, {
      onMount(m, close) {
        const draft = { ...cur, matte: { ...(cur.matte || baseEmpty.matte) } };
        const rpDraft = { ...rsCustom, matte: { ...(rsCustom.matte || baseEmpty.matte) } };
        const fname = $('#stg-fname', m);
        const metaEl = $('#stg-meta', m);
        const testBtn = $('#stg-test', m);
        const clrBtn = $('#stg-clear', m);

        const syncCutModeUI = () => {
          const isFr = $('#stg-cut-mode', m).value === 'frame';
          $('#stg-cut-ms-wrap', m).style.display = isFr ? 'none' : '';
          $('#stg-cut-fr-wrap', m).style.display = isFr ? '' : 'none';
          $('#stg-fps-wrap', m).style.display = isFr ? '' : 'none';
        };
        const syncMatteUI = () => {
          const mode = $('#stg-matte-mode', m).value;
          $('#stg-matte-type-wrap', m).style.display = mode === 'none' ? 'none' : '';
          $('#stg-matte-inv-wrap', m).style.display = mode === 'none' ? 'none' : '';
          $('#stg-matte-file-row', m).style.display = mode === 'separate' ? '' : 'none';
        };
        const syncRpUI = () => {
          $('#stg-rp-custom-wrap', m).style.display = $('#stg-rp-mode', m).value === 'custom' ? '' : 'none';
        };
        $('#stg-cut-mode', m).onchange = syncCutModeUI;
        $('#stg-matte-mode', m).onchange = syncMatteUI;
        $('#stg-rp-mode', m).onchange = syncRpUI;

        $('#stg-pick', m).onclick = () => $('#stg-file', m).click();
        $('#stg-file', m).onchange = async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          try {
            const up = await uploadStingerFile(file, fname);
            if (!up) return;
            draft.url = up.url;
            draft.name = up.name;
            draft.kind = up.kind;
            draft.meta = up.meta;
            draft.enabled = true;
            if (up.meta?.fps) { draft.fps = Math.round(up.meta.fps); $('#stg-fps', m).value = draft.fps; }
            if (up.meta?.durationMs) { draft.durationMs = Math.min(10000, Math.max(200, up.meta.durationMs)); $('#stg-dur', m).value = draft.durationMs; }
            $('#stg-on', m).checked = true;
            fname.textContent = up.name;
            metaEl.textContent = formatMeta(up.meta);
            testBtn.disabled = false;
            clrBtn.disabled = false;
            toast?.(T('Stinger enviado! Clique em Salvar para aplicar.'), 'ok');
          } catch (err) {
            fname.textContent = draft.name || T('Nenhum arquivo selecionado');
            toast?.(`${T('Falha ao enviar stinger:')} ${err.message}`, 'err');
          }
        };

        $('#stg-matte-pick', m).onclick = () => $('#stg-matte-file', m).click();
        $('#stg-matte-file', m).onchange = async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const mLabel = $('#stg-matte-fname', m);
          try {
            const up = await uploadStingerFile(file, mLabel);
            if (!up) return;
            draft.matte.url = up.url;
            draft.matte.name = up.name;
            mLabel.textContent = up.name;
            toast?.(T('Máscara enviada!'), 'ok');
          } catch (err) {
            mLabel.textContent = draft.matte.name || T('Nenhuma máscara');
            toast?.(`${T('Falha ao enviar stinger:')} ${err.message}`, 'err');
          }
        };

        $('#stg-rp-pick', m).onclick = () => $('#stg-rp-file', m).click();
        $('#stg-rp-file', m).onchange = async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const rpLabel = $('#stg-rp-fname', m);
          try {
            const up = await uploadStingerFile(file, rpLabel);
            if (!up) return;
            rpDraft.url = up.url;
            rpDraft.name = up.name;
            rpDraft.kind = up.kind;
            rpDraft.meta = up.meta;
            if (up.meta?.durationMs) $('#stg-rp-dur', m).value = Math.min(10000, Math.max(200, up.meta.durationMs));
            rpLabel.textContent = up.name;
            toast?.(T('Stinger do Replay enviado!'), 'ok');
          } catch (err) {
            rpLabel.textContent = rpDraft.name || T('Nenhum arquivo selecionado');
            toast?.(`${T('Falha ao enviar stinger:')} ${err.message}`, 'err');
          }
        };

        const readDraft = () => {
          draft.cutMode = $('#stg-cut-mode', m).value === 'frame' ? 'frame' : 'time';
          draft.cutMs = Math.max(0, Math.min(8000, Number($('#stg-cut', m).value) || 350));
          draft.cutFrame = Math.max(0, Math.round(Number($('#stg-cut-frame', m).value) || 0));
          draft.fps = Math.max(1, Math.min(120, Number($('#stg-fps', m).value) || 30));
          const eff = effectiveCutMs(draft);
          draft.durationMs = Math.max(eff + 100, Math.min(10000, Number($('#stg-dur', m).value) || 900));
          draft.volume = Math.max(0, Math.min(1, (Number($('#stg-vol', m).value) || 0) / 100));
          draft.audioFadeStyle = $('#stg-audio-fade', m).value || 'fade_out_in';
          draft.enabled = !!$('#stg-on', m).checked;
          draft.matte.mode = $('#stg-matte-mode', m).value || 'none';
          draft.matte.type = $('#stg-matte-type', m).value === 'luma' ? 'luma' : 'alpha';
          draft.matte.invert = !!$('#stg-matte-inv', m).checked;
          return draft;
        };

        const readReplayDraft = () => {
          const mode = $('#stg-rp-mode', m).value || 'builtin';
          const builtinMs = Math.max(200, Math.min(3000, Number($('#stg-rp-ms', m).value) || 520));
          const enabledIn = !!$('#stg-rp-in', m).checked;
          const enabledOut = !!$('#stg-rp-out', m).checked;
          rpDraft.cutMs = Math.max(0, Math.min(8000, Number($('#stg-rp-cut', m).value) || 350));
          rpDraft.durationMs = Math.max(rpDraft.cutMs + 100, Math.min(10000, Number($('#stg-rp-dur', m).value) || 900));
          rpDraft.volume = Math.max(0, Math.min(1, (Number($('#stg-rp-vol', m).value) || 0) / 100));
          return {
            mode,
            builtinMs,
            enabledIn,
            enabledOut,
            cfg: mode === 'custom' && rpDraft.url ? normCfg(rpDraft) : (rs.cfg || null),
            in: rs.in || null,
            out: rs.out || null,
          };
        };

        $('#stg-use-default', m)?.addEventListener('click', () => {
          draft = normCfg(DEFAULT_PLATFORM_STINGER);
          $('#stg-fname', m).textContent = T(DEFAULT_PLATFORM_STINGER.name);
          $('#stg-meta', m).textContent = formatMeta(draft.meta);
          $('#stg-on', m).checked = true;
          $('#stg-cut-mode', m).value = 'frame';
          $('#stg-cut-frame', m).value = String(draft.cutFrame);
          $('#stg-fps', m).value = String(draft.fps);
          $('#stg-cut', m).value = String(draft.cutMs);
          $('#stg-dur', m).value = String(draft.durationMs);
          $('#stg-vol', m).value = String(Math.round(draft.volume * 100));
          $('#stg-cut-ms-wrap', m).style.display = 'none';
          $('#stg-cut-fr-wrap', m).style.display = '';
          $('#stg-fps-wrap', m).style.display = '';
          testBtn.disabled = false;
          clrBtn.disabled = false;
          toast?.(T('Stinger padrão CastDeck 3D carregado! Clique em Salvar para confirmar.'), 'ok');
        });
        // Testa o rascunho no slot 'preview' sem sobrescrever S.brand.stinger nem o canal do mixer!
        testBtn.onclick = () => {
          const d = readDraft();
          if (!d.url) return;
          testDraft(d, () => {});
        };
        clrBtn.onclick = () => {
          S.brand.stinger = null;
          applyConfig(null, 'scene');
          saveStudio?.();
          toast?.(T('Stinger removido.'), 'ok');
          close();
        };
        $('#stg-save', m).onclick = () => {
          const d = readDraft();
          S.brand.stinger = d.url ? normCfg(d) : null;
          S.brand.replayStinger = readReplayDraft();
          applyConfig(S.brand.stinger, 'scene');
          const rpRes = resolveReplayStinger('in');
          applyConfig(rpRes?.type === 'custom' ? rpRes.cfg : null, 'replay');
          saveStudio?.();
          toast?.(T('Stinger salvo!'), 'ok');
          close();
        };
      },
    });
  }

  // Restaura stingers salvos ao abrir o estúdio
  if (getCfg()) applyConfig(getCfg(), 'scene');
  const initialRp = resolveReplayStinger('in');
  if (initialRp?.type === 'custom') applyConfig(initialRp.cfg, 'replay');

  return {
    getCfg,
    applyConfig,
    trigger,
    testDraft,
    resolveReplayStinger,
    hasReplayStinger,
    triggerForReplay,
    cancelPending,
    openModal,
  };
}
