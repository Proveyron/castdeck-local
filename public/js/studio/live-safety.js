// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Alertas inteligentes ao vivo (Pacote A):
//  - "Você está falando no mudo!" (analisador pré-mute do microfone do host)
//  - "Silêncio no programa (8s+)"
//  - "Áudio clipando (0 dB)" com botão 1 clique "-3 dB"
//  - "Sem vídeo no ar!" (resolve cenas aninhadas e faixas reais de vídeo)

const T = (s) => window.CDi18n?.t(s) ?? s;
const AUTO_FALLBACK_KEY = 'castdeck.safety.autoFallback.v1';

export function createLiveSafety({ S, mixer, $, esc, toast, toggleHostMic, setSafeMode, isSafeOn, openAudioTab }) {
  let wasLive = false;
  let timer = 0;

  let mutedTalkSince = 0;
  let silenceSince = 0;
  let noVideoSince = 0;
  let clipTimes = [];
  const snoozeUntil = new Map();

  const isOnAir = () => !!(S.streaming || S.recording || S.vlive);

  let autoFallback = (() => {
    try { return localStorage.getItem(AUTO_FALLBACK_KEY) === '1'; } catch { return false; }
  })();

  function setAutoFallback(on) {
    autoFallback = !!on;
    try { localStorage.setItem(AUTO_FALLBACK_KEY, autoFallback ? '1' : '0'); } catch {}
  }

  function resolveSourceIds(rawIds, seen = new Set()) {
    const out = [];
    for (const raw of rawIds || []) {
      const id = typeof raw === 'string' ? raw : raw?.id;
      if (!id) continue;
      if (String(id).startsWith('scene:')) {
        const scId = String(id).slice(6);
        if (seen.has(scId)) continue;
        seen.add(scId);
        const sc = (S.brand?.scenes || []).find((x) => x.id === scId);
        if (sc) {
          const nested = Array.isArray(sc.stage) ? sc.stage : [];
          out.push(...resolveSourceIds(nested, seen));
        }
        continue;
      }
      out.push(id);
    }
    return out;
  }

  function sourceHasLiveVideo(id) {
    const s = S.sources.get(id);
    if (!s || s.camOff) return false;
    // Mídia só-áudio não conta como vídeo no ar
    if (s.kind === 'media' && !s.stream?.getVideoTracks?.().length && !(s.el?.videoWidth > 0)) return false;
    if (s.kind === 'image') return !!(s.el?.complete && s.el?.naturalWidth > 0) || !!s.url;
    const vt = s.stream?.getVideoTracks?.()[0];
    if (vt) return vt.readyState === 'live' && vt.enabled !== false && !vt.muted;
    return true;
  }

  function syncLiveState() {
    const live = isOnAir();
    if (live && !wasLive) {
      silenceSince = 0;
      noVideoSince = 0;
    } else if (!live && wasLive) {
      silenceSince = 0;
      noVideoSince = 0;
      hideAlertBar();
    }
    wasLive = live;
  }

  let onBarClick = null;
  function ensureAlertBar() {
    let bar = $('#live-alert-bar');
    if (bar) return bar;
    const host = $('#program') || document.body;
    bar = document.createElement('div');
    bar.id = 'live-alert-bar';
    bar.className = 'live-alert-bar';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');
    bar.hidden = true;
    host.appendChild(bar);
    onBarClick = (e) => {
      const act = e.target.closest('[data-la-act]');
      if (!act) return;
      const id = act.dataset.laId || '';
      const kind = act.dataset.laAct;
      if (kind === 'snooze') {
        snoozeUntil.set(id, Date.now() + 30_000);
        check();
      } else if (kind === 'unmute') {
        if (!S.local.micOn) toggleHostMic?.();
        else mixer.setMuted('host:mic', false);
        mutedTalkSince = 0;
        toast?.(T('Microfone ligado!'), 'ok');
      } else if (kind === 'audio') {
        openAudioTab?.();
      } else if (kind === 'trim') {
        const mic = mixer.sources.get('host:mic');
        const micMuted = !S.local.micOn || !!mic?.muted;
        if (mic && !micMuted && mic.volume > 0.35) {
          const next = Math.max(0.25, +(mic.volume * 0.708).toFixed(2));
          mixer.setVolume('host:mic', next);
          if (!mixer.voiceLevelOf?.('host:mic')) mixer.setVoiceLevel?.('host:mic', true);
          toast?.(`${T('Microfone reduzido para')} ${Math.round(next * 100)}% ${T('e nivelador ativado.')}`, 'ok');
        } else {
          const nextM = Math.max(0.3, +((mixer.master ?? 1) * 0.708).toFixed(2));
          mixer.setMaster(nextM);
          toast?.(`${T('Master reduzido para')} ${Math.round(nextM * 100)}%.`, 'ok');
        }
        clipTimes = [];
        snoozeUntil.set('clip', Date.now() + 8_000);
        check();
      } else if (kind === 'safe') {
        setSafeMode?.(true);
        snoozeUntil.set('novideo', Date.now() + 15_000);
        check();
      } else if (kind === 'autofb') {
        setAutoFallback(!autoFallback);
        toast?.(autoFallback ? T('Cena segura automática ativada (se a câmera cair por 3s).') : T('Cena segura automática desativada.'), 'ok');
        check();
      }
    };
    bar.addEventListener('click', onBarClick);
    return bar;
  }

  let lastBarHtml = '';
  function hideAlertBar() {
    const bar = $('#live-alert-bar');
    if (bar && !bar.hidden) {
      bar.hidden = true;
      lastBarHtml = '';
    }
  }

  function paintAlerts(alerts) {
    if (document.hidden) return;
    const bar = ensureAlertBar();
    if (!alerts.length) {
      hideAlertBar();
      return;
    }
    const shown = alerts.slice(0, 2);
    const html = shown.map((a) => `
      <div class="la-pill is-${a.lvl}">
        <span class="la-ico" aria-hidden="true">${a.ico}</span>
        <span class="la-txt">${esc(a.msg)}</span>
        ${a.btn ? `<button type="button" class="la-btn" data-la-act="${a.btn.act}" data-la-id="${a.id}">${esc(a.btn.label)}</button>` : ''}
        ${a.extra ? `<button type="button" class="la-btn ghost" data-la-act="${a.extra.act}" data-la-id="${a.id}" title="${esc(a.extra.title || '')}">${esc(a.extra.label)}</button>` : ''}
        <button type="button" class="la-x" data-la-act="snooze" data-la-id="${a.id}" title="${T('Dispensar por 30 s')}" aria-label="${T('Dispensar')}">✕</button>
      </div>`).join('');
    if (html !== lastBarHtml) {
      bar.innerHTML = html;
      lastBarHtml = html;
    }
    bar.hidden = false;
  }

  function check() {
    syncLiveState();
    const live = isOnAir();
    const safe = !!isSafeOn?.();
    const now = Date.now();
    const isSnoozed = (id) => (snoozeUntil.get(id) || 0) > now;
    const alerts = [];

    // 1) "Você está falando no mudo!" (ignora quando aba oculta e fora do ar)
    const micSrc = mixer.sources.get('host:mic');
    const micMuted = !S.local.micOn || !!micSrc?.muted;
    if (!document.hidden && micSrc && micMuted && !isSnoozed('muted-talk')) {
      const pre = mixer.micPreLevelDb?.() || { rms: -90, peak: -90 };
      if (pre.rms > -36 || pre.peak > -26) {
        mutedTalkSince ||= now;
        if (now - mutedTalkSince >= 2000) {
          alerts.push({
            id: 'muted-talk',
            lvl: 'warn',
            ico: '🎙',
            msg: T('Você está falando no mudo!'),
            btn: { act: 'unmute', label: T('Desmutar') },
          });
        }
      } else {
        mutedTalkSince = 0;
      }
    } else {
      mutedTalkSince = 0;
    }

    // 2) "Áudio clipando (0 dB)"
    const pgmLR = mixer.programDb?.() || [{ peak: -90 }, { peak: -90 }];
    const pgmPeak = Math.max(pgmLR[0]?.peak ?? -90, pgmLR[1]?.peak ?? -90);
    const micPeak = micSrc && !micMuted ? (mixer.levelDb?.('host:mic')?.peak ?? -90) : -90;
    if (Math.max(pgmPeak, micPeak) >= -0.3) clipTimes.push(now);
    clipTimes = clipTimes.filter((t0) => now - t0 <= 4000);
    if (live && clipTimes.length >= 3 && !isSnoozed('clip')) {
      alerts.push({
        id: 'clip',
        lvl: 'err',
        ico: '⚠',
        msg: T('Áudio clipando (0 dB)!'),
        btn: { act: 'trim', label: T('Reduzir −3 dB') },
      });
    }

    // 3) "Silêncio no programa (8s+)"
    if (live && !safe && !S.ftb && !mixer.masterMuted && !mixer.safeMuted && !isSnoozed('silence')) {
      if (pgmPeak < -55) {
        silenceSince ||= now;
        if (now - silenceSince >= 8000) {
          alerts.push({
            id: 'silence',
            lvl: 'warn',
            ico: '🔇',
            msg: T('Silêncio no programa (8s+)'),
            btn: { act: 'audio', label: T('Ver áudio') },
          });
        }
      } else {
        silenceSince = 0;
      }
    } else {
      silenceSince = 0;
    }

    // 4) "Câmera caiu no ar" (funciona mesmo em segundo plano para autoFallback!)
    if (live && !safe && !S.ftb && !isSnoozed('novideo')) {
      const rawIds = S.take ? [S.take] : (S.stage || []);
      const ids = resolveSourceIds(rawIds);
      const hasLiveVideo = ids.some(sourceHasLiveVideo);
      if (!hasLiveVideo) {
        noVideoSince ||= now;
        if (now - noVideoSince >= 3000) {
          if (autoFallback) {
            setSafeMode?.(true);
            noVideoSince = 0;
            toast?.(T('Câmera caiu no ar — Cena Segura ativada automaticamente.'), 'warn');
          } else {
            alerts.push({
              id: 'novideo',
              lvl: 'err',
              ico: '📷',
              msg: T('Sem vídeo no ar!'),
              btn: { act: 'safe', label: T('Cena segura') },
              extra: { act: 'autofb', label: T('Auto'), title: T('Ativar troca automática para Cena Segura se a câmera cair') },
            });
          }
        }
      } else {
        noVideoSince = 0;
      }
    } else {
      noVideoSince = 0;
    }

    paintAlerts(alerts);
  }

  function mount() {
    if (!timer) timer = setInterval(check, 500);
  }

  function destroy() {
    if (timer) clearInterval(timer);
    timer = 0;
    const bar = $('#live-alert-bar');
    if (bar) {
      if (onBarClick) bar.removeEventListener('click', onBarClick);
      bar.remove();
    }
    onBarClick = null;
  }

  return { mount, destroy, syncLiveState, setAutoFallback, getAutoFallback: () => autoFallback };
}
