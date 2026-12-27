// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Extrusão 3D de silhuetas alfa sobre grade regular N×N.
// Face frontal e traseira compartilham o recorte; bordas da silhueta viram paredes metálicas laterais.

const FONT_STACK = '"Outfit", "Inter", system-ui, sans-serif';
const DARK = '#0b101a';
const STEEL = '#9aaabc';
const WHITE = '#f8fafc';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function poly(ctx, pts, fill, stroke, lineWidth = 1) {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]);
    else ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function fitDraw(ctx, im, x, y, w, h) {
  const iw = im.naturalWidth || im.width || 0;
  const ih = im.naturalHeight || im.height || 0;
  if (!iw || !ih) return;
  const f = Math.min(w / iw, h / ih);
  ctx.drawImage(im, x + (w - iw * f) * 0.5, y + (h - ih * f) * 0.5, iw * f, ih * f);
}

function vGrad(ctx, y, h, stops) {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  for (const [pos, col] of stops) g.addColorStop(pos, col);
  return g;
}

/**
 * Constrói a malha 2.5D de um emblema a partir de uma imagem transparente PNG/WebP
 * ou de um escudo/placa estilizada gerada proceduralmente com o rótulo informado.
 */
export function buildEmblem({
  img = null,
  label = 'AR',
  color = '#7c5cff',
  accent = '#22d3ee',
  size = 224,
  shape = 'shield',
} = {}) {
  const N = Math.max(32, Math.min(512, Math.round(size) || 224));
  const art = makeCanvas(N, N);
  const ctx = art.getContext('2d', { willReadFrequently: true });
  const k = N / 224;
  const hasImg = !!(img && ((img.naturalWidth || 0) > 0 || (img.width || 0) > 0));
  const tag = String(label || 'AR').trim().slice(0, 8).toUpperCase() || 'AR';

  ctx.clearRect(0, 0, N, N);
  if (hasImg) {
    fitDraw(ctx, img, 3 * k, 3 * k, N - 6 * k, N - 6 * k);
  } else {
    ctx.save();
    ctx.scale(k, k);
    if (shape === 'shield') {
      // Escudo chanfrado com duas metades metálicas e destaque inferior.
      poly(
        ctx,
        [
          [12, 28],
          [112, 7],
          [212, 28],
          [199, 143],
          [179, 175],
          [112, 216],
          [45, 175],
          [25, 143],
        ],
        color,
      );
      poly(
        ctx,
        [
          [27, 39],
          [112, 21],
          [197, 39],
          [185, 139],
          [165, 166],
          [112, 198],
          [59, 166],
          [39, 139],
        ],
        DARK,
      );
      poly(
        ctx,
        [
          [112, 22],
          [196, 40],
          [185, 139],
          [164, 166],
          [112, 197],
        ],
        '#2b3a4f',
      );
      ctx.fillStyle = accent;
      ctx.fillRect(80, 150, 64, 7);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(54, 47, 116, 2.5);
      ctx.fillStyle = WHITE;
      ctx.font = `900 ${tag.length > 5 ? 46 : tag.length > 3 ? 60 : 76}px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, 112, 104, 144);
    } else {
      // Placa angular moderna para marcas e patrocinadores.
      poly(
        ctx,
        [
          [7, 56],
          [203, 56],
          [217, 76],
          [197, 160],
          [15, 160],
          [3, 144],
        ],
        color,
      );
      poly(
        ctx,
        [
          [16, 65],
          [197, 65],
          [206, 78],
          [190, 148],
          [22, 148],
          [13, 137],
        ],
        DARK,
      );
      ctx.fillStyle = WHITE;
      ctx.font = `900 ${tag.length > 4 ? 56 : 74}px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, 110, 108, 166);
      ctx.fillStyle = accent;
      ctx.fillRect(42, 169, 140, 8);
    }
    ctx.restore();
  }

  let pix = null;
  try {
    pix = ctx.getImageData(0, 0, N, N).data;
  } catch {
    pix = null;
  }

  const edges = [[], [], [], []];
  let minX = N;
  let minY = N;
  let maxX = 0;
  let maxY = 0;

  if (pix) {
    const on = (x, y) => x >= 0 && y >= 0 && x < N && y < N && pix[4 * (y * N + x) + 3] > 95;
    for (let u = 0; u <= N; u++) {
      const mark = [-1, -1, -1, -1];
      for (let v = 0; v <= N; v++) {
        const left = on(u - 1, v);
        const right = on(u, v);
        const top = on(v, u - 1);
        const bottom = on(v, u);
        const active = [left && !right, !left && right, top && !bottom, !top && bottom];
        for (let j = 0; j < 4; j++) {
          if (active[j] && mark[j] < 0) mark[j] = v;
          if (!active[j] && mark[j] >= 0) {
            const m = mark[j];
            edges[j].push(j < 2 ? [u, m, u, v] : [m, u, v, u]);
            mark[j] = -1;
          }
        }
      }
    }
    for (let row = 0; row < N; row++) {
      for (let col = 0; col < N; col++) {
        if (on(col, row)) {
          if (col < minX) minX = col;
          if (col + 1 > maxX) maxX = col + 1;
          if (row < minY) minY = row;
          if (row + 1 > maxY) maxY = row + 1;
        }
      }
    }
  } else {
    // Caso a imagem esteja com taint CORS, usa o contorno externo como fallback.
    edges[0].push([N, 0, N, N]);
    edges[1].push([0, 0, 0, N]);
    edges[2].push([0, N, N, N]);
    edges[3].push([0, 0, N, 0]);
    minX = 0;
    minY = 0;
    maxX = N;
    maxY = N;
  }

  if (maxX <= minX || maxY <= minY) {
    minX = 0;
    minY = 0;
    maxX = N;
    maxY = N;
  }

  const rear = makeCanvas(N, N);
  const b = rear.getContext('2d');
  b.drawImage(art, 0, 0);
  b.globalCompositeOperation = 'source-in';
  b.fillStyle = '#1e293b';
  b.fillRect(0, 0, N, N);

  const scale = 440 / N;
  const crop = {
    x: scale * ((minX + maxX - N) / 2),
    y: scale * ((minY + maxY - N) / 2),
    w: scale * Math.max(4, maxX - minX),
    h: scale * Math.max(4, maxY - minY),
  };

  return { art, rear, edges, col: color, N, crop };
}

/**
 * Desenha o emblema extrudado em relevo 3D com paredes laterais metálicas e inclinação em perspectiva.
 */
export function drawRelief(ctx, emblem, x, y, size, degrees = -18, depth = 30) {
  if (!ctx || !emblem?.art || !emblem?.rear || !emblem?.edges) return;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(size) || size <= 0) return;

  const { art, rear, edges, N, col } = emblem;
  const deg = Number.isFinite(degrees) ? degrees : -18;
  const dep = Number.isFinite(depth) ? Math.max(0, depth) : 30;
  const angle = (deg * Math.PI) / 180;
  const beta = -0.105;
  const sx = Math.cos(angle);
  const sy = Math.sin(angle) * Math.sin(beta);
  const cy = Math.cos(beta);
  const dz = (dep * N) / 440;
  const dx = -dz * Math.sin(angle);
  const dy = dz * Math.cos(angle) * -Math.sin(beta);

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / N, size / N);

  const projectPoint = (u, v) => [(u - N / 2) * sx, (v - N / 2) * cy + (u - N / 2) * sy];
  const [l, top] = projectPoint(0, 0);

  // Face traseira.
  ctx.save();
  ctx.transform(sx, sy, 0, cy, l + dx, top + dy);
  ctx.drawImage(rear, 0, 0);
  ctx.restore();

  // Paredes laterais extrudadas conforme o ângulo visível.
  if (dep > 0) {
    for (const j of [dx > 0 ? 0 : 1, dy > 0 ? 2 : 3]) {
      const segs = edges[j];
      if (!segs || !segs.length) continue;
      ctx.beginPath();
      for (const [u, v, a, b] of segs) {
        const [x1, y1] = projectPoint(u, v);
        const [x2, y2] = projectPoint(a, b);
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.lineTo(x2 + dx, y2 + dy);
        ctx.lineTo(x1 + dx, y1 + dy);
        ctx.closePath();
      }
      ctx.fillStyle =
        j < 2
          ? vGrad(ctx, -N * 0.5, N, [
              [0, '#28374b'],
              [0.22, STEEL],
              [0.45, '#354052'],
              [0.75, col || '#7c5cff'],
              [1, '#34405a'],
            ])
          : '#535f76';
      ctx.fill();
      ctx.lineWidth = 0.7;
      ctx.strokeStyle = 'rgba(130, 148, 173, 0.52)';
      ctx.stroke();
    }
  }

  // Face frontal.
  ctx.transform(sx, sy, 0, cy, l, top);
  ctx.drawImage(art, 0, 0);
  ctx.restore();
}

export default { buildEmblem, drawRelief };
