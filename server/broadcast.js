// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Motor de transmissão local.
//
//  navegador (canvas + mixer) --MediaRecorder/webm--> WebSocket /ingest
//      --> [encoder FFmpeg]  webm -> H.264/AAC em MPEG-TS (stdout)
//            |--> [saída FFmpeg #1] -c copy -> FLV -> rtmp(s)://destino 1
//            |--> [saída FFmpeg #2] -c copy -> FLV -> rtmp(s)://destino 2
//            '--> [saída FFmpeg rec] -c copy -> recordings/*.mp4
//
// Cada saída é um processo separado: se um destino cair, só ele reconecta.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { videoEncoderArgs, scaleFilterFor, normalizeRateControl } from './ffmpeg.js';
export { normalizeRateControl };
import { finalizeRecording } from './recordings.js';
import { trackChild } from './child-procs.js';

const MAX_OUTPUT_BUFFER = 24 * 1024 * 1024; // destino lento demais -> reinicia
const RESTART_DELAY_MS = 3000;
const MAX_RESTARTS = 20;
const AUDIO_BUS_IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

// Bus de áudio desta sessão: 'program' (Master) ou A–G. Qualquer outro valor cai no Programa.
export function normalizeAudioBus(value) {
  const v = String(value || 'program').trim();
  if (v === 'program') return 'program';
  const up = v.toUpperCase();
  return AUDIO_BUS_IDS.includes(up) ? up : 'program';
}

export function audioBusLabel(audioBus) {
  const b = normalizeAudioBus(audioBus);
  return b !== 'program' ? `Bus ${b}` : 'Programa';
}

export const PRESETS = {
  '720p30': { width: 1280, height: 720, fps: 30, videoKbps: 4500, audioKbps: 160 },
  '720p60': { width: 1280, height: 720, fps: 60, videoKbps: 6000, audioKbps: 160 },
  '1080p30': { width: 1920, height: 1080, fps: 30, videoKbps: 6000, audioKbps: 160 },
  '1080p60': { width: 1920, height: 1080, fps: 60, videoKbps: 9000, audioKbps: 192 },
  '2160p30': { width: 3840, height: 2160, fps: 30, videoKbps: 30000, audioKbps: 192 },
  '2160p60': { width: 3840, height: 2160, fps: 60, videoKbps: 55000, audioKbps: 192 },
  '480p30': { width: 854, height: 480, fps: 30, videoKbps: 2000, audioKbps: 128 },
  // modo vertical 9:16 (Instagram, TikTok, Reels, Shorts)
  v720p30: { width: 720, height: 1280, fps: 30, videoKbps: 3500, audioKbps: 128, vertical: true },
  v1080p30: { width: 1080, height: 1920, fps: 30, videoKbps: 5500, audioKbps: 160, vertical: true },
};

export function buildRtmpUrl(dest) {
  const base = String(dest.url || '').trim();
  const key = String(dest.key || '').trim();
  if (!key) return base;
  return base.replace(/\/+$/, '') + '/' + key.replace(/^\/+/, '');
}

function redact(url) {
  if (!url) return '';
  // nunca loga a chave de transmissão inteira
  return String(url).replace(/([^/]{1,4})[^/]*$/, '$1••••');
}

function redactError(text, url) {
  let out = String(text || '');
  if (url) {
    out = out.replaceAll(url, '[url]');
    const m = String(url).match(/\/([^/?#]+)(?:[?#].*)?$/);
    if (m && m[1] && m[1].length >= 3) out = out.replaceAll(m[1], '[key]');
  }
  return out.trim().split(/\r?\n/).pop().slice(-200);
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

class Output extends EventEmitter {
  constructor({ id, name, kind, url, file, ffmpegPath, encoding = null, transcode = false }) {
    super();
    Object.assign(this, { id, name, kind, url, file, ffmpegPath, encoding, transcode: !!transcode });
    this.state = 'idle';
    this.error = null;
    this.restarts = 0;
    this.bytes = 0;
    this.kbps = 0; // taxa medida na saída (para o chip de saúde)
    this.drops = 0; // vezes que o destino não acompanhou e precisou reiniciar
    this.liveSince = 0;
    this._sampleAt = 0;
    this._sampleBytes = 0;
    this.stopped = false;
    this.proc = null;
    this._killing = false;
    this._restartTimer = null;
    this.startedAt = 0;
    this.files = file ? [file] : []; // gravação: todos os arquivos gerados (um por reinício)
  }

  args() {
    // O encoder principal já entrega FLV (H.264/AAC). Não passamos por MPEG-TS
    // intermediário: isso evita uma demuxagem/remuxagem extra que deslocava o clock do áudio.
    const base = ['-hide_banner', '-loglevel', 'error', '-f', 'flv', '-i', 'pipe:0'];
    if (this.kind === 'record') {
      // Gravação sempre em H.264/AAC: Windows Media Player (e vários players de TV) não abrem Opus em MP4.
      // O vídeo continua em cópia; só o áudio é garantido em AAC.
      return [
        ...base,
        '-map', '0:v:0?', '-map', '0:a:0?',
        '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
        '-movflags', '+frag_keyframe+empty_moov+default_base_moof',
        '-f', 'mp4', '-y', this.file,
      ];
    }
    // Quando o destino tem parâmetros individuais diferentes do encoder principal
    // (ex.: servidor próprio em 1500 kbps CBR e YouTube em 6000 kbps), este processo
    // recodifica só este destino via libx264 sem afetar nem derrubar os demais.
    if (this.transcode && this.encoding) {
      const e = this.encoding;
      const vf = [
        `scale=${e.width}:${e.height}:force_original_aspect_ratio=decrease`,
        `pad=${e.width}:${e.height}:(ow-iw)/2:(oh-ih)/2`,
        `fps=${e.fps}`,
        'format=yuv420p',
      ].join(',');
      const encArgs = [
        '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', vf,
        ...videoEncoderArgs(e.encoder || 'libx264', e.videoKbps, e.fps, e.keyframeSec || 2, { strictGop: true, rateControl: e.rateControl || 'cbr' }),
        '-c:a', 'aac', '-b:a', `${e.audioKbps}k`, '-ar', '48000', '-ac', '2',
        '-max_muxing_queue_size', '8192',
        '-muxdelay', '0',
      ];
      if (/^srt:\/\//i.test(this.url || '')) {
        return [...base, ...encArgs, '-f', 'mpegts', this.url];
      }
      return [...base, ...encArgs, '-flvflags', 'no_duration_filesize', '-f', 'flv', this.url];
    }
    if (/^srt:\/\//i.test(this.url || '')) {
      return [...base, '-map', '0', '-c', 'copy', '-f', 'mpegts', this.url];
    }
    return [...base, '-map', '0', '-c', 'copy', '-flvflags', 'no_duration_filesize', '-f', 'flv', this.url];
  }

  start() {
    if (this.stopped) return;
    if (this._restartTimer) { clearTimeout(this._restartTimer); this._restartTimer = null; }
    this._killing = false;
    // gravação que reiniciou: o ffmpeg abre o arquivo com -y e apagaria o que já foi gravado; continua em outro
    if (this.kind === 'record' && this.restarts > 0) {
      this.file = this.files[0].replace(/\.mp4$/i, `_parte${this.restarts + 1}.mp4`);
      this.files.push(this.file);
    }
    this.state = this.restarts ? 'reconnecting' : 'connecting';
    this.error = null;
    this.startedAt = Date.now();
    const proc = trackChild(spawn(this.ffmpegPath, this.args(), { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }));
    this.proc = proc;
    let stderr = '';
    let diskFull = false;
    proc.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-2000);
      const line = String(d);
      if (/No space left on device|ENOSPC/i.test(line)) {
        diskFull = true;
        this.error = 'Sem espaço em disco para continuar gravando.';
        this.stopped = true;
        if (!this._killing) { this._killing = true; try { proc.kill('SIGKILL'); } catch { } }
        return;
      }
      // O RTMP pode derrubar a conexão sem o processo fechar na hora. Qualquer erro
      // fatal de rede/gravação no stderr derruba a saída logo, para o app não ficar "AO VIVO".
      if (!this.stopped && !this._killing && /(av_interleaved_write_frame|Connection to|Connection reset|Broken pipe|RTMP send|WriteN|Input\/output error|Server returned|Failed to open|Unknown error)/i.test(line)) {
        this.error = redactError(line, this.url);
        this.drops++;
        this._killing = true;
        try { proc.kill('SIGKILL'); } catch { }
      }
    });
    proc.stdin.on('error', () => { });
    proc.on('error', (e) => {
      this.error = redactError(e.message || e, this.url);
    });
    proc.on('close', (code) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this._killing = false;
      if (diskFull) {
        this.state = 'failed';
        this.emit('change');
        if (this.kind === 'record') this.emit('recorded', this.files.slice());
        return;
      }
      if (this.stopped) {
        this.state = 'stopped';
        this.emit('change');
        if (this.kind === 'record') this.emit('recorded', this.files.slice());
        return;
      }
      const lastLine = stderr.trim().split(/\r?\n/).pop() || `código ${code}`;
      this.error = redactError(lastLine, this.url);
      if (this.restarts >= MAX_RESTARTS) {
        this.state = 'failed';
        this.emit('change');
        if (this.kind === 'record') this.emit('recorded', this.files.slice());
        return;
      }
      this.restarts++;
      this.state = 'error';
      this.emit('change');
      // Backoff exponencial com jitter (2 s → 30 s) para não sobrecarregar o servidor RTMP
      const delay = Math.min(30000, Math.round(RESTART_DELAY_MS * Math.pow(1.4, Math.min(8, this.restarts - 1)) * (0.85 + Math.random() * 0.3)));
      this._restartTimer = setTimeout(() => { this._restartTimer = null; this.start(); }, delay);
      this._restartTimer.unref?.();
    });
    this.emit('change');
  }

  write(chunk) {
    const p = this.proc;
    if (!p || !p.stdin.writable || this._killing) return;
    if (p.stdin.writableLength > MAX_OUTPUT_BUFFER) {
      this.error = 'Destino não está acompanhando (rede lenta). Reiniciando…';
      this.drops++;
      this._killing = true;
      try { p.kill('SIGKILL'); } catch { }
      return;
    }
    p.stdin.write(chunk);
    this.bytes += chunk.length;
    // amostra a taxa a cada ~2 s para o chip mostrar os Mbps reais de cada destino
    const now = Date.now();
    if (!this._sampleAt) {
      this._sampleAt = now;
      this._sampleBytes = this.bytes;
    } else if (now - this._sampleAt >= 2000) {
      const delta = this.bytes - this._sampleBytes;
      this.kbps = Math.round((delta * 8) / 1000 / ((now - this._sampleAt) / 1000));
      this._sampleAt = now;
      this._sampleBytes = this.bytes;
    }
    if ((this.state === 'connecting' || this.state === 'reconnecting') && Date.now() - this.startedAt > 2500) {
      this.state = 'live';
      this.liveSince = Date.now();
      this.emit('change');
    }
  }

  end() {
    this.stopped = true;
    if (this._restartTimer) { clearTimeout(this._restartTimer); this._restartTimer = null; }
    const p = this.proc;
    if (!p) {
      this.state = 'stopped';
      return;
    }
    try {
      p.stdin.end();
    } catch { }
    // garante término mesmo se o servidor RTMP travar
    setTimeout(() => p.exitCode === null && p.signalCode === null && p.kill('SIGKILL'), 8000).unref();
  }

  status() {
    return {
      id: this.id,
      name: this.name,
      kind: this.kind,
      state: this.state,
      error: this.error,
      restarts: this.restarts,
      bytes: this.bytes,
      file: this.file ? path.basename(this.file) : undefined,
      // métricas do chip de saúde por destino: kbps, quedas e tempo no ar
      kbps: this.kbps || 0,
      drops: this.drops || 0,
      uptime: this.state === 'live' ? Math.max(0, Math.round((Date.now() - (this.liveSince || Date.now())) / 1000)) : 0,
      target: this.url ? redact(this.url) : undefined,
      encoding: this.encoding
        ? {
          width: this.encoding.width,
          height: this.encoding.height,
          fps: this.encoding.fps,
          videoKbps: this.encoding.videoKbps,
          audioKbps: this.encoding.audioKbps,
          rateControl: this.encoding.rateControl,
          keyframeSec: this.encoding.keyframeSec,
          encoder: this.encoding.encoder || undefined,
          transcoded: !!this.transcode,
        }
        : undefined,
    };
  }
}

export function normalizeKeyframeSec(value) {
  const n = Number(value);
  return [1, 2, 3, 4].includes(n) ? n : 2;
}

export function normalizeVideoKbps(value, fallback = 4500) {
  const n = typeof value === 'number' ? Math.round(value) : parseInt(value, 10);
  return Number.isFinite(n) && n >= 300 && n <= 60000 ? n : fallback;
}

export function normalizeAudioKbps(value, fallback = 128, { allowLow = false } = {}) {
  const min = allowLow ? 32 : 128;
  const n = typeof value === 'number' ? Math.round(value) : parseInt(value, 10);
  if (Number.isFinite(n) && n >= min && n <= 320) return n;
  return Math.max(min, Number(fallback) || 128);
}

// Resolve o perfil efetivo de codificação de um destino sobre o perfil base do estúdio.
export function resolveDestEncoding(dest, basePreset, baseRateControl = 'cbr', baseKeyframeSec = 2, vertical = false, baseEncoder = 'libx264') {
  const enc = dest?.encoding;
  if (!enc || !enc.custom) {
    return {
      width: basePreset.width,
      height: basePreset.height,
      fps: basePreset.fps,
      videoKbps: basePreset.videoKbps,
      audioKbps: basePreset.audioKbps,
      rateControl: normalizeRateControl(baseRateControl),
      keyframeSec: normalizeKeyframeSec(baseKeyframeSec),
      encoder: baseEncoder || 'libx264',
    };
  }
  const customPreset = enc.preset && PRESETS[enc.preset] && !!PRESETS[enc.preset].vertical === !!vertical ? PRESETS[enc.preset] : null;
  const p = customPreset || basePreset;
  const vk = enc.videoKbps >= 300 && enc.videoKbps <= 60000 ? Math.round(enc.videoKbps) : basePreset.videoKbps;
  const ak = enc.audioKbps >= 32 && enc.audioKbps <= 320 ? Math.round(enc.audioKbps) : basePreset.audioKbps;
  const rc = enc.rateControl === 'cbr' || enc.rateControl === 'vbr' ? enc.rateControl : normalizeRateControl(baseRateControl);
  const kf = [1, 2, 3, 4].includes(Number(enc.keyframeSec)) ? Number(enc.keyframeSec) : normalizeKeyframeSec(baseKeyframeSec);
  const outEnc = enc.encoder ? String(enc.encoder) : (baseEncoder || 'libx264');
  return { width: p.width, height: p.height, fps: p.fps, videoKbps: vk, audioKbps: ak, rateControl: rc, keyframeSec: kf, encoder: outEnc };
}

function encodingSig(e) {
  if (!e) return '';
  return `${e.width}x${e.height}@${e.fps}|v${e.videoKbps}|a${e.audioKbps}|${e.rateControl}|g${e.keyframeSec}|e${e.encoder || 'libx264'}`;
}

export class Broadcast extends EventEmitter {
  constructor({ ffmpegPath, recordingsDir, studio, destinations, record, localUrl = null, presetId, encoder, inputMime, vertical, vi, soc = null, videoKbps, audioKbps, allowLowAudio = false, rateControl = 'cbr', audioBus = 'program', keyframeSec = 2 }) {
    super();
    this.ffmpegPath = ffmpegPath;
    this.audioBus = normalizeAudioBus(audioBus);
    this.audioBusLabel = audioBusLabel(this.audioBus);
    this.recordingsDir = recordingsDir;
    this.studio = studio;
    this.vertical = !!vertical;
    const okPreset = PRESETS[presetId] && !!PRESETS[presetId].vertical === this.vertical;
    this.presetId = okPreset ? presetId : this.vertical ? 'v720p30' : '720p30';
    const basePreset = PRESETS[this.presetId];
    const customKbps = normalizeVideoKbps(videoKbps, basePreset.videoKbps);
    const customAudioKbps = normalizeAudioKbps(audioKbps, basePreset.audioKbps || 128, { allowLow: allowLowAudio });
    this.rateControl = normalizeRateControl(rateControl);
    this.keyframeSec = normalizeKeyframeSec(keyframeSec);
    // Perfil escolhido pelo estúdio (base para destinos sem ajuste individual)
    this.userPreset = { ...basePreset, videoKbps: customKbps, audioKbps: customAudioKbps };
    this.preset = { ...this.userPreset };
    this.encoder = encoder || 'libx264';
    this.soc = soc;
    this.inputMime = inputMime || 'video/webm';
    this.outputs = [];
    this.startedAt = Date.now();
    this.stats = {};
    this.inBytes = 0;
    this.ended = false;

    const validDests = (destinations || []).filter((d) => {
      const url = buildRtmpUrl(d);
      return /^rtmps?:\/\//i.test(url) || /^srt:\/\//i.test(url);
    });
    // Se algum destino tem codificação individual mais alta que o perfil global
    // (ex.: global 1500 kbps e YouTube 6000 kbps), o encoder principal sobe para o
    // maior valor: assim o YouTube sai em -c copy nativo (sem upscaling/reencode)
    // e o servidor mais leve recebe transcode dedicado para baixo.
    const resolvedDests = validDests.map((d) => ({
      dest: d,
      url: buildRtmpUrl(d),
      enc: resolveDestEncoding(d, this.userPreset, this.rateControl, this.keyframeSec, this.vertical, this.encoder),
    }));
    if (resolvedDests.length) {
      let masterW = this.preset.width;
      let masterH = this.preset.height;
      let masterFps = this.preset.fps;
      let masterV = this.preset.videoKbps;
      let masterA = this.preset.audioKbps;
      for (const item of resolvedDests) {
        if (item.enc.width * item.enc.height > masterW * masterH) {
          masterW = item.enc.width;
          masterH = item.enc.height;
        }
        if (item.enc.fps > masterFps) masterFps = item.enc.fps;
        if (item.enc.videoKbps > masterV) masterV = item.enc.videoKbps;
        if (item.enc.audioKbps > masterA) masterA = item.enc.audioKbps;
      }
      this.preset = { ...this.preset, width: masterW, height: masterH, fps: masterFps, videoKbps: masterV, audioKbps: masterA };
      // Se só há destinos customizados com o mesmo rateControl/keyframe, usa no mestre para evitar transcode extra
      const customOnly = resolvedDests.every((item) => item.dest?.encoding?.custom);
      if (customOnly && !record && !localUrl) {
        const rcs = new Set(resolvedDests.map((item) => item.enc.rateControl));
        if (rcs.size === 1) this.rateControl = resolvedDests[0].enc.rateControl;
        const kfs = new Set(resolvedDests.map((item) => item.enc.keyframeSec));
        if (kfs.size === 1) this.keyframeSec = resolvedDests[0].enc.keyframeSec;
      }
    }
    const masterEnc = {
      width: this.preset.width,
      height: this.preset.height,
      fps: this.preset.fps,
      videoKbps: this.preset.videoKbps,
      audioKbps: this.preset.audioKbps,
      rateControl: this.rateControl,
      keyframeSec: this.keyframeSec,
      encoder: this.encoder,
    };
    this.masterSig = encodingSig(masterEnc);

    for (const item of resolvedDests) {
      const needsTranscode = encodingSig(item.enc) !== this.masterSig;
      this.outputs.push(new Output({ id: item.dest.id, name: item.dest.name, kind: 'rtmp', url: item.url, ffmpegPath, encoding: item.enc, transcode: needsTranscode }));
    }
    if (localUrl) {
      this.outputs.push(new Output({ id: 'local-pgm', name: 'Saída local (RTMP/SRT/WebRTC)', kind: 'local', url: localUrl, ffmpegPath }));
    }
    if (record) {
      const recDir = typeof recordingsDir === 'function' ? recordingsDir() : recordingsDir;
      fs.mkdirSync(recDir, { recursive: true });
      const safe = String(studio.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'estudio';
      const audioSuffix = this.audioBus !== 'program' ? `_audio-${this.audioBus}` : '';
      const file = path.join(recDir, `${safe}_${timestamp()}${this.vertical ? '_vertical' : ''}${audioSuffix}.mp4`);
      this.outputs.push(new Output({ id: 'rec', name: `${this.vertical ? 'Gravação local (vertical)' : 'Gravação local'}${this.audioBus !== 'program' ? ` · ${this.audioBusLabel}` : ''}`, kind: 'record', file, ffmpegPath }));
      this.outputs.at(-1).on('recorded', (files) => files.forEach((f) => finalizeRecording(ffmpegPath, f)));
    }
    if (!this.outputs.length) throw new Error('Nenhum destino válido nem gravação selecionados.');
  }

  addLocalOutput(localUrl) {
    if (this.ended || !localUrl) return null;
    const existing = this.outputs.find((o) => o.kind === 'local' && !o.stopped);
    if (existing) return existing;
    const out = new Output({
      id: 'local-pgm',
      name: 'Saída local (RTMP/SRT/WebRTC)',
      kind: 'local',
      url: localUrl,
      ffmpegPath: this.ffmpegPath,
    });
    out.on('change', () => this.emit('status'));
    out.start();
    this.outputs.push(out);
    console.log(`[broadcast] ${this.studio.name}: saída local RTMP/SRT/WebRTC iniciada -> ${localUrl}`);
    this.emit('status');
    return out;
  }

  stopLocalOutput() {
    const locals = this.outputs.filter((o) => o.kind === 'local' && !o.stopped);
    for (const l of locals) l.end();
    this.outputs = this.outputs.filter((o) => o.kind !== 'local' || !o.stopped);
    this.emit('status');
    if (!this.outputs.some((o) => !o.stopped)) {
      this.stop();
    }
  }

  addRecordOutput() {
    if (this.ended) return null;
    const existing = this.outputs.find((o) => o.kind === 'record' && !o.stopped);
    if (existing) return existing;
    const recDir = typeof this.recordingsDir === 'function' ? this.recordingsDir() : this.recordingsDir;
    fs.mkdirSync(recDir, { recursive: true });
    const safe = String(this.studio.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'estudio';
    const audioSuffix = this.audioBus !== 'program' ? `_audio-${this.audioBus}` : '';
    const file = path.join(recDir, `${safe}_${timestamp()}${this.vertical ? '_vertical' : ''}${audioSuffix}.mp4`);
    const out = new Output({
      id: 'rec',
      name: `${this.vertical ? 'Gravação local (vertical)' : 'Gravação local'}${this.audioBus !== 'program' ? ` · ${this.audioBusLabel}` : ''}`,
      kind: 'record',
      file,
      ffmpegPath: this.ffmpegPath,
    });
    out.on('change', () => this.emit('status'));
    out.on('recorded', (files) => files.forEach((f) => finalizeRecording(this.ffmpegPath, f)));
    out.start();
    this.outputs.push(out);
    console.log(`[broadcast] ${this.studio.name}: gravação iniciada dinamicamente -> ${file}`);
    this.emit('status');
    return out;
  }

  stopRecordOutput() {
    const recs = this.outputs.filter((o) => o.kind === 'record' && !o.stopped);
    for (const r of recs) r.end();
    this.outputs = this.outputs.filter((o) => o.kind !== 'record' || !o.stopped);
    this.emit('status');
    if (!this.outputs.some((o) => !o.stopped)) {
      this.stop();
    }
  }

  addDestinations(destinations) {
    if (this.ended) return;
    const added = [];
    for (const d of destinations) {
      const url = buildRtmpUrl(d);
      if (!/^rtmps?:\/\//i.test(url) && !/^srt:\/\//i.test(url)) continue;
      if (this.outputs.some((o) => o.id === d.id && !o.stopped)) continue;
      const enc = resolveDestEncoding(d, this.userPreset || this.preset, this.rateControl, this.keyframeSec, this.vertical, this.encoder);
      const needsTranscode = encodingSig(enc) !== this.masterSig;
      const out = new Output({ id: d.id, name: d.name, kind: 'rtmp', url, ffmpegPath: this.ffmpegPath, encoding: enc, transcode: needsTranscode });
      out.on('change', () => this.emit('status'));
      out.start();
      this.outputs.push(out);
      added.push(out);
    }
    if (added.length) {
      console.log(`[broadcast] ${this.studio.name}: ${added.length} destino(s) iniciado(s) dinamicamente`);
      this.emit('status');
    }
  }

  stopDestinations() {
    const rtmps = this.outputs.filter((o) => o.kind === 'rtmp' && !o.stopped);
    for (const r of rtmps) r.end();
    this.outputs = this.outputs.filter((o) => o.kind !== 'rtmp' || !o.stopped);
    this.emit('status');
    if (!this.outputs.some((o) => !o.stopped)) {
      this.stop();
    }
  }

  // Reconecta UM destino (chip de saúde → "Reconectar"): derruba o processo dele e sobe de novo,
  // sem mexer nos outros — o encoder principal continua entregando para todos.
  reconnectDestination(id) {
    const out = this.outputs.find((o) => o.id === id && o.kind === 'rtmp');
    if (!out) return false;
    if (out._restartTimer) { clearTimeout(out._restartTimer); out._restartTimer = null; }
    out.restarts = 0;
    out.stopped = false;
    out._killing = false;
    try {
      out.proc?.kill('SIGKILL');
    } catch { }
    out.proc = null;
    out.start();
    this.emit('status');
    return true;
  }

  // Para UM destino sem encerrar a transmissão inteira.
  stopDestination(id) {
    const out = this.outputs.find((o) => o.id === id && o.kind === 'rtmp' && !o.stopped);
    if (!out) return false;
    out.end();
    this.outputs = this.outputs.filter((o) => o !== out);
    this.emit('status');
    if (!this.outputs.some((o) => !o.stopped)) this.stop();
    return true;
  }

  start() {
    const { width, height, fps, videoKbps, audioKbps } = this.preset;
    const finalAudioKbps = Math.max(32, Math.min(320, Number(audioKbps) || 128));
    const vaapi = this.encoder === 'h264_vaapi';
    // rkmpp precisa de nv12 (e usa RGA quando a placa tem /dev/rga); vaapi sobe para a GPU
    const rkmpp = /_rkmpp$/.test(this.encoder);
    const formato =
      this.encoder === 'h264_rkmpp' ? scaleFilterFor(this.encoder, this.soc, { w: width, h: height }) : vaapi ? 'format=nv12,hwupload' : 'format=yuv420p';
    const vf = [
      `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
      `fps=${fps}`,
      formato,
    ].join(',');
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:2',
      ...(vaapi ? ['-vaapi_device', '/dev/dri/renderD128'] : []),
      '-fflags', '+genpts+discardcorrupt', '-thread_queue_size', '1024',
      '-i', 'pipe:0',
      '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', vf,
      ...videoEncoderArgs(this.encoder, videoKbps, fps, this.keyframeSec, { strictGop: true, rateControl: this.rateControl }),
      '-c:a', 'aac', '-b:a', `${finalAudioKbps}k`, '-ar', '48000', '-ac', '2',
      // O WebM do MediaRecorder chega com timestamps de blocos e pode ter pequenas
      // descontinuidades (backpressure/rede). Sem async o resampler concatena os
      // blocos e o AAC estala; async=1 preenche/corta amostras para manter o relógio.
      // 48 kHz explícito + alimiter em -1 dBFS deixa headroom para o AAC e evita
      // que o pico inter-sample vire clipping no decoder do player.
      '-af', 'aresample=48000:async=1:first_pts=0:min_hard_comp=0.100,alimiter=limit=0.89:level=false:attack=1:release=50',
      '-max_muxing_queue_size', '8192',
      '-muxdelay', '0', '-flvflags', 'no_duration_filesize', '-f', 'flv', 'pipe:1',
    ];
    console.log(`[broadcast] ${this.studio.name}: ${this.presetId} via ${this.encoder} -> ${this.outputs.map((o) => o.kind === 'record' ? 'gravação' : redact(o.url)).join(', ')}`);

    const enc = trackChild(spawn(this.ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }));
    this.enc = enc;
    enc.stdin.on('error', () => { });
    let errTail = '';
    let progressBuf = '';
    enc.stderr.on('data', (d) => {
      progressBuf += d.toString();
      if (progressBuf.length > 65536) progressBuf = progressBuf.slice(-16384);
      const lines = progressBuf.split(/\r?\n/);
      progressBuf = lines.pop();
      for (const line of lines) {
        const m = line.match(/^(\w+)=(.*)$/);
        if (m) {
          this.stats[m[1]] = m[2].trim();
          if (m[1] === 'progress') this.emit('status');
        } else if (line.trim()) {
          errTail = (errTail + '\n' + line).slice(-1500);
        }
      }
    });
    enc.stdout.on('data', (chunk) => {
      for (const o of this.outputs) {
        if (!o.stopped) o.write(chunk);
      }
    });
    enc.stdout.on('end', () => {
      for (const o of this.outputs) o.end();
    });
    enc.on('error', (e) => { if (!this.ended) { this.ended = true; this.fail(`Falha ao iniciar FFmpeg: ${e.message}`); this.emit('ended'); } });
    enc.on('close', (code) => {
      if (!this.ended && code !== 0) this.fail(`Encoder encerrou (código ${code}). ${errTail.trim().split('\n').pop() || ''}`);
      this.ended = true;
      this.emit('ended');
    });

    for (const o of this.outputs) {
      o.on('change', () => this.emit('status'));
      o.start();
    }
  }

  write(chunk) {
    if (this.ended || !this.enc?.stdin.writable) return false;
    // O socket já foi pausado no primeiro false; não aceita mais até o drain.
    if (this._drainPending) return false;
    this.inBytes += chunk.length;
    const ok = this.enc.stdin.write(chunk);
    if (!ok && !this._drainPending) {
      this._drainPending = true;
      this.enc.stdin.once('drain', () => {
        this._drainPending = false;
        this.emit('drain');
      });
    }
    return ok;
  }

  get backlog() {
    return this.enc?.stdin.writableLength ?? 0;
  }

  stop() {
    if (this.ended) return;
    try {
      this.enc?.stdin.end();
    } catch { }
    const enc = this.enc;
    setTimeout(() => enc && enc.exitCode === null && enc.signalCode === null && enc.kill('SIGKILL'), 10000).unref();
  }

  fail(message) {
    this.error = message;
    console.error('[broadcast]', message);
    this.emit('error-message', message);
    for (const o of this.outputs) o.end();
  }

  status() {
    const s = this.stats;
    const activeOutputs = this.outputs.filter((o) => !o.stopped);
    // "ao vivo" = saída realmente conectada/enviando. Um processo de saída que existe
    // mas está em error/reconnecting não é live: era isso que mantinha o app "AO VIVO"
    // depois de o YouTube derrubar a transmissão.
    const live = (kind) => activeOutputs.some((o) => o.kind === kind && o.state === 'live');
    const isRecording = live('record');
    const isStreaming = live('rtmp');
    const isLocalOutput = live('local');
    return {
      type: 'status',
      vertical: this.vertical,
      audioBus: this.audioBus,
      audioBusLabel: this.audioBusLabel,
      uptime: Date.now() - this.startedAt,
      preset: this.presetId,
      encoder: this.encoder,
      keyframeSec: this.keyframeSec,
      rateControl: this.rateControl,
      videoKbps: this.preset.videoKbps,
      audioKbps: this.preset.audioKbps,
      fps: Number(s.fps) || 0,
      bitrate: s.bitrate && s.bitrate !== 'N/A' ? s.bitrate : null,
      speed: s.speed && s.speed !== 'N/A' ? s.speed : null,
      dropFrames: Number(s.drop_frames) || 0,
      backlog: this.backlog,
      isRecording,
      isStreaming,
      isLocalOutput,
      outputs: this.outputs.map((o) => o.status()),
    };
  }
}

export class BroadcastManager extends EventEmitter {
  constructor({ ffmpegInfo, recordingsDir, store, ingest = null }) {
    super();
    this.ffmpegInfo = ffmpegInfo;
    this.recordingsDir = recordingsDir;
    this.store = store;
    this.ingest = ingest;
    this.active = new Map(); // studioId -> Broadcast
  }

  localOutputUrl(vertical = false) {
    const port = this.ingest?.info?.().ports?.rtmp || 1935;
    return `rtmp://127.0.0.1:${port}/${vertical ? 'out-vpgm' : 'out-pgm'}`;
  }

  syncLocalOutIngest() {
    if (!this.ingest?.setLocalOut) return;
    const anyLocal = [...this.active.values()].some((b) => !b.ended && b.outputs.some((o) => o.kind === 'local' && !o.stopped));
    if (!anyLocal) this.ingest.setLocalOut(false).catch(() => { });
  }

  // Cada conexão em /ingest é uma transmissão. 1ª mensagem (texto) = config; depois, binário = webm.
  handleIngest(ws) {
    let bc = null;
    let starting = false;
    let statusTimer = null;
    let wsPaused = false;
    const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
    const resumeIngest = () => {
      if (!wsPaused) return;
      wsPaused = false;
      try {
        ws._socket?.resume();
      } catch { }
    };

    ws.on('message', async (data, isBinary) => {
      if (isBinary) {
        if (!bc) return;
        const ok = bc.write(data);
        if (!ok && !wsPaused) {
          // FFmpeg não acompanhou: para de ler o WebSocket até o stdin drenar.
          // Sem isso, o Node acumulava todo o vídeo em memória e podia travar/OOM.
          wsPaused = true;
          try {
            ws._socket?.pause();
          } catch { }
          bc.once('drain', resumeIngest);
        }
        return;
      }
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg.type === 'start') {
        if (starting) return;
        if (bc) {
          if (msg.record) bc.addRecordOutput();
          if (msg.localOut) {
            try {
              await this.ingest?.setLocalOut(true);
              bc.addLocalOutput(this.localOutputUrl(bc.vertical));
            } catch (e) {
              send({ type: 'error', message: e.message });
            }
          }
          if (msg.destinationIds?.length) {
            const destinations = msg.destinationIds.map((id) => this.store.getDestination(id)).filter(Boolean);
            bc.addDestinations(destinations);
          }
          return send(bc.status());
        }
        if (!this.ffmpegInfo.available) return send({ type: 'error', message: this.ffmpegInfo.error || 'FFmpeg indisponível' });
        const studio = this.store.getStudio(msg.studioId);
        if (!studio) return send({ type: 'error', message: 'Estúdio não encontrado' });
        const vertical = !!msg.vertical;
        const audioBus = normalizeAudioBus(msg.audioBus);
        if (audioBus !== 'program' && msg.localOut) return send({ type: 'error', message: 'A saída local (OBS/vMix) usa somente o Programa; selecione Programa para essa saída.' });
        const key = studio.id + (vertical ? ':v' : '') + ':bus:' + audioBus;
        if (this.active.has(key)) return send({ type: 'error', message: `Já existe uma saída ativa neste estúdio para ${audioBusLabel(audioBus)}${vertical ? ' (vertical)' : ''}.` });
        const destinations = (msg.destinationIds || []).map((id) => this.store.getDestination(id)).filter(Boolean);
        let localUrl = null;
        starting = true;
        try {
          if (msg.localOut) {
            try {
              await this.ingest?.setLocalOut(true);
              localUrl = this.localOutputUrl(vertical);
            } catch (e) {
              return send({ type: 'error', message: e.message });
            }
          }
          const encoderOk = msg.encoder === 'libx264' || this.ffmpegInfo.encoders.some((e) => e.id === msg.encoder);
          try {
            bc = new Broadcast({
              ffmpegPath: this.ffmpegInfo.path,
              recordingsDir: typeof this.recordingsDir === 'function' ? this.recordingsDir() : this.recordingsDir,
              studio,
              destinations,
              record: !!msg.record,
              localUrl,
              presetId: msg.preset,
              encoder: encoderOk ? msg.encoder : 'libx264',
              inputMime: msg.mime,
              vertical,
              audioBus,
              videoKbps: msg.videoKbps,
              audioKbps: msg.audioKbps,
              allowLowAudio: !!msg.allowLowAudio,
              rateControl: msg.rateControl,
              keyframeSec: msg.keyframeSec,
              soc: this.ffmpegInfo.soc || null,
            });
          } catch (e) {
            if (localUrl) this.syncLocalOutIngest();
            return send({ type: 'error', message: e.message });
          }
          this.active.set(key, bc);
          bc.on('error-message', (m) => send({ type: 'error', message: m }));
          bc.on('ended', () => {
            clearInterval(statusTimer);
            statusTimer = null;
            if (this.active.get(key) === bc) this.active.delete(key);
            this.syncLocalOutIngest();
            this.emit('ended', { studioId: studio.id, vertical, audioBus, status: bc.status() });
            send({ ...bc.status(), type: 'ended' });
            setTimeout(() => ws.readyState === 1 && ws.close(1000, 'ended'), 200);
          });
          bc.start();
          statusTimer = setInterval(() => send(bc.status()), 1000);
          this.emit('started', { studioId: studio.id, vertical, audioBus, status: bc.status() });
          send({ ...bc.status(), type: 'started' });
        } finally {
          starting = false;
        }
      } else if (msg.type === 'start-record') {
        bc?.addRecordOutput();
      } else if (msg.type === 'stop-record') {
        bc?.stopRecordOutput();
      } else if (msg.type === 'start-local') {
        if (!bc) return;
        try {
          await this.ingest?.setLocalOut(true);
          bc.addLocalOutput(this.localOutputUrl(bc.vertical));
          send(bc.status());
        } catch (e) {
          send({ type: 'error', message: e.message });
        }
      } else if (msg.type === 'stop-local') {
        bc?.stopLocalOutput();
        this.syncLocalOutIngest();
        if (bc) send(bc.status());
      } else if (msg.type === 'start-destinations') {
        const destinations = (msg.destinationIds || []).map((id) => this.store.getDestination(id)).filter(Boolean);
        bc?.addDestinations(destinations);
      } else if (msg.type === 'stop-destinations') {
        bc?.stopDestinations();
      } else if (msg.type === 'reconnect-dest') {
        // chip de saúde: reconecta UM destino sem derrubar os outros
        if (bc && msg.id) {
          bc.reconnectDestination(String(msg.id));
          send(bc.status());
        }
      } else if (msg.type === 'stop-dest') {
        // chip de saúde: para UM destino sem encerrar a transmissão
        if (bc && msg.id) {
          bc.stopDestination(String(msg.id));
          send(bc.status());
        }
      } else if (msg.type === 'stop') {
        bc?.stop();
      }
    });

    ws.on('close', () => {
      clearInterval(statusTimer);
      statusTimer = null;
      bc?.stop();
    });
    ws.on('error', () => { });
  }

  list() {
    return [...this.active.values()].map((bc) => ({ studioId: bc.studio.id, ...bc.status() }));
  }

  stopAll() {
    for (const bc of this.active.values()) bc.stop();
  }
}
