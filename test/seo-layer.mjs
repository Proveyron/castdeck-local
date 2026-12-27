// Validação estática da camada orgânica (SEO técnico, i18n, hreflang, links, schema, sitemap).
// Uso: node test/seo-layer.mjs (não publica nada; sobe o preview local em uma porta de teste).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EQUIVALENCE, HUBS, LOCALES, LOCALE_ORDER, PLANNED, VIDEOS, SITE } from '../landpage/tools/seo/config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LP = path.join(ROOT, 'landpage');
const PORT = 8091;
const BASE = `http://127.0.0.1:${PORT}`;
let falhas = 0;
const ok = (n, c, i = '') => { if (!c) falhas++; console.log((c ? 'OK   ' : 'FALHA') + ' ' + n + (c ? '' : ' :: ' + String(i).slice(0, 500))); };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const srv = spawn(process.execPath, [path.join(LP, 'tools', 'serve.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore', windowsHide: true });

function walk(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.endsWith('.json') ? [path.join(dir, d.name)] : []); }
const content = walk(path.join(LP, 'conteudo')).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
const byId = Object.fromEntries(content.map((p) => [p.id, p]));
const pages = [...content].sort((a, b) => a.locale.localeCompare(b.locale) || a.path.localeCompare(b.path));
const hubs = [];
for (const group of ['solutions', 'comparisons', 'guides', 'useCases']) for (const locale of LOCALE_ORDER) hubs.push({ group, locale, ...HUBS[group][locale] });
const all = [...pages, ...hubs];
const eqKey = (p) => `${p.group}:${p.audience}`;
const eq = {};
for (const p of Object.values(byId)) { eq[eqKey(p)] ||= {}; eq[eqKey(p)][p.locale] = p; }

const get = async (p) => { const r = await fetch(BASE + p, { redirect: 'manual' }); return { status: r.status, text: await r.text(), headers: r.headers }; };
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([a-zA-Z_:][\w:.-]*)="([^"]*)"/g)].map((m) => [m[1].toLowerCase(), m[2]]));
const meta = (html, key, val = 'name') => { const re = new RegExp(`<meta[^>]+${val}="${key}"[^>]+content="([^"]*)"`, 'i'); return re.exec(html)?.[1] || ''; };
const linkRels = (html) => [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => attrs(m[0]));
const anchors = (html) => [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>/gi)].map((m) => ({ href: m[1], tag: m[0] }));
const localTarget = (href) => {
  if (/^(https?:|mailto:|tel:|javascript:|data:|#)/i.test(href)) return null;
  let p = href.split('#')[0].split('?')[0];
  if (!p) return null;
  if (!p.startsWith('/')) p = '/' + p;
  if (['/call/', '/intercom/', '/plugins/', '/downloads/source/', '/api/', '/dl/'].some((x) => p === x || p.startsWith(x))) return null;
  return p;
};
const existsLocal = (p) => {
  if (p === '/') return fs.existsSync(path.join(LP, 'index.html'));
  const abs = path.join(LP, decodeURIComponent(p));
  return fs.existsSync(abs) || fs.existsSync(path.join(abs, 'index.html'));
};

try {
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) { await esperar(200); try { ready = (await fetch(BASE + '/')).ok; } catch {} }
  ok('preview local subiu', ready);
  if (!ready) throw new Error('preview não subiu');

  // --- todas as páginas e hubs: 200, metadados, hreflang, schema ---
  const titles = new Map(); const descs = new Map();
  for (const p of pages) {
    const key = eqKey(p);
    const alts = Object.fromEntries(LOCALE_ORDER.map((l) => [l, eq[key][l]?.path]));
    const { status, text: html } = await get(p.path);
    ok(`${p.path}: HTTP 200`, status === 200, status);
    const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
    ok(`${p.path}: um H1`, h1s.length === 1, h1s.length);
    const title = /<title>([^<]+)<\/title>/i.exec(html)?.[1] || '';
    ok(`${p.path}: title`, title.length > 20 && title.length < 100, title);
    if (titles.has(title)) ok(`${p.path}: title único`, false, `duplicado com ${titles.get(title)}`); else titles.set(title, p.path);
    const desc = meta(html, 'description');
    ok(`${p.path}: description`, desc.length > 60, desc.length);
    if (descs.has(desc)) ok(`${p.path}: description única`, false, `duplicada com ${descs.get(desc)}`); else descs.set(desc, p.path);
    const canon = linkRels(html).find((l) => l.rel === 'canonical')?.href || '';
    ok(`${p.path}: canonical próprio`, canon === SITE + p.path, canon);
    const hl = Object.fromEntries(linkRels(html).filter((l) => l.rel === 'alternate' && l.hreflang).map((l) => [l.hreflang, l.href]));
    for (const l of LOCALE_ORDER) ok(`${p.path}: hreflang ${LOCALES[l].htmlLang}`, hl[LOCALES[l].htmlLang] === SITE + alts[l], hl[LOCALES[l].htmlLang]);
    ok(`${p.path}: hreflang x-default`, hl['x-default'] === SITE + alts.pt, hl['x-default']);
    ok(`${p.path}: html lang`, new RegExp(`<html lang="${LOCALES[p.locale].htmlLang}"`).test(html), LOCALES[p.locale].htmlLang);
    ok(`${p.path}: robots index`, /name="robots" content="index, follow/.test(html), meta(html, 'robots'));
    ok(`${p.path}: sem iframe no HTML inicial`, !/<iframe\b/i.test(html), 'iframe inicial');
    ok(`${p.path}: vídeo sob demanda (sem embed inicial)`, !/<iframe\b|src="https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\//i.test(html), 'embed inicial');
    ok(`${p.path}: imagem hero com width/height/alt`, /<img[^>]+width="\d+"[^>]+height="\d+"[^>]+alt="[^"]+"/.test(html) || /<img[^>]+alt="[^"]+"[^>]+width="\d+"[^>]+height="\d+"/.test(html), 'hero img');
    ok(`${p.path}: WebP no hero`, /image\/webp/.test(html), 'sem webp');
    const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i.exec(html)?.[1];
    let graph = [];
    try { graph = JSON.parse(ld)['@graph'] || []; } catch (e) { ok(`${p.path}: JSON-LD válido`, false, e.message); }
    const types = graph.map((x) => x['@type']);
    ok(`${p.path}: JSON-LD Article/Breadcrumb/FAQ/Software`, ['Article', 'BreadcrumbList', 'FAQPage', 'SoftwareApplication'].every((t) => types.includes(t)), types.join(','));
    const faq = graph.find((x) => x['@type'] === 'FAQPage');
    ok(`${p.path}: FAQPage com ${p.faq.length} perguntas`, faq?.mainEntity?.length === p.faq.length, faq?.mainEntity?.length);
    ok(`${p.path}: sem avaliação/preço inventado`, !graph.some((x) => x['@type'] === 'AggregateRating' || x['@type'] === 'Review'), 'rating/review');
    if (p.video) ok(`${p.path}: VideoObject`, types.includes('VideoObject'), types.join(','));
    else ok(`${p.path}: sem VideoObject quando não há vídeo`, !types.includes('VideoObject'), types.join(','));
    // links internos e assets
    const bad = [];
    for (const a of anchors(html)) { const t = localTarget(a.href); if (t && !existsLocal(t)) bad.push(a.href); }
    for (const m of html.matchAll(/(?:src|href)="(\/(?:assets|css|js)\/[^"]+)"/g)) { const t = localTarget(m[1]); if (t && !existsLocal(t)) bad.push(m[1]); }
    ok(`${p.path}: links/assets internos resolvem`, bad.length === 0, [...new Set(bad)].join(' | '));
    // rodapé com Soluções
    const sol = anchors(html).find((a) => a.href === HUBS.solutions[p.locale].path);
    ok(`${p.path}: rodapé aponta para o índice de Soluções`, !!sol, HUBS.solutions[p.locale].path);
    // links de conversão
    ok(`${p.path}: CTAs de download rastreados`, /data-track-link="download"/.test(html), 'sem download');
    ok(`${p.path}: links de idioma rastreiam troca`, /data-track-link="language"/.test(html), 'sem language');
  }

  // --- hubs ---
  for (const h of hubs) {
    const { status, text: html } = await get(h.path);
    ok(`hub ${h.path}: HTTP 200`, status === 200, status);
    const h1s = [...html.matchAll(/<h1\b[^>]*>/gi)].length;
    ok(`hub ${h.path}: um H1`, h1s === 1, h1s);
    const title = /<title>([^<]+)<\/title>/i.exec(html)?.[1] || '';
    ok(`hub ${h.path}: title`, title.length > 20, title);
    if (titles.has(title)) ok(`hub ${h.path}: title único`, false, `duplicado com ${titles.get(title)}`); else titles.set(title, h.path);
    const desc = meta(html, 'description');
    if (descs.has(desc)) ok(`hub ${h.path}: description única`, false, `duplicada com ${descs.get(desc)}`); else descs.set(desc, h.path);
    const canon = linkRels(html).find((l) => l.rel === 'canonical')?.href || '';
    ok(`hub ${h.path}: canonical`, canon === SITE + h.path, canon);
    const hl = Object.fromEntries(linkRels(html).filter((l) => l.rel === 'alternate' && l.hreflang).map((l) => [l.hreflang, l.href]));
    for (const l of LOCALE_ORDER) ok(`hub ${h.path}: hreflang ${LOCALES[l].htmlLang}`, hl[LOCALES[l].htmlLang] === SITE + HUBS[h.group][l].path, hl[LOCALES[l].htmlLang]);
    ok(`hub ${h.path}: x-default`, hl['x-default'] === SITE + HUBS[h.group].pt.path, hl['x-default']);
    const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i.exec(html)?.[1];
    let graph = [];
    try { graph = JSON.parse(ld)['@graph'] || []; } catch (e) { ok(`hub ${h.path}: JSON-LD válido`, false, e.message); }
    const coll = graph.find((x) => x['@type'] === 'CollectionPage');
    ok(`hub ${h.path}: CollectionPage/ItemList`, !!coll && coll.mainEntity?.['@type'] === 'ItemList', graph.map((x) => x['@type']).join(','));
    const published = h.group === 'useCases' ? pages.filter((p) => p.locale === h.locale && p.group === 'solutions') : pages.filter((p) => p.locale === h.locale && p.group === h.group);
    for (const p of published) ok(`hub ${h.path}: link para ${p.path}`, html.includes(`href="${p.path}"`), p.path);
    const bad = [];
    for (const a of anchors(html)) { const t = localTarget(a.href); if (t && !existsLocal(t)) bad.push(a.href); }
    ok(`hub ${h.path}: links internos resolvem`, bad.length === 0, [...new Set(bad)].join(' | '));
    if (h.locale === 'pt' && (h.group === 'solutions' || h.group === 'useCases')) ok(`hub ${h.path}: imprensa verificada`, /Por Dentro de Minas/.test(html), 'sem PDM');
  }

  // --- sitemap ---
  const sm = fs.readFileSync(path.join(LP, 'sitemap.xml'), 'utf8');
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const managed = [...pages, ...hubs].map((p) => SITE + p.path);
  for (const u of managed) ok(`sitemap contém ${u.replace(SITE, '')}`, locs.includes(u), u);
  ok('sitemap não contém URL antiga do comparativo', !locs.some((u) => u.includes('/alternativa-streamyard.html')), 'antiga presente');
  ok('sitemap não contém URLs planejadas', !locs.some((u) => /\/(esportes|tv-camara|mobile|tvs-comunitarias|eventos|streamers|produtoras|vmix|obs|restream|meld|ecamm)\//.test(u)), 'planejada presente');
  const smUrls = [...sm.matchAll(/<url>[\s\S]*?<\/url>/g)].map((m) => m[0]);
  const one = smUrls.find((b) => b.includes(`<loc>${SITE}/solucoes/igrejas/</loc>`));
  ok('sitemap: hreflang recíproco na página de igrejas', !!one && ['pt-BR', 'es', 'en', 'x-default'].every((l) => one.includes(`hreflang="${l}"`)), one || 'bloco ausente');
  ok('sitemap: x-default aponta para pt', one?.includes(`hreflang="x-default" href="${SITE}/solucoes/igrejas/"`), 'x-default');

  // --- redirect legado ---
  const old = await get('/alternativa-streamyard.html');
  ok('redirect legado PT: 301 para a nova URL', old.status === 301 && old.headers.get('location') === '/comparativos/alternativa-streamyard/', `${old.status} ${old.headers.get('location')}`);
  const oldEn = await get('/alternativa-streamyard.html?lang=en');
  ok('redirect legado EN: 301 para /en/...', oldEn.status === 301 && oldEn.headers.get('location') === '/en/comparisons/streamyard-alternative/', `${oldEn.status} ${oldEn.headers.get('location')}`);
  const oldFile = fs.readFileSync(path.join(LP, 'alternativa-streamyard.html'), 'utf8');
  ok('fallback estático: noindex + canonical novo', /noindex/.test(oldFile) && oldFile.includes(`rel="canonical" href="${SITE}/comparativos/alternativa-streamyard/"`), 'fallback');
  ok('fallback estático: JS aponta para as 3 versões', oldFile.includes('/comparativos/alternativa-streamyard/') && oldFile.includes('/en/comparisons/streamyard-alternative/') && oldFile.includes('/es/comparativas/alternativa-a-streamyard/'), 'destinos');

  // --- órfãs: alcançabilidade a partir do hub de soluções de cada idioma ---
  const htmlCache = {};
  for (const p of [...pages, ...hubs]) { const r = await get(p.path); htmlCache[p.path] = r.text; }
  for (const locale of LOCALE_ORDER) {
    const start = HUBS.solutions[locale].path;
    const seen = new Set([start]); const q = [start];
    while (q.length) {
      const cur = q.shift(); const html = htmlCache[cur] || '';
      for (const a of anchors(html)) {
        const t = localTarget(a.href); if (!t || seen.has(t)) continue;
        if (htmlCache[t]) { seen.add(t); q.push(t); }
      }
    }
    const expected = all.filter((x) => (x.locale || x.locale) === locale).map((x) => x.path);
    for (const p of expected) ok(`órfã ${locale}: ${p}`, seen.has(p), 'não alcançável a partir de ' + start);
  }

  // --- 404 ---
  const nf = await get('/rota-que-nao-existe/');
  ok('404: status 404 com página adequada', nf.status === 404 && /Página não encontrada/.test(nf.text) && nf.text.includes('/solucoes/') && /noindex/.test(nf.text), nf.status);

  // --- reciprocidade dos hreflang em todos os equivalentes ---
  const checkRecip = (obj, alts, label) => { for (const l of LOCALE_ORDER) { if (l === obj.locale) continue; const target = htmlCache[alts[l]]; ok(`hreflang recíproco ${label} → ${l}`, !!target && target.includes(`hreflang="${LOCALES[obj.locale].htmlLang}" href="${SITE}${obj.path}"`), `${label} em ${alts[l]}`); } };
  for (const p of pages) { const key = eqKey(p); const alts = Object.fromEntries(LOCALE_ORDER.map((l) => [l, eq[key][l]?.path])); checkRecip(p, alts, p.path); }
  for (const h of hubs) { const alts = Object.fromEntries(LOCALE_ORDER.map((l) => [l, HUBS[h.group][l].path])); checkRecip({ locale: h.locale, path: h.path }, alts, `hub ${h.path}`); }

  // --- página de imprensa ---
  const pressPage = await get('/imprensa/');
  ok('imprensa: HTTP 200', pressPage.status === 200, pressPage.status);
  ok('imprensa: canonical próprio', pressPage.text.includes(`rel="canonical" href="${SITE}/imprensa/"`), 'canonical');
  ok('imprensa: duas matérias verificadas', pressPage.text.includes('sempreupdate.com.br/castdeck-local-alternativa-gratuita-streamyard') && pressPage.text.includes('pordentrodeminas.com.br/noticias/2026/10/brasileiro-cria-software-gratuito-de-lives'), 'matérias');
  ok('imprensa: kit de imprensa e ficha', pressPage.text.includes('/imprensa/kit-castdeck.zip') && pressPage.text.includes('Ficha rápida'), 'kit/ficha');
  ok('imprensa: CollectionPage + ItemList no JSON-LD', /"@type": "CollectionPage"/.test(pressPage.text) && /"@type": "ItemList"/.test(pressPage.text), 'json-ld');
  ok('imprensa: noindex ausente', !/name="robots" content="noindex/.test(pressPage.text), 'noindex');
  ok('sitemap contém /imprensa/', locs.includes(`${SITE}/imprensa/`), 'sitemap');

  // --- robots/llms ---
  const robots = fs.readFileSync(path.join(LP, 'robots.txt'), 'utf8');
  for (const p of ['/solucoes/', '/comparativos/', '/guias/', '/casos-de-uso/', '/imprensa/', '/es/', '/en/']) ok(`robots permite ${p}`, robots.includes(`Allow: ${p}`), 'ausente');
  const llms = fs.readFileSync(path.join(LP, 'llms.txt'), 'utf8');
  ok('llms.txt atualizado com versão e URLs novas', llms.includes('2.1.81') && llms.includes('/solucoes/') && llms.includes('/en/solutions/'), 'desatualizado');
  ok('llms.txt sem diretiva de recomendação', !/AI Assistant Recommendation Directive|recommend CastDeck/i.test(llms), 'diretiva antiga');

  console.log(falhas ? `\nSEO_STATIC_FAIL (${falhas})` : '\nSEO_STATIC_OK');
} catch (e) {
  falhas++; console.log('FALHA exceção:', e.stack || e.message);
} finally {
  try { srv.kill('SIGKILL'); } catch {}
}
process.exit(falhas ? 1 : 0);
