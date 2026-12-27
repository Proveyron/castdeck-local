// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Rastreador de ponto único por correlação cruzada normalizada de média zero (ZNCC)
// sobre o quadro original sem composição gráfica.

/** Rastreador ZNCC leve para ancorar um gráfico AR em um ponto fixo da imagem. */
export class PointTracker {
  constructor(w = 320, h = 180) {
    this.w = w;
    this.h = h;
    this.r = 10;
    this.model = null;
    this.lost = 0;
    this.x = 0;
    this.y = 0;
    this.ox = 0;
    this.oy = 0;
    this.score = 0;
  }

  /** Converte um buffer RGBA em luminância 8 bits (w × h). */
  gray(bytes) {
    const a = new Uint8Array(this.w * this.h);
    for (let i = 0; i < a.length; i++) {
      a[i] = (bytes[i * 4] * 77 + bytes[i * 4 + 1] * 150 + bytes[i * 4 + 2] * 29) >> 8;
    }
    return a;
  }

  /** Fixa o modelo de referência ao redor do pixel (x, y). */
  lock(a, x, y) {
    const r = this.r;
    let m = [];
    let v = 0;
    x = Math.max(r, Math.min(this.w - r - 1, Math.round(x)));
    y = Math.max(r, Math.min(this.h - r - 1, Math.round(y)));
    for (let j = -r; j <= r; j += 2) {
      for (let i = -r; i <= r; i += 2) {
        const val = a[(y + j) * this.w + x + i];
        v += val;
        m.push(val);
      }
    }
    m = m.map((z) => z - v / m.length);
    const norm = Math.sqrt(m.reduce((s, z) => s + z * z, 0));
    if (norm < Math.sqrt(m.length) * 7) {
      this.model = null;
      return false;
    }
    this.model = Float32Array.from(m, (z) => z / norm);
    this.x = x;
    this.y = y;
    this.ox = x;
    this.oy = y;
    this.lost = 0;
    this.score = 1;
    return true;
  }

  /** Procura o ponto no novo quadro e devolve o deslocamento { dx, dy } desde a âncora. */
  match(a) {
    if (!this.model) return null;
    const W = this.w;
    const r = this.r;
    const m = this.model;
    const range = this.lost ? 25 : 13;
    let best = -2;
    let bx = this.x;
    let by = this.y;
    for (let y = Math.max(r, this.y - range); y <= Math.min(this.h - r - 1, this.y + range); y++) {
      for (let x = Math.max(r, this.x - range); x <= Math.min(W - r - 1, this.x + range); x++) {
        let sum = 0;
        let sq = 0;
        let dot = 0;
        let q = 0;
        for (let j = -r; j <= r; j += 2) {
          const offset = (y + j) * W + x;
          for (let i = -r; i <= r; i += 2) {
            const u = a[offset + i];
            sum += u;
            sq += u * u;
            dot += u * m[q++];
          }
        }
        const variance = sq - (sum * sum) / m.length;
        if (variance < 16 * m.length) continue;
        const score = dot / Math.sqrt(variance) - 0.0006 * (Math.abs(x - this.x) + Math.abs(y - this.y));
        if (score > best) {
          best = score;
          bx = x;
          by = y;
        }
      }
    }
    this.score = best;
    if (best < (this.lost ? 0.78 : 0.64)) {
      this.lost++;
      return null;
    }
    this.lost = 0;
    this.x = bx;
    this.y = by;
    return { dx: bx - this.ox, dy: by - this.oy };
  }
}

export default PointTracker;
