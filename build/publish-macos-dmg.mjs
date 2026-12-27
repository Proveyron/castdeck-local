#!/usr/bin/env node
// Downloads the optional macOS DMG built by the GitHub "macOS DMG" workflow,
// verifies its SHA-256 against SHA256SUMS.txt, uploads it to cast.flue.live and
// adds the macos-dmg artifact to releases.json/latest.json.
// The raw macos-arm64 / macos-x64 binaries and their updater are not changed.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const noDeploy = args.includes('--no-deploy');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = args.find((a) => /^\d+\.\d+\.\d+$/.test(a)) || pkg.version;
const repo = 'aloproducao2/castdeck-local';
const tag = `v${version}`;
const dmgName = `CastDeck-${version}-macos-universal.dmg`;
const dir = path.join(root, 'scratch', 'macos-dmg', version);
fs.mkdirSync(dir, { recursive: true });

const run = (cmd, list, opts = {}) => {
  const r = spawnSync(cmd, list, { cwd: root, stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} falhou (${r.status})`);
};

console.log(`[mac-dmg-site] baixando ${dmgName} e SHA256SUMS.txt do GitHub ${tag}...`);
run('gh', ['release', 'download', tag, '--repo', repo, '--pattern', dmgName, '--pattern', 'SHA256SUMS.txt', '--dir', dir, '--clobber']);
const dmgPath = path.join(dir, dmgName);
const sumsPath = path.join(dir, 'SHA256SUMS.txt');
if (!fs.existsSync(dmgPath)) throw new Error('DMG não encontrado no release: ' + dmgPath);
const line = fs.readFileSync(sumsPath, 'utf8').split(/\r?\n/).find((l) => l.includes(dmgName));
const expected = line?.match(/^([0-9a-f]{64})\s/i)?.[1]?.toLowerCase();
if (!expected) throw new Error('SHA256SUMS.txt não contém o DMG.');
const actual = crypto.createHash('sha256').update(fs.readFileSync(dmgPath)).digest('hex');
if (actual !== expected) throw new Error('SHA-256 do DMG não confere com SHA256SUMS.txt.');
console.log(`[mac-dmg-site] SHA-256 OK: ${actual}`);

const destDir = path.join(root, 'landpage', 'downloads', version);
fs.mkdirSync(destDir, { recursive: true });
const destFile = path.join(destDir, dmgName);
fs.copyFileSync(dmgPath, destFile);
const size = fs.statSync(destFile).size;

const relPath = path.join(root, 'landpage', 'releases.json');
const data = JSON.parse(fs.readFileSync(relPath, 'utf8'));
const rel = data.releases.find((r) => r.version === version);
if (!rel) throw new Error('Versão não encontrada em landpage/releases.json: ' + version);
const file = `downloads/${version}/${dmgName}`;
const artifact = {
  platform: 'macos-dmg',
  os: 'macos',
  label: 'macOS — DMG (Apple Silicon + Intel)',
  file,
  size,
  sha256: actual,
  builtAt: new Date().toISOString(),
  available: true,
};
const old = rel.artifacts.findIndex((a) => a.platform === 'macos-dmg');
if (old >= 0) rel.artifacts[old] = { ...rel.artifacts[old], ...artifact };
else {
  // Mantém a ordem: depois dos binários macos-arm64/x64 e antes do fechamento.
  const lastMac = rel.artifacts.map((a) => a.platform).lastIndexOf('macos-x64');
  rel.artifacts.splice(lastMac >= 0 ? lastMac + 1 : rel.artifacts.length, 0, artifact);
}
const note = 'macOS: nova opção de instalação com DMG universal (CastDeck.app) — arraste para Aplicativos; os binários macos-arm64 e macos-x64 continuam disponíveis';
if (!rel.notes.some((n) => /DMG universal/i.test(n))) rel.notes.push(note);
data.latestByPlatform = data.latestByPlatform || {};
data.latestByPlatform['macos-dmg'] = { version, file, size, sha256: actual };
data.generatedAt = new Date().toISOString();
fs.writeFileSync(relPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
const latestPath = path.join(root, 'landpage', 'latest.json');
let latest = {};
try { latest = JSON.parse(fs.readFileSync(latestPath, 'utf8')); } catch {}
latest = { ...latest, product: data.product || 'CastDeck Local', latest: data.latest, generatedAt: data.generatedAt, latestByPlatform: data.latestByPlatform };
fs.writeFileSync(latestPath, JSON.stringify(latest, null, 2) + '\n', 'utf8');
console.log(`[mac-dmg-site] ${file} (${(size / 1048576).toFixed(1)} MB) adicionado a releases.json/latest.json`);

if (!noDeploy) {
  console.log('[mac-dmg-site] publicando no site...');
  run(process.execPath, ['build/deploy.mjs']);
} else {
  console.log('[mac-dmg-site] --no-deploy: execute npm run deploy para publicar.');
}
