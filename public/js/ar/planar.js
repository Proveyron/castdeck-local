// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Rastreador planar 2D/homográfico por fluxo óptico piramidal Lucas-Kanade (3 níveis),
// detecção de quinas Shi-Tomasi em grade 10×6 (até 84 pontos), rejeição por NCC,
// ajuste robusto RANSAC (similaridade/homografia) e anti-deriva por âncora original.

/** Retorna a matriz identidade 3×3 em vetor plano (row-major). */
export const I = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Projeta um ponto (x, y) pela matriz homogênea 3×3 m. */
export const map = (m, x, y) => {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
};

/** Multiplica duas matrizes homogêneas 3×3 normalizando c[8] = 1. */
export function mul(a, b) {
  const c = I();
  for (let r = 0; r < 9; r += 3) {
    for (let j = 0; j < 3; j++) {
      c[r + j] = a[r] * b[j] + a[r + 1] * b[j + 3] + a[r + 2] * b[j + 6];
    }
  }
  const norm = c[8];
  return c.map((v) => v / norm);
}

/** Inverte uma matriz homogênea 3×3 normalizando o último elemento. */
export function inv(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const q = [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ];
  const norm = q[8];
  return q.map((t) => t / norm);
}

const scale = (s) => [s, 0, 0, 0, s, 0, 0, 0, 1];

/** Reamostra uma homografia para um espaço de coordenadas escalado por s. */
export const resized = (m, s) => mul(scale(s), mul(m, scale(1 / s)));

function solve(A) {
  const n = A.length;
  for (let j = 0; j < n; j++) {
    let k = j;
    for (let i = j + 1; i < n; i++) {
      if (Math.abs(A[i][j]) > Math.abs(A[k][j])) k = i;
    }
    if (Math.abs(A[k][j]) < 1e-9) return null;
    [A[k], A[j]] = [A[j], A[k]];
    const f = A[j][j];
    for (let t = j; t <= n; t++) A[j][t] /= f;
    for (let i = 0; i < n; i++) {
      if (i !== j) {
        const g = A[i][j];
        for (let t = j; t <= n; t++) A[i][t] -= g * A[j][t];
      }
    }
  }
  return A.map((row) => row[n]);
}

/** Estima a homografia por mínimos quadrados a partir de pares [x, y, u, v]. */
export function homography(pairs) {
  if (!pairs || pairs.length < 4) return null;
  const A = Array.from({ length: 8 }, () => new Float64Array(9));
  const add = (r) => {
    for (let i = 0; i < 8; i++) {
      if (r[i]) {
        for (let j = 0; j < 9; j++) A[i][j] += r[i] * r[j];
      }
    }
  };
  for (let [x, y, u, v] of pairs) {
    x /= 256;
    y /= 256;
    u /= 256;
    v /= 256;
    add([x, y, 1, 0, 0, 0, -x * u, -y * u, u]);
    add([0, 0, 0, x, y, 1, -x * v, -y * v, v]);
  }
  const s = solve(A);
  return s ? resized(s.concat(1), 256) : null;
}

function similarity(pairs) {
  let x = 0;
  let y = 0;
  let u = 0;
  let v = 0;
  const N = pairs.length;
  for (const p of pairs) {
    x += p[0];
    y += p[1];
    u += p[2];
    v += p[3];
  }
  x /= N;
  y /= N;
  u /= N;
  v /= N;
  let c = 0;
  let s = 0;
  let q = 0;
  for (const p of pairs) {
    const a = p[0] - x;
    const b = p[1] - y;
    const f = p[2] - u;
    const g = p[3] - v;
    c += a * f + b * g;
    s += a * g - b * f;
    q += a * a + b * b;
  }
  if (q < 1e-5) return null;
  c /= q;
  s /= q;
  return [c, -s, u - c * x + s * y, s, c, v - s * x - c * y, 0, 0, 1];
}

/** Ajusta similaridade (ou homografia se perspective=true) via RANSAC determinístico. */
export function fit(pairs, w, h, perspective) {
  const len = pairs.length;
  if (len < 6) return null;
  let rnd = 117;
  const rand = () => ((((rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0) / 4294967296) * len) | 0);

  function score(m, tol) {
    if (!m || !m.every(Number.isFinite)) return null;
    const pts = [];
    let sum = 0;
    let cost = 0;
    for (const p of pairs) {
      const [u, v] = map(m, p[0], p[1]);
      const d = (u - p[2]) ** 2 + (v - p[3]) ** 2;
      if (d < tol * tol) {
        pts.push(p);
        sum += d;
        cost += 1 - d / (tol * tol);
      }
    }
    return { m, pts, cost, rms: Math.sqrt(sum / (pts.length || 1)) };
  }

  function estimate(useH, tries) {
    let best = null;
    const model = useH ? homography : similarity;
    for (let t = 0; t < tries; t++) {
      const p = useH
        ? [pairs[rand()], pairs[rand()], pairs[rand()], pairs[rand()]]
        : [pairs[rand()], pairs[rand()]];
      const r = score(model(p), 1.8);
      if (r && (!best || r.cost > best.cost)) best = r;
      if (best?.cost > 0.972 * len) break;
    }
    for (const radius of [1.65, 1.25, 1.25]) {
      if (!best || best.pts.length < 6) return null;
      best = score(model(best.pts), radius);
    }
    return best;
  }

  let best = estimate(false, 42);
  if (perspective && len >= 12 && (!best || best.rms > 0.28 || best.pts.length < 0.9 * len)) {
    const alt = estimate(true, 60);
    if (alt && alt.pts.length >= 11 && (!best || alt.cost > best.cost * 1.05 + 1)) {
      const a = alt.pts;
      const spread = [0, 1].map((j) => Math.max(...a.map((p) => p[j])) - Math.min(...a.map((p) => p[j])));
      if (spread[0] > w * 0.28 && spread[1] > h * 0.23 && Math.abs(alt.m[6] * w) + Math.abs(alt.m[7] * h) < 0.43) {
        best = alt;
      }
    }
  }
  if (!best || best.pts.length < Math.max(6, 0.4 * len)) return null;
  const [a, b, , d, e] = best.m;
  const det = a * e - b * d;
  if (det < 0.25 || det > 4.5) return null;
  return best;
}

function pyramid(gray, w, h) {
  const levels = [{ a: gray, w, h }];
  for (let l = 1; l <= 2; l++) {
    const p = levels[l - 1];
    const W = p.w;
    w >>= 1;
    h >>= 1;
    const a = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = 2 * y * W + 2 * x;
        a[y * w + x] = (p.a[i] + p.a[i + 1] + p.a[i + W] + p.a[i + W + 1] + 2) >> 2;
      }
    }
    levels.push({ a, w, h });
  }
  return levels;
}

function corners(level, box) {
  const { a, w, h } = level;
  const [x0, y0, x1, y1] = box;
  if (!(x1 - x0 > 12 && y1 - y0 > 12)) return [];
  const bins = Array.from({ length: 60 }, () => []);
  const startX = Math.max(9, Math.ceil(x0));
  const startY = Math.max(9, Math.ceil(y0));
  for (let y = startY; y < Math.min(h - 9, y1); y += 2) {
    for (let x = startX; x < Math.min(w - 9, x1); x += 2) {
      let xx = 0;
      let yy = 0;
      let xy = 0;
      for (let r = -2; r <= 2; r++) {
        for (let j = -2; j <= 2; j++) {
          const i = (y + r) * w + x + j;
          const dx = a[i + 1] - a[i - 1];
          const dy = a[i + w] - a[i - w];
          xx += dx * dx;
          yy += dy * dy;
          xy += dx * dy;
        }
      }
      const q = xx + yy - Math.sqrt((xx - yy) ** 2 + 4 * xy * xy);
      if (q < 1850) continue;
      const col = Math.min(9, Math.floor((10 * (x - x0)) / (x1 - x0)));
      const row = Math.min(5, Math.floor((6 * (y - y0)) / (y1 - y0)));
      const bin = bins[row * 10 + col];
      if (bin.length >= 5 && bin[4].q >= q) continue;
      bin.push({ x, y, q });
      bin.sort((i, j) => j.q - i.q);
      if (bin.length > 5) bin.pop();
    }
  }
  const pts = [];
  for (let k = 0; k < 5; k++) {
    for (const b of bins) {
      if (!b[k]) continue;
      const p = b[k];
      if (pts.length < 84 && !pts.some((v) => (v.x - p.x) ** 2 + (v.y - p.y) ** 2 < 81)) {
        pts.push(p);
      }
    }
  }
  return pts;
}

const PATCH_N = 81;

function descriptor(level, x, y) {
  const { a, w, h } = level;
  x = Math.round(x);
  y = Math.round(y);
  if (x < 6 || y < 6 || x > w - 7 || y > h - 7) return null;
  const v = new Float32Array(PATCH_N);
  const dx = new Float32Array(PATCH_N);
  const dy = new Float32Array(PATCH_N);
  let j = 0;
  let s = 0;
  let b = 0;
  let c = 0;
  for (let r = -4; r <= 4; r++) {
    for (let col = -4; col <= 4; col++) {
      const i = (y + r) * w + x + col;
      s += v[j] = a[i];
      b += dx[j] = (a[i + 1] - a[i - 1]) * 0.5;
      c += dy[j] = (a[i + w] - a[i - w]) * 0.5;
      j++;
    }
  }
  let xx = 0;
  let xy = 0;
  let yy = 0;
  let ss = 0;
  for (let k = 0; k < PATCH_N; k++) {
    v[k] -= s / PATCH_N;
    dx[k] -= b / PATCH_N;
    dy[k] -= c / PATCH_N;
    ss += v[k] * v[k];
    xx += dx[k] * dx[k];
    xy += dx[k] * dy[k];
    yy += dy[k] * dy[k];
  }
  const det = xx * yy - xy * xy;
  if (ss < 550 || det < 40 * (xx + yy)) return null;
  return { v, dx, dy, xx: xx / det, xy: xy / det, yy: yy / det, ss, x, y };
}

function keyframe(pyr, box) {
  const pts = corners(pyr[0], box)
    .map((p) => ({ ...p, l: pyr.map((a, i) => descriptor(a, p.x / (1 << i), p.y / (1 << i))) }))
    .filter((p) => p.l[0]);
  return { pts, box };
}

// Lucas-Kanade inverso-composicional com jacobiano local, compensação de brilho e rejeição por NCC.
function flow(key, pyr, m) {
  const pairs = [];
  for (const pt of key.pts) {
    const [px, py] = map(m, pt.x, pt.y);
    const z = m[6] * pt.x + m[7] * pt.y + 1;
    const aa = (m[0] - px * m[6]) / z;
    const bb = (m[1] - px * m[7]) / z;
    const cc = (m[3] - py * m[6]) / z;
    const dd = (m[4] - py * m[7]) / z;
    let du = 0;
    let dv = 0;
    let quality = 0;
    for (let l = 2; l >= 0; l--) {
      const d = pt.l[l];
      if (!d) continue;
      const { w, h, a } = pyr[l];
      const s = 1 << l;
      let [x, y] = map(m, d.x * s, d.y * s);
      x = (x + du) / s;
      y = (y + dv) / s;
      const startX = x;
      const startY = y;
      const margin = Math.ceil(4 * Math.max(Math.abs(aa) + Math.abs(bb), Math.abs(cc) + Math.abs(dd))) + 1;
      let valid = true;
      for (let iter = 0; iter < 8; iter++) {
        if (x < margin || x >= w - margin || y < margin || y >= h - margin) {
          valid = false;
          break;
        }
        let sum = 0;
        let sq = 0;
        let dot = 0;
        let gx = 0;
        let gy = 0;
        let k = 0;
        for (let r = -4; r <= 4; r++) {
          let X = x + r * bb - 4 * aa;
          let Y = y + r * dd - 4 * cc;
          for (let j = -4; j <= 4; j++, X += aa, Y += cc, k++) {
            const ix = X | 0;
            const iy = Y | 0;
            const fx = X - ix;
            const fy = Y - iy;
            const i = iy * w + ix;
            const val = (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + w] * (1 - fx) + a[i + w + 1] * fx) * fy;
            sum += val;
            sq += val * val;
            dot += val * d.v[k];
            gx += d.dx[k] * (d.v[k] - val);
            gy += d.dy[k] * (d.v[k] - val);
          }
        }
        const variance = sq - (sum * sum) / PATCH_N;
        if (variance < 160) {
          valid = false;
          break;
        }
        const ncc = dot / Math.sqrt(d.ss * variance);
        if (!l) quality = ncc;
        let u = d.yy * gx - d.xy * gy;
        let v = d.xx * gy - d.xy * gx;
        if (ncc > 0.99985 || u * u + v * v < 0.00065) break;
        const mag = Math.max(1, Math.hypot(u, v) / 1.8);
        u /= mag;
        v /= mag;
        x += aa * u + bb * v;
        y += cc * u + dd * v;
        if (Math.abs(x - startX) > 8 || Math.abs(y - startY) > 8) {
          valid = false;
          break;
        }
      }
      if (valid) {
        du += (x - startX) * s;
        dv += (y - startY) * s;
      } else if (!l) {
        quality = 0;
      }
    }
    if (quality > 0.78) pairs.push([pt.x, pt.y, px + du, py + dv, quality]);
  }
  return pairs;
}

/** Converte um retângulo [esq, topo, dir, base] nos 4 cantos em sentido horário. */
export function boxCorners([l, t, r, b]) {
  return [
    [l, t],
    [r, t],
    [r, b],
    [l, b],
  ];
}

/** Rastreador planar com âncora anti-deriva e suavização adaptativa por deslocamento. */
export class Plane {
  constructor(w = 448, h = 252) {
    this.w = w;
    this.h = h;
    this.pose = I();
    this.display = I();
    this.lost = 0;
    this.frame = 0;
    this.smooth = 0.32;
    this.perspective = true;
    this.key = null;
    this.anchor = null;
    this.box = [0, 0, w, h];
    this.base = I();
  }

  /** Fixa o quadro de referência (tons de cinza Uint8Array w*h) e região opcional. */
  lock(gray, box = [0, 0, this.w, this.h]) {
    this.key = keyframe(pyramid(gray, this.w, this.h), box);
    this.anchor = this.key;
    this.box = box;
    this.base = I();
    this.pose = I();
    this.display = I();
    this.lost = 0;
    this.frame = 0;
    if (this.key.pts.length < 9) {
      this.key = null;
      return null;
    }
    return {
      m: I(),
      pts: this.key.pts.map((p) => [p.x, p.y, p.x, p.y, 1]),
      total: this.key.pts.length,
      confidence: 1,
      rms: 0,
      zoom: 1,
      angle: 0,
    };
  }

  /** Atualiza a pose planar para o novo quadro em tons de cinza. */
  update(gray) {
    if (!this.key) return null;
    const { w, h } = this;
    const p = pyramid(gray, w, h);
    this.frame++;

    const evaluate = (key, pred, base) => {
      const pairs = flow(key, p, pred);
      const f = fit(pairs, w, h, this.perspective);
      if (!f || f.pts.length < Math.max(7, 0.23 * key.pts.length)) return null;
      const m = mul(f.m, base);
      const X = map(m, w * 0.5, h * 0.5);
      const Y = map(m, w * 0.5 + 1, h * 0.5);
      const Z = map(m, w * 0.5, h * 0.5 + 1);
      const zoom = Math.hypot(Y[0] - X[0], Y[1] - X[1]);
      const angle = (Math.atan2(Y[1] - X[1], Y[0] - X[0]) * 180) / Math.PI;
      const ratio = Math.hypot(Z[0] - X[0], Z[1] - X[1]) / zoom;
      if (
        !Number.isFinite(zoom) ||
        zoom < 0.35 ||
        zoom > 3.2 ||
        ratio < 0.62 ||
        ratio > 1.62 ||
        Math.abs(m[6]) * w + Math.abs(m[7]) * h > 0.62
      ) {
        return null;
      }
      const last = map(this.pose, w / 2, h / 2);
      if (!this.lost && Math.hypot(last[0] - X[0], last[1] - X[1]) > w * 0.16) return null;
      const share = f.pts.length / key.pts.length;
      const quality = f.pts.reduce((t, v) => t + v[4], 0) / f.pts.length;
      const confidence = Math.min(1, Math.sqrt(share) * quality * Math.exp(-0.28 * f.rms));
      if (confidence < 0.38) return null;
      return { ...f, m, total: key.pts.length, zoom, angle, confidence, share };
    };

    let result = evaluate(this.key, mul(this.pose, inv(this.base)), this.base);
    if (this.key !== this.anchor && (!result || this.frame % 20 === 0)) {
      const original = evaluate(this.anchor, this.pose, I());
      if (original && (!result || original.confidence >= result.confidence * 0.78)) {
        result = original;
        this.key = this.anchor;
        this.base = I();
      }
    }
    if (!result && this.lost > 0 && this.lost % 3 === 1) {
      const original = evaluate(this.anchor, I(), I());
      if (original) {
        result = original;
        this.key = this.anchor;
        this.base = I();
      }
    }
    if (!result) {
      this.lost++;
      return null;
    }

    const dist = Math.max(
      ...boxCorners([0, 0, w, h]).map((q) => {
        const a = map(this.display, ...q);
        const b = map(result.m, ...q);
        return Math.hypot(a[0] - b[0], a[1] - b[1]);
      }),
    );
    const alpha = this.lost ? 1 : 1 - this.smooth / (1 + dist * 0.95);
    this.display = this.display.map((v, k) => v + (result.m[k] - v) * alpha);
    this.lost = 0;
    this.pose = result.m;

    if (result.share < 0.56 && result.confidence > 0.5 && this.frame % 6 === 0) {
      const cs = boxCorners(this.box).map((q) => map(result.m, ...q));
      const box = [
        Math.max(0, Math.min(...cs.map((q) => q[0]))),
        Math.max(0, Math.min(...cs.map((q) => q[1]))),
        Math.min(w, Math.max(...cs.map((q) => q[0]))),
        Math.min(h, Math.max(...cs.map((q) => q[1]))),
      ];
      const fresh = keyframe(p, box);
      if (fresh.pts.length >= 24) {
        this.key = fresh;
        this.base = result.m;
      }
    }
    return { ...result, m: this.display };
  }
}

export default { Plane, map, homography, mul, inv, resized, I, fit, boxCorners };
