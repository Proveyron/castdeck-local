// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Destinos RTMP (YouTube, Facebook, Twitch, Instagram, TikTok, RTMP próprio): janela de criar/editar,
// remover e ligar/desligar. Usado pelo painel inicial e de dentro do estúdio (sem sair da sala).
import { $, esc, toast, modal, confirmDialog, api, PLATFORMS, destFormat } from './ui.js';
import { KEY_HELP, guidePdf } from './dest-help.js';
import { connectProvider } from './connections.js';

const T = (s) => window.CDi18n?.t(s) ?? s;

// Plataformas em que a conta conectada cria a live e renova a chave sozinha.
export const CONNECTABLE = new Set(['youtube', 'twitch', 'kick', 'facebook']);

// Estado do destino, como o usuário vê: conectado / chave salva / falta chave / chave desta live.
export function destState(d) {
  if (!d) return { key: 'missing', label: '', cls: 'warn' };
  if (d.connectionId && CONNECTABLE.has(d.platform)) {
    return { key: 'connected', label: T('Conectado'), cls: 'ok' };
  }
  if (!d.hasKey && !d.key) return { key: 'missing', label: T('Falta a chave'), cls: 'warn' };
  if (d.ephemeral) {
    const old = Number(d.keyUpdatedAt) > 0 && Date.now() - Number(d.keyUpdatedAt) > 12 * 3600 * 1000;
    return old
      ? { key: 'expired', label: T('Chave desta live'), cls: 'warn' }
      : { key: 'ephemeral', label: T('Chave desta live'), cls: 'ok' };
  }
  return { key: 'key', label: T('Chave salva'), cls: 'ok' };
}

// Resumo compacto da codificação individual do destino (ex.: "1500k · 128k · CBR").
export function destEncodingBadge(d) {
  const e = d?.encoding;
  if (!e || !e.custom) return '';
  const parts = [];
  if (e.preset) parts.push(e.preset.replace(/^v/, ''));
  if (e.videoKbps > 0) parts.push(`${e.videoKbps}k`);
  if (e.audioKbps > 0) parts.push(`A:${e.audioKbps}k`);
  if (e.rateControl === 'cbr' || e.rateControl === 'vbr') parts.push(e.rateControl.toUpperCase());
  if (e.keyframeSec > 0) parts.push(`GOP ${e.keyframeSec}s`);
  if (e.encoder) parts.push(e.encoder === 'libx264' ? 'x264' : e.encoder.replace(/^h264_/, '').toUpperCase());
  return parts.join(' · ') || T('Personalizado');
}

// Card de destino (dashboard e estúdio usam o mesmo desenho).
export function destCardHtml(d) {
  const st = destState(d);
  const p = PLATFORMS[d.platform] || { short: '⚡', label: d.platform };
  const chat = d.connectionId ? T('chat ligado') : d.platform === 'tiktok' || d.platform === 'instagram' || d.platform === 'kick' ? T('chat via SSN') : '';
  const platTxt = d.name && d.name.toLowerCase() === String(p.label).toLowerCase() ? '' : ` · ${esc(p.label)}`;
  const encBadge = destEncodingBadge(d);
  return `<div class="dest-card" data-dest-card="${esc(d.id)}">
    <div class="dest-card-top">
      <span class="plat ${esc(d.platform)}">${esc(p.short)}</span>
      <div class="meta">
        <strong>${esc(d.name)}${encBadge ? ` <span class="d-enc-badge" title="${esc(T('Codificação individual'))}">${esc(encBadge)}</span>` : ''}</strong>
        <span>${d.format === 'v' ? '9:16' : '16:9'}${platTxt}${chat ? ` · ${esc(chat)}` : ''}</span>
      </div>
      <span class="dest-chip ${st.cls}">${st.cls === 'ok' ? '●' : '!'} ${esc(st.label)}</span>
    </div>
    <div class="dest-card-acts">
      <button class="btn sm ghost" data-dest-edit title="${T('Nome, servidor, chave e conta')}">${T('Editar')}</button>
      ${st.key === 'missing' || st.key === 'expired' ? `<button class="btn sm" data-dest-key title="${T('Colar a chave de transmissão')}">${T('Colar chave')}</button>` : ''}
      ${d.connectionId ? `<button class="btn sm" data-dest-prepare title="${T('Criar/renovar a live agora')}">${T('Renovar agora')}</button>` : ''}
      <button class="btn sm ghost" data-dest-help>${T('Onde pego a chave?')}</button>
      <button class="btn sm ghost icon" data-dest-del title="${T('Remover destino')}">✕</button>
    </div>
  </div>`;
}

// Liga os botões de uma lista de cards. `handlers` recebe (ação, destino).
export function bindDestCards(root, handlers = {}) {
  root.querySelectorAll('[data-dest-card]').forEach((card) => {
    const id = card.dataset.destCard;
    const d = (handlers.list?.() || []).find((x) => x.id === id);
    card.querySelector('[data-dest-edit]')?.addEventListener('click', () => handlers.onEdit?.(d));
    card.querySelector('[data-dest-key]')?.addEventListener('click', () => handlers.onEdit?.(d));
    card.querySelector('[data-dest-prepare]')?.addEventListener('click', () => handlers.onPrepare?.(d));
    card.querySelector('[data-dest-help]')?.addEventListener('click', () => showKeyHelp(d?.platform || 'youtube'));
    card.querySelector('[data-dest-del]')?.addEventListener('click', () => handlers.onDelete?.(d));
  });
}

// Cria/renova a live do destino conectado (devolve o destino atualizado).
export async function prepareDestination(d, { title = '', studioId = '' } = {}) {
  const r = await api(`/destinations/${encodeURIComponent(d.id)}/prepare`, { method: 'POST', body: { title, studioId } });
  return r || {};
}

// janela "Onde pego a chave?": passo a passo, link direto da plataforma e guia em PDF
export function showKeyHelp(plat = 'youtube') {
  const opts = Object.entries(PLATFORMS).map(([k, v]) => `<option value="${k}" ${k === plat ? 'selected' : ''}>${v.label}</option>`).join('');
  return modal(
    `
    <h3>Onde pego a chave de transmissão?</h3>
    <p class="sub">Escolha a plataforma e siga os passos. A chave é secreta: não mostre na tela nem compartilhe.</p>
    <label class="field"><span>Plataforma</span><select class="input" id="kh-plat">${opts}</select></label>
    <div id="kh-body" class="kh-body"></div>
    <div class="modal-actions"><button class="btn primary" data-close>Entendi</button></div>`,
    {
      onMount(m) {
        const sel = $('#kh-plat', m);
        const render = () => {
          const k = sel.value;
          const hlp = KEY_HELP[k] || KEY_HELP.custom;
          const v = PLATFORMS[k]?.vertical;
          const pdf = guidePdf(k, window.CD_LANG);
          $('#kh-body', m).innerHTML = `
            <div class="kh-head"><span class="plat ${k}">${esc(PLATFORMS[k]?.short || '?')}</span>
              <div><b>${esc(PLATFORMS[k]?.label || k)}</b><div class="kh-fmt">${v ? '<i class="fmt-badge v">9:16</i> <span>Chave vertical</span>' : '<i class="fmt-badge h">16:9</i> <span>Chave horizontal</span>'}</div></div></div>
            <ol class="kh-steps">${hlp.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
            ${hlp.notes.length ? `<ul class="kh-notes">${hlp.notes.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
            <div class="kh-links">
              ${hlp.link ? `<a class="btn primary" id="kh-open" href="${esc(hlp.link)}" target="_blank" rel="noopener"><span>Abrir página da chave</span> ↗</a>` : ''}
              ${pdf ? `<a class="btn" id="kh-pdf" href="${esc(pdf)}" target="_blank" rel="noopener"><span>Baixar guia em PDF</span> ⤓</a>` : ''}
            </div>
            ${hlp.link ? `<p class="hint kh-url">${esc(hlp.link)}</p>` : ''}`;
        };
        sel.onchange = render;
        render();
      },
    },
  );
}

// abre a janela de criar/editar. Resolve com o destino salvo (ou null se cancelou).
// preset: valores iniciais para destino novo (ex.: { platform: 'instagram' } ou { format: 'v' })
export async function editDestination(d, preset = {}) {
  const plat0 = d?.platform || preset.platform || (preset.format === 'v' ? 'instagram' : 'youtube');
  const fmt0 = d ? destFormat(d) : preset.format || (PLATFORMS[plat0]?.vertical ? 'v' : 'h');
  const res = await modal(
    `
    <h3>${d ? T('Editar destino') : T('Novo destino')}</h3>
    <p class="sub">${T('A forma mais rápida é colar a chave de transmissão. Ela fica salva só neste aparelho. Conectar a conta é opcional.')}</p>
    <label class="field"><span>${T('Plataforma')}</span><select class="input" id="d-plat">${Object.entries(PLATFORMS).map(([k, v]) => `<option value="${k}" ${plat0 === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
    <div class="field"><span>${T('Formato da chave')}</span>
      <div class="fmt-seg" id="d-fmt" role="radiogroup">
        <label class="fmt-opt"><input type="radio" name="d-fmt" value="h" ${fmt0 === 'h' ? 'checked' : ''}><i class="fmt-ico h"></i><span><b>Horizontal 16:9</b><small>YouTube, Facebook, Twitch, Kick…</small></span></label>
        <label class="fmt-opt"><input type="radio" name="d-fmt" value="v" ${fmt0 === 'v' ? 'checked' : ''}><i class="fmt-ico v"></i><span><b>Vertical 9:16</b><small>Instagram, TikTok, Shorts</small></span></label>
      </div>
    </div>
    <label class="field"><span>${T('URL do servidor (rtmp:// ou rtmps://)')}</span><input class="input" id="d-url" value="${esc(d?.url ?? PLATFORMS[plat0]?.url ?? '')}"></label>
    <label class="field"><span>${T('Chave de transmissão')}</span><input class="input" id="d-key" type="password" autocomplete="off" value="${esc(d?.key || '')}" placeholder="${d ? T('Deixe como está para manter a chave salva') : T('Cole aqui a chave da live')}"></label>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <button type="button" class="kh-btn" id="d-help">❓ <span>${T('Onde pego a chave?')}</span></button>
      <p class="hint" id="d-hint" style="margin:0"></p>
    </div>
    <details class="d-manual" id="d-login">
      <summary>${T('Prefere entrar com a conta? (opcional)')}</summary>
      <div class="d-conn" id="d-conn" hidden>
        <div class="d-conn-row">
          <span class="d-conn-badge" id="d-conn-badge">○</span>
          <span class="d-conn-txt" id="d-conn-txt"></span>
          <button type="button" class="btn sm" id="d-connect">${T('Conectar conta')}</button>
        </div>
        <p class="hint" id="d-conn-hint"></p>
      </div>
    </details>
    <label class="field"><span>${T('Nome')}</span><input class="input" id="d-name" maxlength="80" value="${esc(d?.name || '')}" placeholder="Ex.: ${T('Canal principal')}"></label>
    <details class="d-manual d-enc" id="d-enc-details"${d?.encoding?.custom ? ' open' : ''}>
      <summary>${T('Codificação individual deste destino (opcional)')}</summary>
      <label class="check" style="margin:6px 0 8px"><input type="checkbox" id="d-enc-custom" ${d?.encoding?.custom ? 'checked' : ''}> <span>${T('Usar parâmetros próprios para este destino')}</span></label>
      <div class="d-enc-grid" id="d-enc-fields"${d?.encoding?.custom ? '' : ' hidden'}>
        <label class="field"><span>${T('Resolução / FPS')}</span><select class="input" id="d-enc-preset">
          <option value="">${T('Padrão do estúdio')}</option>
          <option value="480p30" ${d?.encoding?.preset === '480p30' ? 'selected' : ''}>480p 30fps</option>
          <option value="720p30" ${d?.encoding?.preset === '720p30' ? 'selected' : ''}>720p 30fps</option>
          <option value="720p60" ${d?.encoding?.preset === '720p60' ? 'selected' : ''}>720p 60fps</option>
          <option value="1080p30" ${d?.encoding?.preset === '1080p30' ? 'selected' : ''}>1080p 30fps</option>
          <option value="1080p60" ${d?.encoding?.preset === '1080p60' ? 'selected' : ''}>1080p 60fps</option>
          <option value="v720p30" ${d?.encoding?.preset === 'v720p30' ? 'selected' : ''}>720×1280 30fps (9:16)</option>
          <option value="v1080p30" ${d?.encoding?.preset === 'v1080p30' ? 'selected' : ''}>1080×1920 30fps (9:16)</option>
        </select></label>
        <label class="field"><span>${T('Bitrate de vídeo (kbps)')}</span><input class="input" id="d-enc-vkbps" type="number" min="300" max="60000" step="10" value="${d?.encoding?.videoKbps > 0 ? d.encoding.videoKbps : ''}" placeholder="${T('Ex.: 1500')}"></label>
        <label class="field"><span>${T('Bitrate de áudio')}</span><select class="input" id="d-enc-akbps">
          <option value="0">${T('Padrão do estúdio')}</option>
          ${[64, 96, 128, 160, 192, 256, 320].map((v) => `<option value="${v}" ${Number(d?.encoding?.audioKbps) === v ? 'selected' : ''}>${v} kbps</option>`).join('')}
        </select></label>
        <label class="field"><span>${T('Controle de taxa')}</span><select class="input" id="d-enc-rc">
          <option value="">${T('Padrão do estúdio')}</option>
          <option value="cbr" ${d?.encoding?.rateControl === 'cbr' ? 'selected' : ''}>${T('CBR (taxa constante)')}</option>
          <option value="vbr" ${d?.encoding?.rateControl === 'vbr' ? 'selected' : ''}>${T('VBR (taxa variável)')}</option>
        </select></label>
        <label class="field"><span>${T('Keyframe (GOP)')}</span><select class="input" id="d-enc-gop">
          <option value="0">${T('Padrão do estúdio')}</option>
          ${[1, 2, 3, 4].map((v) => `<option value="${v}" ${Number(d?.encoding?.keyframeSec) === v ? 'selected' : ''}>${v}s</option>`).join('')}
        </select></label>
        <label class="field"><span>${T('Codec / Encoder')}</span><select class="input" id="d-enc-codec">
          <option value="">${T('Padrão do estúdio')}</option>
          <option value="libx264" ${d?.encoding?.encoder === 'libx264' ? 'selected' : ''}>H.264 · CPU (x264)</option>
          <option value="h264_nvenc" ${d?.encoding?.encoder === 'h264_nvenc' ? 'selected' : ''}>H.264 · NVIDIA NVENC</option>
          <option value="h264_qsv" ${d?.encoding?.encoder === 'h264_qsv' ? 'selected' : ''}>H.264 · Intel Quick Sync</option>
          <option value="h264_amf" ${d?.encoding?.encoder === 'h264_amf' ? 'selected' : ''}>H.264 · AMD AMF</option>
          <option value="h264_videotoolbox" ${d?.encoding?.encoder === 'h264_videotoolbox' ? 'selected' : ''}>H.264 · VideoToolbox</option>
          <option value="h264_vaapi" ${d?.encoding?.encoder === 'h264_vaapi' ? 'selected' : ''}>H.264 · VA-API</option>
        </select></label>
      </div>
      <p class="hint enc-total-hint" id="d-enc-total"${d?.encoding?.custom ? '' : ' hidden'}></p>
      <p class="hint" id="d-enc-note"${d?.encoding?.custom ? '' : ' hidden'}>${T('Permite enviar taxas diferentes simultaneamente (ex.: 1500 kbps CBR para servidor próprio e 6000 kbps para YouTube). O CastDeck codifica o maior perfil uma vez e adapta só os destinos diferentes.')}</p>
    </details>
    <div class="modal-actions"><button class="btn" data-close>${T('Cancelar')}</button><button class="btn primary" id="d-save" data-save>${T('Salvar')}</button></div>`,
    {
      onMount(m, close) {
        const plat = $('#d-plat', m);
        let fmtTouched = !!d; // ao editar, respeita o formato salvo
        let conn = d?.connectionId || ''; // plataforma conectada que vai gerar a chave
        const setFmt = (f) => m.querySelectorAll('input[name="d-fmt"]').forEach((r) => (r.checked = r.value === f));
        m.querySelectorAll('input[name="d-fmt"]').forEach((r) => (r.onchange = () => (fmtTouched = true)));
        const hint = () => ($('#d-hint', m).textContent = PLATFORMS[plat.value].url ? '' : 'Esta plataforma fornece a URL no painel de transmissão dela — cole aqui.');
        const syncConn = () => {
          const p = plat.value;
          const can = CONNECTABLE.has(p);
          $('#d-login', m).hidden = !can;
          const box = $('#d-conn', m);
          box.hidden = !can;
          if (!can) return;
          const connected = conn === p;
          $('#d-conn-badge', m).textContent = connected ? '●' : '○';
          $('#d-conn-badge', m).className = `d-conn-badge ${connected ? 'ok' : ''}`;
          $('#d-conn-txt', m).textContent = connected
            ? T('Conta conectada: a live e a chave são criadas sozinhas.')
            : T('Conecte a conta (1 clique) e não precisa copiar chave.');
          $('#d-conn-hint', m).textContent = connected
            ? T('A chave manual abaixo é ignorada enquanto a conta estiver conectada.')
            : T('Você autoriza no site da plataforma; o CastDeck não vê sua senha.');
          $('#d-connect', m).textContent = connected ? T('Trocar conta') : T('Conectar conta');
        };
        plat.onchange = () => {
          const p = PLATFORMS[plat.value];
          $('#d-url', m).value = p.url;
          if (!$('#d-name', m).value) $('#d-name', m).value = p.label;
          if (!fmtTouched) setFmt(p.vertical ? 'v' : 'h');
          if (conn && conn !== plat.value) conn = '';
          hint();
          syncConn();
        };
        if (!d) hint();
        syncConn();
        $('#d-help', m).onclick = () => showKeyHelp(plat.value);
        const encCustom = $('#d-enc-custom', m);
        const encFields = $('#d-enc-fields', m);
        const encTotal = $('#d-enc-total', m);
        const encNote = $('#d-enc-note', m);
        const syncEnc = () => {
          const on = !!encCustom?.checked;
          if (encFields) encFields.hidden = !on;
          if (encNote) encNote.hidden = !on;
          if (encTotal) {
            encTotal.hidden = !on;
            const vk = Math.round(Number($('#d-enc-vkbps', m)?.value) || 0);
            const ak = Math.round(Number($('#d-enc-akbps', m)?.value) || 0);
            if (on && (vk > 0 || ak > 0)) {
              const total = (vk > 0 ? vk : 0) + (ak > 0 ? ak : 0);
              encTotal.textContent = vk > 0 && ak > 0
                ? `${T('Total aprox.:')} ${total.toLocaleString()} kbps (${vk} ${T('vídeo')} + ${ak} ${T('áudio')})`
                : vk > 0
                  ? `${T('Vídeo:')} ${vk} kbps + ${T('áudio padrão do estúdio')}`
                  : `${T('Áudio:')} ${ak} kbps + ${T('vídeo padrão do estúdio')}`;
            } else {
              encTotal.textContent = '';
            }
          }
        };
        if (encCustom) encCustom.onchange = syncEnc;
        $('#d-enc-vkbps', m)?.addEventListener('input', syncEnc);
        $('#d-enc-akbps', m)?.addEventListener('change', syncEnc);
        syncEnc();
        $('#d-connect', m).onclick = async () => {
          const ok = await connectProvider(plat.value);
          if (ok) {
            conn = plat.value;
            syncConn();
            toast(T('Conta conectada'), 'ok');
          }
        };
        $('#d-save', m).onclick = () => {
          const platform = plat.value;
          const format = m.querySelector('input[name="d-fmt"]:checked')?.value || 'h';
          const name = $('#d-name', m).value.trim() || PLATFORMS[platform].label;
          const key = ($('#d-key', m)?.value || '').trim();
          const url = ($('#d-url', m)?.value || '').trim();
          const usingConn = !!conn && conn === platform;
          if (!usingConn) {
            if (!/^rtmps?:\/\/.+/i.test(url)) return toast(T('A URL deve começar com rtmp:// ou rtmps://'), 'err');
            if (!key && !d?.hasKey) return toast(T('Cole a chave de transmissão'), 'err');
          }
          const customEncOn = !!$('#d-enc-custom', m)?.checked;
          const rawVk = Math.round(Number($('#d-enc-vkbps', m)?.value) || 0);
          if (customEncOn && rawVk > 0 && (rawVk < 300 || rawVk > 60000)) {
            return toast(T('O bitrate de vídeo deve ficar entre 300 e 60000 kbps.'), 'err');
          }
          const encoding = {
            custom: customEncOn,
            preset: customEncOn ? ($('#d-enc-preset', m)?.value || '') : '',
            videoKbps: customEncOn && rawVk >= 300 ? rawVk : 0,
            audioKbps: customEncOn ? (Number($('#d-enc-akbps', m)?.value) || 0) : 0,
            rateControl: customEncOn ? ($('#d-enc-rc', m)?.value || '') : '',
            keyframeSec: customEncOn ? (Number($('#d-enc-gop', m)?.value) || 0) : 0,
            encoder: customEncOn ? ($('#d-enc-codec', m)?.value || '') : '',
          };
          close({
            platform,
            format,
            name,
            url: usingConn ? url || PLATFORMS[platform].url || '' : url,
            key: usingConn ? '' : key,
            connectionId: usingConn ? platform : '',
            encoding,
          });
        };
        setTimeout(() => (d ? $('#d-name', m) : $('#d-key', m))?.focus(), 30);
      },
    },
  );
  if (!res) return null;
  try {
    const saved = d
      ? await api('/destinations/' + d.id, { method: 'PUT', body: { ...res, enabled: d.enabled } })
      : await api('/destinations', { method: 'POST', body: { ...res, enabled: true } });
    toast(d ? T('Destino atualizado') : T('Destino adicionado'), 'ok');
    // conta conectada: já cria a live e a chave para o destino ficar pronto
    if (res.connectionId && saved?.id) {
      try {
        await prepareDestination(saved, {});
      } catch (e) {
        toast(e.message, 'err');
      }
    }
    return saved;
  } catch (e) {
    toast(e.message, 'err');
    return null;
  }
}

export async function deleteDestination(d) {
  if (!(await confirmDialog(`Remover o destino “${d.name}”?`, { ok: 'Remover', danger: true }))) return false;
  try {
    await api('/destinations/' + d.id, { method: 'DELETE' });
    toast('Destino removido', 'ok');
    return true;
  } catch (e) {
    toast(e.message, 'err');
    return false;
  }
}

// "ativado por padrão": já vem marcado na hora de transmitir
export async function toggleDestination(d, enabled) {
  try {
    await api('/destinations/' + d.id, { method: 'PUT', body: { ...d, key: undefined, enabled } });
    d.enabled = enabled;
    return true;
  } catch (e) {
    toast(e.message, 'err');
    return false;
  }
}
