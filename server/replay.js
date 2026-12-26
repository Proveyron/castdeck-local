// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Core de Gerenciamento e Armazenamento dos Clipes de Replay no Servidor Local.
import { spawn } from 'node:child_process';
import { trackChild } from './child-procs.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';

function genClipId(prefix = 'replay', angleSlot = null) {
  const slot = Number.isInteger(angleSlot) && angleSlot >= 1 && angleSlot <= 4 ? `-c${angleSlot}` : '';
  return `${prefix}-${Date.now()}${slot}-${crypto.randomBytes(2).toString('hex')}`;
}

function sanitizeSportsMeta(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const trunc = (v, max = 24) => String(v || '').trim().slice(0, max);
  const hs = Number.isFinite(Number(raw.hs)) ? Math.max(0, Math.round(Number(raw.hs))) : null;
  const as = Number.isFinite(Number(raw.as)) ? Math.max(0, Math.round(Number(raw.as))) : null;
  const h = trunc(raw.h || raw.homeAbbr, 8);
  const a = trunc(raw.a || raw.awayAbbr, 8);
  const p = trunc(raw.p || raw.periodLabel || raw.period, 8);
  const clk = trunc(raw.clk || raw.clock, 16);
  const min = trunc(raw.min || raw.minute, 12);
  const comp = trunc(raw.comp, 24);
  if (!h && !a && !p && !clk) return null;
  return {
    h, a,
    hs: hs ?? 0,
    as: as ?? 0,
    p, clk, min, comp,
    score: `${hs ?? 0}–${as ?? 0}`,
    prefix: trunc(raw.prefix || `${h} ${hs ?? 0}x${as ?? 0} ${a} ${min ? min + "'" : clk}`, 48),
  };
}

function buildAtempoChain(speed = 1) {
  let s = Math.max(0.1, Math.min(2.0, Number(speed) || 1));
  if (Math.abs(s - 1) < 0.005) return '';
  const filters = [];
  while (s < 0.5) {
    filters.push('atempo=0.5');
    s *= 2;
  }
  while (s > 2.0) {
    filters.push('atempo=2.0');
    s /= 2;
  }
  filters.push(`atempo=${s.toFixed(4)}`);
  return filters.join(',');
}

// Mesmo limite do cliente (setBufferDuration): 10 a 180 s. Antes o servidor aceitava qualquer
// valor > 0, então um config antigo podia pedir 5 s ou 1000 s e o console mostrava outra coisa.
const clampBufferSecs = (v) => Math.max(10, Math.min(180, Math.round(Number(v) || 45)));

export const MAX_REPLAY_CATEGORIES = 99;
export const DEFAULT_REPLAY_CATEGORIES = [
  { id: 'gol', name: 'GOL', color: '#22c55e' },
  { id: 'falta', name: 'FALTA', color: '#f59e0b' },
  { id: 'cartao', name: 'CARTÃO', color: '#eab308' },
  { id: 'vermelho', name: 'VERMELHO', color: '#ef4444' },
  { id: 'penalti', name: 'PÊNALTI', color: '#a855f7' },
  { id: 'var', name: 'VAR', color: '#38bdf8' },
  { id: 'defesa', name: 'DEFESA', color: '#14b8a6' },
  { id: 'trave', name: 'TRAVE', color: '#f97316' },
];

const CATEGORY_PALETTE = [
  '#22c55e', '#38bdf8', '#f59e0b', '#ef4444', '#a855f7', '#14b8a6', '#f97316', '#eab308',
  '#3b82f6', '#ec4899', '#84cc16', '#06b6d4', '#f43f5e', '#8b5cf6', '#10b981', '#fb923c',
];

function sanitizeId(raw, fallback = 'item') {
  const clean = String(raw || '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return clean || fallback;
}

function normalizeColor(c, idx = 0) {
  const s = String(c || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length];
}

function normalizeCategories(list) {
  if (!Array.isArray(list)) return DEFAULT_REPLAY_CATEGORIES.map((c) => ({ ...c }));
  const seen = new Set();
  const out = [];
  for (let i = 0; i < list.length && out.length < MAX_REPLAY_CATEGORIES; i++) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object') continue;
    const name = String(raw.name || '').trim().slice(0, 40);
    if (!name) continue;
    let id = sanitizeId(raw.id || name, `cat-${i + 1}`);
    if (seen.has(id)) id = `${id}-${out.length + 1}`;
    seen.add(id);
    out.push({ id, name, color: normalizeColor(raw.color, i) });
  }
  return out;
}

function normalizeLists(list) {
  if (!Array.isArray(list) || !list.length) return [{ id: 'main', name: 'Lista Principal' }];
  const seen = new Set();
  const out = [];
  for (let i = 0; i < list.length && out.length < 32; i++) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object') continue;
    const name = String(raw.name || '').trim().slice(0, 40);
    if (!name) continue;
    let id = sanitizeId(raw.id || name, `lista-${i + 1}`);
    if (seen.has(id)) id = `${id}-${out.length + 1}`;
    seen.add(id);
    out.push({ id, name });
  }
  return out.length ? out : [{ id: 'main', name: 'Lista Principal' }];
}

export class ReplayStore {
  constructor({ recordingsDir, ffmpegInfo, dataDir }) {
    this._getRecordingsDir = typeof recordingsDir === 'function' ? recordingsDir : () => recordingsDir;
    this._dataDir = dataDir || path.join(process.cwd(), 'data');
    this._ffmpegInfo = ffmpegInfo;
    this.maxDiskMb = 2048; // Limite padrão de 2 GB (0 = sem limite, até encher o disco)
    this.maxBufferSecs = 45; // Buffer padrão de 45 segundos
    this.customReplayDir = null; // Diretório base escolhido pelo usuário
    this.activeProfileId = 'default';
    this.profiles = [{ id: 'default', name: 'Jogo Padrão', customDir: null, createdAt: Date.now() }];
    this.activeMatchSession = null; // Sessão de gravação contínua de jogo de futebol
    this._remuxingIds = new Set(); // Partidas em remux pós-stop (evita leitura parcial)
    this.exportJobs = new Map();   // Jobs de compilação MP4 (máx 1 ativo)
    this.loadConfig();
  }

  get configPath() {
    try {
      if (!fs.existsSync(this._dataDir)) fs.mkdirSync(this._dataDir, { recursive: true });
    } catch {}
    return path.join(this._dataDir, 'replay-config.json');
  }

  ensureProfilesValid() {
    if (!Array.isArray(this.profiles)) this.profiles = [];
    const byId = new Map();
    for (const p of this.profiles) {
      if (!p || typeof p !== 'object') continue;
      const id = sanitizeId(p.id || p.name, '');
      if (!id || byId.has(id)) continue;
      byId.set(id, {
        id,
        name: String(p.name || 'Jogo').trim().slice(0, 60) || 'Jogo',
        customDir: typeof p.customDir === 'string' && p.customDir.trim() ? path.resolve(p.customDir.trim()) : null,
        createdAt: Number(p.createdAt) || Date.now(),
      });
    }
    if (!byId.has('default')) {
      byId.set('default', { id: 'default', name: 'Jogo Padrão', customDir: null, createdAt: Date.now() });
    }
    this.profiles = [...byId.values()];
    if (!byId.has(this.activeProfileId)) this.activeProfileId = 'default';
  }

  loadConfig() {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = fs.readFileSync(this.configPath, 'utf-8');
        const cfg = JSON.parse(raw);
        if (typeof cfg.maxDiskMb === 'number' && cfg.maxDiskMb >= 0) this.maxDiskMb = cfg.maxDiskMb;
        if (typeof cfg.maxBufferSecs === 'number' && cfg.maxBufferSecs > 0) this.maxBufferSecs = clampBufferSecs(cfg.maxBufferSecs);
        if (typeof cfg.customReplayDir === 'string') this.customReplayDir = cfg.customReplayDir.trim() || null;
        if (Array.isArray(cfg.profiles)) this.profiles = cfg.profiles;
        if (typeof cfg.activeProfileId === 'string' && cfg.activeProfileId.trim()) this.activeProfileId = cfg.activeProfileId.trim();
      }
    } catch {}
    this.ensureProfilesValid();
  }

  async writeConfigFile() {
    this.ensureProfilesValid();
    try {
      await fsp.writeFile(this.configPath, JSON.stringify({
        maxDiskMb: this.maxDiskMb,
        maxBufferSecs: this.maxBufferSecs,
        customReplayDir: this.customReplayDir,
        activeProfileId: this.activeProfileId,
        profiles: this.profiles,
        updatedAt: Date.now(),
      }, null, 2), 'utf-8');
    } catch (err) {
      console.warn('[replay] Falha ao persistir configuração:', err.message);
    }
  }

  async saveConfig(cfg = {}) {
    if (typeof cfg.maxDiskMb === 'number' && cfg.maxDiskMb >= 0) this.maxDiskMb = cfg.maxDiskMb;
    if (typeof cfg.maxBufferSecs === 'number' && cfg.maxBufferSecs > 0) this.maxBufferSecs = clampBufferSecs(cfg.maxBufferSecs);
    if (typeof cfg.customReplayDir === 'string') {
      const trimmed = cfg.customReplayDir.trim();
      this.customReplayDir = trimmed ? path.resolve(trimmed) : null;
    } else if (cfg.customReplayDir === null) {
      this.customReplayDir = null;
    }
    await this.writeConfigFile();
    // Garante que o diretório configurado existe
    try {
      if (!fs.existsSync(this.dir)) fs.mkdirSync(this.dir, { recursive: true });
    } catch {}

    await this.pruneDiskStorage();
    return this.getStorageUsage();
  }

  get defaultDir() {
    return path.join(this._getRecordingsDir(), 'replays');
  }

  get baseDir() {
    return this.customReplayDir ? path.resolve(this.customReplayDir) : this.defaultDir;
  }

  getActiveProfileMeta() {
    this.ensureProfilesValid();
    return this.profiles.find((p) => p.id === this.activeProfileId) || this.profiles[0];
  }

  resolveProfileDir(profileMeta) {
    if (!profileMeta || profileMeta.id === 'default') {
      return profileMeta?.customDir ? path.resolve(profileMeta.customDir) : this.baseDir;
    }
    return profileMeta.customDir
      ? path.resolve(profileMeta.customDir)
      : path.join(this.baseDir, 'profiles', profileMeta.id);
  }

  get dir() {
    const d = this.resolveProfileDir(this.getActiveProfileMeta());
    try {
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
    } catch {}
    return d;
  }

  getProfileDataFile(profileId = this.activeProfileId) {
    const meta = this.profiles.find((p) => p.id === profileId) || this.getActiveProfileMeta();
    return path.join(this.resolveProfileDir(meta), 'profile.json');
  }

  async loadProfileData(profileId = this.activeProfileId) {
    const meta = this.profiles.find((p) => p.id === profileId) || this.getActiveProfileMeta();
    const pDir = this.resolveProfileDir(meta);
    try {
      if (!fs.existsSync(pDir)) fs.mkdirSync(pDir, { recursive: true });
    } catch {}
    const fp = path.join(pDir, 'profile.json');
    try {
      if (fs.existsSync(fp)) {
        const parsed = JSON.parse(await fsp.readFile(fp, 'utf-8'));
        const lists = normalizeLists(parsed.lists);
        const activeListId = lists.some((l) => l.id === parsed.activeListId) ? parsed.activeListId : lists[0].id;
        return {
          id: meta.id,
          name: meta.name,
          dir: pDir,
          categories: normalizeCategories(parsed.categories),
          lists,
          activeListId,
          updatedAt: Number(parsed.updatedAt) || Date.now(),
        };
      }
    } catch {}
    const fresh = {
      id: meta.id,
      name: meta.name,
      dir: pDir,
      categories: DEFAULT_REPLAY_CATEGORIES.map((c) => ({ ...c })),
      lists: [{ id: 'main', name: 'Lista Principal' }],
      activeListId: 'main',
      updatedAt: Date.now(),
    };
    await fsp.writeFile(fp, JSON.stringify({
      id: fresh.id,
      name: fresh.name,
      categories: fresh.categories,
      lists: fresh.lists,
      activeListId: fresh.activeListId,
      updatedAt: fresh.updatedAt,
    }, null, 2), 'utf-8').catch(() => {});
    return fresh;
  }

  async saveProfileData(patch = {}, profileId = this.activeProfileId) {
    const current = await this.loadProfileData(profileId);
    const categories = patch.categories !== undefined ? normalizeCategories(patch.categories) : current.categories;
    const lists = patch.lists !== undefined ? normalizeLists(patch.lists) : current.lists;
    const activeListId = lists.some((l) => l.id === (patch.activeListId ?? current.activeListId))
      ? (patch.activeListId ?? current.activeListId)
      : lists[0].id;
    const next = {
      id: current.id,
      name: patch.name ? String(patch.name).trim().slice(0, 60) : current.name,
      categories,
      lists,
      activeListId,
      updatedAt: Date.now(),
    };
    const fp = this.getProfileDataFile(current.id);
    await fsp.mkdir(path.dirname(fp), { recursive: true }).catch(() => {});
    await fsp.writeFile(fp, JSON.stringify(next, null, 2), 'utf-8');
    return { ...next, dir: path.dirname(fp) };
  }

  async listProfiles() {
    this.ensureProfilesValid();
    const out = [];
    for (const p of this.profiles) {
      const pDir = this.resolveProfileDir(p);
      let clipCount = 0;
      let catCount = DEFAULT_REPLAY_CATEGORIES.length;
      try {
        const files = await fsp.readdir(pDir).catch(() => []);
        clipCount = files.filter((f) => f.endsWith('.json') && f !== 'replay-config.json' && f !== 'profile.json').length;
        if (files.includes('profile.json')) {
          const pd = JSON.parse(await fsp.readFile(path.join(pDir, 'profile.json'), 'utf-8'));
          if (Array.isArray(pd.categories)) catCount = Math.min(MAX_REPLAY_CATEGORIES, pd.categories.length);
        }
      } catch {}
      out.push({
        id: p.id,
        name: p.name,
        customDir: p.customDir,
        dir: pDir,
        createdAt: p.createdAt,
        active: p.id === this.activeProfileId,
        clipCount,
        categoryCount: catCount,
      });
    }
    return { activeProfileId: this.activeProfileId, profiles: out };
  }

  async createProfile({ name, customDir = null, copyCategoriesFrom = null } = {}) {
    this.ensureProfilesValid();
    const cleanName = String(name || '').trim().slice(0, 60) || `Jogo ${this.profiles.length + 1}`;
    const baseSlug = sanitizeId(cleanName, 'jogo');
    let id = baseSlug;
    let n = 2;
    while (this.profiles.some((p) => p.id === id)) id = `${baseSlug}-${n++}`;
    const resolvedCustom = typeof customDir === 'string' && customDir.trim() ? path.resolve(customDir.trim()) : null;
    const entry = { id, name: cleanName, customDir: resolvedCustom, createdAt: Date.now() };
    let seedCats = DEFAULT_REPLAY_CATEGORIES.map((c) => ({ ...c }));
    if (copyCategoriesFrom) {
      try {
        const src = await this.loadProfileData(copyCategoriesFrom);
        if (Array.isArray(src.categories) && src.categories.length) seedCats = src.categories;
      } catch {}
    }
    this.profiles.push(entry);
    this.activeProfileId = id;
    await this.writeConfigFile();
    const data = await this.saveProfileData({ name: cleanName, categories: seedCats, lists: [{ id: 'main', name: 'Lista Principal' }], activeListId: 'main' }, id);
    return { ok: true, profile: { ...entry, dir: data.dir, active: true }, data };
  }

  async selectProfile(id) {
    if (this.activeMatchSession) {
      throw new Error('Encerre a gravação de partida antes de trocar de perfil de jogo.');
    }
    this.ensureProfilesValid();
    const target = this.profiles.find((p) => p.id === id);
    if (!target) return null;
    this.activeProfileId = target.id;
    await this.writeConfigFile();
    const data = await this.loadProfileData(target.id);
    const clips = await this.listClips();
    const storage = await this.getStorageUsage();
    return { ok: true, activeProfileId: target.id, profile: { ...target, dir: data.dir, active: true }, data, clips, storage };
  }

  async updateProfile(id, { name, customDir } = {}) {
    this.ensureProfilesValid();
    const target = this.profiles.find((p) => p.id === id);
    if (!target) return null;
    if (typeof name === 'string' && name.trim()) {
      target.name = name.trim().slice(0, 60);
    }
    if (customDir !== undefined) {
      if (this.activeMatchSession && target.id === this.activeProfileId) {
        throw new Error('Encerre a gravação de partida antes de alterar a pasta do perfil.');
      }
      target.customDir = typeof customDir === 'string' && customDir.trim() ? path.resolve(customDir.trim()) : null;
    }
    await this.writeConfigFile();
    const data = await this.saveProfileData({ name: target.name }, target.id);
    return { ok: true, profile: { ...target, dir: data.dir, active: target.id === this.activeProfileId }, data };
  }

  async deleteProfile(id) {
    if (id === 'default') return { ok: false, error: 'O perfil padrão não pode ser excluído.' };
    if (this.activeMatchSession && id === this.activeProfileId) {
      return { ok: false, error: 'Encerre a gravação de partida antes de excluir este perfil.' };
    }
    this.ensureProfilesValid();
    const idx = this.profiles.findIndex((p) => p.id === id);
    if (idx < 0) return { ok: false, error: 'Perfil não encontrado.' };
    this.profiles.splice(idx, 1);
    if (this.activeProfileId === id) this.activeProfileId = 'default';
    await this.writeConfigFile();
    return { ok: true, activeProfileId: this.activeProfileId };
  }

  async saveCategories(categories) {
    const updated = await this.saveProfileData({ categories }, this.activeProfileId);
    return { ok: true, categories: updated.categories, maxCategories: MAX_REPLAY_CATEGORIES };
  }

  // Bancos de eventos (estilo vMix Replay List 1..8, até 32 listas por perfil)
  async createList(name) {
    const data = await this.loadProfileData();
    const lists = Array.isArray(data.lists) ? [...data.lists] : [{ id: 'main', name: 'Lista Principal' }];
    if (lists.length >= 32) return { ok: false, error: 'Limite de 32 listas atingido.' };
    const clean = String(name || '').trim().slice(0, 40) || `Lista ${lists.length + 1}`;
    const id = 'list-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5);
    lists.push({ id, name: clean });
    const updated = await this.saveProfileData({ lists, activeListId: id }, this.activeProfileId);
    return { ok: true, list: { id, name: clean }, lists: updated.lists, activeListId: updated.activeListId };
  }

  async renameList(id, name) {
    const data = await this.loadProfileData();
    const lists = Array.isArray(data.lists) ? data.lists.map((l) => ({ ...l })) : [];
    const target = lists.find((l) => l.id === id);
    if (!target) return { ok: false, error: 'Lista não encontrada.' };
    const clean = String(name || '').trim().slice(0, 40);
    if (!clean) return { ok: false, error: 'Nome inválido.' };
    target.name = clean;
    const updated = await this.saveProfileData({ lists }, this.activeProfileId);
    return { ok: true, list: target, lists: updated.lists, activeListId: updated.activeListId };
  }

  async deleteList(id, { reassignTo = 'main' } = {}) {
    if (id === 'main') return { ok: false, error: 'A Lista Principal não pode ser excluída.' };
    const data = await this.loadProfileData();
    const lists = (Array.isArray(data.lists) ? data.lists : []).filter((l) => l.id !== id);
    if (!lists.some((l) => l.id === 'main')) lists.unshift({ id: 'main', name: 'Lista Principal' });
    const targetList = lists.some((l) => l.id === reassignTo) ? reassignTo : 'main';
    const clips = await this.listClips();
    for (const c of clips) {
      if (c.listId === id) await this.updateClip(c.id, { listId: targetList });
    }
    const nextActive = data.activeListId === id ? targetList : data.activeListId;
    const updated = await this.saveProfileData({ lists, activeListId: nextActive }, this.activeProfileId);
    return { ok: true, lists: updated.lists, activeListId: updated.activeListId };
  }

  async selectList(id) {
    const data = await this.loadProfileData();
    const lists = Array.isArray(data.lists) ? data.lists : [{ id: 'main', name: 'Lista Principal' }];
    if (!lists.some((l) => l.id === id)) return { ok: false, error: 'Lista não encontrada.' };
    const updated = await this.saveProfileData({ activeListId: id }, this.activeProfileId);
    return { ok: true, lists: updated.lists, activeListId: updated.activeListId };
  }

  get ffmpegPath() {
    return this._ffmpegInfo?.path || 'ffmpeg';
  }

  // Duração real do arquivo (o MediaRecorder grava sem duração e o relógio de parede mente
  // quando algum pedaço se perde). `ffmpeg -i` só lê o cabeçalho e imprime "Duration:" no stderr.
  probeDuration(file) {
    if (!this._ffmpegInfo?.available) return Promise.resolve(null);
    return new Promise((resolve) => {
      let err = '';
      let done = false;
      let p;
      const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v); };
      try {
        p = spawn(this.ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true });
        trackChild(p);
      } catch {
        return finish(null);
      }
      const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} finish(null); }, 15000);
      timer.unref?.();
      p.on('error', () => finish(null));
      p.stdout?.resume();
      p.stderr.on('data', (d) => { err += d.toString(); if (err.length > 65536) err = err.slice(-65536); });
      p.on('close', () => {
        const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
        finish(m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : null);
      });
    });
  }

  probeMedia(file) {
    if (!this._ffmpegInfo?.available) return Promise.resolve({ duration: null, hasVideo: true, hasAudio: false });
    return new Promise((resolve) => {
      let err = '';
      let done = false;
      let p;
      const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v); };
      try {
        p = spawn(this.ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true });
        trackChild(p);
      } catch {
        return finish({ duration: null, hasVideo: false, hasAudio: false });
      }
      const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} finish({ duration: null, hasVideo: false, hasAudio: false }); }, 15000);
      timer.unref?.();
      p.on('error', () => finish({ duration: null, hasVideo: false, hasAudio: false }));
      p.stdout?.resume();
      p.stderr.on('data', (d) => { err += d.toString(); if (err.length > 65536) err = err.slice(-65536); });
      p.on('close', () => {
        const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
        const duration = m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : null;
        const hasVideo = /Stream #\d+:\d+.*?:\s*Video:/i.test(err);
        const hasAudio = /Stream #\d+:\d+.*?:\s*Audio:/i.test(err);
        finish({ duration, hasVideo, hasAudio });
      });
    });
  }

  get exportsDir() {
    const d = path.join(this.dir, 'exports');
    try { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); } catch {}
    return d;
  }

  async getStorageUsage() {
    const files = await fsp.readdir(this.dir).catch(() => []);
    let usedBytes = 0;
    let clipCount = 0;

    // Só arquivos de clipe entram na conta: configuração, perfil e temporários de remux não são mídia.
    const isClipJson = (f) => f.endsWith('.json') && f !== 'replay-config.json' && f !== 'profile.json';
    const isClipMedia = (f) => /\.(webm|mp4)$/i.test(f) && !f.endsWith('.remux.webm');
    for (const f of files) {
      if (isClipJson(f)) clipCount++;
      if (!isClipJson(f) && !isClipMedia(f)) continue;
      try {
        const stat = await fsp.stat(path.join(this.dir, f));
        usedBytes += stat.size;
      } catch {}
    }

    const usedMb = +(usedBytes / (1024 * 1024)).toFixed(1);

    // Consulta espaço livre real na partição / disco selecionado via statfs nativo
    let freeDiskBytes = 0;
    try {
      if (typeof fsp.statfs === 'function') {
        const st = await fsp.statfs(this.dir);
        freeDiskBytes = Number(st.bavail || st.bfree || 0) * Number(st.bsize || 4096);
      }
    } catch {}
    const freeDiskMb = +(freeDiskBytes / (1024 * 1024)).toFixed(1);

    const maxDiskBytes = this.maxDiskMb * 1024 * 1024;
    let usagePercent = 0;
    if (this.maxDiskMb > 0) {
      usagePercent = Math.min(100, Math.round((usedBytes / maxDiskBytes) * 100));
    } else if (freeDiskBytes > 0) {
      // Modo sem limite (até encher o disco): calcula uso em relação ao espaço total do drive
      const totalDriveBytes = usedBytes + freeDiskBytes;
      usagePercent = totalDriveBytes > 0 ? Math.min(100, Math.round((usedBytes / totalDriveBytes) * 100)) : 0;
    }

    return {
      usedBytes,
      usedMb,
      freeDiskBytes,
      freeDiskMb,
      maxDiskMb: this.maxDiskMb,
      maxDiskBytes,
      usagePercent,
      clipCount,
      maxBufferSecs: this.maxBufferSecs,
      replayDir: this.dir,
      defaultDir: this.defaultDir,
      activeProfileId: this.activeProfileId,
      isCustomDir: Boolean((this.getActiveProfileMeta()?.customDir || this.customReplayDir) && path.resolve(this.dir) !== path.resolve(this.defaultDir)),
    };
  }

  // Auto-prune inteligente: se o limite de cota for excedido (ou disco estiver com < 500 MB livre)
  async pruneDiskStorage() {
    // A partida que está sendo gravada NUNCA entra no descarte: o JSON dela tem startedAt e não createdAt,
    // então ordenava como a "mais antiga" e era apagada no meio do jogo quando a cota enchia.
    const activeId = this.activeMatchSession?.id;
    // Protege só a partida realmente ativa. JSON `inProgress` órfão (crash) precisa poder ser podado,
    // senão a cota enche e o prune nunca consegue liberar espaço.
    const clips = (await this.listClips()).filter((c) => c.id !== activeId);
    clips.sort((a, b) => (a.createdAt || a.startedAt || 0) - (b.createdAt || b.startedAt || 0));

    let stats = await this.getStorageUsage();
    let prunedCount = 0;

    // Se houver limite configurado em MB
    if (this.maxDiskMb > 0) {
      const maxBytes = this.maxDiskMb * 1024 * 1024;
      while (stats.usedBytes > maxBytes && clips.length > 0) {
        const oldest = clips.shift();
        if (!oldest?.id) break;
        await this.deleteClip(oldest.id);
        prunedCount++;
        stats = await this.getStorageUsage();
      }
    } else if (stats.freeDiskBytes > 0 && stats.freeDiskBytes < 500 * 1024 * 1024) {
      // Proteção de disco cheio: se restar menos de 500 MB no HD, descarta o clipe mais antigo
      while (stats.freeDiskBytes < 500 * 1024 * 1024 && clips.length > 0) {
        const oldest = clips.shift();
        if (!oldest?.id) break;
        await this.deleteClip(oldest.id);
        prunedCount++;
        stats = await this.getStorageUsage();
      }
    }

    if (prunedCount > 0) {
      console.log(`[replay] Auto-prune de disco executado: ${prunedCount} clipe(s) removido(s) para proteger armazenamento.`);
    }
  }

  // Limpa SOMENTE clipes de replay/partida. Nunca apaga a partida em andamento, a configuração
  // nem arquivos que o operador tenha na pasta (antes o botão dava unlink em tudo).
  async clearAllClips() {
    const activeId = this.activeMatchSession?.id;
    const clips = await this.listClips();
    const known = new Set();
    let freedBytes = 0;
    let removed = 0;
    let skipped = 0;

    const sizeOf = async (fp) => {
      try { return (await fsp.stat(fp)).size; } catch { return 0; }
    };

    for (const c of clips) {
      if (!c?.id) continue;
      known.add(c.id);
      if (c.id === activeId || c.inProgress) { skipped++; continue; }
      const files = [`${c.id}.webm`, `${c.id}.mp4`, `${c.id}.json`, `${c.id}.jpg`, `${c.id}-smooth.webm`, `${c.id}-smooth-video.webm`, `${c.id}.webm.remux.webm`].map((f) => path.join(this.dir, f));
      for (const fp of files) freedBytes += await sizeOf(fp);
      try {
        const res = await this.deleteClipDetailed(c.id);
        if (res.ok) removed++;
        else skipped++;
      } catch { skipped++; }
    }

    // Mídia órfã (sem JSON) só se tiver o prefixo dos clipes desta ferramenta; nunca a partida ativa.
    const files = await fsp.readdir(this.dir).catch(() => []);
    for (const f of files) {
      if (!/^(replay-|jogo-|clip_).+(\.(webm|mp4|jpg)|\.webm\.remux\.webm)$/i.test(f)) continue;
      const id = f.replace(/(-smooth-video\.webm|-smooth\.webm|\.webm\.remux\.webm|\.(webm|mp4|jpg))$/i, '');
      if (id === activeId || known.has(id)) continue;
      const fp = path.join(this.dir, f);
      freedBytes += await sizeOf(fp);
      try { await fsp.unlink(fp); removed++; } catch {}
    }

    console.log(`[replay] Limpeza de armazenamento: ${removed} clipe(s), ${skipped} preservado(s) (ativo/config).`);
    return { ok: true, freedBytes, freedMb: +(freedBytes / (1024 * 1024)).toFixed(1), removed, skipped };
  }

  async saveClip(buffer, metadata = {}) {
    // Bloqueia path traversal vindo de x-replay-meta / metadata.id
    const rawId = metadata.id ? String(metadata.id).replace(/[^a-zA-Z0-9._-]/g, '').replace(/^\.+/, '') : '';
    const id = rawId && rawId.length <= 80 && !rawId.includes('..') ? rawId : genClipId('replay', metadata.angleSlot);
    const webmFile = path.join(this.dir, `${id}.webm`);
    if (path.dirname(path.resolve(webmFile)) !== path.resolve(this.dir)) {
      throw new Error('ID de clipe inválido');
    }
    const mp4File = path.join(this.dir, `${id}.mp4`);
    const jsonFile = path.join(this.dir, `${id}.json`);

    await fsp.writeFile(webmFile, buffer);

    // Salva metadados do clipe (duração, velocidade, categorias, ângulo)
    const categoryIds = Array.isArray(metadata.categoryIds)
      ? [...new Set(metadata.categoryIds.map((x) => String(x || '').trim()).filter(Boolean))]
      : [];
    const meta = {
      id,
      title: metadata.title || 'Lance Gravado',
      tag: metadata.tag !== undefined ? String(metadata.tag || '') : (categoryIds.length ? '' : 'LANCE'),
      categoryIds,
      listId: metadata.listId ? String(metadata.listId) : 'main',
      duration: metadata.duration || 10,
      speed: metadata.speed || 0.5,
      sourceId: metadata.sourceId || 'pgm',
      angleSlot: Number.isInteger(metadata.angleSlot) && metadata.angleSlot >= 1 && metadata.angleSlot <= 4 ? metadata.angleSlot : null,
      camLabel: metadata.camLabel ? String(metadata.camLabel).trim().slice(0, 40) : '',
      eventGroupId: metadata.eventGroupId ? String(metadata.eventGroupId).trim().slice(0, 64) : '',
      wallTime: Number.isFinite(metadata.wallTime) ? metadata.wallTime : null,
      sports: sanitizeSportsMeta(metadata.sports),
      notes: metadata.notes ? String(metadata.notes).trim().slice(0, 300) : '',
      starred: !!metadata.starred,
      markIn: Number.isFinite(metadata.markIn) ? metadata.markIn : null,
      markOut: Number.isFinite(metadata.markOut) ? metadata.markOut : null,
      createdAt: Date.now(),
      webmUrl: `/api/replay/file/${encodeURIComponent(path.basename(webmFile))}`,
      mp4Url: null,
    };

    // Remux rápido (sem recodificar) para gravar duração e índice de busca (Cues) no WebM do MediaRecorder
    if (await this.remuxSeekable(webmFile)) meta.seekable = true;
    // Duração real do arquivo (o cliente manda uma estimativa; o cabeçalho é a fonte da verdade)
    const realDuration = await this.probeDuration(webmFile);
    if (realDuration && realDuration > 0) meta.duration = +realDuration.toFixed(2);

    await fsp.writeFile(jsonFile, JSON.stringify(meta, null, 2), 'utf-8');

    // Executa auto-prune para nunca exceder a cota configurada pelo operador
    await this.pruneDiskStorage();

    return meta;
  }

  // Versão "suavizada" do lance: o console gera um WebM 2× quadros (interpolação por mescla) e
  // manda por aqui. O arquivo original (RAW) continua intacto; o VAR deve usar sempre o RAW.
  async saveSmoothClip(id, buffer, info = {}) {
    const safeId = String(id || '').replace(/[^\w.-]/g, '');
    if (!safeId || !buffer || !buffer.length) return null;
    const jsonFile = path.join(this.dir, `${safeId}.json`);
    let meta;
    try {
      meta = JSON.parse(await fsp.readFile(jsonFile, 'utf-8'));
    } catch {
      return null;
    }
    const smoothFile = path.join(this.dir, `${safeId}-smooth.webm`);
    await fsp.writeFile(smoothFile, buffer);
    // Remux sem recodificar (ffmpeg): grava duração e índice de busca (Cues) e deixa os Clusters com
    // tamanho conhecido — sem isso o arquivo do MediaRecorder não busca direito no player e o
    // demuxer WebCodecs precisa adivinhar o próximo cluster.
    const seekable = await this.remuxSeekable(smoothFile);
    const dur = await this.probeDuration(smoothFile);
    meta.smoothUrl = `/api/replay/file/${encodeURIComponent(path.basename(smoothFile))}`;
    meta.smoothFps = Math.max(1, Math.round(Number(info.fps) || 60));
    meta.smoothDuration = dur && dur > 0 ? +dur.toFixed(2) : meta.duration;
    meta.interpolated = true;
    meta.smoothFactor = Math.max(2, Math.min(4, Math.round(Number(info.factor) || 2)));
    meta.smoothSeekable = !!seekable;
    meta.smoothAt = Date.now();
    await fsp.writeFile(jsonFile, JSON.stringify(meta, null, 2), 'utf-8');
    return meta;
  }

  // Versão suavizada gerada offline pelo WebCodecs (só vídeo, 2x quadros, 60 fps exatos).
  // Junta o áudio do clipe RAW via FFmpeg (copy) e remuxa para ficar com índice de busca.
  async saveSmoothVideo(id, buffer, info = {}) {
    const safeId = String(id || '').replace(/[^\w.-]/g, '');
    if (!safeId || !buffer || !buffer.length) return null;
    const jsonFile = path.join(this.dir, `${safeId}.json`);
    let meta;
    try {
      meta = JSON.parse(await fsp.readFile(jsonFile, 'utf-8'));
    } catch {
      return null;
    }
    const rawFile = path.join(this.dir, `${safeId}.webm`);
    const tmpVideo = path.join(this.dir, `${safeId}-smooth-video.webm`);
    const smoothFile = path.join(this.dir, `${safeId}-smooth.webm`);
    await fsp.writeFile(tmpVideo, buffer);
    let merged = false;
    if (this._ffmpegInfo?.available && fs.existsSync(rawFile)) {
      merged = await new Promise((resolve) => {
        let done = false;
        let p;
        const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v); };
        try {
          p = spawn(this.ffmpegPath, [
            '-hide_banner', '-loglevel', 'error', '-y',
            '-i', tmpVideo, '-i', rawFile,
            '-map', '0:v:0', '-map', '1:a:0?',
            '-c', 'copy', '-shortest', smoothFile,
          ], { windowsHide: true });
          trackChild(p);
        } catch {
          return finish(false);
        }
        const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} finish(false); }, 120000);
        timer.unref?.();
        p.stdout?.resume();
        p.stderr?.resume();
        p.on('error', () => finish(false));
        p.on('close', (code) => finish(code === 0));
      });
      merged = merged && fs.existsSync(smoothFile) && fs.statSync(smoothFile).size > 0;
    }
    if (!merged) await fsp.copyFile(tmpVideo, smoothFile);
    await fsp.unlink(tmpVideo).catch(() => {});
    const seekable = await this.remuxSeekable(smoothFile);
    const dur = await this.probeDuration(smoothFile);
    meta.smoothUrl = `/api/replay/file/${encodeURIComponent(path.basename(smoothFile))}`;
    meta.smoothFps = 60;
    meta.smoothDuration = dur && dur > 0 ? +dur.toFixed(2) : meta.duration;
    meta.interpolated = true;
    meta.smoothFactor = Math.max(2, Math.min(4, Math.round(Number(info.factor) || 2)));
    meta.smoothSeekable = !!seekable;
    meta.smoothAt = Date.now();
    await fsp.writeFile(jsonFile, JSON.stringify(meta, null, 2), 'utf-8');
    return meta;
  }

  // Miniatura JPEG do lance (gerada no console). Fica ao lado do vídeo para a lista abrir instantânea
  // depois de reiniciar — sem precisar recarregar 1 quadro de cada vídeo.
  async saveThumb(id, buffer) {
    const safeId = String(id || '').replace(/[^\w.-]/g, '');
    if (!safeId || !Buffer.isBuffer(buffer) || buffer.length < 4) return null;
    if (buffer.length > 400 * 1024) return null;
    // Assinatura JPEG (FF D8): recusa qualquer outra coisa em vez de gravar lixo no diretório.
    if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
    const file = path.join(this.dir, `${safeId}.jpg`);
    try {
      await fsp.writeFile(file, buffer);
      return `/api/replay/thumb/${encodeURIComponent(safeId)}`;
    } catch (err) {
      console.warn('[replay] Falha ao salvar miniatura:', err.message);
      return null;
    }
  }

  // -------------------------------------------------------------
  // GRAVAÇÃO CONTÍNUA DE JOGO DE FUTEBOL / PARTIDA DIRETO NO DISCO
  // -------------------------------------------------------------
  async startMatchRecording({ sourceId = 'pgm', title = 'Partida Contínua' } = {}) {
    if (this.activeMatchSession) {
      // Sessão sem heartbeat/pedaço há 15 s = cliente morreu (janela fechada/crash). Finaliza
      // a partida antiga e deixa começar outra, em vez de bloquear o REC para sempre.
      if (this.isMatchStale()) {
        console.warn('[replay] Sessão de partida sem heartbeat — finalizando antes de iniciar outra.');
        await this.stopMatchRecording().catch(() => {});
      } else {
        return { ok: true, session: this.getMatchStatus().session, alreadyActive: true };
      }
    }

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    const id = `jogo-${dateStr}`;

    const webmFile = path.join(this.dir, `${id}.webm`);
    const jsonFile = path.join(this.dir, `${id}.json`);

    this.activeMatchSession = {
      id,
      title: title || `Partida ${dateStr}`,
      filePath: webmFile,
      jsonPath: jsonFile,
      sourceId,
      startedAt: Date.now(),
      lastChunkAt: Date.now(),
      bytesWritten: 0,
      chunkCount: 0,
    };

    // Cria arquivo vazio
    await fsp.writeFile(webmFile, Buffer.alloc(0));

    // Salva metadados iniciais
    await fsp.writeFile(jsonFile, JSON.stringify({
      id,
      title: this.activeMatchSession.title,
      tag: 'PARTIDA',
      isContinuousMatch: true,
      inProgress: true,
      sourceId,
      startedAt: this.activeMatchSession.startedAt,
      duration: 0,
      bytes: 0,
      webmUrl: `/api/replay/file/${encodeURIComponent(path.basename(webmFile))}`,
      mp4Url: null,
    }, null, 2), 'utf-8');

    console.log(`[replay] Gravação contínua de partida iniciada: ${webmFile}`);
    return { ok: true, session: this.getMatchStatus().session };
  }

  // O WebM do MediaRecorder não tem duração nem Cues (player mostra "Infinity" e a busca fica lenta/errada).
  // `-c copy` para outro WebM reescreve o contêiner com os dois, sem recodificar (segundos mesmo para 90 min).
  // MP4 com `-c:v copy` não funciona: VP8 não é aceito em MP4 e a conversão antiga sempre falhava.
  async remuxSeekable(webmFile) {
    if (!this._ffmpegInfo?.available) return false;
    const tmp = `${webmFile}.remux.webm`;
    const ok = await new Promise((resolve) => {
      const p = trackChild(spawn(this.ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-fflags', '+genpts', '-i', webmFile, '-c', 'copy', '-y', tmp], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }));
      let err = '';
      p.stderr?.on('data', (d) => { err = (err + d).slice(-1024); });
      const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 120000);
      timer.unref?.();
      p.on('error', () => { clearTimeout(timer); resolve(false); });
      p.on('close', (code) => { clearTimeout(timer); resolve(code === 0); });
    });
    try {
      if (ok && fs.existsSync(tmp) && fs.statSync(tmp).size > 0) {
        await fsp.rename(tmp, webmFile);
        return true;
      }
    } catch (err) {
      console.warn('[replay] Falha ao substituir arquivo remuxado:', err.message);
    }
    await fsp.unlink(tmp).catch(() => {});
    return false;
  }

  // Remuxa um clipe RAW recebido em memória (MediaRecorder) para um WebM com tamanhos conhecidos e
  // Cues: o demuxer do playout WebCodecs consegue então abrir, buscar e fazer reverse.
  async remuxBuffer(buffer) {
    if (!this._ffmpegInfo?.available) return null;
    const base = path.join(os.tmpdir(), 'castdeck-remux-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8));
    const inFile = base + '.webm';
    const outFile = base + '.out.webm';
    try {
      await fsp.writeFile(inFile, buffer);
      const ok = await new Promise((resolve) => {
        const p = trackChild(spawn(this.ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-fflags', '+genpts', '-i', inFile, '-c', 'copy', '-y', outFile], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }));
        let err = '';
        p.stderr?.on('data', (d) => { err = (err + d).slice(-1024); });
        const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 60000);
        timer.unref?.();
        p.on('error', () => { clearTimeout(timer); resolve(false); });
        p.on('close', (code) => { clearTimeout(timer); resolve(code === 0); });
      });
      if (!ok || !fs.existsSync(outFile)) return null;
      const out = await fsp.readFile(outFile);
      return out.length ? out : null;
    } catch (e) {
      console.warn('[replay] remuxBuffer:', e.message);
      return null;
    } finally {
      await fsp.unlink(inFile).catch(() => {});
      await fsp.unlink(outFile).catch(() => {});
    }
  }

  async appendMatchChunk(buffer) {
    // Sem sessão = pedaço atrasado de uma partida já encerrada. Antes isso criava uma sessão nova só com esse
    // pedaço (arquivo sem cabeçalho, impossível de tocar, que nunca era fechado).
    const session = this.activeMatchSession;
    if (!session?.filePath) return { ok: false, error: 'Sem sessão ativa' };

    // Escrita serializada: dois POSTs simultâneos não podem intercalar bytes no arquivo.
    // O catch antes do then é essencial: sem ele, UMA falha de disco deixava a cadeia rejeitada
    // e todos os pedaços seguintes falhavam em cascata (arquivo truncado sem aviso).
    session.lastChunkAt = Date.now();
    session.writeChain = (session.writeChain || Promise.resolve())
      .catch(() => {})
      .then(async () => {
        await fsp.appendFile(session.filePath, buffer);
        session.bytesWritten += buffer.length;
        session.chunkCount++;
      });
    await session.writeChain;

    // Verifica espaço em disco a cada ~10 chunks
    if (session.chunkCount % 10 === 0) {
      await this.pruneDiskStorage();
    }

    return {
      ok: true,
      bytesWritten: session.bytesWritten,
      duration: Math.round((Date.now() - session.startedAt) / 1000),
    };
  }

  async stopMatchRecording() {
    if (!this.activeMatchSession) {
      return { ok: false, error: 'Nenhuma gravação de partida em andamento' };
    }

    const session = this.activeMatchSession;
    this.activeMatchSession = null;
    await session.writeChain?.catch(() => {});

    const duration = Math.max(1, Math.round((Date.now() - session.startedAt) / 1000));

    const meta = {
      id: session.id,
      title: session.title,
      tag: 'PARTIDA',
      isContinuousMatch: true,
      inProgress: false,
      sourceId: session.sourceId,
      createdAt: session.startedAt,
      duration,
      bytes: session.bytesWritten,
      webmUrl: `/api/replay/file/${encodeURIComponent(path.basename(session.filePath))}`,
      mp4Url: null,
    };

    await fsp.writeFile(session.jsonPath, JSON.stringify(meta, null, 2), 'utf-8');
    console.log(`[replay] Gravação contínua de partida encerrada: ${session.id} (${duration}s, ${(session.bytesWritten / (1024 * 1024)).toFixed(1)} MB)`);

    // Remux em segundo plano (pode levar alguns segundos num jogo inteiro): o arquivo já toca antes disso
    if (session.bytesWritten > 0) {
      this._remuxingIds.add(session.id);
      this.remuxSeekable(session.filePath).then(async (ok) => {
        if (!ok) return;
        const real = await this.probeDuration(session.filePath);
        if (real && real > 0) meta.duration = +real.toFixed(2);
        meta.seekable = true;
        await fsp.writeFile(session.jsonPath, JSON.stringify(meta, null, 2), 'utf-8').catch(() => {});
        console.log(`[replay] Partida finalizada com duração e índice de busca: ${session.filePath}`);
      }).finally(() => {
        this._remuxingIds.delete(session.id);
      });
    }

    return { ok: true, clip: meta };
  }

  // Sessão sem pedaço/heartbeat há 15 s: cliente morreu (janela fechada/crash).
  isMatchStale(ms = 15000) {
    const s = this.activeMatchSession;
    if (!s) return false;
    return Date.now() - (s.lastChunkAt || s.startedAt || 0) > ms;
  }

  // Heartbeat do cliente: mantém a sessão viva sem gravar pedaço (janela aberta e gravando).
  touchMatchSession() {
    if (!this.activeMatchSession) return { ok: false, error: 'Sem sessão ativa' };
    this.activeMatchSession.lastChunkAt = Date.now();
    return { ok: true, duration: Math.round((Date.now() - this.activeMatchSession.startedAt) / 1000) };
  }

  // No boot: partidas que ficaram `inProgress` (app fechado/crash) são finalizadas para não
  // bloquearem a cota do prune nem mentirem duração para sempre. A duração vem do mtime do
  // arquivo (quando o último byte foi escrito), não do relógio de parede até agora.
  async recoverInterruptedSessions() {
    const clips = await this.listClips();
    let recovered = 0;
    for (const meta of clips) {
      if (!meta?.inProgress || !meta.id) continue;
      if (meta.id === this.activeMatchSession?.id) continue;
      const webmFile = path.join(this.dir, `${meta.id}.webm`);
      let stat = null;
      try { stat = await fsp.stat(webmFile); } catch {}
      const startedAt = Number(meta.startedAt) || (stat ? stat.birthtimeMs : Date.now());
      const endedAt = stat ? stat.mtimeMs : Date.now();
      const duration = Math.max(1, Math.round((endedAt - startedAt) / 1000));
      const jsonFile = path.join(this.dir, `${meta.id}.json`);
      const fixed = {
        ...meta,
        inProgress: false,
        interrupted: true,
        endedAt,
        duration,
        bytes: stat ? stat.size : (meta.bytes || 0),
        webmUrl: `/api/replay/file/${encodeURIComponent(path.basename(webmFile))}`,
        mp4Url: null,
      };
      try {
        await fsp.writeFile(jsonFile, JSON.stringify(fixed, null, 2), 'utf-8');
        recovered++;
      } catch (err) {
        console.warn('[replay] Falha ao recuperar partida interrompida:', meta.id, err.message);
        continue;
      }
      // Remux em background (arquivo grande): o JSON já está consistente antes.
      if (stat && stat.size > 0) {
        this._remuxingIds.add(meta.id);
        this.remuxSeekable(webmFile).then(async (ok) => {
          if (!ok) return;
          fixed.seekable = true;
          await fsp.writeFile(jsonFile, JSON.stringify(fixed, null, 2), 'utf-8').catch(() => {});
        }).finally(() => {
          this._remuxingIds.delete(meta.id);
        });
      }
    }
    if (recovered > 0) console.log(`[replay] ${recovered} partida(s) interrompida(s) recuperada(s) no boot.`);
    return recovered;
  }

  getMatchStatus() {
    if (!this.activeMatchSession) {
      return { active: false, session: null };
    }
    return {
      active: true,
      session: {
        id: this.activeMatchSession.id,
        title: this.activeMatchSession.title,
        startedAt: this.activeMatchSession.startedAt,
        duration: Math.round((Date.now() - this.activeMatchSession.startedAt) / 1000),
        bytesWritten: this.activeMatchSession.bytesWritten,
        bytesMb: +(this.activeMatchSession.bytesWritten / (1024 * 1024)).toFixed(1),
      },
    };
  }

  async extractMatchClip(matchId, { startSec = 0, endSec = 0, title = 'Corte da Partida', categoryIds = [], listId = 'main', tag = '', speed = 0.5, notes = '', eventGroupId = '', wallTime = null, sports = null } = {}) {
    const rawId = String(matchId || '').trim();
    if (!rawId || rawId.includes('..') || rawId.includes('/') || rawId.includes('\\')) {
      return { ok: false, error: 'ID da partida inválido.' };
    }
    const safeId = rawId.replace(/[^\w.-]/g, '').replace(/^\.+/, '');
    if (!safeId || !this._ffmpegInfo?.available) return { ok: false, error: 'FFmpeg indisponível ou partida inválida.' };
    if (this._remuxingIds?.has(safeId)) {
      return { ok: false, busy: true, error: 'Partida finalizando índice de busca — aguarde alguns segundos.' };
    }
    const src = path.join(this.dir, `${safeId}.webm`);
    if (path.dirname(path.resolve(src)) !== path.resolve(this.dir)) {
      return { ok: false, error: 'Caminho da partida inválido.' };
    }
    if (!fs.existsSync(src)) return { ok: false, error: 'Arquivo da partida não encontrado.' };

    let matchMeta = null;
    try { matchMeta = JSON.parse(await fsp.readFile(path.join(this.dir, `${safeId}.json`), 'utf-8')); } catch {}
    const isActive = this.activeMatchSession?.id === safeId;
    if (isActive) {
      await this.activeMatchSession.writeChain?.catch(() => {});
    }

    const s0 = Math.max(0, Number(startSec) || 0);
    let s1 = Number(endSec) || s0 + 10;
    if (isActive) {
      const elapsedSec = Math.max(0, (Date.now() - this.activeMatchSession.startedAt) / 1000);
      const safeCap = Math.max(0, elapsedSec - 4);
      if (safeCap < 0.5) return { ok: false, error: 'Aguarde os primeiros segundos da gravação.' };
      if (s1 > safeCap) s1 = safeCap;
    } else if (matchMeta?.duration > 0 && s1 > matchMeta.duration + 1) {
      s1 = matchMeta.duration;
    }
    if (s1 <= s0 + 0.2) return { ok: false, error: 'Intervalo inválido.' };

    const dur = Math.max(0.2, s1 - s0);
    const id = genClipId('replay');
    const outFile = path.join(this.dir, `${id}.webm`);
    if (path.dirname(path.resolve(outFile)) !== path.resolve(this.dir)) {
      return { ok: false, error: 'Caminho de saída inválido.' };
    }
    let stderrTail = '';
    const ok = await new Promise((resolve) => {
      let done = false;
      let p;
      const finish = (v) => { if (done) return; done = true; clearTimeout(t); resolve(v); };
      try {
        p = spawn(this.ffmpegPath, [
          '-hide_banner', '-loglevel', 'error', '-fflags', '+genpts', '-y',
          '-ss', s0.toFixed(3), '-i', src,
          '-t', dur.toFixed(3),
          '-c', 'copy', '-avoid_negative_ts', 'make_zero',
          outFile,
        ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        trackChild(p);
      } catch { return finish(false); }
      const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} finish(false); }, 120000);
      t.unref?.();
      p.stderr?.on('data', (d) => { stderrTail = (stderrTail + d.toString()).slice(-1024); });
      p.on('error', () => finish(false));
      p.on('close', (code) => finish(code === 0));
    });
    if (!ok || !fs.existsSync(outFile)) {
      await fsp.unlink(outFile).catch(() => {});
      return { ok: false, error: stderrTail.trim() || 'Falha ao extrair trecho da partida.' };
    }
    const seekable = await this.remuxSeekable(outFile);
    const realDur = await this.probeDuration(outFile);
    const cats = Array.isArray(categoryIds) ? [...new Set(categoryIds.map((x) => String(x || '').trim()).filter(Boolean))] : [];
    const safeSpeed = Math.max(0.05, Math.min(2.0, Number(speed) || 0.5));
    const matchWall = Number.isFinite(matchMeta?.startedAt)
      ? matchMeta.startedAt + Math.round(s0 * 1000)
      : (Number.isFinite(wallTime) ? wallTime : null);
    const meta = {
      id,
      title: String(title || 'Corte da Partida').trim().slice(0, 120),
      tag: String(tag || ''),
      categoryIds: cats,
      listId: String(listId || 'main'),
      duration: +(realDur > 0 ? realDur : dur).toFixed(2),
      speed: safeSpeed,
      sourceId: matchMeta?.sourceId || 'pgm',
      matchId: safeId,
      matchOffsetSec: +s0.toFixed(2),
      eventGroupId: String(eventGroupId || '').trim().slice(0, 64),
      wallTime: matchWall,
      sports: sanitizeSportsMeta(sports),
      markIn: null,
      markOut: null,
      notes: String(notes || '').trim().slice(0, 300),
      starred: false,
      seekable: !!seekable,
      createdAt: Date.now(),
      webmUrl: `/api/replay/file/${encodeURIComponent(path.basename(outFile))}`,
      mp4Url: null,
    };
    await fsp.writeFile(path.join(this.dir, `${id}.json`), JSON.stringify(meta, null, 2), 'utf-8');
    await this.pruneDiskStorage();
    return { ok: true, clip: meta };
  }

  // ---------- Compilação real em 1 único MP4 (2 fases: segmentos normalizados + concat -c copy) ----------
  _cleanupOldExports(maxAgeMs = 3600_000) {
    const now = Date.now();
    for (const [jid, j] of this.exportJobs) {
      if (j.status === 'running' || j.status === 'queued') continue;
      if (now - (j.finishedAt || j.createdAt || 0) > maxAgeMs || this.exportJobs.size > 10) {
        if (j.outFile) fsp.unlink(j.outFile).catch(() => {});
        this.exportJobs.delete(jid);
      }
    }
  }

  _runFfmpeg(args, { timeoutMs = 120000, onProc = null } = {}) {
    return new Promise((resolve) => {
      let stderrTail = '';
      let done = false;
      let p;
      const finish = (ok, err = '') => {
        if (done) return;
        done = true;
        clearTimeout(t);
        onProc?.(null);
        resolve({ ok, stderr: err });
      };
      try {
        p = spawn(this.ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        trackChild(p);
        onProc?.(p);
      } catch (e) {
        return finish(false, e?.message || 'spawn error');
      }
      const t = setTimeout(() => {
        try { p.kill('SIGKILL'); } catch {}
        finish(false, 'Tempo limite excedido no FFmpeg');
      }, timeoutMs);
      t.unref?.();
      p.stderr?.on('data', (d) => { stderrTail = (stderrTail + d.toString()).slice(-2048); });
      p.on('error', (e) => finish(false, e?.message || 'ffmpeg error'));
      p.on('close', (code) => finish(code === 0, stderrTail.trim()));
    });
  }

  async startExportJob(payload = {}) {
    if (!this._ffmpegInfo?.available) return { ok: false, status: 503, error: 'FFmpeg indisponível para exportar MP4.' };
    for (const j of this.exportJobs.values()) {
      if (j.status === 'running' || j.status === 'queued') {
        return { ok: false, status: 409, error: 'Já existe uma exportação MP4 em andamento.' };
      }
    }
    this._cleanupOldExports();

    const rawClips = Array.isArray(payload.clips)
      ? payload.clips
      : (Array.isArray(payload.clipIds) ? payload.clipIds.map((id) => ({ id })) : []);
    if (!rawClips.length) return { ok: false, status: 400, error: 'Nenhum clipe selecionado para exportar.' };
    if (rawClips.length > 100) return { ok: false, status: 400, error: 'Limite de 100 clipes por compilação.' };

    // Checa espaço livre mínimo (>= 200 MB quando statfs disponível)
    const expDir = this.exportsDir;
    try {
      if (typeof fsp.statfs === 'function') {
        const st = await fsp.statfs(expDir);
        const free = Number(st.bavail || st.bfree || 0) * Number(st.bsize || 4096);
        if (free > 0 && free < 200 * 1024 * 1024) {
          return { ok: false, status: 507, error: 'Espaço insuficiente em disco (mínimo 200 MB livres).' };
        }
      }
    } catch (e) {
      console.warn('[replay] statfs indisponível no export:', e?.message);
    }

    const resKey = payload.resolution === '1080p' ? '1080p' : '720p';
    const W = resKey === '1080p' ? 1920 : 1280;
    const H = resKey === '1080p' ? 1080 : 720;
    const fps = Number(payload.fps) === 60 ? 60 : 30;
    const applySpeed = payload.applySpeed !== false;
    const respectMarks = payload.respectMarks !== false;
    const safeTitle = String(payload.title || 'Melhores Momentos').trim().replace(/[^\w\sÀ-ÿ.-]/g, '').slice(0, 60) || 'compilacao';
    const jobId = `exp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const fileName = `${safeTitle.replace(/\s+/g, '_')}_${jobId.slice(-4)}.mp4`;
    const outFile = path.join(expDir, `${jobId}.mp4`);
    const tmpDir = path.join(expDir, `.tmp-${jobId}`);

    const job = {
      jobId,
      status: 'running',
      phase: 'segment',
      stage: 'Preparando clipes…',
      done: 0,
      total: rawClips.length,
      progress: 0,
      percent: 0,
      fileName,
      outFile,
      tmpDir,
      bytes: 0,
      duration: 0,
      error: '',
      canceled: false,
      currentProc: null,
      createdAt: Date.now(),
      finishedAt: 0,
    };
    this.exportJobs.set(jobId, job);

    // Execução em background
    (async () => {
      try {
        await fsp.mkdir(tmpDir, { recursive: true });
        const segFiles = [];
        let totalOutDur = 0;

        for (let i = 0; i < rawClips.length; i++) {
          if (job.canceled) throw new Error('CANCELED');
          const item = rawClips[i] || {};
          const rawId = String(item.id || '').trim();
          const safeId = rawId.replace(/[^\w.-]/g, '').replace(/^\.+/, '');
          if (!safeId || rawId.includes('..')) continue;
          const useSmooth = !!item.useSmooth;
          const smoothPath = path.join(this.dir, `${safeId}-smooth.webm`);
          const rawPath = path.join(this.dir, `${safeId}.webm`);
          const srcFile = useSmooth && fs.existsSync(smoothPath) ? smoothPath : rawPath;
          if (path.dirname(path.resolve(srcFile)) !== path.resolve(this.dir) || !fs.existsSync(srcFile)) continue;

          job.stage = `Codificando ${i + 1}/${rawClips.length}…`;
          const probe = await this.probeMedia(srcFile);
          if (job.canceled) throw new Error('CANCELED');
          if (!probe.hasVideo) continue;

          const clipDur = probe.duration && probe.duration > 0 ? probe.duration : 0;
          const mIn = respectMarks && Number.isFinite(Number(item.markIn)) ? Math.max(0, Number(item.markIn)) : 0;
          const mOutRaw = respectMarks && Number.isFinite(Number(item.markOut)) ? Number(item.markOut) : 0;
          const mOut = mOutRaw > mIn + 0.1
            ? (clipDur > 0 ? Math.min(clipDur, mOutRaw) : mOutRaw)
            : (clipDur > 0 ? clipDur : 0);
          const trimDur = mOut > mIn + 0.1 ? (mOut - mIn) : 0;
          const speed = applySpeed ? Math.max(0.1, Math.min(2.0, Number(item.speed) || 1)) : 1.0;
          const segFile = path.join(tmpDir, `seg-${String(i).padStart(3, '0')}.mp4`);
          const vf = `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,setpts=${(1 / speed).toFixed(5)}*(PTS-STARTPTS),fps=${fps},format=yuv420p`;

          const args = ['-hide_banner', '-loglevel', 'error', '-y'];
          if (mIn > 0) args.push('-ss', mIn.toFixed(3));
          // -t ANTES de -i limita a ENTRADA (depois de -i truncaria a saída em slow-motion!)
          if (trimDur > 0) args.push('-t', trimDur.toFixed(3));
          args.push('-i', srcFile);

          if (probe.hasAudio) {
            const atempo = buildAtempoChain(speed);
            args.push(
              '-vf', vf,
              '-af', `${atempo ? atempo + ',' : ''}aresample=48000:async=1`,
              '-map', '0:v:0', '-map', '0:a:0'
            );
          } else {
            const estOut = trimDur > 0 ? +(trimDur / speed).toFixed(3) : 0;
            if (estOut > 0) args.push('-f', 'lavfi', '-t', estOut.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
            else args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
            args.push('-vf', vf, '-map', '0:v:0', '-map', '1:a:0', '-shortest');
          }
          args.push(
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
            '-video_track_timescale', '90000', '-r', String(fps), '-g', String(fps * 2),
            '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
            '-movflags', '+faststart', '-f', 'mp4',
            segFile
          );

          const res = await this._runFfmpeg(args, {
            timeoutMs: 180000,
            onProc: (proc) => { job.currentProc = proc; },
          });
          if (job.canceled) throw new Error('CANCELED');
          if (!res.ok || !fs.existsSync(segFile)) {
            throw new Error(res.stderr || `Falha ao codificar clipe ${safeId}.`);
          }
          segFiles.push(segFile);
          if (trimDur > 0) totalOutDur += trimDur / speed;
          job.done = i + 1;
          job.percent = Math.round((job.done / Math.max(1, job.total)) * 88);
          job.progress = job.percent;
        }

        if (!segFiles.length) throw new Error('Nenhum clipe válido encontrado para compilar.');

        job.phase = 'concat';
        job.stage = 'Concatenando MP4 final…';
        job.percent = 92;
        job.progress = 92;
        const concatTxt = path.join(tmpDir, 'concat.txt');
        const lines = segFiles.map((fp) => `file '${fp.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
        await fsp.writeFile(concatTxt, lines.join('\n'), 'utf-8');

        const concatRes = await this._runFfmpeg([
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'concat', '-safe', '0', '-i', concatTxt,
          '-c', 'copy', '-movflags', '+faststart',
          outFile,
        ], {
          timeoutMs: 180000,
          onProc: (proc) => { job.currentProc = proc; },
        });
        if (job.canceled) throw new Error('CANCELED');
        if (!concatRes.ok || !fs.existsSync(outFile)) {
          throw new Error(concatRes.stderr || 'Falha ao concatenar MP4 final.');
        }
        const st = await fsp.stat(outFile);
        const realDur = await this.probeDuration(outFile);
        job.bytes = st.size;
        job.duration = +(realDur && realDur > 0 ? realDur : totalOutDur).toFixed(2);
        job.status = 'done';
        job.phase = 'done';
        job.stage = 'Concluído';
        job.percent = 100;
        job.progress = 100;
        job.finishedAt = Date.now();
      } catch (err) {
        if (job.canceled || err?.message === 'CANCELED') {
          job.status = 'canceled';
          job.stage = 'Cancelado';
        } else {
          job.status = 'error';
          job.error = String(err?.message || 'Erro ao compilar MP4.');
          job.stage = 'Erro';
        }
        job.finishedAt = Date.now();
        await fsp.unlink(outFile).catch(() => {});
      } finally {
        job.currentProc = null;
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    })();

    return { ok: true, jobId };
  }

  getExportJob(jobId) {
    const j = this.exportJobs.get(String(jobId || ''));
    if (!j) return null;
    return {
      ok: true,
      jobId: j.jobId,
      status: j.status,
      phase: j.phase,
      stage: j.stage,
      done: j.done,
      total: j.total,
      percent: j.percent,
      progress: j.progress,
      fileName: j.fileName,
      downloadUrl: j.status === 'done' ? `/api/replay/export/${encodeURIComponent(j.jobId)}/file` : null,
      fileUrl: j.status === 'done' ? `/api/replay/export/${encodeURIComponent(j.jobId)}/file` : null,
      bytes: j.bytes,
      duration: j.duration,
      error: j.error || '',
    };
  }

  getExportFile(jobId) {
    const j = this.exportJobs.get(String(jobId || ''));
    if (!j || j.status !== 'done' || !j.outFile) return null;
    const expDir = path.resolve(this.exportsDir);
    if (path.dirname(path.resolve(j.outFile)) !== expDir) return null;
    if (!fs.existsSync(j.outFile)) return null;
    return { outFile: j.outFile, fileName: j.fileName };
  }

  cancelExportJob(jobId) {
    const j = this.exportJobs.get(String(jobId || ''));
    if (!j) return { ok: false, error: 'Job não encontrado.' };
    if (j.status === 'running' || j.status === 'queued') {
      j.canceled = true;
      try { j.currentProc?.kill('SIGKILL'); } catch {}
      j.status = 'canceled';
      j.stage = 'Cancelado';
      j.finishedAt = Date.now();
    }
    return { ok: true, jobId: j.jobId, status: j.status };
  }

  async listClips() {
    const files = await fsp.readdir(this.dir).catch(() => []);
    const jsonFiles = files.filter((f) => f.endsWith('.json') && f !== 'replay-config.json' && f !== 'profile.json');
    const list = [];
    let catsByName = null;
    if (files.includes('profile.json')) {
      try {
        const pd = JSON.parse(await fsp.readFile(path.join(this.dir, 'profile.json'), 'utf-8'));
        if (Array.isArray(pd.categories)) {
          catsByName = new Map(pd.categories.map((c) => [String(c.name || '').toUpperCase(), c.id]));
        }
      } catch {}
    }
    if (!catsByName) {
      catsByName = new Map(DEFAULT_REPLAY_CATEGORIES.map((c) => [c.name.toUpperCase(), c.id]));
    }

    for (const jf of jsonFiles) {
      try {
        const content = await fsp.readFile(path.join(this.dir, jf), 'utf-8');
        const meta = JSON.parse(content);
        if (!meta?.id) continue; // configuração/arquivo estranho não é clipe
        if (!Array.isArray(meta.categoryIds)) {
          const guess = meta.tag ? catsByName.get(String(meta.tag).trim().toUpperCase()) : null;
          meta.categoryIds = guess ? [guess] : [];
        }
        try {
          if (files.includes(`${meta.id}.jpg`)) meta.thumbUrl = `/api/replay/thumb/${encodeURIComponent(meta.id)}`;
        } catch {}
        list.push(meta);
      } catch {}
    }

    // Ordena do mais recente para o mais antigo
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return list;
  }

  // Atualiza metadados editáveis do clipe (título, categorias, velocidade, lista, marcas). Não mexe no arquivo de vídeo.
  async updateClip(id, patch = {}) {
    const safeId = String(id || '').replace(/[^\w.-]/g, '');
    if (!safeId) return null;
    const jsonFile = path.join(this.dir, `${safeId}.json`);
    try {
      const meta = JSON.parse(await fsp.readFile(jsonFile, 'utf-8'));
      if (typeof patch.title === 'string' && patch.title.trim()) meta.title = patch.title.trim().slice(0, 120);
      if (typeof patch.tag === 'string') meta.tag = patch.tag.trim().slice(0, 40);
      if (Array.isArray(patch.categoryIds)) {
        meta.categoryIds = [...new Set(patch.categoryIds.map((x) => String(x || '').trim()).filter(Boolean))];
      }
      if (typeof patch.speed === 'number' && Number.isFinite(patch.speed)) {
        meta.speed = Math.max(0.05, Math.min(2.0, patch.speed));
      }
      if (typeof patch.listId === 'string' && patch.listId.trim()) meta.listId = patch.listId.trim().slice(0, 48);
      if (typeof patch.notes === 'string') meta.notes = patch.notes.trim().slice(0, 300);
      if (typeof patch.starred === 'boolean') meta.starred = patch.starred;
      if (patch.angleSlot === null || (Number.isInteger(patch.angleSlot) && patch.angleSlot >= 1 && patch.angleSlot <= 4)) meta.angleSlot = patch.angleSlot;
      if (typeof patch.camLabel === 'string') meta.camLabel = patch.camLabel.trim().slice(0, 40);
      if (typeof patch.eventGroupId === 'string') meta.eventGroupId = patch.eventGroupId.trim().slice(0, 64);
      if (patch.wallTime === null || (typeof patch.wallTime === 'number' && Number.isFinite(patch.wallTime))) meta.wallTime = patch.wallTime;
      if (patch.sports === null) meta.sports = null;
      else if (patch.sports && typeof patch.sports === 'object') meta.sports = sanitizeSportsMeta(patch.sports);
      if (patch.markIn === null || (typeof patch.markIn === 'number' && Number.isFinite(patch.markIn))) meta.markIn = patch.markIn;
      if (patch.markOut === null || (typeof patch.markOut === 'number' && Number.isFinite(patch.markOut))) meta.markOut = patch.markOut;
      await fsp.writeFile(jsonFile, JSON.stringify(meta, null, 2), 'utf-8');
      return meta;
    } catch {
      return null;
    }
  }

  // Remove clipes duplicados na pasta do perfil ativo (preserva o mais antigo e mescla categorias).
  async dedupeClips() {
    const clips = await this.listClips();
    const asc = [...clips].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const sizeOf = async (id) => {
      try { return (await fsp.stat(path.join(this.dir, `${id}.webm`))).size; } catch { return 0; }
    };
    const sizes = new Map();
    for (const c of asc) sizes.set(c.id, await sizeOf(c.id));

    const kept = [];
    const removedIds = [];
    for (const c of asc) {
      if (c.isContinuousMatch || c.inProgress) { kept.push(c); continue; }
      const cSize = sizes.get(c.id) || 0;
      const cIn = Number.isFinite(c.markIn) ? c.markIn : 0;
      const cOut = Number.isFinite(c.markOut) ? c.markOut : (c.duration || 0);
      const match = kept.find((k) => {
        if (k.isContinuousMatch || k.inProgress) return false;
        if ((k.angleSlot || c.angleSlot) && k.angleSlot !== c.angleSlot) return false;
        if (k.eventGroupId && c.eventGroupId && k.eventGroupId === c.eventGroupId && k.angleSlot !== c.angleSlot) return false;
        if ((k.sourceId || 'pgm') !== (c.sourceId || 'pgm')) return false;
        const kIn = Number.isFinite(k.markIn) ? k.markIn : 0;
        const kOut = Number.isFinite(k.markOut) ? k.markOut : (k.duration || 0);
        const sameDur = Math.abs((k.duration || 0) - (c.duration || 0)) <= 0.6;
        const sameMarks = Math.abs(kIn - cIn) <= 0.6 && Math.abs(kOut - cOut) <= 0.6;
        const closeTime = Math.abs((k.createdAt || 0) - (c.createdAt || 0)) <= 4500;
        const kSize = sizes.get(k.id) || 0;
        const sameBytes = cSize > 0 && kSize === cSize && sameDur;
        return sameBytes || (sameDur && sameMarks && closeTime);
      });
      if (match) {
        const mergedCats = [...new Set([...(match.categoryIds || []), ...(c.categoryIds || [])])];
        if (mergedCats.length !== (match.categoryIds || []).length) {
          match.categoryIds = mergedCats;
          await this.updateClip(match.id, { categoryIds: mergedCats });
        }
        await this.deleteClip(c.id);
        removedIds.push(c.id);
      } else {
        kept.push(c);
      }
    }
    return { ok: true, removed: removedIds.length, kept: kept.length, removedIds };
  }

  async _unlinkWithRetry(fp, attempts = 4) {
    for (let i = 0; i < attempts; i++) {
      try {
        await fsp.unlink(fp);
        return { removed: true };
      } catch (err) {
        if (err?.code === 'ENOENT') return { removed: false };
        if (i < attempts - 1 && (err?.code === 'EBUSY' || err?.code === 'EPERM' || err?.code === 'EACCES')) {
          await new Promise((r) => setTimeout(r, 80 * (i + 1)));
          continue;
        }
        return { removed: false, error: err };
      }
    }
    return { removed: false };
  }

  async deleteClipDetailed(id) {
    const rawId = String(id || '').trim();
    if (!rawId || rawId.includes('..') || rawId.includes('/') || rawId.includes('\\')) {
      return { ok: false, error: 'ID de clipe inválido.' };
    }
    const safeId = rawId.replace(/[^\w.-]/g, '').replace(/^\.+/, '');
    if (!safeId) return { ok: false, error: 'ID de clipe inválido.' };
    if (this.activeMatchSession?.id === safeId) {
      return { ok: false, busy: true, error: 'Não é possível excluir uma partida que está sendo gravada agora.' };
    }
    if (this._remuxingIds?.has(safeId)) {
      return { ok: false, busy: true, error: 'Partida finalizando índice de busca — aguarde alguns segundos.' };
    }

    const baseDir = path.resolve(this.dir);
    const exts = ['.webm', '.mp4', '.json', '.jpg', '-smooth.webm', '-smooth-video.webm', '.webm.remux.webm'];
    let removedFiles = 0;
    const failed = [];
    for (const ext of exts) {
      const fp = path.join(this.dir, `${safeId}${ext}`);
      if (path.dirname(path.resolve(fp)) !== baseDir) {
        return { ok: false, error: 'Caminho de clipe inválido.' };
      }
      const r = await this._unlinkWithRetry(fp);
      if (r.removed) removedFiles++;
      else if (r.error) failed.push(`${safeId}${ext} (${r.error.code || r.error.message})`);
    }
    if (failed.length) {
      return { ok: false, busy: true, error: `Arquivo em uso ou sem permissão: ${failed.join(', ')}`, removedFiles };
    }
    return { ok: true, removedFiles };
  }

  async deleteClip(id) {
    const r = await this.deleteClipDetailed(id);
    return !!r.ok;
  }
}
