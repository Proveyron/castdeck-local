// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Projeção homográfica GPU (WebGL2 inverse warp com alpha pré-multiplicado)
// com fallback em malha de triângulos Canvas 2D, chave de gramado e campo procedural demo.

import { inv, map } from './planar.js';

/** Cria um projetor de homografia para camadas RGBA w×h com WebGL2 + fallback 2D. */
export function createWarpProjector(w = 1280, h = 720) {
  const width = Math.max(1, Math.round(w));
  const height = Math.max(1, Math.round(h));
  let glCanvas = null;
  let gl = null;
  let program = null;
  let texture = null;
  let vao = null;
  let shaders = [];
  let invHLoc = null;
  let initialized = false;
  let webglReady = false;
  let destroyed = false;

  const handleContextLost = (e) => {
    e.preventDefault();
    webglReady = false;
  };

  function initWebGL() {
    if (initialized || destroyed) return webglReady;
    initialized = true;
    try {
      if (typeof document === 'undefined') return false;
      const el = document.createElement('canvas');
      el.width = width;
      el.height = height;
      el.addEventListener('webglcontextlost', handleContextLost, false);
      const ctx = el.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        preserveDrawingBuffer: true,
        antialias: false,
      });
      if (!ctx) return false;

      const prog = ctx.createProgram();
      const createdShaders = [];
      const compile = (stage, src) => {
        const s = ctx.createShader(stage);
        ctx.shaderSource(s, src);
        ctx.compileShader(s);
        if (!ctx.getShaderParameter(s, ctx.COMPILE_STATUS)) {
          ctx.deleteShader(s);
          throw new Error('Falha ao compilar shader de projeção AR.');
        }
        ctx.attachShader(prog, s);
        createdShaders.push(s);
      };

      compile(
        ctx.VERTEX_SHADER,
        `#version 300 es
void main() {
  vec2 v = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(2.0 * v - 1.0, 0.0, 1.0);
}`,
      );
      compile(
        ctx.FRAGMENT_SHADER,
        `#version 300 es
precision highp float;
uniform mat3 invH;
uniform sampler2D imageTex;
out vec4 outColor;
void main() {
  vec2 res = vec2(${width.toFixed(1)}, ${height.toFixed(1)});
  vec3 q = invH * vec3(gl_FragCoord.x, ${height.toFixed(1)} - gl_FragCoord.y, 1.0);
  vec2 uv = q.xy / (q.z * res);
  if (q.z < 0.00001 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) {
    outColor = vec4(0.0);
    return;
  }
  outColor = texture(imageTex, uv);
}`,
      );

      ctx.linkProgram(prog);
      if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) {
        createdShaders.forEach((s) => ctx.deleteShader(s));
        ctx.deleteProgram(prog);
        return false;
      }

      ctx.useProgram(prog);
      ctx.viewport(0, 0, width, height);
      const loc = ctx.getUniformLocation(prog, 'invH');
      const tex = ctx.createTexture();
      ctx.bindTexture(ctx.TEXTURE_2D, tex);
      ctx.pixelStorei(ctx.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.LINEAR);
      ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.LINEAR);
      ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE);
      ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE);
      const vertexArr = ctx.createVertexArray();
      ctx.bindVertexArray(vertexArr);

      glCanvas = el;
      gl = ctx;
      program = prog;
      shaders = createdShaders;
      texture = tex;
      vao = vertexArr;
      invHLoc = loc;
      webglReady = true;
      return true;
    } catch {
      webglReady = false;
      return false;
    }
  }

  function drawSoftware(targetCtx, srcCanvas, matrix) {
    const stepX = 80;
    const stepY = 60;
    for (let y = 0; y < height; y += stepY) {
      for (let x = 0; x < width; x += stepX) {
        const cw = Math.min(stepX, width - x);
        const ch = Math.min(stepY, height - y);
        for (const s of [1, -1]) {
          const u = x + (s === 1 ? 0 : cw);
          const v = y + (s === 1 ? 0 : ch);
          const A = map(matrix, u, v);
          const B = map(matrix, u + cw * s, v);
          const C = map(matrix, u, v + ch * s);
          if (
            !Number.isFinite(A[0]) ||
            !Number.isFinite(A[1]) ||
            !Number.isFinite(B[0]) ||
            !Number.isFinite(B[1]) ||
            !Number.isFinite(C[0]) ||
            !Number.isFinite(C[1])
          ) {
            continue;
          }
          const m11 = (B[0] - A[0]) / (cw * s);
          const m12 = (B[1] - A[1]) / (cw * s);
          const m21 = (C[0] - A[0]) / (ch * s);
          const m22 = (C[1] - A[1]) / (ch * s);
          targetCtx.save();
          targetCtx.transform(m11, m12, m21, m22, A[0], A[1]);
          targetCtx.beginPath();
          targetCtx.moveTo(-s, -s);
          targetCtx.lineTo((cw + 2) * s, -s);
          targetCtx.lineTo(-s, (ch + 2) * s);
          targetCtx.closePath();
          targetCtx.clip();
          const sx = Math.max(0, x - 2);
          const sy = Math.max(0, y - 2);
          const sw = Math.min(srcCanvas.width - sx, cw + 4);
          const sh = Math.min(srcCanvas.height - sy, ch + 4);
          if (sw > 0 && sh > 0) {
            targetCtx.drawImage(srcCanvas, sx, sy, sw, sh, sx - u, sy - v, sw, sh);
          }
          targetCtx.restore();
        }
      }
    }
  }

  return {
    draw(targetCtx, srcCanvas, matrix) {
      if (destroyed || !targetCtx || !srcCanvas || !Array.isArray(matrix) || matrix.length !== 9) return false;
      if (!matrix.every(Number.isFinite)) return false;

      // Poses puramente afins vão direto pelo Canvas 2D sem round-trip GPU.
      if (Math.abs(matrix[6]) + Math.abs(matrix[7]) < 1e-8) {
        targetCtx.save();
        targetCtx.setTransform(matrix[0], matrix[3], matrix[1], matrix[4], matrix[2], matrix[5]);
        targetCtx.drawImage(srcCanvas, 0, 0);
        targetCtx.restore();
        return true;
      }

      if (!initialized) initWebGL();
      if (webglReady && gl && !gl.isContextLost()) {
        const k = inv(matrix);
        if (k.every(Number.isFinite)) {
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.uniformMatrix3fv(invHLoc, false, [k[0], k[3], k[6], k[1], k[4], k[7], k[2], k[5], k[8]]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          targetCtx.save();
          targetCtx.drawImage(glCanvas, 0, 0, width, height);
          targetCtx.restore();
          return true;
        }
      }

      // Fallback em software quando WebGL2 não estiver disponível ou o contexto cair.
      drawSoftware(targetCtx, srcCanvas, matrix);
      return true;
    },

    isWebGL() {
      if (!initialized && !destroyed) initWebGL();
      return !!(webglReady && gl && !gl.isContextLost());
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (glCanvas) glCanvas.removeEventListener('webglcontextlost', handleContextLost, false);
      if (gl) {
        try {
          if (texture) gl.deleteTexture(texture);
          if (vao) gl.deleteVertexArray(vao);
          shaders.forEach((s) => gl.deleteShader(s));
          if (program) gl.deleteProgram(program);
          const ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        } catch {
          // Ignora erros de descarte após perda de contexto.
        }
      }
      glCanvas = null;
      gl = null;
      program = null;
      texture = null;
      vao = null;
      shaders = [];
      invHLoc = null;
      webglReady = false;
    },
  };
}

/**
 * Grava diretamente em outImageData.data a máscara alfa do gramado usando g - max(r, b).
 * Usada com globalCompositeOperation = 'destination-in' para que jogadores passem à frente da arte.
 */
export function grassKey(srcRgba, outImageData, threshold = 24) {
  if (!srcRgba || !outImageData?.data) return outImageData;
  const data = outImageData.data;
  const len = Math.min(srcRgba.length, data.length);
  for (let i = 0; i < len; i += 4) {
    const g = srcRgba[i + 1];
    const d = g - Math.max(srcRgba[i], srcRgba[i + 2]);
    const matte = Math.min(1, Math.max(0, (d - threshold + 9) / 18));
    data[i + 3] = matte * (148 + Math.min(88, g * 0.52));
  }
  return outImageData;
}

/** Calcula o menor produto vetorial entre trios consecutivos do quadrilátero (rejeita côncavos/degenerados). */
export function safeHomographyArea(points4) {
  if (!Array.isArray(points4) || points4.length !== 4) return 0;
  let minArea = Infinity;
  for (let i = 0; i < 4; i++) {
    const p0 = points4[i];
    const p1 = points4[(i + 1) % 4];
    const p2 = points4[(i + 2) % 4];
    if (!p0 || !p1 || !p2) return 0;
    const cross = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
    if (!Number.isFinite(cross)) return 0;
    if (cross < minArea) minArea = cross;
  }
  return Number.isFinite(minArea) ? minArea : 0;
}

/**
 * Gera um campo de futebol procedural de broadcast em Canvas 2D (zero PNG externo).
 * Contém faixas de corte, microtextura orgânica determinística, linhas nítidas, metas,
 * placas de publicidade no topo e vinheta sutil para travar 60–84 cantos Lucas-Kanade.
 */
export function createDemoFieldCanvas(w = 1370, h = 770) {
  const cw = Math.max(320, Math.round(w));
  const ch = Math.max(180, Math.round(h));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Gerador determinístico para manter textura estável entre execuções.
  let seed = 20260417;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  const boardH = Math.round(ch * 0.088);
  const topTrackH = Math.round(ch * 0.025);
  const pitchTop = boardH + topTrackH;
  const pitchBot = ch - Math.round(ch * 0.032);
  const pitchLeft = Math.round(cw * 0.055);
  const pitchRight = cw - Math.round(cw * 0.055);
  const pitchW = pitchRight - pitchLeft;
  const pitchH = pitchBot - pitchTop;
  const midX = cw * 0.5;
  const midY = pitchTop + pitchH * 0.5;

  // 1. Fundo de arquibancada/pista escura ao redor do gramado.
  const rimGrad = ctx.createLinearGradient(0, 0, 0, ch);
  rimGrad.addColorStop(0, '#07121b');
  rimGrad.addColorStop(0.11, '#10242d');
  rimGrad.addColorStop(0.12, '#1d5d2f');
  rimGrad.addColorStop(1, '#154723');
  ctx.fillStyle = rimGrad;
  ctx.fillRect(0, 0, cw, ch);

  // 2. Placas de publicidade LED estilizadas ao fundo (ótimas quinas para tracking).
  const boards = [
    { txt: 'CASTDECK LIVE', bg: '#0c1828', fg: '#f8fafc', acc: '#7c5cff' },
    { txt: 'FLUE.LIVE', bg: '#091f2a', fg: '#e2f8ff', acc: '#22d3ee' },
    { txt: 'ARENA AO VIVO', bg: '#13162b', fg: '#ffffff', acc: '#ccff55' },
    { txt: 'CAST AR 3D', bg: '#0f1d2e', fg: '#f1f5f9', acc: '#38bdf8' },
    { txt: 'ESTÚDIO LOCAL', bg: '#10221c', fg: '#ecfdf5', acc: '#22c55e' },
    { txt: 'TRANSMISSÃO', bg: '#1b132b', fg: '#faf5ff', acc: '#a855f7' },
  ];
  const bw = cw / boards.length;
  boards.forEach((b, i) => {
    const bx = i * bw;
    ctx.fillStyle = b.bg;
    ctx.fillRect(bx, 0, bw, boardH);
    // Faixas diagonais de contraste nas bordas das placas.
    ctx.fillStyle = b.acc;
    ctx.fillRect(bx, boardH - 6, bw, 6);
    ctx.fillRect(bx + 10, 12, 8, boardH - 28);
    ctx.fillStyle = '#03080e';
    ctx.fillRect(bx + bw - 3, 0, 3, boardH);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(bx + 24, 14, bw - 38, 2);
    ctx.fillStyle = b.fg;
    ctx.font = `800 ${Math.round(boardH * 0.34)}px "Outfit", "Inter", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.txt, bx + bw * 0.54, boardH * 0.48, bw - 42);
  });

  // 3. Faixas horizontais da pista técnica superior.
  ctx.fillStyle = '#183829';
  ctx.fillRect(0, boardH, cw, topTrackH);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(0, boardH, cw, 2);
  for (let x = 24; x < cw; x += 68) {
    ctx.fillStyle = 'rgba(230,245,235,0.22)';
    ctx.fillRect(x, boardH + topTrackH * 0.42, 18, 4);
  }

  // 4. Faixas de corte do gramado (verdes com boa margem g - max(r,b) para chroma do campo).
  const stripeCount = 12;
  const stripeW = cw / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#247f3b' : '#2d9344';
    ctx.fillRect(i * stripeW, pitchTop, stripeW + 1, ch - pitchTop);
  }

  // Faixas longitudinais muito sutis de corte cruzado.
  for (let j = 0; j < 6; j++) {
    if (j % 2 === 0) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
      ctx.fillRect(0, pitchTop + (j * (ch - pitchTop)) / 6, cw, (ch - pitchTop) / 6);
    }
  }

  // 5. Textura orgânica determinística (tufos e grãos verdes de contraste calibrado
  //    para garantir cantos Shi-Tomasi em toda a grade 10×6 após redução 448×252).
  for (let i = 0; i < 4200; i++) {
    const gx = rand() * cw;
    const gy = pitchTop + rand() * (ch - pitchTop);
    const sz = 2 + rand() * 5.2;
    const pick = rand();
    if (pick < 0.42) {
      ctx.fillStyle = 'rgba(14, 72, 26, 0.34)';
    } else if (pick < 0.8) {
      ctx.fillStyle = 'rgba(72, 182, 76, 0.27)';
    } else {
      ctx.fillStyle = 'rgba(182, 214, 152, 0.16)';
    }
    ctx.fillRect(gx, gy, sz, sz * (0.65 + rand() * 0.7));
  }

  // Marcadores micro de textura/tufos maiores em grade suave para cobrir zonas centrais.
  const cols = 18;
  const rows = 10;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = (c + 0.2 + rand() * 0.6) * (cw / cols);
      const cy = pitchTop + (r + 0.2 + rand() * 0.6) * ((ch - pitchTop) / rows);
      const tw = 4 + rand() * 4;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(12, 62, 22, 0.38)' : 'rgba(92, 198, 86, 0.3)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - tw);
      ctx.lineTo(cx + tw * 0.9, cy + tw * 0.5);
      ctx.lineTo(cx - tw * 0.8, cy + tw * 0.8);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Marcas sutis de desgaste nas pequenas áreas.
  for (const gx of [pitchLeft + pitchW * 0.04, pitchRight - pitchW * 0.04]) {
    const wear = ctx.createRadialGradient(gx, midY, 8, gx, midY, pitchW * 0.085);
    wear.addColorStop(0, 'rgba(104, 118, 62, 0.28)');
    wear.addColorStop(1, 'rgba(104, 118, 62, 0)');
    ctx.fillStyle = wear;
    ctx.beginPath();
    ctx.arc(gx, midY, pitchW * 0.085, 0, Math.PI * 2);
    ctx.fill();
  }

  // 6. Iluminação de refletores do estádio.
  const light = ctx.createRadialGradient(midX, midY * 0.86, pitchW * 0.05, midX, midY, pitchW * 0.72);
  light.addColorStop(0, 'rgba(235, 255, 225, 0.14)');
  light.addColorStop(0.65, 'rgba(20, 90, 35, 0.0)');
  light.addColorStop(1, 'rgba(4, 24, 12, 0.26)');
  ctx.fillStyle = light;
  ctx.fillRect(0, pitchTop, cw, ch - pitchTop);

  // 7. Marcações brancas de cal nítidas.
  const lineCol = 'rgba(242, 249, 242, 0.94)';
  const lineW = Math.max(3, Math.round(cw * 0.0036));
  ctx.save();
  ctx.strokeStyle = lineCol;
  ctx.fillStyle = lineCol;
  ctx.lineWidth = lineW;
  ctx.lineJoin = 'miter';
  ctx.shadowColor = 'rgba(0, 30, 10, 0.35)';
  ctx.shadowBlur = 3;

  // Perímetro do campo e linha de meio-campo.
  ctx.strokeRect(pitchLeft, pitchTop + 14, pitchW, pitchH - 14);
  const fTop = pitchTop + 14;
  const fH = pitchH - 14;
  ctx.beginPath();
  ctx.moveTo(midX, fTop);
  ctx.lineTo(midX, fTop + fH);
  ctx.stroke();

  // Círculo central e marca de saída.
  const centerR = Math.round(fH * 0.175);
  ctx.beginPath();
  ctx.arc(midX, fTop + fH * 0.5, centerR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(midX, fTop + fH * 0.5, lineW * 1.4, 0, Math.PI * 2);
  ctx.fill();

  // Grandes áreas, pequenas áreas, marcas do pênalti e meias-luas.
  const penW = Math.round(pitchW * 0.155);
  const penH = Math.round(fH * 0.58);
  const box6W = Math.round(pitchW * 0.056);
  const box6H = Math.round(fH * 0.27);
  const penY = fTop + (fH - penH) * 0.5;
  const box6Y = fTop + (fH - box6H) * 0.5;
  const spotOffset = Math.round(pitchW * 0.11);
  const arcR = Math.round(fH * 0.13);

  // Esquerda.
  ctx.strokeRect(pitchLeft, penY, penW, penH);
  ctx.strokeRect(pitchLeft, box6Y, box6W, box6H);
  ctx.beginPath();
  ctx.arc(pitchLeft + spotOffset, fTop + fH * 0.5, lineW * 1.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(pitchLeft + spotOffset, fTop + fH * 0.5, arcR, -0.78, 0.78);
  ctx.stroke();

  // Direita.
  ctx.strokeRect(pitchRight - penW, penY, penW, penH);
  ctx.strokeRect(pitchRight - box6W, box6Y, box6W, box6H);
  ctx.beginPath();
  ctx.arc(pitchRight - spotOffset, fTop + fH * 0.5, lineW * 1.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(pitchRight - spotOffset, fTop + fH * 0.5, arcR, Math.PI - 0.78, Math.PI + 0.78);
  ctx.stroke();

  // Arcos de escanteio e bandeirinhas.
  const cr = Math.round(fH * 0.045);
  const corners = [
    [pitchLeft, fTop, 0, Math.PI * 0.5],
    [pitchRight, fTop, Math.PI * 0.5, Math.PI],
    [pitchRight, fTop + fH, Math.PI, Math.PI * 1.5],
    [pitchLeft, fTop + fH, Math.PI * 1.5, Math.PI * 2],
  ];
  for (const [cx, cy, a0, a1] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, cr, a0, a1);
    ctx.stroke();
  }
  ctx.restore();

  // 8. Traves e redes nas extremidades laterais.
  const goalW = Math.round(pitchW * 0.026);
  const goalH = Math.round(fH * 0.14);
  const goalY = fTop + (fH - goalH) * 0.5;
  const drawGoal = (gx, dir) => {
    ctx.save();
    ctx.fillStyle = 'rgba(226, 238, 232, 0.18)';
    ctx.fillRect(gx, goalY, goalW * dir, goalH);
    ctx.strokeStyle = 'rgba(240, 248, 245, 0.42)';
    ctx.lineWidth = 1;
    const xMin = Math.min(gx, gx + goalW * dir);
    const xMax = Math.max(gx, gx + goalW * dir);
    for (let nx = xMin; nx <= xMax; nx += 6) {
      ctx.beginPath();
      ctx.moveTo(nx, goalY);
      ctx.lineTo(nx, goalY + goalH);
      ctx.stroke();
    }
    for (let ny = goalY; ny <= goalY + goalH; ny += 6) {
      ctx.beginPath();
      ctx.moveTo(xMin, ny);
      ctx.lineTo(xMax, ny);
      ctx.stroke();
    }
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = lineW + 1.5;
    ctx.beginPath();
    ctx.moveTo(gx, goalY);
    ctx.lineTo(gx + goalW * dir, goalY);
    ctx.lineTo(gx + goalW * dir, goalY + goalH);
    ctx.lineTo(gx, goalY + goalH);
    ctx.stroke();
    ctx.restore();
  };
  drawGoal(pitchLeft, -1);
  drawGoal(pitchRight, 1);

  // Bandeirinhas de escanteio com contraste vivo.
  for (const [fx, fy] of [
    [pitchLeft, fTop],
    [pitchRight, fTop],
    [pitchLeft, fTop + fH],
    [pitchRight, fTop + fH],
  ]) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(fx - 2, fy - 12, 4, 14);
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.moveTo(fx + 2, fy - 12);
    ctx.lineTo(fx + 14, fy - 8);
    ctx.lineTo(fx + 2, fy - 4);
    ctx.closePath();
    ctx.fill();
  }

  // 9. Vinheta superior sutil de câmera broadcast.
  const vig = ctx.createLinearGradient(0, 0, 0, ch * 0.28);
  vig.addColorStop(0, 'rgba(3, 10, 18, 0.42)');
  vig.addColorStop(1, 'rgba(3, 10, 18, 0)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, cw, ch * 0.28);

  return canvas;
}

export default { createWarpProjector, grassKey, createDemoFieldCanvas, safeHomographyArea };
