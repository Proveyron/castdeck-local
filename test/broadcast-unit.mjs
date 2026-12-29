// Regressão do bug que derrubava o "Entrar ao vivo": a Broadcast recebia videoKbps mas o
// construtor usava um parâmetro truncado (deoKbps) e estourava "videoKbps is not defined".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Broadcast, normalizeKeyframeSec } from '../server/broadcast.js';
import { videoEncoderArgs } from '../server/ffmpeg.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-bc-'));
const base = {
  ffmpegPath: 'ffmpeg',
  recordingsDir: () => dir,
  studio: { id: 's1', name: 'Teste' },
  destinations: [],
  record: true,
  presetId: '1080p30',
  encoder: 'libx264',
  inputMime: 'video/webm',
  vertical: false,
};
let falhou = false;
const ok = (nome, cond, info = '') => { if (!cond) falhou = true; console.log((cond ? 'OK   ' : 'FALHA') + ' ' + nome + (cond ? '' : ' :: ' + String(info))); };

try {
  const bc = new Broadcast({ ...base, videoKbps: 5000 });
  ok('constrói com videoKbps customizado', bc.preset.videoKbps === 5000, bc.preset.videoKbps);
  ok('preset 1080p30 aplicado', bc.preset.width === 1920 && bc.preset.height === 1080, JSON.stringify(bc.preset));
  const bc2 = new Broadcast({ ...base });
  ok('sem videoKbps usa o padrão do preset', bc2.preset.videoKbps === 6000, bc2.preset.videoKbps);
  const bc3 = new Broadcast({ ...base, videoKbps: 10 });
  ok('bitrate inválido cai no padrão', bc3.preset.videoKbps === 6000, bc3.preset.videoKbps);
  const bc4 = new Broadcast({ ...base, videoKbps: 9000, presetId: '720p60' });
  ok('preset 720p60 com bitrate customizado', bc4.preset.videoKbps === 9000, bc4.preset.videoKbps);
  // O status inicial é idle: só conta REC/LIVE quando a saída está de fato em `live`.
  ok('status inicial', bc.status().isRecording === false && bc.status().isStreaming === false, JSON.stringify(bc.status()));
  ok('keyframeSec padrão é 2', bc.keyframeSec === 2 && bc.status().keyframeSec === 2, bc.keyframeSec);
  const bcKf = new Broadcast({ ...base, keyframeSec: 4 });
  ok('keyframeSec customizado aceito (4s)', bcKf.keyframeSec === 4, bcKf.keyframeSec);
  ok('normalizeKeyframeSec cai em 2 para inválido', normalizeKeyframeSec(99) === 2 && normalizeKeyframeSec(1) === 1);

  const nvenc = videoEncoderArgs('h264_nvenc', 6000, 30, 2, { strictGop: true });
  ok('nvenc trava scenecut e força IDR em 2s', nvenc.includes('-no-scenecut') && nvenc.includes('-forced-idr') && nvenc.includes('-strict_gop') && nvenc.includes('60') && nvenc.includes('-force_key_frames'), nvenc.join(' '));
  const qsv = videoEncoderArgs('h264_qsv', 6000, 60, 2, { strictGop: true });
  ok('qsv força IDR e GOP 120 em 60fps', qsv.includes('-forced_idr') && qsv.includes('-idr_interval') && qsv.includes('120') && qsv.includes('-force_key_frames'), qsv.join(' '));
  const amf = videoEncoderArgs('h264_amf', 6000, 30, 2, { strictGop: true });
  ok('amf força IDR em 2s', amf.includes('-forced_idr') && amf.includes('60') && amf.includes('-force_key_frames'), amf.join(' '));
  const vaapi = videoEncoderArgs('h264_vaapi', 6000, 30, 2, { strictGop: true });
  ok('vaapi define idr_interval 0 e force_key_frames', vaapi.includes('-idr_interval') && vaapi.includes('-force_key_frames'), vaapi.join(' '));
  const vt = videoEncoderArgs('h264_videotoolbox', 6000, 30, 2, { strictGop: true });
  ok('videotoolbox recebe force_key_frames 2s', vt.includes('-force_key_frames') && vt.includes('expr:gte(t,n_forced*2)'), vt.join(' '));
  const x264 = videoEncoderArgs('libx264', 6000, 30, 2, { strictGop: true });
  ok('libx264 mantém keyint_min + sc_threshold 0 + force_key_frames', x264.includes('-keyint_min') && x264.includes('-sc_threshold') && x264.includes('-force_key_frames'), x264.join(' '));
  ok('libx264 CBR por padrão envia minrate e nal-hrd=cbr', x264.includes('-minrate') && x264.includes('6000k') && x264.includes('nal-hrd=cbr:force-cfr=1'), x264.join(' '));
  const x264Vbr = videoEncoderArgs('libx264', 1500, 30, 2, { strictGop: true, rateControl: 'vbr' });
  ok('libx264 VBR não envia nal-hrd=cbr e usa maxrate 1.25x', !x264Vbr.includes('-x264-params') && x264Vbr.includes('1875k'), x264Vbr.join(' '));
  const nvencVbr = videoEncoderArgs('h264_nvenc', 4000, 30, 2, { rateControl: 'vbr' });
  ok('nvenc VBR usa -rc vbr e maxrate 5000k', nvencVbr.includes('vbr') && nvencVbr.includes('5000k'), nvencVbr.join(' '));

  // WEB-TVTH: bitrate manual abaixo de 2500 kbps (ex.: 1500 / 1920 kbps), áudio independente, CBR e por destino
  const bcLow = new Broadcast({ ...base, videoKbps: 1920, audioKbps: 96, allowLowAudio: true, rateControl: 'cbr' });
  ok('aceita bitrate manual 1920 kbps', bcLow.preset.videoKbps === 1920, bcLow.preset.videoKbps);
  ok('aceita áudio manual 96 kbps com allowLowAudio', bcLow.preset.audioKbps === 96, bcLow.preset.audioKbps);
  ok('salva rateControl cbr no status', bcLow.status().rateControl === 'cbr', bcLow.status().rateControl);
  const bcFloor = new Broadcast({ ...base, videoKbps: 1500, audioKbps: 64 });
  ok('sem allowLowAudio mantém piso >= 128 kbps de áudio', bcFloor.preset.audioKbps >= 128, bcFloor.preset.audioKbps);

  const bcMulti = new Broadcast({
    ...base,
    record: false,
    videoKbps: 1500,
    audioKbps: 128,
    rateControl: 'cbr',
    presetId: '480p30',
    destinations: [
      { id: 'own', name: 'WEB-TVTH', url: 'rtmp://127.0.0.1:1935/live/own', encoding: { custom: true, videoKbps: 1500, audioKbps: 128, rateControl: 'cbr', preset: '480p30', keyframeSec: 2 } },
      { id: 'yt', name: 'YouTube', url: 'rtmp://127.0.0.1:1935/live/yt', encoding: { custom: true, videoKbps: 6000, audioKbps: 192, rateControl: 'cbr', preset: '1080p30', keyframeSec: 2 } },
    ],
  });
  ok('mestre sobe automaticamente para 6000k / 192k / 1080p30', bcMulti.preset.videoKbps === 6000 && bcMulti.preset.audioKbps === 192 && bcMulti.preset.width === 1920, JSON.stringify(bcMulti.preset));
  const outOwn = bcMulti.outputs.find((o) => o.id === 'own');
  const outYt = bcMulti.outputs.find((o) => o.id === 'yt');
  ok('YouTube usa -c copy sem transcode extra', outYt && outYt.transcode === false && outYt.args().includes('copy'), outYt?.args()?.join(' '));
  ok('WEB-TVTH faz transcode dedicado para 1500k CBR / 128k', outOwn && outOwn.transcode === true && outOwn.args().includes('1500k') && outOwn.args().includes('128k') && outOwn.args().includes('nal-hrd=cbr:force-cfr=1'), outOwn?.args()?.join(' '));
  ok('status expõe encoding por destino', outOwn.status().encoding?.videoKbps === 1500 && outOwn.status().encoding?.transcoded === true && outYt.status().encoding?.transcoded === false);

  const { Store } = await import('../server/store.js');
  const st = new Store(dir);
  await st.load();
  const saved = st.upsertDestination({ name: 'WEB-TVTH', platform: 'custom', url: 'rtmp://x/live', key: 'k', encoding: { custom: true, videoKbps: 1500, audioKbps: 96, rateControl: 'cbr', preset: '480p30', keyframeSec: 2 } });
  ok('store persiste encoding individual', saved.encoding?.custom === true && saved.encoding?.videoKbps === 1500 && saved.encoding?.audioKbps === 96 && saved.encoding?.rateControl === 'cbr', JSON.stringify(saved.encoding));
  const kept = st.upsertDestination({ id: saved.id, name: 'WEB-TVTH 2', url: 'rtmp://x/live' });
  ok('editar destino sem encoding preserva ajustes', kept.encoding?.custom === true && kept.encoding?.videoKbps === 1500, JSON.stringify(kept.encoding));

  const bcCodec = new Broadcast({
    ...base,
    record: false,
    encoder: 'libx264',
    destinations: [
      { id: 'c1', name: 'NVENC', url: 'rtmp://127.0.0.1:1935/live/c1', encoding: { custom: true, videoKbps: 3000, audioKbps: 128, rateControl: 'cbr', encoder: 'h264_nvenc' } },
    ],
  });
  const outC1 = bcCodec.outputs.find((o) => o.id === 'c1');
  ok('destino com encoder/codec próprio gera transcode com h264_nvenc', outC1?.transcode === true && outC1.args().includes('h264_nvenc') && outC1.status().encoding?.encoder === 'h264_nvenc', outC1?.args()?.join(' '));
} catch (e) {
  falhou = true;
  console.log('ERRO:', e.message);
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(falhou ? '\nBROADCAST_UNIT_FAIL' : '\nBROADCAST_UNIT_OK');
process.exit(falhou ? 1 : 0);
