// Edge real: contexto de idioma, eventos de analytics, vídeo sob demanda, rodapé, mobile e performance lab.
// Uso: node test/seo-layer-e2e.mjs
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LP = path.join(ROOT, 'landpage');
const OUT = path.join(ROOT, 'docs', 'ai', 'seo-preview');
fs.mkdirSync(OUT, { recursive: true });
const PORT = 8092;
const CDP = 9496;
const BASE = `http://127.0.0.1:${PORT}`;
let falhas = 0;
const ok = (n, c, i = '') => { if (!c) falhas++; console.log((c ? 'OK   ' : 'FALHA') + ' ' + n + (c ? '' : ' :: ' + String(i).slice(0, 400))); };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const srv = spawn(process.execPath, [path.join(LP, 'tools', 'serve.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore', windowsHide: true });
const perfil = path.join(os.tmpdir(), 'cd-seo-edge-' + crypto.randomBytes(3).toString('hex'));
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
  `--remote-debugging-port=${CDP}`, `--user-data-dir=${perfil}`, '--no-first-run', '--headless=new',
  '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: 'ignore', windowsHide: true });

try {
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) { await esperar(200); try { ready = (await fetch(BASE + '/')).ok; } catch {} }
  ok('preview local subiu', ready);
  if (!ready) throw new Error('preview não subiu');
  let target = null;
  for (let i = 0; i < 80 && !target; i++) { await esperar(250); try { target = (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} }
  if (!target) throw new Error('Edge CDP não abriu');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.on('open', r), ws.on('error', r)));
  let seq = 0; const pend = new Map(); const erros = [];
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') erros.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || 'erro');
  });
  const cmd = (method, params = {}) => new Promise((res) => { const id = ++seq; pend.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => {
    const r = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(String(r.result.exceptionDetails.exception?.description || '').slice(0, 400));
    return r.result?.result?.value;
  };
  const nav = async (url, wait = 900) => { await cmd('Page.navigate', { url: BASE + url }); await esperar(wait); };
  const waitFor = async (expr, ms = 6000) => { for (let i = 0; i < ms / 150; i++) { try { if (await ev(expr)) return true; } catch {} await esperar(150); } return false; };
  const events = () => ev(`Array.from(window.dataLayer || []).filter((a) => a && a[0] === 'event').map((a) => ({ name: a[1], params: a[2] || {} }))`);
  const shot = async (name) => { const r = await cmd('Page.captureScreenshot', { format: 'png' }); if (r.result?.data) fs.writeFileSync(path.join(OUT, name), Buffer.from(r.result.data, 'base64')); };

  await cmd('Page.enable'); await cmd('Runtime.enable');
  await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `window.__vit={lcp:0,cls:0};try{new PerformanceObserver((l)=>{for(const e of l.getEntries())window.__vit.lcp=Math.max(window.__vit.lcp,e.startTime)}).observe({type:'largest-contentful-paint',buffered:true});new PerformanceObserver((l)=>{for(const e of l.getEntries())if(!e.hadRecentInput)window.__vit.cls+=e.value}).observe({type:'layout-shift',buffered:true})}catch(e){}` });

  // 1) Página PT: página, eventos, vídeo, download, links e performance.
  erros.length = 0;
  await nav('/solucoes/igrejas/');
  ok('PT: html lang', (await ev('document.documentElement.lang')) === 'pt-BR', await ev('document.documentElement.lang'));
  ok('PT: um H1', (await ev('document.querySelectorAll("h1").length')) === 1);
  ok('PT: sem iframe antes do clique', (await ev('document.querySelectorAll("iframe").length')) === 0);
  ok('a11y: imagens com alt', (await ev('document.querySelectorAll("img:not([alt])").length')) === 0);
  ok('a11y: skip link + main + um H1', (await ev(`!!document.querySelector('.skip-link') && !!document.querySelector('main#conteudo') && document.querySelectorAll('h1').length === 1`)) === true);
  ok('a11y: botão de vídeo com nome acessível', (await ev(`!!document.querySelector('.seo-video-play')?.getAttribute('aria-label')`)) === true);
  ok('desktop: sem overflow horizontal', (await ev('document.documentElement.scrollWidth <= window.innerWidth + 1')) === true, await ev('({sw: document.documentElement.scrollWidth, iw: window.innerWidth})'));
  const evs0 = await events();
  const pv = evs0.find((e) => e.name === 'solution_page_view');
  ok('PT: solution_page_view', !!pv && pv.params.content_type === 'solution' && pv.params.content_slug === 'churches' && pv.params.language === 'pt-BR' && pv.params.audience === 'churches' && pv.params.platform === 'web' && pv.params.software_version === '2.1.81', JSON.stringify(pv || evs0));
  // intercepta cliques de link no bubble para medir sem navegar
  await ev(`window.__navBlock = true; document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[data-track-link]'); if (window.__navBlock && a) { e.preventDefault(); e.stopPropagation(); } }, false); true`);
  await ev(`document.querySelector('a[data-track-link="download"][data-cta-position="hero"]').click(); true`);
  await esperar(350);
  const evs1 = await events();
  const dl = evs1.find((e) => e.name === 'download_click');
  ok('PT: download_click com cta_position/content_type', !!dl && dl.params.cta_position === 'hero' && dl.params.content_type === 'solution' && dl.params.content_slug === 'churches', JSON.stringify(dl || evs1.filter((e) => e.name === 'download_click')));
  await ev(`document.querySelector('a[data-track-link="github"]').click(); true`);
  await esperar(250);
  ok('PT: github_click', (await events()).some((e) => e.name === 'github_click'), 'sem github_click');
  await ev(`document.querySelector('a[data-track-link="documentation"]').click(); true`);
  await esperar(200);
  ok('PT: documentation_click', (await events()).some((e) => e.name === 'documentation_click'), 'sem documentation_click');
  await ev(`document.querySelector('a[data-track-link="community"]').click(); true`);
  await esperar(200);
  ok('PT: community_click', (await events()).some((e) => e.name === 'community_click'), 'sem community_click');
  // vídeo sob demanda
  await ev(`document.querySelector('.seo-video-play').click(); true`);
  await esperar(700);
  ok('PT: video_play', (await events()).some((e) => e.name === 'video_play' && e.params.video_id === '6tBYiZorCRc'), JSON.stringify((await events()).filter((e) => e.name.startsWith('video'))));
  ok('PT: iframe youtube-nocookie criado após clique', (await ev(`(() => { const f = document.querySelector('iframe'); return f && /youtube-nocookie\\.com\\/embed\\/6tBYiZorCRc/.test(f.src); })()`)) === true, await ev('document.querySelector("iframe")?.src || "sem iframe"'));
  const perf = await ev(`({ nav: performance.getEntriesByType('navigation')[0] ? { dcl: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd), load: Math.round(performance.getEntriesByType('navigation')[0].loadEventEnd) } : {}, lcp: Math.round(window.__vit.lcp), cls: Number(window.__vit.cls.toFixed(4)), resources: performance.getEntriesByType('resource').length, bytes: Math.round(performance.getEntriesByType('resource').reduce((s, r) => s + (r.transferSize || 0), 0)) })`);
  ok('PT: LCP lab < 2,5 s', perf.lcp > 0 && perf.lcp < 2500, JSON.stringify(perf));
  ok('PT: CLS lab < 0,1', perf.cls < 0.1, JSON.stringify(perf));
  console.log('     performance lab:', JSON.stringify(perf));
  await cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await nav('/solucoes/igrejas/');
  await shot('pt-solucoes-igrejas-desktop.png');

  // 2) Troca de idioma preservando o contexto: clicar no ES deve ir para /es/soluciones/iglesias/.
  const langHref = await ev(`document.querySelector('a[data-track-link="language"][data-lang-target="es"]').getAttribute('href')`);
  ok('PT: link de idioma ES aponta para a página equivalente', langHref === '/es/soluciones/iglesias/', langHref);
  await ev(`(() => { const a = document.querySelector('a[data-track-link="language"][data-lang-target="es"]'); a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); }, { once: true }); a.click(); })(); true`);
  await esperar(300);
  ok('PT: language_change com target_language', (await events()).some((e) => e.name === 'language_change' && e.params.target_language === 'es' && e.params.cta_position === 'language-switch'), JSON.stringify((await events()).filter((e) => e.name === 'language_change')));
  await ev(`window.__navBlock = false; document.querySelector('a[data-track-link="language"][data-lang-target="es"]').click(); true`);
  await esperar(1100);
  ok('troca de idioma: URL ES equivalente', (await ev('location.pathname')) === '/es/soluciones/iglesias/', await ev('location.href'));
  ok('troca de idioma: html lang es', (await ev('document.documentElement.lang')) === 'es', await ev('document.documentElement.lang'));
  const esEvs = await events();
  ok('ES: solution_page_view language es', esEvs.some((e) => e.name === 'solution_page_view' && e.params.language === 'es' && e.params.content_slug === 'churches'), JSON.stringify(esEvs[0] || {}));
  ok('ES: rodapé Soluções aponta para /es/soluciones/', (await ev(`Array.from(document.querySelectorAll('#site-footer a')).some((a) => a.getAttribute('href') === '/es/soluciones/')`)) === true);
  ok('ES: link EN equivalente', (await ev(`document.querySelector('a[data-track-link="language"][data-lang-target="en"]')?.getAttribute('href')`)) === '/en/solutions/iglesias/'.replace('iglesias', 'churches'), await ev(`document.querySelector('a[data-track-link="language"][data-lang-target="en"]')?.getAttribute('href')`));
  await nav('/es/soluciones/iglesias/');
  await shot('es-soluciones-iglesias-desktop.png');

  // 3) EN: sem vídeo oficial em inglês; nota honesta, sem embed.
  await nav('/en/solutions/churches/');
  ok('EN: html lang en', (await ev('document.documentElement.lang')) === 'en');
  ok('EN: sem vídeo/iframe (não há demo oficial em inglês)', (await ev(`!document.querySelector('.seo-video-play') && !document.querySelector('iframe')`)) === true);
  ok('EN: nota de vídeo honesta', (await ev(`/official English (video|demo)|não há vídeo oficial em inglês|no official/i.test(document.querySelector('.seo-video-empty')?.textContent || '')`)) === true, await ev('document.querySelector(".seo-video-empty")?.textContent || ""'));
  ok('EN: rodapé Soluções aponta para /en/solutions/', (await ev(`Array.from(document.querySelectorAll('#site-footer a')).some((a) => a.getAttribute('href') === '/en/solutions/')`)) === true);
  await shot('en-solutions-churches-desktop.png');

  // 4) Comparativo + update de idioma EN/ES; guia; hub; redirect legado.
  await nav('/comparativos/alternativa-streamyard/');
  ok('comparativo: comparison_page_view', (await events()).some((e) => e.name === 'comparison_page_view' && e.params.content_type === 'comparison' && e.params.content_slug === 'streamyard-alternative'), JSON.stringify((await events())[0] || {}));
  ok('comparativo: tabela responsiva presente', (await ev(`!!document.querySelector('.seo-compare') && !!document.querySelector('.seo-table-wrap')`)) === true);
  ok('comparativo: fonte oficial do StreamYard', (await ev(`Array.from(document.querySelectorAll('.seo-sources a')).some((a) => /streamyard\\.com/.test(a.href))`)) === true);
  ok('comparativo: sem AggregateRating/Review no JSON-LD', (await ev(`(() => { const t = document.querySelector('script[type="application/ld+json"]')?.textContent || ''; return !/AggregateRating|"Review"/.test(t); })()`)) === true);
  await nav('/guias/como-transformar-radio-em-tv/');
  ok('guia: 12 passos', (await ev(`document.querySelectorAll('.seo-steps > li').length`)) === 12, await ev('document.querySelectorAll(".seo-steps > li").length'));
  ok('guia: guide_page_view', (await events()).some((e) => e.name === 'guide_page_view'), 'sem guide_page_view');
  await nav('/solucoes/');
  ok('hub: link para igrejas', (await ev(`Array.from(document.querySelectorAll('a')).some((a) => a.getAttribute('href') === '/solucoes/igrejas/')`)) === true);
  ok('hub: imprensa PDM visível (PT)', (await ev(`/Por Dentro de Minas/.test(document.body.textContent)`)) === true);
  await shot('pt-solucoes-hub-desktop.png');
  await nav('/alternativa-streamyard.html?lang=en');
  await esperar(900);
  ok('redirect legado EN cai no comparativo EN', (await ev('location.pathname')) === '/en/comparisons/streamyard-alternative/', await ev('location.href'));
  ok('redirect legado: sem exceções JS', erros.length === 0, erros.join(' | '));

  // 5) Mobile: sem overflow horizontal, menu abre, screenshot.
  await cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await nav('/solucoes/igrejas/');
  ok('mobile: sem overflow horizontal', (await ev('document.documentElement.scrollWidth <= window.innerWidth + 1')) === true, await ev('({sw: document.documentElement.scrollWidth, iw: window.innerWidth})'));
  ok('mobile: burger visível', (await ev(`(() => { const b = document.getElementById('burger'); return b && getComputedStyle(b).display !== 'none'; })()`)) === true);
  await shot('pt-solucoes-igrejas-mobile-fechado.png');
  await ev(`document.getElementById('burger').click(); true`);
  await esperar(250);
  ok('mobile: menu abre', (await ev(`document.getElementById('menu').classList.contains('open')`)) === true);
  ok('mobile: botão Comunidade visível no menu', (await ev(`(() => { const a = document.querySelector('#site-nav .seo-community'); return a && getComputedStyle(a).display !== 'none' && /Comunidade/.test(a.textContent); })()`)) === true);
  await shot('pt-solucoes-igrejas-mobile.png');
  ok('sem exceções JS no fluxo', erros.length === 0, erros.join(' | '));

  // 6) Site existente: o rodapé ganhou o link discreto "Soluções", localizado pelo i18n.
  await cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await nav('/', 1800);
  ok('site existente PT: rodapé tem link Soluções', await waitFor(`(() => { const a = document.getElementById('foot-solutions'); return a && a.textContent.trim() === 'Soluções' && a.getAttribute('href') === '/solucoes/'; })()`), await ev('document.getElementById("foot-solutions")?.outerHTML || "ausente"'));
  ok('site existente PT: botão Comunidade visível na navbar', await waitFor(`(() => { const a = document.getElementById('nav-community'); const s = a && a.querySelector('span'); return a && s && /Comunidade/.test(s.textContent) && getComputedStyle(s).display !== 'none' && a.getBoundingClientRect().width > 70; })()`), await ev('document.getElementById("nav-community")?.outerHTML || "ausente"'));
  ok('site existente PT: área de imprensa com as duas matérias', await waitFor(`(() => { const s = document.getElementById('imprensa'); if (!s) return false; const links = Array.from(s.querySelectorAll('a')).map((a) => a.href); return /O CastDeck na imprensa/.test(s.textContent) && links.some((u) => u.includes('sempreupdate.com.br/castdeck-local-alternativa-gratuita-streamyard')) && links.some((u) => u.includes('pordentrodeminas.com.br/noticias/2026/10/brasileiro-cria-software-gratuito-de-lives')); })()`), await ev('document.getElementById("imprensa")?.innerText || "ausente"'));
  ok('site existente PT: link para a sala de imprensa', await waitFor(`!!document.querySelector('#imprensa a[href="/imprensa/"]')`), 'link /imprensa/ ausente');
  await nav('/imprensa/', 1200);
  ok('sala de imprensa: duas matérias + kit + ficha', await waitFor(`(() => { const t = document.body.textContent; return /Sala de imprensa do CastDeck/.test(t) && /SempreUpdate/.test(t) && /Por Dentro de Minas/.test(t) && /Ficha rápida/.test(t) && !!document.querySelector('a[href="/imprensa/kit-castdeck.zip"]'); })()`), await ev('document.body.innerText.slice(0,300)'));
  await nav('/', 1800);
  await nav('/?lang=en', 1800);
  ok('site existente EN: link Soluções localizado e aponta para /en/solutions/', await waitFor(`(() => { const a = document.getElementById('foot-solutions'); return a && /Solutions/.test(a.textContent) && a.getAttribute('href') === '/en/solutions/'; })()`), await ev('document.getElementById("foot-solutions")?.outerHTML || "ausente"'));
  ok('site existente EN: botão Community visível', await waitFor(`(() => { const a = document.getElementById('nav-community'); const s = a && a.querySelector('span'); return a && s && /Community/.test(s.textContent) && getComputedStyle(s).display !== 'none'; })()`), await ev('document.getElementById("nav-community")?.outerHTML || "ausente"'));
  ok('site existente EN: imprensa traduzida', await waitFor(`(() => { const s = document.getElementById('imprensa'); return s && /CastDeck in the press/.test(s.textContent) && /Read article/.test(s.textContent); })()`), await ev('document.getElementById("imprensa")?.innerText || "ausente"'));
  await cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await nav('/?lang=pt', 1800);
  await ev(`document.getElementById('burger').click(); true`);
  await esperar(300);
  ok('site existente mobile: botão Comunidade visível', await waitFor(`(() => { const a = document.getElementById('nav-community'); const s = a && a.querySelector('span'); return a && s && /Comunidade/.test(s.textContent) && getComputedStyle(s).display !== 'none'; })()`), await ev('document.getElementById("nav-community")?.outerHTML || "ausente"'));
  ok('site existente mobile: sem overflow horizontal', (await ev('document.documentElement.scrollWidth <= window.innerWidth + 1')) === true, await ev('({sw: document.documentElement.scrollWidth, iw: window.innerWidth})'));
  ws.close();
} catch (e) {
  falhas++; console.log('FALHA exceção:', e.stack || e.message);
} finally {
  try { srv.kill('SIGKILL'); } catch {}
  try { edge.kill('SIGKILL'); } catch {}
  try { fs.rmSync(perfil, { recursive: true, force: true }); } catch {}
}
console.log(falhas ? `\nSEO_E2E_FAIL (${falhas})` : '\nSEO_E2E_OK');
process.exit(falhas ? 1 : 0);
