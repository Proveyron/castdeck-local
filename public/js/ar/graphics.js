// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Motor de renderização 1280×720 RGBA do Cast AR:
// Logo 3D, Placa / Gramado, Placar AR, GC / Lower Third, Confronto, Imagem AR e Pack Esportivo (31 modalidades).

import { buildEmblem, drawRelief } from './emblem3d.js';
import { CATALOG, INCIDENTS, clockText as sportClockText, isSoccer, preset, scenesFor } from './sports-pack.js';

export const AR_W = 1280;
export const AR_H = 720;

const FONT_HEAD = '"Outfit", "Inter", system-ui, sans-serif';
const FONT_BODY = '"Inter", "Outfit", system-ui, sans-serif';
const BLACK = '#07101c';
const STEEL = '#9aaabc';
const WHITE = '#f8fafc';
const GOLD = '#ffd676';

/** Catálogo dos 7 tipos gráficos disponíveis no Cast AR. */
export const AR_TYPES = [
  { id: 'logo3d', label: 'Logo 3D', desc: 'Emblema extrudado em relevo 3D (PNG/WebP, escudo ou sigla).', hud: false },
  { id: 'banner', label: 'Placa / Gramado', desc: 'Tapete ou placa de patrocinador/arena pronta para perspectiva.', hud: false },
  { id: 'scoreboard', label: 'Placar AR', desc: 'Placar ao vivo sincronizado com o módulo Sports do CastDeck.', hud: true },
  { id: 'lower', label: 'GC / Lower Third', desc: 'Lower third moderno em vidro com foto/sigla, título e tag.', hud: true },
  { id: 'versus', label: 'Confronto', desc: 'Cartão VS com escudos 3D dos times ou do Pack Esportivo.', hud: false },
  { id: 'image', label: 'Imagem AR', desc: 'PNG/WebP transparente posicionado diretamente em realidade aumentada.', hud: false },
  { id: 'sport', label: 'Pack Esportivo (31)', desc: '17 cenas gráficas e 31 modalidades esportivas integradas.', hud: false },
];

/** Indica se o tipo gráfico deve ficar travado na tela quando "Placar e GC fixos" está ativo. */
export const isHudType = (type) => type === 'scoreboard' || type === 'lower';

const PERIODS = {
  pre: { label: 'PRÉ-JOGO', fixed: '00:00' },
  t1: { label: '1º TEMPO', timed: true },
  ht: { label: 'INTERVALO', fixed: 'INT' },
  t2: { label: '2º TEMPO', timed: true },
  et1: { label: 'PRORROGAÇÃO', timed: true },
  et2: { label: 'PRORROGAÇÃO', timed: true },
  pen: { label: 'PÊNALTIS', fixed: 'PÊN' },
  ft: { label: 'FIM DE JOGO', fixed: 'FIM' },
};

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const cap = (x) => String(x ?? '').toUpperCase();
const pad2 = (n) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
const mmss = (sec) => `${pad2(sec / 60)}:${pad2(sec % 60)}`;
const safeHex = (col, fallback = '#7c5cff') => (typeof col === 'string' && /^#[0-9a-f]{3,8}$/i.test(col) ? col : fallback);
const abbrOf = (n, fallback = 'AR') =>
  String(n || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 3)
    .toUpperCase() || fallback;
const initialsOf = (name, fallback = 'AR') => {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return fallback;
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

function makeCanvas(w = AR_W, h = AR_H) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Caches limitados para manter 60 fps sem vazar memória ao editar textos/cores/imagens.
const imgCache = new Map();
const imgIds = new WeakMap();
let nextImgId = 1;
const emblemCache = new Map();
const cardCache = { key: '', cards: [] };
let fallbackProjectCache = null;

function imageCacheId(im) {
  if (!im || typeof im !== 'object') return 'none';
  let id = imgIds.get(im);
  if (!id) {
    id = nextImgId++;
    imgIds.set(im, id);
  }
  return id;
}

function setBounded(map, key, val, limit = 32) {
  if (map.size >= limit && !map.has(key)) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
  map.set(key, val);
  return val;
}

function loadCachedImg(data) {
  if (!data || typeof data !== 'string') return null;
  if (typeof Image === 'undefined') return null;
  let im = imgCache.get(data);
  if (!im) {
    im = new Image();
    im.src = data;
    setBounded(imgCache, data, im, 48);
  }
  return im;
}

function hasDrawableImg(im) {
  return !!(im && ((im.naturalWidth || 0) > 0 || (im.width || 0) > 0));
}

function cachedEmblem({ img = null, imgKey = '', label = 'AR', color = '#7c5cff', accent = '#22d3ee', shape = 'shield', size = 224 }) {
  const ready = hasDrawableImg(img);
  const iw = ready ? img.naturalWidth || img.width || 0 : 0;
  const ih = ready ? img.naturalHeight || img.height || 0 : 0;
  const srcToken = ready ? `${imgKey || imageCacheId(img)}:${iw}x${ih}` : 'vec';
  const key = `${srcToken}|${label}|${color}|${accent}|${shape}|${size}`;
  const hit = emblemCache.get(key);
  if (hit) return hit;
  const built = buildEmblem({ img: ready ? img : null, label, color, accent, shape, size });
  return setBounded(emblemCache, key, built, 24);
}

/**
 * Lê de forma segura `S.brand.sports` e `S.brand.teams` do CastDeck (com valores padrão caso ausente).
 */
export function readCastDeckSports(S) {
  const rawTeams = Array.isArray(S?.brand?.teams) ? S.brand.teams : [];
  const rawSports = S?.brand?.sports || {};
  const defHome = { id: '', name: 'Time A', abbr: 'TMA', color: '#16a34a', logo: '', coach: '', players: [] };
  const defAway = { id: '', name: 'Time B', abbr: 'TMB', color: '#2563eb', logo: '', coach: '', players: [] };

  const resolveTeam = (side, idx, def) => {
    const slot = rawSports[side] || {};
    const found = slot.tid ? rawTeams.find((t) => t && t.id === slot.tid) : null;
    const t = found || rawTeams[idx] || {};
    const rawName = t.name || slot.name || '';
    const name = String(rawName || def.name).slice(0, 48);
    return {
      id: String(t.id || ''),
      name,
      abbr: String(t.abbr || slot.abbr || (rawName ? abbrOf(rawName, def.abbr) : def.abbr)).slice(0, 4).toUpperCase(),
      color: safeHex(t.color || slot.color, def.color),
      logo: typeof (t.logo || slot.logo) === 'string' ? t.logo || slot.logo : '',
      coach: String(t.coach || ''),
      players: Array.isArray(t.players) ? t.players : [],
      score: Math.max(0, Math.floor(num(slot.score, idx === 0 ? 1 : 0))),
    };
  };

  const home = resolveTeam('home', 0, defHome);
  const away = resolveTeam('away', 1, defAway);

  const periodId = PERIODS[rawSports.period] ? rawSports.period : 't1';
  const per = PERIODS[periodId];
  const half = Math.max(1, num(rawSports.half, 45));
  const et = Math.max(1, num(rawSports.et, 15));
  const mode = rawSports.mode === 'down' ? 'down' : 'up';
  const stopAtZero = rawSports.stopAtZero !== false;
  const base = Math.max(0, num(rawSports.base, 0));
  const runAt = num(rawSports.runAt, 0);
  const ms = base + (runAt > 0 ? Math.max(0, Date.now() - runAt) : 0);

  const H = half * 60;
  const E = et * 60;
  const span = { t1: [0, H], t2: [H, 2 * H], et1: [2 * H, 2 * H + E], et2: [2 * H + E, 2 * H + 2 * E] }[periodId];
  let clock = per.fixed || '00:00';
  if (per.fixed && periodId === 'pre' && mode === 'down') {
    clock = mmss(H);
  } else if (span) {
    const [a, b] = span;
    if (mode === 'down') {
      const rem = b * 1000 - ms;
      clock = rem > 0 ? mmss(Math.ceil(rem / 1000)) : stopAtZero ? '00:00' : '+' + mmss(Math.floor(-rem / 1000));
    } else {
      const sec = Math.floor(ms / 1000);
      clock = sec >= b ? `${Math.floor(b / 60)}+${Math.floor((sec - b) / 60) + 1}'` : mmss(Math.max(a, sec));
    }
  }

  return {
    comp: String(rawSports.comp || 'AO VIVO').trim().slice(0, 48) || 'AO VIVO',
    periodId,
    periodLabel: per.label,
    clock,
    running: runAt > 0,
    home,
    away,
  };
}

// ---------- Primitivas de desenho ----------

function poly(ctx, pts, fillCol, strokeCol, lw = 1) {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]);
    else ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
  if (fillCol) {
    ctx.fillStyle = fillCol;
    ctx.fill();
  }
  if (strokeCol) {
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

function roundRect(ctx, x, y, w, h, r = 12, fillCol, strokeCol, lw = 1) {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
  if (fillCol) {
    ctx.fillStyle = fillCol;
    ctx.fill();
  }
  if (strokeCol) {
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

function fillRect(ctx, x, y, w, h, col) {
  ctx.fillStyle = col;
  ctx.fillRect(x, y, w, h);
}

function vGrad(ctx, y, h, stops) {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  for (const [pos, col] of stops) g.addColorStop(pos, col);
  return g;
}

function drawText(ctx, msg, x, y, size, style = WHITE, align = 'center', max = 1000, weight = 800, family = FONT_HEAD) {
  ctx.fillStyle = style;
  ctx.font = `${weight} ${Math.max(8, size)}px ${family}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(String(msg ?? ''), x, y, Math.max(10, max));
}

function big(ctx, msg, x, y, size = 62, col = WHITE, max = 1000, align = 'center') {
  drawText(ctx, cap(msg), x, y, size, col, align, max, 900, FONT_HEAD);
}

function txt(ctx, msg, x, y, size = 22, col = WHITE, max = 1000, align = 'center') {
  drawText(ctx, cap(msg), x, y, size, col, align, max, 700, FONT_BODY);
}

function chamferPanel(ctx, x, y, w, h, col = BLACK, d = 15, strokeCol = 'rgba(255,255,255,0.16)') {
  poly(
    ctx,
    [
      [x + d, y],
      [x + w, y],
      [x + w, y + h - d],
      [x + w - d, y + h],
      [x, y + h],
      [x, y + d],
    ],
    col,
    strokeCol,
    1.25,
  );
}

function drawFitImage(ctx, im, x, y, w, h) {
  if (!hasDrawableImg(im)) return false;
  const iw = im.naturalWidth || im.width;
  const ih = im.naturalHeight || im.height;
  const f = Math.min(w / iw, h / ih);
  ctx.drawImage(im, x + (w - iw * f) * 0.5, y + (h - ih * f) * 0.5, iw * f, ih * f);
  return true;
}

function drawCoverPhoto(ctx, im, name, x, y, w, h, accent = '#7c5cff', focusY = 0.25) {
  if (hasDrawableImg(im)) {
    const iw = im.naturalWidth || im.width;
    const ih = im.naturalHeight || im.height;
    const sw = Math.min(iw, (ih * w) / h);
    const sh = (sw * h) / w;
    const sx = (iw - sw) * 0.5;
    const sy = clamp((ih - sh) * focusY, 0, Math.max(0, ih - sh));
    ctx.drawImage(im, sx, sy, sw, sh, x, y, w, h);
    return;
  }
  ctx.fillStyle = vGrad(ctx, y, h, [
    [0, '#182538'],
    [1, '#0d1522'],
  ]);
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = accent + '26';
  ctx.beginPath();
  ctx.arc(x + w * 0.5, y + h * 0.44, Math.min(w, h) * 0.34, 0, Math.PI * 2);
  ctx.fill();
  drawText(ctx, initialsOf(name), x + w * 0.5, y + h * 0.45, Math.min(w, h) * 0.34, '#cbd5e1', 'center', w * 0.86, 800, FONT_HEAD);
}

// ---------- Cenas 1–6: CastDeck nativo ----------

function drawLogo3D(ctx, state, t, opts, ease) {
  const accent = safeHex(state.accent, '#7c5cff');
  const color = safeHex(state.color, accent);
  const logoSize = clamp(num(state.logoSize, 100), 40, 160);
  const px = (440 * logoSize) / 100;
  const label = String(state.logoLabel || state.title || 'AR').trim().slice(0, 6) || 'AR';
  const shape = state.shape === 'plate' ? 'plate' : 'shield';
  const emblem =
    opts.emblem ||
    cachedEmblem({
      img: opts.customImg,
      imgKey: state.customImgKey || (typeof state.customImg === 'string' ? state.customImg.slice(0, 96) : ''),
      label,
      color,
      accent,
      shape,
    });

  if (opts.grassMode) {
    ctx.drawImage(emblem.art, AR_W * 0.5 - px * 0.5, AR_H * 0.5 - px * 0.5, px, px);
    return;
  }

  const baseAngle = clamp(num(state.angle, -18), -65, 65);
  const motion = state.motion !== false;
  const angle = clamp(baseAngle + (motion ? Math.sin(t * 1.06) * 23 : 0) + (1 - ease) * -38, -78, 78);
  const depth = clamp(num(state.depth, 34), 0, 80);
  const bob = motion ? Math.sin(t * 1.9) * 6 : 0;

  // Sombra suave de contato no piso.
  ctx.save();
  ctx.translate(640, 594);
  ctx.scale(1, 0.12);
  const sh = ctx.createRadialGradient(0, 0, 0, 0, 0, 285);
  sh.addColorStop(0, 'rgba(0,0,0,0.68)');
  sh.addColorStop(1, 'rgba(0,0,0,0)');
  fillRect(ctx, -300, -300, 600, 600, sh);
  ctx.restore();

  drawRelief(ctx, emblem, 640, 344 + bob, px, angle, depth);
}

function drawBanner(ctx, state, t, opts) {
  const accent = safeHex(state.accent, '#7c5cff');
  const sp = opts.castDeckSports || readCastDeckSports(opts.S);
  const title = String(state.title || state.bannerText || sp.comp || 'CASTDECK LIVE').trim() || 'CASTDECK LIVE';
  const subtitle = String(state.subtitle || 'TRANSMISSÃO AO VIVO').trim();
  const tag = String(state.tag || '').trim();
  const isTurf = state.bannerStyle === 'turf';

  const w = 920;
  const h = 196;
  const x = (AR_W - w) * 0.5;
  const y = (AR_H - h) * 0.5;

  ctx.save();
  // Moldura chanfrada tipo tapete de gramado ou placa LED de arena.
  const pts = isTurf
    ? [
        [x + 18, y],
        [x + w - 18, y],
        [x + w, y + h],
        [x, y + h],
      ]
    : [
        [x + 26, y],
        [x + w, y],
        [x + w, y + h - 26],
        [x + w - 26, y + h],
        [x, y + h],
        [x, y + 26],
      ];

  poly(
    ctx,
    pts,
    isTurf ? 'rgba(10, 18, 30, 0.86)' : 'rgba(8, 12, 22, 0.94)',
    isTurf ? 'rgba(255,255,255,0.68)' : 'rgba(255,255,255,0.22)',
    isTurf ? 4 : 2,
  );
  ctx.save();
  ctx.clip();

  // Reflexo diagonal suave animado.
  const sheenX = ((t * 140) % (w + 460)) - 230;
  const sg = ctx.createLinearGradient(x + sheenX, y, x + sheenX + 180, y + h);
  sg.addColorStop(0, 'rgba(255,255,255,0)');
  sg.addColorStop(0.5, 'rgba(255,255,255,0.09)');
  sg.addColorStop(1, 'rgba(255,255,255,0)');
  fillRect(ctx, x, y, w, h, sg);

  // Barras de destaque e chevrons laterais.
  fillRect(ctx, x, y, w, 7, accent);
  fillRect(ctx, x, y + h - 9, w, 9, accent);
  for (let i = 0; i < 3; i++) {
    const cx = x + w - 58 + i * 16;
    poly(
      ctx,
      [
        [cx, y + 20],
        [cx + 10, y + 20],
        [cx - 8, y + h - 20],
        [cx - 18, y + h - 20],
      ],
      accent + (i === 0 ? 'cc' : i === 1 ? '66' : '33'),
    );
  }

  let textX = x + w * 0.5;
  let align = 'center';
  let maxW = w - 120;
  if (hasDrawableImg(opts.customImg)) {
    drawFitImage(ctx, opts.customImg, x + 42, y + 32, 132, 132);
    fillRect(ctx, x + 194, y + 40, 2, h - 80, 'rgba(255,255,255,0.2)');
    textX = x + 224;
    align = 'left';
    maxW = w - 296;
  }

  if (tag) {
    drawText(ctx, cap(tag), textX, y + 42, 18, accent, align, maxW, 800, FONT_BODY);
  }
  big(ctx, title, textX, y + (subtitle ? (tag ? 98 : 84) : 102), title.length > 16 ? 54 : 68, WHITE, maxW, align);
  if (subtitle) {
    drawText(ctx, cap(subtitle), textX, y + (tag ? 150 : 144), 22, '#cbd5e1', align, maxW, 700, FONT_BODY);
  }
  ctx.restore();
  ctx.restore();
}

function drawScoreboard(ctx, state, opts) {
  const accent = safeHex(state.accent, '#7c5cff');
  const sp = opts.castDeckSports || readCastDeckSports(opts.S);
  const x = 48;
  const y = 92;
  const rowH = 56;
  const compW = Math.min(260, Math.max(150, sp.comp.length * 10 + 44));
  const homeW = 196;
  const scoreW = 118;
  const awayW = 196;
  const timeW = 166;
  const totalW = homeW + scoreW + awayW + timeW;

  // Faixa superior de competição.
  roundRect(ctx, x, y - 28, compW, 28, 7, accent, null);
  drawText(ctx, cap(sp.comp), x + compW * 0.5, y - 14, 13, '#050912', 'center', compW - 18, 900, FONT_BODY);

  // Corpo em vidro escuro.
  roundRect(ctx, x, y, totalW, rowH, 12, 'rgba(8, 12, 22, 0.92)', 'rgba(255,255,255,0.18)', 1.5);
  ctx.save();
  roundRect(ctx, x, y, totalW, rowH, 12);
  ctx.clip();

  // Mandante.
  fillRect(ctx, x, y, 8, rowH, sp.home.color);
  const hLogo = loadCachedImg(sp.home.logo);
  if (hasDrawableImg(hLogo)) {
    drawFitImage(ctx, hLogo, x + 16, y + 10, 36, 36);
  } else {
    roundRect(ctx, x + 16, y + 12, 38, 32, 6, sp.home.color + '33', sp.home.color, 1.5);
    drawText(ctx, sp.home.abbr.slice(0, 3), x + 35, y + 29, 11, WHITE, 'center', 34, 900, FONT_HEAD);
  }
  drawText(ctx, cap(sp.home.abbr || sp.home.name), x + 64, y + 29, 26, WHITE, 'left', homeW - 76, 800, FONT_HEAD);

  // Placar central.
  const sx = x + homeW;
  fillRect(ctx, sx, y, scoreW, rowH, 'rgba(255,255,255,0.06)');
  drawText(ctx, `${sp.home.score}  –  ${sp.away.score}`, sx + scoreW * 0.5, y + 29, 30, WHITE, 'center', scoreW - 12, 900, FONT_HEAD);
  fillRect(ctx, sx, y + rowH - 3, scoreW, 3, accent);

  // Visitante.
  const ax = sx + scoreW;
  fillRect(ctx, ax + awayW - 8, y, 8, rowH, sp.away.color);
  const aLogo = loadCachedImg(sp.away.logo);
  if (hasDrawableImg(aLogo)) {
    drawFitImage(ctx, aLogo, ax + awayW - 52, y + 10, 36, 36);
  } else {
    roundRect(ctx, ax + awayW - 54, y + 12, 38, 32, 6, sp.away.color + '33', sp.away.color, 1.5);
    drawText(ctx, sp.away.abbr.slice(0, 3), ax + awayW - 35, y + 29, 11, WHITE, 'center', 34, 900, FONT_HEAD);
  }
  drawText(ctx, cap(sp.away.abbr || sp.away.name), ax + awayW - 64, y + 29, 26, WHITE, 'right', awayW - 76, 800, FONT_HEAD);

  // Relógio e período.
  const tx = ax + awayW;
  fillRect(ctx, tx, y, timeW, rowH, 'rgba(17, 25, 40, 0.96)');
  fillRect(ctx, tx, y + 10, 1, rowH - 20, 'rgba(255,255,255,0.16)');
  drawText(ctx, sp.periodLabel, tx + timeW * 0.5, y + 18, 11, accent, 'center', timeW - 16, 800, FONT_BODY);
  drawText(ctx, sp.clock, tx + timeW * 0.5, y + 38, 22, WHITE, 'center', timeW - 16, 900, FONT_HEAD);

  ctx.restore();
}

function drawLowerThird(ctx, state, opts) {
  const accent = safeHex(state.accent, '#7c5cff');
  const title = String(state.title || 'Nome do Convidado').trim() || 'Nome do Convidado';
  const subtitle = String(state.subtitle || 'Comentarista · CastDeck').trim();
  const tag = String(state.tag || 'AO VIVO').trim();

  const x = 76;
  const y = 516;
  const h = 128;
  const w = 920;

  // Cartão principal translúcido moderno.
  roundRect(ctx, x, y, w, h, 18, 'rgba(8, 12, 22, 0.92)', 'rgba(255,255,255,0.18)', 1.5);
  fillRect(ctx, x, y + 18, 6, h - 36, accent);
  fillRect(ctx, x + 24, y + h - 3, w - 48, 3, accent + 'cc');

  // Foto ou monograma à esquerda.
  const avX = x + 24;
  const avY = y + 16;
  const avS = 96;
  ctx.save();
  roundRect(ctx, avX, avY, avS, avS, 14);
  ctx.clip();
  drawCoverPhoto(ctx, opts.customImg, title, avX, avY, avS, avS, accent, 0.2);
  ctx.restore();
  roundRect(ctx, avX, avY, avS, avS, 14, null, 'rgba(255,255,255,0.22)', 1.5);

  const tx = avX + avS + 26;
  const maxW = w - (avS + 88);

  if (tag) {
    const tagW = clamp(tag.length * 10 + 34, 96, 260);
    roundRect(ctx, tx, y - 16, tagW, 30, 8, accent, null);
    drawText(ctx, cap(tag), tx + tagW * 0.5, y - 1, 13, '#050912', 'center', tagW - 16, 900, FONT_BODY);
  }

  drawText(ctx, title, tx, y + (subtitle ? 50 : 64), title.length > 26 ? 38 : 46, WHITE, 'left', maxW, 800, FONT_HEAD);
  if (subtitle) {
    drawText(ctx, subtitle, tx, y + 92, 22, '#cbd5e1', 'left', maxW, 600, FONT_BODY);
  }
}

function drawVersusCard(ctx, state, t, opts, ease) {
  const accent = safeHex(state.accent, '#7c5cff');
  const sp = opts.sportProject;
  const cds = opts.castDeckSports || readCastDeckSports(opts.S);

  const left = sp
    ? { name: sp.sides[0].name, abbr: sp.sides[0].short, color: sp.sides[0].color, logo: sp.marks?.[1] || '', score: sp.sides[0].score }
    : cds.home;
  const right = sp
    ? { name: sp.sides[1].name, abbr: sp.sides[1].short, color: sp.sides[1].color, logo: sp.marks?.[2] || '', score: sp.sides[1].score }
    : cds.away;
  const title = state.title || (sp ? sp.event : cds.comp);
  const sub = state.subtitle || (sp ? sp.subtitle : `${cds.periodLabel} · ${cds.clock}`);

  // Cabeçalho.
  chamferPanel(ctx, 270, 46, 740, 74, 'rgba(8, 12, 22, 0.94)', 14);
  fillRect(ctx, 290, 46, 700, 3, accent);
  big(ctx, title, 640, 72, 34, WHITE, 680);
  txt(ctx, sub, 640, 102, 14, accent, 640);

  const angleBase = clamp(num(state.angle, -16), -65, 65);
  const spin = state.motion !== false ? Math.sin(t * 1.1) * 18 : 0;
  const sides = [
    { data: left, x: 344, extra: 10 },
    { data: right, x: 936, extra: -10 },
  ];

  for (const s of sides) {
    const col = safeHex(s.data.color, accent);
    const logoImg = loadCachedImg(s.data.logo);
    const emb = cachedEmblem({
      img: logoImg,
      imgKey: s.data.logo ? s.data.logo.slice(0, 96) : '',
      label: s.data.abbr || abbrOf(s.data.name),
      color: col,
      accent,
      shape: 'shield',
    });

    // Sombra suave atrás do escudo.
    ctx.save();
    ctx.translate(s.x, 428);
    ctx.scale(1, 0.16);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 175);
    g.addColorStop(0, col + '66');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    fillRect(ctx, -180, -180, 360, 360, g);
    ctx.restore();

    drawRelief(ctx, emb, s.x, 298 + (state.motion !== false ? Math.sin(t * 1.6 + s.extra) * 5 : 0), 252, clamp(angleBase + spin + s.extra + (1 - ease) * -32, -75, 75), 32);
    chamferPanel(ctx, s.x - 216, 466, 432, 104, 'rgba(8, 12, 22, 0.93)', 14);
    fillRect(ctx, s.x - 190, 466, 380, 5, col);
    big(ctx, s.data.name, s.x, 514, 46, WHITE, 388);
    txt(ctx, s.data.abbr, s.x, 548, 16, col, 220);
  }

  // Emblema VS hexagonal central.
  poly(
    ctx,
    [
      [640, 232],
      [716, 276],
      [716, 368],
      [640, 412],
      [564, 368],
      [564, 276],
    ],
    'rgba(10, 15, 28, 0.96)',
    accent,
    3,
  );
  big(ctx, 'VS', 640, 322, 76, WHITE, 126);

  // Placar compacto na base.
  chamferPanel(ctx, 470, 594, 340, 58, 'rgba(8, 12, 22, 0.92)', 10);
  fillRect(ctx, 488, 648, 304, 4, accent);
  big(ctx, `${left.score}  ×  ${right.score}`, 640, 623, 38, WHITE, 290);
}

function drawCustomImage(ctx, state, t, opts) {
  const accent = safeHex(state.accent, '#7c5cff');
  const bob = state.motion ? Math.sin(t * 1.8) * 6 : 0;
  if (hasDrawableImg(opts.customImg)) {
    if (state.shadow !== false) {
      ctx.save();
      ctx.translate(640, 596);
      ctx.scale(1, 0.11);
      const sh = ctx.createRadialGradient(0, 0, 0, 0, 0, 260);
      sh.addColorStop(0, 'rgba(0,0,0,0.48)');
      sh.addColorStop(1, 'rgba(0,0,0,0)');
      fillRect(ctx, -270, -270, 540, 540, sh);
      ctx.restore();
    }
    drawFitImage(ctx, opts.customImg, 210, 110 + bob, 860, 490);
    return;
  }

  // Placeholder elegante quando o operador ainda não enviou PNG/WebP.
  ctx.save();
  roundRect(ctx, 370, 210, 540, 300, 22, 'rgba(8, 12, 22, 0.78)', accent + 'cc', 2.5);
  ctx.setLineDash([10, 8]);
  roundRect(ctx, 392, 232, 496, 256, 16, null, 'rgba(255,255,255,0.28)', 1.5);
  ctx.setLineDash([]);
  big(ctx, 'IMAGEM AR', 640, 336, 44, WHITE, 420);
  drawText(ctx, 'Envie um PNG ou WebP transparente', 640, 390, 20, '#cbd5e1', 'center', 440, 600, FONT_BODY);
  ctx.restore();
}

// ---------- Cena 7: Pack Esportivo (31 modalidades / 17 templates) ----------

function getSportFallbackProject() {
  if (!fallbackProjectCache) fallbackProjectCache = preset('futebol');
  return fallbackProjectCache;
}

function resolveCardPlayers(project, kind) {
  const sideIdx = clamp(Math.round(num(project.side, 0)), 0, 1);
  const s = project.sides[sideIdx] || project.sides[0];
  const list = Array.isArray(s?.list) ? s.list : [];
  if (kind === 'leaders') {
    return [1, 0, 2].filter((i) => i < list.length).map((i) => ({ ...list[i], n: String(i + 1), role: list[i].stats?.[0] || '' }));
  }
  const active = clamp(Math.round(num(s?.active, 0)), 0, Math.max(0, list.length - 1));
  const start = Math.floor(active / 5) * 5;
  return list.slice(start, start + 5);
}

function renderCardCanvas(player, accent) {
  const ca = makeCanvas(448, 696);
  const c = ca.getContext('2d');
  if (!c) return ca;
  const cut = [
    [0, 33],
    [33, 0],
    [445, 0],
    [445, 663],
    [412, 696],
    [0, 696],
  ];
  poly(c, cut, BLACK);
  c.save();
  c.clip();
  const im = loadCachedImg(player?.image);
  drawCoverPhoto(c, im, player?.name || 'AR', 0, 0, 448, 643, accent, 0.2);
  c.fillStyle = vGrad(c, 0, 696, [
    [0, 'rgba(20,39,81,0.12)'],
    [0.45, 'rgba(0,0,0,0)'],
    [0.65, 'rgba(5,25,50,0.28)'],
    [0.81, 'rgba(6,18,36,0.97)'],
    [1, 'rgba(2,11,25,1)'],
  ]);
  c.fillRect(0, 0, 448, 696);
  for (let k = 0; k < 3; k++) {
    poly(
      c,
      [
        [396 + k * 15, 16],
        [405 + k * 15, 16],
        [394 + k * 15, 39],
        [385 + k * 15, 39],
      ],
      accent,
    );
  }
  poly(
    c,
    [
      [0, 0],
      [125, 0],
      [102, 98],
      [0, 98],
    ],
    accent,
  );
  drawText(c, player?.n || '00', 55, 48, 60, BLACK, 'center', 85, 900, FONT_HEAD);
  drawText(c, cap(player?.name || 'Atleta'), 224, 548, 68, WHITE, 'center', 402, 900, FONT_HEAD);
  drawText(c, cap(player?.role || ''), 224, 622, 24, accent, 'center', 388, 700, FONT_BODY);
  fillRect(c, 0, 675, 449, 25, accent);
  c.restore();
  poly(c, cut, null, 'rgba(220,239,255,0.6)', 4);
  return ca;
}

/**
 * Gera os cartões 3D (448×696) usados nas cenas `gallery` e `leaders` do Pack Esportivo.
 */
export function buildSportCardTextures(project, accent) {
  const proj = project && project.sides ? project : getSportFallbackProject();
  const def = CATALOG[proj.sport] || CATALOG.futebol;
  const scenes = scenesFor(def);
  const idx = clamp(Math.round(num(proj.scene, 0)), 0, Math.max(0, scenes.length - 1));
  const kind = scenes[idx]?.[0] || 'gallery';
  const list = resolveCardPlayers(proj, kind === 'leaders' ? 'leaders' : 'gallery');
  const col = safeHex(accent || proj.color, '#7c5cff');
  return list.map((p) => renderCardCanvas(p, col));
}

function getCachedSportCards(project, kind, accent) {
  const players = resolveCardPlayers(project, kind);
  const sig = `${project.sport}|${kind}|${accent}|${players
    .map((p) => `${p.n}:${p.name}:${p.role}:${p.image ? p.image.length : 0}`)
    .join(',')}`;
  if (cardCache.key === sig && cardCache.cards.length === players.length) return cardCache.cards;
  cardCache.key = sig;
  cardCache.cards = players.map((p) => renderCardCanvas(p, accent));
  return cardCache.cards;
}

function renderGallery3D(ctx, kind, cards, accent, t, view, entry = 2, turn = 0) {
  if (!cards.length) return;
  const a = (num(view.yaw, 0) * Math.PI) / 180 + num(turn, 0);
  const k = clamp(num(view.size, 100), 25, 220) / 100;
  const vx = num(view.x, 0);
  const vy = num(view.y, 0);

  const pt = (x, y, z) => {
    const X = x * Math.cos(a) + z * Math.sin(a);
    const Z = z * Math.cos(a) - x * Math.sin(a);
    const f = 1490 / Math.max(120, 1490 - Z);
    return [640 + vx + k * X * f, 360 + vy + k * ((268 - y) * f - 57)];
  };

  const surfaces = [];
  const addCard = (tex, x, y, z, w, h, yaw, id = 0) => {
    if (!tex || !tex.width || !tex.height) return;
    const u = clamp((entry - id * 0.075) / 0.55, 0, 1);
    if (!u) return;
    const ease = 1 - (1 - u) ** 3;
    const alpha = clamp(u * 3, 0, 1);
    yaw += (1 - ease) * 1.45;
    y -= 120 * (1 - ease);
    const dx = (Math.cos(yaw) * w) / 2;
    const dz = (-Math.sin(yaw) * w) / 2;
    const p = [pt(x - dx, y + h, z - dz), pt(x + dx, y + h, z + dz), pt(x + dx, y, z + dz), pt(x - dx, y, z - dz)];
    const q = [
      pt(x - dx, y + h, z - dz - 22),
      pt(x + dx, y + h, z + dz - 22),
      pt(x + dx, y, z + dz - 22),
      pt(x - dx, y, z - dz - 22),
    ];
    surfaces.push({
      depth: z * Math.cos(a) - x * Math.sin(a),
      draw() {
        ctx.save();
        ctx.globalAlpha *= alpha;
        const sideCols = ['#5b7890', '#253851', '#10213c', '#2a4164'];
        for (let j = 0; j < 4; j++) {
          const n = (j + 1) % 4;
          poly(ctx, [p[j], p[n], q[n], q[j]], sideCols[j], null);
        }
        const N = ctx.canvas && ctx.canvas.width < 500 ? 10 : Math.max(16, Math.ceil(Math.abs(p[0][1] - p[1][1]) * 1.3));
        const edge = (r) => pt(x + dx * r, y + h, z + dz * r);
        const foot = (r) => pt(x + dx * r, y, z + dz * r);
        const scalePx = ctx.canvas ? AR_W / Math.max(1, ctx.canvas.width) : 1;
        for (let i = 0; i < N; i++) {
          const r = (2 * i) / N - 1;
          const A = edge(r);
          const B = edge(r + 2 / N);
          const D = foot(r);
          const width = B[0] - A[0];
          const ht = D[1] - A[1];
          if (!Number.isFinite(width) || !Number.isFinite(ht) || Math.abs(width) < 0.05 || Math.abs(ht) < 0.05) continue;
          ctx.save();
          ctx.transform(width + Math.sign(width) * 0.78 * scalePx, B[1] - A[1], 0, ht, A[0], A[1]);
          ctx.drawImage(tex, (i / N) * tex.width, 0, tex.width / N, tex.height, 0, 0, 1, 1);
          ctx.restore();
        }
        poly(ctx, [p[3], p[2], [p[2][0], p[2][1] + 3 * k], [p[3][0], p[3][1] + 3 * k]], accent);
        ctx.strokeStyle = accent;
        ctx.lineWidth = Math.max(1, 2.8 * k);
        ctx.beginPath();
        ctx.moveTo(p[3][0], p[3][1]);
        ctx.lineTo(p[2][0], p[2][1]);
        ctx.stroke();
        ctx.restore();
      },
    });
  };

  const drawBase = (x, z, R, speed) => {
    const p = pt(x, 0, z);
    const radius = Math.max(4, Math.abs(pt(x + R, 0, z)[0] - p[0]));
    ctx.save();
    ctx.globalAlpha *= clamp(entry * 3, 0, 1);
    ctx.save();
    ctx.translate(p[0], p[1]);
    ctx.scale(1, 0.19);
    const sh = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 1.4);
    sh.addColorStop(0, 'rgba(0,0,0,0.85)');
    sh.addColorStop(0.6, 'rgba(3,18,41,0.68)');
    sh.addColorStop(1, 'rgba(1,9,24,0)');
    fillRect(ctx, -2 * radius, -2 * radius, radius * 4, radius * 4, sh);
    ctx.restore();

    const arc = (r, start, span, col, lw, fillCol) => {
      ctx.beginPath();
      const n = Math.max(3, Math.ceil(span * 21));
      for (let i = 0; i <= n; i++) {
        const b = start + (span * i) / n;
        const pp = pt(x + R * r * Math.cos(b), 2, z + R * r * Math.sin(b));
        if (i === 0) ctx.moveTo(pp[0], pp[1]);
        else ctx.lineTo(pp[0], pp[1]);
      }
      if (fillCol) {
        ctx.fillStyle = fillCol;
        ctx.fill();
      }
      ctx.lineWidth = lw * k;
      ctx.strokeStyle = col;
      ctx.stroke();
    };
    arc(0.92, 0, Math.PI * 2, accent + 'aa', 1.5, 'rgba(5,14,29,0.45)');
    arc(0.81, 0, Math.PI * 2, accent + '40', 10);
    arc(0.81, 0, Math.PI * 2, accent, 3.2);
    for (let i = 0; i < 3; i++) arc(1.03, (i * Math.PI * 2) / 3 + t * speed, 1.28, accent, 2.6);
    arc(0.67, 0, Math.PI * 2, 'rgba(255,255,255,0.5)', 1);
    ctx.restore();
  };

  const count = cards.length;
  for (let j = 0; j < count; j++) {
    const d = j - (count - 1) * 0.5;
    const l = Math.abs(d);
    let z = 90 - l * 128;
    let x = d * (count <= 3 ? 334 : 276);
    const w = count <= 3 ? 260 : 230 - l * 12;
    if (kind === 'leaders') {
      z = l === 0 ? 120 : -30;
      x = d * 302;
    }
    drawBase(x, z, w * 0.55, l === 1 ? -0.55 : 0.48);
    addCard(cards[j], x, 60 + (kind === 'leaders' && l === 0 ? 45 : 0) + 3 * Math.sin(t * 1.45 + j * 0.72), z, w, w * 1.6, -d * 0.245, l);
  }
  surfaces.sort((u, v) => u.depth - v.depth).forEach((s) => s.draw());
}

function drawSportScene(ctx, state, t, opts, view, ease, turn) {
  const p = opts.sportProject && opts.sportProject.sides ? opts.sportProject : getSportFallbackProject();
  const def = CATALOG[p.sport] || CATALOG.futebol;
  const scenes = scenesFor(def);
  const idx = clamp(Math.round(num(opts.sportSceneIdx ?? p.scene, 0)), 0, Math.max(0, scenes.length - 1));
  const kind = scenes[idx]?.[0] || 'versus';
  const accent = safeHex(state.accent || p.color || def.hue, '#7c5cff');
  const isFight = def.type === 'fight';
  const isRank = def.type === 'rank';
  const team = (k) => p.sides[k] || p.sides[0];
  const athlete = (k) => team(k).list[clamp(team(k).active || 0, 0, Math.max(0, team(k).list.length - 1))] || team(k).list[0] || { n: '01', name: 'Atleta', role: '', country: '', age: '', height: '', weight: '', reach: '', record: '0-0-0', stats: ['—', '—', '—'], image: '' };
  const sideIdx = clamp(Math.round(num(p.side, 0)), 0, 1);
  const selected = athlete(sideIdx);
  const teamName = (k, short = false) =>
    isFight || def.n === 1 ? (short ? athlete(k).name.split(' ').at(-1) : athlete(k).name) : short ? team(k).short : team(k).name;
  const phaseLabel = () => {
    let tag = `${cap(def.period)} ${p.period}${p.periods > 1 ? ' / ' + p.periods : ''}`;
    if (def.type === 'baseball') tag += '   ' + (p.serve ? 'BAIXA' : 'ALTA');
    return tag;
  };
  const pointsOf = (k) => {
    const val = team(k).score;
    if (def.type === 'tennis' && !p.tie) return ['0', '15', '30', '40', 'AD'][val] ?? val;
    return val;
  };
  const secondaryOf = (k) => {
    const s = team(k);
    switch (def.type) {
      case 'sets':
        return `${s.sets} SETS${k === p.serve ? '   • SAQUE' : ''}`;
      case 'tennis':
        return `${s.sets} SETS   ${s.games} GAMES${k === p.serve ? '  •' : ''}`;
      case 'baseball':
        return k === p.serve ? 'REBATE' : 'DEFENDE';
      case 'fight':
        return athlete(k).record;
      default:
        return s.short;
    }
  };
  const drawMark = (markIdx, mx, my, ms, extra = 0) => {
    const col = markIdx === 1 || markIdx === 2 ? safeHex(team(markIdx - 1).color, accent) : accent;
    const rawMark = p.marks?.[markIdx] || '';
    const im = loadCachedImg(rawMark);
    const label =
      markIdx === 1 || markIdx === 2
        ? team(markIdx - 1).short
        : markIdx === 3
          ? p.sponsor
          : String(p.event || 'AR')
              .trim()
              .split(/\s+/)
              .map((w) => (/^\d+$/.test(w) ? w : w[0]))
              .join('')
              .slice(0, 5);
    const emb = cachedEmblem({
      img: im,
      imgKey: rawMark ? rawMark.slice(0, 96) : '',
      label: label || 'AR',
      color: col,
      accent,
      shape: markIdx === 1 || markIdx === 2 ? 'shield' : 'plate',
    });
    const angle = clamp(num(p.angle, -19) + (p.motion !== false ? Math.sin(t * 1.06) * 23 : 0) + (1 - ease) * -40 + extra, -78, 78);
    drawRelief(ctx, emb, mx, my, ms, angle, clamp(num(p.depth, 34), 0, 80));
  };

  if (kind === 'gallery' || kind === 'leaders') {
    const cards = Array.isArray(opts.sportCards) && opts.sportCards.length ? opts.sportCards : getCachedSportCards(p, kind, accent);
    renderGallery3D(ctx, kind, cards, accent, t, view, num(opts.entry, 2), turn);
    return;
  }

  const header = (title, sub) => {
    const w = 780;
    const hx = (AR_W - w) / 2;
    chamferPanel(ctx, hx, 44, w, 75, 'rgba(9,17,27,0.95)');
    fillRect(ctx, hx + 18, 44, w - 36, 3, accent);
    if (sub) {
      big(ctx, title, 640, 69, 36, WHITE, w - 48);
      txt(ctx, sub, 640, 100, 14, accent, w - 60);
    } else {
      big(ctx, title, 640, 81, 40, WHITE, w - 42);
    }
  };
  const band = (line, label) => {
    chamferPanel(ctx, 317, 572, 646, 92, 'rgba(8,16,26,0.93)');
    fillRect(ctx, 340, 660, 600, 4, accent);
    big(ctx, line, 640, 602, 40, WHITE, 570);
    txt(ctx, label, 640, 642, 16, accent, 574);
  };
  const photoPanel = (a, k, px, py, pw, ph, small = false) => {
    const col = safeHex(team(k).color, accent);
    const shape = [
      [px + 24, py],
      [px + pw, py],
      [px + pw, py + ph - 25],
      [px + pw - 25, py + ph],
      [px, py + ph],
      [px, py + 24],
    ];
    ctx.save();
    poly(ctx, shape, '#0b1421', null);
    ctx.clip();
    drawCoverPhoto(ctx, loadCachedImg(a.image), a.name, px, py, pw, ph, col, 0.2);
    fillRect(
      ctx,
      px,
      py,
      pw,
      ph,
      vGrad(ctx, py, ph, [
        [0, 'rgba(2,7,16,0.04)'],
        [0.51, 'rgba(2,7,16,0)'],
        [0.83, 'rgba(6,10,18,0.92)'],
        [1, 'rgba(8,13,24,1)'],
      ]),
    );
    fillRect(ctx, px, py, pw, 6, col);
    fillRect(ctx, px, py + ph - 9, pw, 9, col);
    big(ctx, a.name, px + pw / 2, py + ph - 85, small ? 40 : 52, WHITE, pw - 35);
    txt(ctx, [a.country, isFight ? a.record : a.role].filter(Boolean).join('   /   '), px + pw / 2, py + ph - 38, 16, col, pw - 30);
    ctx.restore();
    poly(ctx, shape, null, 'rgba(255,255,255,0.34)', 1.7);
  };

  switch (kind) {
    case 'faceoff': {
      for (const i of [0, 1]) {
        const fx = i ? 751 : 89;
        const col = safeHex(team(i).color, accent);
        ctx.save();
        ctx.shadowColor = col + '88';
        ctx.shadowBlur = 32;
        poly(
          ctx,
          [
            [fx + 22, 120],
            [fx + 444, 120],
            [fx + 444, 563],
            [fx + 421, 586],
            [fx, 586],
            [fx, 142],
          ],
          '#070e19',
          null,
        );
        ctx.restore();
        photoPanel(athlete(i), i, fx, 120, 440, 467);
        for (let j = 0; j < 3; j++) {
          const u = fx + (i ? 357 : 19) + j * 20;
          poly(
            ctx,
            [
              [u, 143],
              [u + 12, 143],
              [u + 5, 162],
              [u - 7, 162],
            ],
            col,
          );
        }
      }
      chamferPanel(ctx, 387, 45, 506, 67, BLACK, 14);
      big(ctx, p.event, 640, 78, 38, accent, 472);
      poly(
        ctx,
        [
          [640, 211],
          [724, 270],
          [708, 399],
          [640, 444],
          [572, 399],
          [556, 270],
        ],
        'rgba(17,25,39,0.93)',
        accent,
        2.2,
      );
      big(ctx, 'VS', 640, 318, 86, WHITE, 130);
      txt(ctx, def.label, 640, 384, 16, accent, 108);
      chamferPanel(ctx, 290, 590, 700, 67, BLACK);
      txt(ctx, p.subtitle, 640, 624, 20, accent, 648);
      if (p.marks?.[0]) drawMark(0, 640, 506, 120);
      break;
    }
    case 'tape':
    case 'tapeStats': {
      const A = athlete(0);
      const B = athlete(1);
      const isStats = kind === 'tapeStats';
      header(isFight ? 'Frente a frente' : p.event, p.subtitle);
      photoPanel(A, 0, 53, 152, 306, 409, true);
      photoPanel(B, 1, 921, 152, 306, 409, true);
      const rows =
        isFight || !isStats
          ? [
              ['Idade', A.age, B.age],
              ['Altura · cm', A.height, B.height],
              ['Peso · kg', A.weight, B.weight],
              ...(isFight
                ? [
                    ['Alcance · cm', A.reach, B.reach],
                    ['Cartel', A.record, B.record],
                  ]
                : [
                    ['País', A.country, B.country],
                    ['Posição', A.role, B.role],
                  ]),
            ]
          : def.stats.map((label, j) => [label, A.stats[j], B.stats[j]]);
      chamferPanel(ctx, 376, 168, 528, 382, 'rgba(8,14,25,0.93)');
      const step = 340 / Math.max(1, rows.length);
      rows.forEach(([label, aVal, bVal], j) => {
        const cy = 188 + step * (j + 0.5);
        if (j) fillRect(ctx, 403, cy - step / 2, 472, 1, 'rgba(255,255,255,0.2)');
        big(ctx, aVal || '—', 459, cy, 38, WHITE, 117);
        txt(ctx, label, 640, cy, 16, accent, 206);
        big(ctx, bVal || '—', 821, cy, 38, WHITE, 117);
      });
      txt(ctx, isFight ? p.event : `${teamName(0)}    ×    ${teamName(1)}`, 640, 606, 18, WHITE, 980);
      break;
    }
    case 'card': {
      const begin = Math.floor((team(sideIdx).active || 0) / 5) * 5;
      const total = Math.max(team(0).list.length, team(1).list.length);
      const end = Math.min(total, begin + 5);
      header('Card de lutas', p.event);
      for (let ix = begin; ix < end; ix++) {
        const a = team(0).list[ix];
        const b = team(1).list[ix];
        const ry = 143 + (ix - begin) * 97;
        chamferPanel(ctx, 144, ry, 992, 84, 'rgba(8,14,25,0.93)');
        fillRect(ctx, 144, ry + 13, 5, 71, safeHex(team(0).color, accent));
        fillRect(ctx, 1131, ry, 5, 71, safeHex(team(1).color, accent));
        if (a) drawCoverPhoto(ctx, loadCachedImg(a.image), a.name, 154, ry + 3, 71, 78, team(0).color, 0.2);
        if (b) drawCoverPhoto(ctx, loadCachedImg(b.image), b.name, 1054, ry + 3, 71, 78, team(1).color, 0.2);
        big(ctx, a?.name || 'A definir', 405, ry + 42, 34, WHITE, 326);
        big(ctx, b?.name || 'A definir', 875, ry + 42, 34, WHITE, 326);
        big(ctx, 'VS', 640, ry + 42, 34, accent, 80);
      }
      break;
    }
    case 'rank': {
      const s = team(sideIdx);
      const begin = Math.floor((s.active || 0) / 8) * 8;
      const end = Math.min(s.list.length, begin + 8);
      header(p.event, phaseLabel());
      chamferPanel(ctx, 133, 135, 1014, 510, 'rgba(8,14,25,0.94)');
      ['Pos.', 'Atleta', ...def.stats].forEach((v, j) => txt(ctx, v, [196, 411, 680, 858, 1040][j], 165, 15, accent, 155));
      for (let i = begin; i < end; i++) {
        const a = s.list[i];
        const ry = 213 + (i - begin) * 55;
        if (i === s.active) fillRect(ctx, 145, ry - 24, 982, 49, accent + '2b');
        big(ctx, i + 1, 196, ry, 28, accent, 55);
        drawCoverPhoto(ctx, loadCachedImg(a.image), a.name, 247, ry - 22, 40, 44, accent, 0.2);
        big(ctx, a.name, 307, ry, 26, WHITE, 270, 'left');
        a.stats.forEach((v, j) => txt(ctx, v, [680, 858, 1040][j], ry, 17, WHITE, 162));
      }
      break;
    }
    case 'lineup': {
      const s = team(sideIdx);
      const end = Math.min(s.list.length, Math.min(def.n, 15));
      header(s.name, `${def.label}   /   ${def.id === 'futebol' ? p.formation : 'Titulares'}`);
      const form =
        def.id === 'futebol'
          ? [1, ...String(p.formation || '4-3-3').split('-').map(Number)]
          : end === 15
            ? [5, 5, 5]
            : end === 11
              ? [5, 3, 3]
              : end === 9
                ? [3, 3, 3]
                : end === 8
                  ? [4, 4]
                  : end === 10
                    ? [5, 5]
                    : end > 11
                      ? [5, 5, end - 10]
                      : end === 7
                        ? [1, 3, 3]
                        : end === 6
                          ? [3, 3]
                          : end === 5
                            ? [1, 2, 2]
                            : end === 3
                              ? [3]
                              : [end];
      poly(
        ctx,
        [
          [213, 143],
          [1067, 143],
          [1212, 655],
          [68, 655],
        ],
        'rgba(7, 25, 45, 0.92)',
        'rgba(166,190,218,0.68)',
        2,
      );
      poly(ctx, [[153, 352], [1126, 352]], null, 'rgba(255,255,255,0.28)', 2);
      ctx.beginPath();
      ctx.ellipse(640, 352, 104, 45, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.stroke();

      let li = 0;
      const dense = form.length >= 5;
      form.forEach((count, line) => {
        const y = 595 - line * (398 / Math.max(1, form.length - 1));
        const Y = form.length === 1 ? 370 : y;
        const width = Math.min(1070 - (595 - Y) * 0.41, count * 222);
        for (let j = 0; j < count && li < end; j++) {
          const a = s.list[li++];
          const px = 640 + ((j + 0.5) / count - 0.5) * width;
          const ww = Math.min(210, width / count - 9);
          ctx.save();
          if (dense) {
            ctx.translate(px, Y);
            ctx.scale(0.85, 0.85);
            ctx.translate(-px, -Y);
          }
          ctx.beginPath();
          ctx.arc(px, Y - 21, 37, 0, Math.PI * 2);
          ctx.clip();
          fillRect(ctx, px - 37, Y - 58, 74, 74, BLACK);
          drawCoverPhoto(ctx, loadCachedImg(a.image), a.name, px - 37, Y - 58, 74, 82, s.color, 0.2);
          ctx.strokeStyle = safeHex(s.color, accent);
          ctx.lineWidth = 4;
          ctx.stroke();
          ctx.restore();
          chamferPanel(ctx, px - ww / 2, Y + 11, ww, 39, BLACK, 6);
          big(ctx, `${a.n}  ${a.name}`, px, Y + 30, 21, WHITE, ww - 12);
        }
      });
      break;
    }
    case 'round': {
      header(p.event, p.subtitle);
      chamferPanel(ctx, 369, 173, 542, 351, 'rgba(6,12,22,0.95)', 28);
      txt(ctx, def.period, 640, 227, 30, accent, 400);
      big(ctx, p.period, 640, 349, 170, WHITE, 409);
      txt(ctx, `DE  ${p.periods}`, 640, 474, 22, STEEL, 380);
      band(sportClockText(p.clock), def.label);
      break;
    }
    case 'lower': {
      chamferPanel(ctx, 140, 505, 864, 127, 'rgba(8,14,26,0.96)', 18);
      fillRect(ctx, 166, 506, 817, 5, safeHex(team(sideIdx).color, accent));
      const inc = isSoccer(p.sport) ? clamp(p.incident || 0, 0, INCIDENTS.length - 1) : 0;
      const incCol = inc === 3 ? '#ff4a53' : inc === 2 ? '#ffdf46' : accent;
      const next = team(sideIdx).list[p.subIn];
      if (inc) {
        chamferPanel(ctx, 243, 452, 330, 53, incCol, 10, null);
        big(ctx, INCIDENTS[inc], 263, 478, 28, BLACK, 290, 'left');
      }
      drawCoverPhoto(ctx, loadCachedImg(selected.image), selected.name, 74, 456, 150, 180, team(sideIdx).color, 0.2);
      big(ctx, `${isFight ? '' : inc === 4 ? `SAI  ${selected.n}  ` : `${selected.n}  `}${selected.name}`, 253, 548, 44, WHITE, 596, 'left');
      const lowerSub =
        inc === 4 && next && next !== selected
          ? `ENTRA  ${next.n}  ${next.name}`
          : [isFight ? selected.record : selected.role, selected.country, isFight ? selected.role : team(sideIdx).name].filter(Boolean).join('   /   ');
      txt(ctx, lowerSub, 253, 600, 17, accent, 608, 'left');
      drawMark(sideIdx + 1, 932, 566, 88);
      break;
    }
    case 'profile':
    case 'single': {
      photoPanel(selected, sideIdx, 128, 122, 377, 480);
      chamferPanel(ctx, 514, 196, 655, 332, 'rgba(7,16,29,0.96)', 22);
      fillRect(ctx, 540, 196, 608, 4, accent);
      txt(ctx, kind === 'profile' ? 'Cartel profissional' : p.event, 555, 241, 19, accent, 565, 'left');
      big(ctx, selected.name, 551, 315, 62, WHITE, 566, 'left');
      fillRect(ctx, 553, 375, 572, 1, 'rgba(255,255,255,0.4)');
      const labels = kind === 'profile' ? ['Vitórias', 'Derrotas', 'Empates'] : def.stats;
      const nums = kind === 'profile' ? String(selected.record || '').split(/[-/–]/) : selected.stats;
      labels.forEach((v, j) => {
        big(ctx, nums[j] || '—', 646 + 193 * j, 425, 44, WHITE, 173);
        txt(ctx, v, 646 + 193 * j, 484, 15, accent, 176);
      });
      break;
    }
    case 'result': {
      const win = isRank ? 0 : clamp(p.winner || 0, 0, 1);
      const W = isRank ? team(0).list[0] : athlete(win);
      if (isFight || isRank || def.n === 1) {
        photoPanel(W, win, 135, 110, 377, 482);
        chamferPanel(ctx, 519, 200, 638, 340, 'rgba(10,14,21,0.97)', 21);
        fillRect(ctx, 540, 200, 602, 5, GOLD);
        txt(ctx, 'Vencedor', 831, 260, 26, GOLD, 480);
        big(ctx, W.name, 832, 354, 68, WHITE, 558);
        txt(ctx, isRank ? W.stats[0] : p.result, 832, 452, 22, accent, 549);
      } else {
        header(p.event, p.result);
        chamferPanel(ctx, 90, 183, 1100, 351, 'rgba(8,14,24,0.94)');
        const sets = ['sets', 'tennis'].includes(def.type);
        big(ctx, team(0).name, 310, 378, 48, WHITE, 365);
        big(ctx, team(1).name, 970, 378, 48, WHITE, 365);
        big(ctx, `${team(0)[sets ? 'sets' : 'score']} × ${team(1)[sets ? 'sets' : 'score']}`, 640, 363, 86, accent, 245);
        txt(ctx, sets ? 'SETS' : def.label, 640, 465, 16, STEEL, 400);
        drawMark(1, 301, 268, 95);
        drawMark(2, 979, 268, 95);
      }
      break;
    }
    case 'versus': {
      header(p.event, p.subtitle);
      big(ctx, 'VS', 640, 344, 92, WHITE, 120);
      for (const i of [0, 1]) {
        const vx = i ? 936 : 344;
        chamferPanel(ctx, vx - 216, 478, 432, 101, 'rgba(7,14,25,0.93)');
        fillRect(ctx, vx - 193, 478, 386, 4, safeHex(team(i).color, accent));
        big(ctx, teamName(i), vx, 528, 46, WHITE, 387);
        drawMark(i + 1, vx, 302, 276, i ? -9 : 11);
      }
      break;
    }
    case 'board':
    case 'live': {
      const extra =
        def.type === 'baseball'
          ? `B ${p.balls}   S ${p.strikes}   O ${p.outs}    ${(p.bases || []).map((b, i) => (b ? String(i + 1) : '–')).join('  ')}`
          : def.type === 'gridiron'
            ? `${p.down}ª DESCIDA  /  ${p.yards} JARDAS`
            : p.subtitle;
      if (kind === 'live') {
        if (isRank) {
          chamferPanel(ctx, 52, 51, 370, 258, 'rgba(9,14,27,0.96)');
          fillRect(ctx, 52, 51, 370, 4, accent);
          big(ctx, phaseLabel(), 74, 81, 24, accent, 180, 'left');
          big(ctx, sportClockText(p.clock), 343, 81, 28, WHITE, 116);
          team(0).list.slice(0, 4).forEach((a, j) => {
            const ry = 132 + 46 * j;
            big(ctx, j + 1, 80, ry, 24, accent, 42);
            txt(ctx, a.name, 106, ry, 16, WHITE, 157, 'left');
            txt(ctx, a.stats[0], 399, ry, 15, WHITE, 121, 'right');
          });
        } else {
          const ly = isFight ? 526 : 49;
          const lx = isFight ? 267 : 50;
          const lw = isFight ? 746 : 606;
          chamferPanel(ctx, lx, ly, lw, 120, 'rgba(9,14,25,0.96)', 10);
          for (const k of [0, 1]) {
            const ax = lx + (k ? lw * 0.5 : 0);
            const bw = lw * 0.5;
            fillRect(ctx, ax, ly, bw, 5, safeHex(team(k).color, accent));
            big(ctx, teamName(k, true), ax + 23, ly + 38, 30, WHITE, bw - 109, 'left');
            big(ctx, pointsOf(k), ax + bw - 44, ly + 38, 36, WHITE, 70);
            txt(ctx, secondaryOf(k), ax + 23, ly + 67, 13, safeHex(team(k).color, accent), bw - 34, 'left');
          }
          fillRect(ctx, lx + 1, ly + 84, lw - 2, 35, '#1d2736');
          big(ctx, phaseLabel(), lx + 16, ly + 101, 20, accent, 144, 'left');
          txt(ctx, extra, lx + lw / 2 + 12, ly + 101, 14, WHITE, lw - 310);
          big(ctx, sportClockText(p.clock), lx + lw - 16, ly + 101, 22, WHITE, 117, 'right');
        }
      } else {
        header(p.event, extra);
        chamferPanel(ctx, 77, 200, 1126, 309, 'rgba(8,16,27,0.93)', 24);
        for (const k of [0, 1]) {
          fillRect(ctx, 98 + k * 555, 200, 529, 5, safeHex(team(k).color, accent));
          const sx = k ? 979 : 301;
          big(ctx, teamName(k), sx, 365, 50, WHITE, 358);
          txt(ctx, secondaryOf(k), sx, 424, 19, safeHex(team(k).color, accent), 365);
          drawMark(k + 1, sx, 258, 95);
        }
        chamferPanel(ctx, 476, 264, 328, 164, accent, 12, null);
        big(ctx, `${pointsOf(0)}  ×  ${pointsOf(1)}`, 640, 346, 78, BLACK, 296);
        band(phaseLabel(), sportClockText(p.clock));
      }
      break;
    }
    case 'logo': {
      ctx.save();
      ctx.translate(640, 596);
      ctx.scale(1, 0.12);
      const sh = ctx.createRadialGradient(0, 0, 0, 0, 0, 287);
      sh.addColorStop(0, 'rgba(0,0,0,0.69)');
      sh.addColorStop(1, 'rgba(0,0,0,0)');
      fillRect(ctx, -300, -300, 600, 600, sh);
      ctx.restore();
      const lSize = (440 * clamp(num(p.logoSize, 100), 45, 130)) / 100;
      drawMark(clamp(p.logo || 0, 0, 3), 640, 344 + (p.motion !== false ? Math.sin(t * 1.9) * 6 : 0), lSize);
      break;
    }
  }

  if (p.bug && kind !== 'logo') {
    drawMark(clamp(p.logo || 0, 0, 3), 1174, 78, 111);
  }
}

// ---------- Ponto de entrada principal ----------

/**
 * Renderiza um gráfico AR completo em RGBA 1280×720 sobre `ctx` (escalando automaticamente
 * para o tamanho real do canvas destino, inclusive miniaturas).
 */
export function drawArGraphic(ctx, state = {}, t = 0, opts = {}) {
  if (!ctx || !ctx.canvas) return;
  const cw = ctx.canvas.width || AR_W;
  const ch = ctx.canvas.height || AR_H;
  const entry = num(opts.entry, 2);
  const fade = clamp(num(opts.fade, 1), 0, 1);
  const turn = num(opts.turn, 0);
  const time = num(t, 0);
  const type = String(state?.type || state?.kind || 'logo3d');
  const view = {
    size: clamp(num(state?.placement?.size, 100), 25, 220),
    x: clamp(num(state?.placement?.x, 0), -640, 640),
    y: clamp(num(state?.placement?.y, 0), -360, 360),
    yaw: clamp(num(state?.placement?.yaw, 0), -65, 65),
  };

  if (fade <= 0) return;

  ctx.save();
  try {
    ctx.scale(cw / AR_W, ch / AR_H);
    const u = clamp(entry / 0.48, 0, 1);
    const ease = 1 - (1 - u) ** 3;
    ctx.globalAlpha = fade * clamp(u * 2, 0, 1);

    // Galeria 3D já aplica a própria projeção de perspectiva com view.size / x / y / yaw.
    if (type === 'sport') {
      const p = opts.sportProject && opts.sportProject.sides ? opts.sportProject : getSportFallbackProject();
      const def = CATALOG[p.sport] || CATALOG.futebol;
      const scenes = scenesFor(def);
      const sIdx = clamp(Math.round(num(opts.sportSceneIdx ?? p.scene, 0)), 0, Math.max(0, scenes.length - 1));
      const sk = scenes[sIdx]?.[0];
      if (sk === 'gallery' || sk === 'leaders') {
        drawSportScene(ctx, state, time, opts, view, ease, turn);
        return;
      }
    }

    const yawRad = (view.yaw * Math.PI) / 180 + turn;
    const sf = (view.size / 100) * (0.88 + 0.12 * ease);
    ctx.translate(640 + view.x, 360 + view.y + (opts.grassMode ? 0 : (1 - ease) * 68));
    if (!opts.grassMode) {
      ctx.transform(sf * Math.cos(yawRad), Math.sin(yawRad) * 0.1 * sf, 0, sf, 0, 0);
    } else {
      ctx.scale(view.size / 100, view.size / 100);
    }
    ctx.translate(-640, -360);

    switch (type) {
      case 'logo3d':
        drawLogo3D(ctx, state, time, opts, ease);
        break;
      case 'banner':
        drawBanner(ctx, state, time, opts);
        break;
      case 'scoreboard':
        drawScoreboard(ctx, state, opts);
        break;
      case 'lower':
        drawLowerThird(ctx, state, opts);
        break;
      case 'versus':
        drawVersusCard(ctx, state, time, opts, ease);
        break;
      case 'image':
        drawCustomImage(ctx, state, time, opts);
        break;
      case 'sport':
        drawSportScene(ctx, state, time, opts, view, ease, turn);
        break;
      default:
        drawLogo3D(ctx, state, time, opts, ease);
        break;
    }
  } finally {
    ctx.restore();
  }
}

export default {
  AR_W,
  AR_H,
  AR_TYPES,
  isHudType,
  drawArGraphic,
  buildSportCardTextures,
  readCastDeckSports,
};
