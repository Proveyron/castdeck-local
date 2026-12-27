// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Janela separada do Cast AR: o motor de tracking e os canvases permanecem no estúdio principal
// (zero queda de FPS se mover para outro monitor ou fechar a janela); aqui roda a interface completa.

const root = document.getElementById('car-popout-root');
const closedEl = document.getElementById('car-popout-closed');

let unmount = null;
let watchTimer = 0;

function showClosed() {
  if (root) root.hidden = true;
  if (closedEl) closedEl.hidden = false;
  clearInterval(watchTimer);
  watchTimer = 0;
}

function boot() {
  const opener = window.opener;
  const castAr = opener && !opener.closed ? opener.__castdeck?.castAr : null;
  if (!castAr || typeof castAr.mountPopout !== 'function') {
    showClosed();
    return;
  }
  try {
    root.hidden = false;
    closedEl.hidden = true;
    unmount = castAr.mountPopout(root, window);
  } catch (err) {
    console.error('[ar-popout] falha ao montar Cast AR:', err);
    showClosed();
    return;
  }
  watchTimer = setInterval(() => {
    if (!window.opener || window.opener.closed) {
      unmount?.();
      unmount = null;
      showClosed();
    }
  }, 1200);
}

const cleanup = () => {
  clearInterval(watchTimer);
  watchTimer = 0;
  try { unmount?.(); } catch {}
  unmount = null;
};

window.addEventListener('pagehide', cleanup);
window.addEventListener('beforeunload', cleanup);
boot();
