// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Suíte unitária do Cast AR: tracking planar (35 poses + oclusão), ZNCC ponto único,
// pack esportivo (31 modalidades + CSV com BOM), renderização de todos os 7 tipos AR,
// emblema 3D, grassKey e ciclo de vida do módulo cast-ar.js.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { Plane, map, mul, inv, resized, homography, boxCorners, I } from '../public/js/ar/planar.js';
import { PointTracker } from '../public/js/ar/point-tracker.js';
import { grassKey, safeHomographyArea } from '../public/js/ar/warp.js';
import { buildEmblem, drawRelief } from '../public/js/ar/emblem3d.js';
import { CATALOG, isSoccer, scenesFor, preset, validProject, clockText, parseCSV, importRoster } from '../public/js/ar/sports-pack.js';
import { AR_W, AR_H, AR_TYPES, isHudType, drawArGraphic, readCastDeckSports } from '../public/js/ar/graphics.js';
import { createCastAr } from '../public/js/studio/cast-ar.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CAST_AR_JS = path.resolve(__dirname, '../public/js/studio/cast-ar.js');

// --- Mock leve de Canvas 2D + document para testar graphics/emblem3d/cast-ar em Node ---
function createMockCtx(canvas, tracker) {
  const check = (label, args) => {
    for (let i = 0; i < args.length; i++) {
      const v = args[i];
      if (typeof v === 'number' && !Number.isFinite(v)) {
        tracker.badNumbers.push(`${label}[${i}]=${v}`);
      }
    }
  };
  const makeGrad = () => ({ addColorStop: (...a) => check('addColorStop', [a[0]]) });
  const ctx = {
    canvas,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineJoin: 'miter',
    lineCap: 'butt',
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save() { tracker.saves++; tracker.depth++; },
    restore() { tracker.restores++; tracker.depth--; if (tracker.depth < 0) tracker.underflows++; },
    translate(...a) { check('translate', a); },
    rotate(...a) { check('rotate', a); },
    scale(...a) { check('scale', a); },
    transform(...a) { check('transform', a); },
    setTransform(...a) { check('setTransform', a); },
    resetTransform() {},
    beginPath() {},
    closePath() {},
    clip() {},
    moveTo(...a) { check('moveTo', a); },
    lineTo(...a) { check('lineTo', a); },
    quadraticCurveTo(...a) { check('quadraticCurveTo', a); },
    bezierCurveTo(...a) { check('bezierCurveTo', a); },
    arc(...a) { check('arc', a); },
    ellipse(...a) { check('ellipse', a); },
    rect(...a) { check('rect', a); },
    roundRect(...a) { check('roundRect', a.slice(0, 4)); },
    fill() {},
    stroke() {},
    setLineDash() {},
    clearRect(...a) { check('clearRect', a); },
    fillRect(...a) { check('fillRect', a); },
    strokeRect(...a) { check('strokeRect', a); },
    drawImage(...a) { check('drawImage', a.slice(1)); },
    fillText(txt, x, y, maxW) { check('fillText', maxW !== undefined ? [x, y, maxW] : [x, y]); },
    strokeText(txt, x, y, maxW) { check('strokeText', maxW !== undefined ? [x, y, maxW] : [x, y]); },
    measureText(txt) { return { width: String(txt || '').length * 8.5 }; },
    createLinearGradient(...a) { check('createLinearGradient', a); return makeGrad(); },
    createRadialGradient(...a) { check('createRadialGradient', a); return makeGrad(); },
    createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
    getImageData(x, y, w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
    putImageData(imgData, x, y) { check('putImageData', [x, y]); },
  };
  return ctx;
}

function installCanvasGlobals() {
  const tracker = { saves: 0, restores: 0, depth: 0, underflows: 0, badNumbers: [] };
  const makeCanvas = (w = 300, h = 150) => {
    const cv = {
      width: w,
      height: h,
      style: {},
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: cv.width, height: cv.height }; },
      toDataURL() { return 'data:image/png;base64,'; },
      getContext() { return cv._ctx; },
    };
    cv._ctx = createMockCtx(cv, tracker);
    return cv;
  };
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') return makeCanvas();
      return { style: {}, click() {}, remove() {}, setAttribute() {}, append() {}, addEventListener() {} };
    },
    body: { append() {}, classList: { add() {}, remove() {} } },
    addEventListener() {},
    removeEventListener() {},
    fullscreenElement: null,
  };
  globalThis.window = { devicePixelRatio: 1 };
  return {
    tracker,
    reset() {
      tracker.saves = 0;
      tracker.restores = 0;
      tracker.depth = 0;
      tracker.underflows = 0;
      tracker.badNumbers = [];
    },
    makeCanvas,
    restore() {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    },
  };
}

// --- Gerador sintético de plano texturizado (448×252) para tracking planar ---
function makeTexturedPlane(w = 448, h = 252) {
  const img = new Uint8Array(w * h);
  let seed = 133742;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  // Base em grade de faixas com leve ruído multi-frequência.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const wave =
        Math.sin(x * 0.14) * Math.cos(y * 0.17) * 34 +
        Math.sin((x + y) * 0.08) * 26 +
        Math.cos((x - y * 0.7) * 0.21) * 22;
      const cell = (((x >> 4) + (y >> 4)) & 1) ? 18 : -18;
      img[y * w + x] = Math.max(8, Math.min(247, Math.round(126 + wave + cell)));
    }
  }
  // Blocos de alto contraste (quinas Shi-Tomasi em todas as células 10×6).
  for (let i = 0; i < 240; i++) {
    const bx = Math.floor(rand() * (w - 14)) + 4;
    const by = Math.floor(rand() * (h - 14)) + 4;
    const bw = 4 + Math.floor(rand() * 8);
    const bh = 4 + Math.floor(rand() * 8);
    const col = rand() > 0.5 ? 236 : 22;
    for (let r = by; r < by + bh; r++) {
      for (let c = bx; c < bx + bw; c++) img[r * w + c] = col;
    }
  }
  return img;
}

// Aplica uma homografia real M (origem -> destino) usando mapeamento inverso bilinear.
function warpGray(src, w, h, M, occRect = null) {
  const dst = new Uint8Array(w * h);
  const Mi = inv(M);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (occRect && x >= occRect[0] && x <= occRect[2] && y >= occRect[1] && y <= occRect[3]) {
        dst[y * w + x] = 24;
        continue;
      }
      const [sx, sy] = map(Mi, x, y);
      if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) {
        dst[y * w + x] = 128;
        continue;
      }
      const ix = sx | 0;
      const iy = sy | 0;
      const fx = sx - ix;
      const fy = sy - iy;
      const idx = iy * w + ix;
      const val =
        (src[idx] * (1 - fx) + src[idx + 1] * fx) * (1 - fy) +
        (src[idx + w] * (1 - fx) + src[idx + w + 1] * fx) * fy;
      dst[y * w + x] = Math.max(0, Math.min(255, Math.round(val)));
    }
  }
  return dst;
}

function makePoseMatrix(w, h, { tx = 0, ty = 0, zoom = 1, deg = 0, px = 0, py = 0 }) {
  const cx = w * 0.5;
  const cy = h * 0.5;
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad) * zoom;
  const s = Math.sin(rad) * zoom;
  const T1 = [1, 0, -cx, 0, 1, -cy, 0, 0, 1];
  const A = [c, -s, tx, s, c, ty, px, py, 1];
  const T2 = [1, 0, cx, 0, 1, cy, 0, 0, 1];
  return mul(mul(T2, A), T1);
}

function maxCornerError720(predM, truthM, pw = 448, ph = 252) {
  const scale = AR_W / pw;
  const P = resized(predM, scale);
  const T = resized(truthM, scale);
  const pts = [
    [AR_W * 0.25, AR_H * 0.25],
    [AR_W * 0.75, AR_H * 0.25],
    [AR_W * 0.75, AR_H * 0.75],
    [AR_W * 0.25, AR_H * 0.75],
    [AR_W * 0.5, AR_H * 0.5],
  ];
  let maxErr = 0;
  for (const [x, y] of pts) {
    const a = map(P, x, y);
    const b = map(T, x, y);
    maxErr = Math.max(maxErr, Math.hypot(a[0] - b[0], a[1] - b[1]));
  }
  return maxErr;
}

// =========================================================================
// 1. planar.js — 35 poses (translação, zoom, rotação, oclusão 25%) + bordas
// =========================================================================
test('planar.js: rastreia 35 poses (translação, zoom, rotação e oclusão 25%) com erro < 4 px @ 720p', () => {
  const pw = 448;
  const ph = 252;
  const ref = makeTexturedPlane(pw, ph);
  const plane = new Plane(pw, ph);
  plane.smooth = 0; // mede precisão instantânea sem atraso de suavização
  const locked = plane.lock(ref);
  assert.ok(locked, 'deve travar pontos suficientes no plano texturizado');
  assert.ok(locked.total >= 20, `esperava >=20 pontos, obteve ${locked.total}`);

  // 35 poses progressivas: translação, zoom, rotação e 25% de oclusão sólida.
  const poses = [];
  for (let i = 1; i <= 10; i++) poses.push({ tx: i * 1.8, ty: i * 0.9, zoom: 1, deg: 0 });
  for (let i = 1; i <= 8; i++) poses.push({ tx: 18 - i * 1.5, ty: 9 - i * 0.6, zoom: 1 + i * 0.025, deg: 0 });
  for (let i = 1; i <= 8; i++) poses.push({ tx: 6, ty: 4, zoom: 1.2 - i * 0.02, deg: i * 1.4 });
  // 9 poses com oclusão de 25% da área (metade da largura × metade da altura = 25%)
  const occ = [0, 0, Math.round(pw * 0.5), Math.round(ph * 0.5)];
  for (let i = 1; i <= 9; i++) {
    poses.push({ tx: 6 - i * 0.8, ty: 4 - i * 0.4, zoom: 1.04 - i * 0.004, deg: 11.2 - i * 1.2, occ });
  }
  assert.equal(poses.length, 35);

  let worstErr = 0;
  for (let i = 0; i < poses.length; i++) {
    const spec = poses[i];
    const M = makePoseMatrix(pw, ph, spec);
    const frame = warpGray(ref, pw, ph, M, spec.occ || null);
    const res = plane.update(frame);
    assert.ok(res && res.m, `pose ${i + 1} perdeu o rastreamento`);
    const err = maxCornerError720(res.m, M, pw, ph);
    if (err > worstErr) worstErr = err;
    assert.ok(err < 4, `pose ${i + 1} erro ${err.toFixed(2)} px >= 4 px @ 720p`);
  }
  assert.ok(worstErr < 4);
});

test('planar.js: retorno à origem sem deriva, rejeição sem textura, corte/recuperação, caixa restrita e quad degenerado', () => {
  const pw = 448;
  const ph = 252;
  const ref = makeTexturedPlane(pw, ph);

  // Sem textura -> rejeita lock
  const flat = new Uint8Array(pw * ph).fill(120);
  const pFlat = new Plane(pw, ph);
  assert.equal(pFlat.lock(flat), null);

  // Round-trip de perspectiva até a origem (sem deriva)
  const p = new Plane(pw, ph);
  p.smooth = 0;
  assert.ok(p.lock(ref));
  const steps = [
    { tx: 6, ty: -3, zoom: 1.04, deg: 2.5, px: 0.00018, py: -0.0001 },
    { tx: 12, ty: -6, zoom: 1.08, deg: 5, px: 0.00032, py: -0.00018 },
    { tx: 6, ty: -3, zoom: 1.04, deg: 2.5, px: 0.00018, py: -0.0001 },
    { tx: 0, ty: 0, zoom: 1, deg: 0, px: 0, py: 0 },
  ];
  let last = null;
  for (const s of steps) last = p.update(warpGray(ref, pw, ph, makePoseMatrix(pw, ph, s)));
  assert.ok(last, 'deve manter tracking no retorno à origem');
  assert.ok(maxCornerError720(last.m, I(), pw, ph) < 2.5, 'não deve haver deriva significativa ao voltar para a origem');

  // Corte brusco (frame vazio) seguido de recuperação
  assert.equal(p.update(flat), null);
  let recovered = null;
  for (let attempt = 0; attempt < 5 && !recovered; attempt++) recovered = p.update(ref);
  assert.ok(recovered, 'deve recuperar rastreamento após corte');
  assert.ok(maxCornerError720(recovered.m, I(), pw, ph) < 2.0);

  // Região restrita: todos os pontos dentro da caixa informada
  const box = [84, 48, 364, 204];
  const pBox = new Plane(pw, ph);
  const bLock = pBox.lock(ref, box);
  assert.ok(bLock && bLock.pts.length >= 9);
  for (const pt of bLock.pts) {
    assert.ok(pt[0] >= box[0] && pt[0] <= box[2] && pt[1] >= box[1] && pt[1] <= box[3]);
  }

  // Rejeição de 4 cantos côncavos, colineares, cruzados ou anti-horários
  assert.ok(safeHomographyArea(boxCorners([100, 100, 500, 400])) > 0);
  assert.ok(safeHomographyArea([[100, 100], [500, 100], [300, 180], [300, 400]]) <= 0); // côncavo
  assert.ok(safeHomographyArea([[0, 0], [100, 0], [200, 0], [300, 0]]) <= 0); // colinear
  assert.ok(safeHomographyArea([[0, 0], [100, 100], [100, 0], [0, 100]]) <= 0); // cruzado
  assert.ok(safeHomographyArea([[100, 400], [500, 400], [500, 100], [100, 100]]) <= 0); // anti-horário
  assert.ok(homography([[0, 0, 10, 10], [100, 0, 110, 10], [100, 100, 110, 110], [0, 100, 10, 110]]));
});

// =========================================================================
// 2. point-tracker.js — rastreia patch em movimento, perda e recuperação
// =========================================================================
test('point-tracker.js: rastreia patch em movimento, detecta perda em frame vazio e recupera', () => {
  const tw = 320;
  const th = 180;
  const drawPatch = (cx, cy) => {
    const a = new Uint8Array(tw * th).fill(90);
    for (let dy = -12; dy <= 12; dy++) {
      for (let dx = -12; dx <= 12; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= tw || y >= th) continue;
        const pat = ((dx > 0) ^ (dy > 0)) ? 235 : 20;
        const ring = Math.hypot(dx, dy) < 6 ? 150 : pat;
        a[y * tw + x] = ring;
      }
    }
    return a;
  };

  const pt = new PointTracker(tw, th);
  assert.equal(pt.lock(new Uint8Array(tw * th).fill(100), 160, 90), false, 'deve rejeitar área lisa');
  assert.equal(pt.lock(drawPatch(160, 90), 160, 90), true);

  const d1 = pt.match(drawPatch(166, 94));
  assert.ok(d1, 'deve acompanhar patch movido');
  assert.ok(Math.abs(d1.dx - 6) <= 1 && Math.abs(d1.dy - 4) <= 1, JSON.stringify(d1));

  // Frame em branco -> perda
  assert.equal(pt.match(new Uint8Array(tw * th).fill(110)), null);
  assert.ok(pt.lost >= 1);

  // Recuperação quando o patch retorna no raio de busca
  const rec = pt.match(drawPatch(172, 96));
  assert.ok(rec, 'deve recuperar o ponto perdido');
  assert.equal(pt.lost, 0);
  assert.ok(Math.abs(rec.dx - 12) <= 1 && Math.abs(rec.dy - 6) <= 1, JSON.stringify(rec));
});

// =========================================================================
// 3. sports-pack.js — 31 modalidades, preset/validProject, parseCSV/importRoster
// =========================================================================
test('sports-pack.js: 31 modalidades, preset + validProject e CSV com BOM/acentos/ponto-e-vírgula', () => {
  const ids = Object.keys(CATALOG);
  assert.equal(ids.length, 31, `esperava 31 modalidades, encontrou ${ids.length}`);

  for (const id of ids) {
    const p = preset(id);
    assert.doesNotThrow(() => validProject(p), `validProject falhou para modalidade "${id}"`);
    assert.ok(scenesFor(CATALOG[id]).length >= 5, `poucas cenas em "${id}"`);
  }

  assert.throws(() => validProject({ schema: 1, sport: 'futebol' }));
  assert.equal(isSoccer('futebol'), true);
  assert.equal(isSoccer('futsal'), true);
  assert.equal(isSoccer('basquete'), false);
  assert.equal(clockText(125), '02:05');

  // CSV com BOM UTF-8, acentos, ponto e vírgula, aspas e vírgula decimal
  const csv = '\uFEFFnumero;nome;posicao;altura;peso;dado1\r\n'
    + '10;"João Araújo";Atacante;1,85;72,5;14\r\n'
    + '7;Goiás Júnior;Meia;1,78;68,0;9\r\n';
  const rows = parseCSV(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0][0], 'numero'); // BOM removido
  const roster = importRoster(csv, CATALOG.futebol, 0);
  assert.equal(roster.length, 2);
  assert.equal(roster[0].name, 'João Araújo');
  assert.equal(roster[0].n, '10');
  assert.equal(roster[0].height, '1,85');
  assert.equal(roster[0].weight, '72,5');
  assert.equal(roster[1].name, 'Goiás Júnior');
});

// =========================================================================
// 4. graphics.js + emblem3d.js — 7 AR_TYPES, cenas esportivas, HUD e readCastDeckSports
// =========================================================================
test('graphics.js + emblem3d.js: todos os 7 AR_TYPES e cenas esportivas sem NaN/Infinity e save/restore balanceados', () => {
  const env = installCanvasGlobals();
  try {
    assert.equal(AR_TYPES.length, 7);
    assert.equal(isHudType('scoreboard'), true);
    assert.equal(isHudType('lower'), true);
    for (const nonHud of ['logo3d', 'banner', 'versus', 'image', 'sport']) {
      assert.equal(isHudType(nonHud), false, `${nonHud} não deveria ser HUD`);
    }

    // readCastDeckSports vazio e preenchido
    const emptySp = readCastDeckSports({});
    assert.ok(emptySp.home.name && emptySp.away.name);
    const fullSp = readCastDeckSports({
      brand: {
        teams: [
          { id: 't1', name: 'Flamengo', abbr: 'FLA', color: '#dc2626', logo: '' },
          { id: 't2', name: 'Palmeiras', abbr: 'PAL', color: '#16a34a', logo: '' },
        ],
        sports: { comp: 'Brasileirão', home: { tid: 't1', score: 3 }, away: { tid: 't2', score: 1 }, period: 't2', base: 3600000, runAt: 0 },
      },
    });
    assert.equal(fullSp.comp, 'Brasileirão');
    assert.equal(fullSp.home.abbr, 'FLA');
    assert.equal(fullSp.home.score, 3);
    assert.equal(fullSp.away.score, 1);

    const canvas = env.makeCanvas(AR_W, AR_H);
    const ctx = canvas.getContext('2d');

    // Testa todos os 7 tipos AR
    for (const t of AR_TYPES) {
      env.reset();
      drawArGraphic(ctx, { type: t.id, title: 'CAST AR', subtitle: 'Ao vivo', color: '#7c5cff', accent: '#22d3ee' }, 1.2, {
        castDeckSports: fullSp,
        sportProject: preset('futebol'),
        entry: 2,
        fade: 1,
      });
      assert.equal(env.tracker.badNumbers.length, 0, `${t.id}: números inválidos ${env.tracker.badNumbers.join(', ')}`);
      assert.equal(env.tracker.depth, 0, `${t.id}: save/restore desbalanceado (depth=${env.tracker.depth})`);
      assert.equal(env.tracker.underflows, 0, `${t.id}: restore sem save`);
    }

    // Testa cenas esportivas de futebol, mma, auto e tênis
    for (const sportId of ['futebol', 'mma', 'auto', 'tenis']) {
      const proj = preset(sportId);
      const scenes = scenesFor(CATALOG[sportId]);
      for (let i = 0; i < scenes.length; i++) {
        env.reset();
        drawArGraphic(ctx, { type: 'sport', accent: '#22d3ee' }, 2.0, { sportProject: proj, sportSceneIdx: i, entry: 2, fade: 1 });
        assert.equal(env.tracker.badNumbers.length, 0, `${sportId}/${scenes[i][0]}: ${env.tracker.badNumbers.join(', ')}`);
        assert.equal(env.tracker.depth, 0, `${sportId}/${scenes[i][0]}: save/restore desbalanceado`);
      }
    }

    // Emblema 3D (escudo e placa)
    for (const shape of ['shield', 'plate']) {
      env.reset();
      const emb = buildEmblem({ label: 'CD', color: '#7c5cff', accent: '#00d4ff', shape, size: 128 });
      drawRelief(ctx, emb, 640, 360, 360, -18, 28);
      assert.equal(env.tracker.badNumbers.length, 0, `emblem3d ${shape}: ${env.tracker.badNumbers.join(', ')}`);
      assert.equal(env.tracker.depth, 0, `emblem3d ${shape}: save/restore desbalanceado`);
    }
  } finally {
    env.restore();
  }
});

// =========================================================================
// 5. warp.js grassKey + cast-ar.js sintaxe e API pública
// =========================================================================
test('warp.js grassKey mascara gramado verde e preserva jogadores/linhas com alfa zero', () => {
  // 3 pixels: gramado verde, linha branca, camisa vermelha
  const src = new Uint8ClampedArray([
    35, 165, 50, 255,
    245, 245, 245, 255,
    220, 30, 30, 255,
  ]);
  const out = { data: new Uint8ClampedArray(src.length) };
  grassKey(src, out, 24);
  assert.ok(out.data[3] > 180, `gramado deveria manter alfa alto (${out.data[3]})`);
  assert.equal(out.data[7], 0, 'linha branca não deve receber máscara de gramado');
  assert.equal(out.data[11], 0, 'camisa vermelha não deve receber máscara de gramado');
});

test('cast-ar.js: node --check válido e ciclo de vida createCastAr funcional', () => {
  execFileSync(process.execPath, ['--check', CAST_AR_JS], { stdio: 'pipe' });

  const env = installCanvasGlobals();
  try {
    const added = new Map();
    const S = { brand: {}, sources: new Map() };
    const ar = createCastAr({
      S,
      comp: { canvas: env.makeCanvas(1280, 720), stage: [], sources: new Map() },
      addArSource(id, canvas, meta) {
        added.set(id, { canvas, meta });
        S.sources.set(id, { id, ...meta, el: canvas });
      },
      removeSource(id) {
        added.delete(id);
        S.sources.delete(id);
      },
      saveStudio() {},
      toast() {},
      esc: (s) => String(s ?? ''),
      modal() { return new Promise(() => {}); },
    });

    assert.equal(ar.isAir(), false, 'nunca deve iniciar no ar automaticamente');
    assert.equal(ar.isWindowOpen(), false, 'janela inicia fechada');
    assert.equal(ar.toggleAir(), false, 'não deve ir ao ar com janela fechada');
    assert.equal(ar.isAir(), false, 'deve permanecer fora do ar com janela fechada');

    // Abre a janela (modal fallback no ambiente de teste) e valida ida ao ar + fechamento seguro.
    ar.open({ mode: 'modal' });
    assert.equal(ar.isWindowOpen(), true, 'janela aberta');
    assert.equal(ar.toggleAir(), true);
    assert.equal(ar.isAir(), true);
    assert.equal(ar.clearAir(), false);

    assert.equal(ar.setAir(true), true);
    assert.equal(ar.isAir(), true);
    ar.close();
    assert.equal(ar.isWindowOpen(), false, 'janela fechada');
    assert.equal(ar.isAir(), false, 'fechar janela deve retirar automaticamente do ar');

    const idComp = ar.addOutputSource('composite');
    const idOv = ar.addOutputSource('overlay');
    assert.equal(idComp, 'ar:pgm');
    assert.equal(idOv, 'ar:overlay');
    assert.equal(added.get('ar:pgm').meta.transparent, false);
    assert.equal(added.get('ar:overlay').meta.transparent, true);

    const info = ar.getSourcesInfo();
    assert.equal(info.composite.width, 1280);
    assert.equal(info.composite.height, 720);
    assert.equal(info.overlay.transparent, true);
    assert.equal(info.overlay.active, true);

    ar.onSourceRemoved('ar:overlay');
    assert.equal(ar.getSourcesInfo().overlay.active, false);
    ar.onSourceRemoved('ar:pgm');
    assert.equal(ar.getSourcesInfo().composite.active, false);
  } finally {
    env.restore();
  }
});
