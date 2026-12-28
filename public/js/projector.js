// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Projetor (como o "projetor em tela cheia" do OBS): janela aberta pelo estúdio que mostra o programa, o vertical ou a
// prévia da mesa num monitor/TV/saída HDMI. Não usa WebRTC nem codifica nada: pega a MediaStream direto da janela do
// estúdio (mesma origem, mesmo processo), então não pesa e não tem atraso. Se o estúdio recarregar, retoma sozinho.
const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const rawSrc = params.get('src') || 'pgm';
const isSource = rawSrc.startsWith('src:');
const isScene = rawSrc.startsWith('scene:');
const src = ['pgm', 'vpgm', 'pvw'].includes(rawSrc) || isSource || isScene ? rawSrc : 'pgm';
const LABEL = { pgm: 'PGM', vpgm: 'VERTICAL', pvw: 'PRÉVIA' };
const PREF = `castdeck.projector.${src}`;
const video = $('#pj-video');
let curV = null;
let curA = null;
let curLabel = LABEL[src] || (isScene ? 'CENA' : 'FONTE');
const prefs = (() => {
  try {
    return JSON.parse(localStorage.getItem(PREF) || '{}');
  } catch {
    return {};
  }
})();
const savePrefs = () => {
  try {
    localStorage.setItem(PREF, JSON.stringify(prefs));
  } catch {}
};

function syncTag(label = curLabel) {
  curLabel = label || curLabel;
  document.title = `Projetor ${isSource || isScene ? '· ' + curLabel : curLabel} — CastDeck`;
  const tag = $('#pj-tag');
  tag.textContent = curLabel;
  tag.classList.toggle('pvw', src === 'pvw');
  tag.classList.toggle('v', src === 'vpgm');
  tag.classList.toggle('src', isSource);
  tag.classList.toggle('scene', isScene);
}
syncTag();

function status(title, msg) {
  const st = $('#pj-status');
  if (!title) return (st.hidden = true);
  st.hidden = false;
  st.querySelector('b').textContent = title;
  $('#pj-msg').textContent = msg || '';
}

// pergunta ao estúdio qual é a trilha atual (ela muda quando o estúdio recarrega ou troca de qualidade)
function poll() {
  let op = null;
  try {
    op = window.opener && !window.opener.closed ? window.opener : null;
  } catch {}
  if (!op) {
    video.srcObject = null;
    curV = curA = null;
    return status('O estúdio foi fechado', 'Abra o estúdio de novo e use o botão Projetor.');
  }
  let t = null;
  try {
    const api = op.__castdeckProjector;
    api?.hello(src, window); // o estúdio sabe que este projetor está aberto (mantém o vertical renderizando, por exemplo)
    t = api?.get(src) || null;
  } catch {}
  const v = t?.v && t.v.readyState === 'live' ? t.v : null;
  const a = t?.a && t.a.readyState === 'live' ? t.a : null;
  if ((isSource || isScene) && t?.label && t.label !== curLabel) syncTag(t.label);
  if (!v) {
    if (curV) video.srcObject = null;
    curV = curA = null;
    return status(
      'Sem sinal',
      src === 'pvw'
        ? 'Ligue a mesa de corte no estúdio para ver a prévia.'
        : isScene
          ? 'Esta cena foi removida ou não tem sinal disponível no momento.'
          : isSource
            ? 'Esta fonte está com a câmera desligada ou sem sinal no momento.'
            : 'Aguardando o estúdio…',
    );
  }
  if (v !== curV || a !== curA) {
    curV = v;
    curA = a;
    // MediaStream criada nesta janela com as trilhas do estúdio: a mesma imagem, sem cópia nem codificação
    video.srcObject = new MediaStream([v, a].filter(Boolean));
    video.play().catch(() => {
      // política de autoplay: com som pode ser bloqueado até um clique nesta janela; a imagem não pode parar
      if (video.muted) return;
      video.muted = true;
      video.play().catch(() => {});
      $('#pj-audio').classList.remove('on');
      $('#pj-audio').textContent = 'Clique para ligar o som';
    });
  }
  status(video.readyState >= 2 ? '' : 'Carregando…', '');
}
video.addEventListener('playing', () => status(''));
setInterval(poll, 1000);
poll();

// ---------- tela cheia (com suporte real a múltiplos monitores via Window Management API) ----------
const wantFs = params.get('fs') === '1';
const targetIdx = params.has('si') ? Number(params.get('si')) : -1;
const targetLabel = params.get('sl') || (targetIdx >= 0 ? `Tela ${targetIdx + 1}` : '');
const targetBounds = params.has('sx') && params.has('sw')
  ? { x: Number(params.get('sx')) || 0, y: Number(params.get('sy')) || 0, w: Number(params.get('sw')) || 0, h: Number(params.get('sh')) || 0 }
  : null;
let targetScreen = null;

function moveToTargetBounds() {
  if (!targetBounds || !(targetBounds.w > 0 && targetBounds.h > 0)) return;
  try {
    window.moveTo(Math.round(targetBounds.x), Math.round(targetBounds.y));
    window.resizeTo(Math.round(targetBounds.w), Math.round(targetBounds.h));
  } catch {}
}

async function resolveTargetScreen() {
  if (targetScreen) return targetScreen;
  // 1) Tenta pegar direto do ScreenDetailed guardado pelo estúdio (mesmo processo/origem!)
  try {
    const opTarget = window.opener && !window.opener.closed ? window.opener.__castdeckProjectorTarget : null;
    if (opTarget?.screen && (!targetLabel || opTarget.label === targetLabel || opTarget.index === targetIdx)) {
      targetScreen = opTarget.screen;
      return targetScreen;
    }
  } catch {}
  // 2) Fallback: consulta getScreenDetails() nesta própria janela
  if ('getScreenDetails' in window) {
    try {
      const d = await window.getScreenDetails();
      const screens = d?.screens || [];
      if (targetIdx >= 0 && screens[targetIdx]) {
        targetScreen = screens[targetIdx];
        return targetScreen;
      }
      if (targetLabel) {
        const hit = screens.find((s) => s.label === targetLabel);
        if (hit) { targetScreen = hit; return targetScreen; }
      }
    } catch {}
  }
  return null;
}

const isFs = () => !!document.fullscreenElement;
async function enterTargetFs() {
  moveToTargetBounds();
  const scr = await resolveTargetScreen();
  const opts = scr ? { screen: scr, navigationUI: 'hide' } : { navigationUI: 'hide' };
  try {
    await document.documentElement.requestFullscreen(opts);
    return true;
  } catch {
    // Alguns drivers/versões recusam `screen` se o objeto veio de outra janela; tenta sem `screen` já posicionado no monitor 2!
    try {
      moveToTargetBounds();
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      return true;
    } catch {
      return false;
    }
  }
}
async function toggleFs() {
  try {
    if (isFs()) await document.exitFullscreen();
    else await enterTargetFs();
  } catch {}
}
function syncFs() {
  const fsNow = isFs();
  $('#pj-fs').textContent = fsNow ? 'Sair da tela cheia' : 'Tela cheia';
  const prompt = $('#pj-fs-prompt');
  if (prompt) prompt.hidden = fsNow || !wantFs;
  if (fsNow) $('#pj-hint').hidden = true;
}
document.addEventListener('fullscreenchange', syncFs);
document.addEventListener('pointerdown', (e) => {
  if (wantFs && !isFs() && !e.target.closest('.bar')) {
    enterTargetFs().then(syncFs);
  }
});
document.addEventListener('dblclick', (e) => {
  if (!e.target.closest('.bar')) toggleFs();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'f' || e.key === 'F') toggleFs();
});
$('#pj-fs').onclick = toggleFs;
$('#pj-close').onclick = () => window.close();

// Botão grande de 1 clique se o navegador bloquear fullscreen automático sem clique dentro do pop-up
const fsPrompt = $('#pj-fs-prompt');
if (fsPrompt) {
  const fsPromptLabel = $('#pj-fs-prompt-txt');
  if (fsPromptLabel && targetLabel) {
    const t = (s) => window.CDi18n?.t?.(s) ?? s;
    fsPromptLabel.textContent = `${t('Clique para tela cheia em')} ${targetLabel}`;
  }
  fsPrompt.onclick = async () => {
    await enterTargetFs();
    syncFs();
  };
}

if (wantFs) {
  moveToTargetBounds();
  setTimeout(moveToTargetBounds, 100);
  setTimeout(moveToTargetBounds, 350);
  // Tenta entrar automaticamente em tela cheia no monitor escolhido!
  (async () => {
    const ok = await enterTargetFs();
    if (!ok) {
      await new Promise((r) => setTimeout(r, 250));
      moveToTargetBounds();
      await enterTargetFs();
    }
    syncFs();
  })();
} else {
  // sem a permissão de janelas, o navegador abre como janela comum: mostra a dica por alguns segundos
  setTimeout(() => {
    syncFs();
    if (!isFs()) setTimeout(() => ($('#pj-hint').hidden = true), 6000);
  }, 600);
}

// ---------- barra e cursor somem quando o mouse para ----------
let idleT = 0;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleT);
  idleT = setTimeout(() => document.body.classList.add('idle'), 2500);
}
for (const ev of ['mousemove', 'pointerdown', 'keydown']) document.addEventListener(ev, wake, { passive: true });
wake();

// ---------- áudio (desligado por padrão: microfone + caixa da TV na mesma sala dá microfonia) ----------
async function fillSinks() {
  const sel = $('#pj-sink');
  if (!video.setSinkId || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const outs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput');
    if (outs.length < 2) return;
    sel.innerHTML = outs.map((d, i) => `<option value="${d.deviceId}">${(d.label || `Saída ${i + 1}`).replace(/[<>&"]/g, '')}</option>`).join('');
    if (prefs.sink && outs.some((d) => d.deviceId === prefs.sink)) sel.value = prefs.sink;
    sel.hidden = false;
    await video.setSinkId(sel.value).catch(() => {});
  } catch {}
}
function setAudio(on) {
  video.muted = !on;
  prefs.audio = on;
  savePrefs();
  const b = $('#pj-audio');
  b.classList.toggle('on', on);
  b.textContent = on ? 'Som ligado' : 'Som desligado';
  if (on) {
    video.play().catch(() => {});
    fillSinks();
  } else $('#pj-sink').hidden = true;
}
$('#pj-audio').onclick = () => setAudio(video.muted);
$('#pj-sink').onchange = (e) => {
  prefs.sink = e.target.value;
  savePrefs();
  video.setSinkId?.(e.target.value).catch(() => {});
};
setAudio(!!prefs.audio);
