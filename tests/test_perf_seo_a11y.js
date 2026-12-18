// Perf/SEO/a11y (Dec 17 2026): CLS reserves, async noncritical CSS,
// deferred universe JSON, icon subset, meta/llms/agent manifest, headers,
// th scope/aria-sort. Version-agnostic on cache-bust numbers.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const R = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(R, f), 'utf8');
const html = read('index.html'), app = read('app.js'), styles = read('styles.css'),
  fixes = read('fixes.css'), boot = read('v2-boot.js');
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); };
// SEO / discovery
ok(/<meta name="description" content="[^"]{80,}"/.test(html), 'meta description');
ok(html.includes('rel="canonical"') && html.includes('og:title'), 'canonical + og');
ok(read('llms.txt').includes('# Northstar') && read('llms.txt').includes('/api/search'), 'llms.txt');
const agent = JSON.parse(read('.well-known/agent.json'));
ok(agent.name.includes('Northstar') && agent.endpoints.length >= 4, 'agent manifest');
ok(read('robots.txt').includes('Sitemap:'), 'robots + sitemap ref');
ok(read('sitemap.xml').includes('<loc>https://northstarusstockscreener.vercel.app/</loc>'), 'sitemap');
// CSP meta: frame-ancestors removed (ignored in meta), header keeps it
ok(!/http-equiv="Content-Security-Policy"[^>]*frame-ancestors/.test(html), 'no frame-ancestors in meta CSP');
const vercel = JSON.parse(read('vercel.json'));
const global = vercel.headers.find(h => h.source === '/(.*)').headers;
const hdr = k => (global.find(h => h.key === k) || {}).value || '';
ok(hdr('Content-Security-Policy').includes("frame-ancestors 'none'"), 'CSP header frame-ancestors');
ok(hdr('Strict-Transport-Security').includes('max-age=31536000'), 'HSTS header');
ok(JSON.stringify(vercel).includes('top-holders'), 'top-holders cache rule');
// Render-blocking: only styles+fixes blocking; fonts/search/profile/v2 async
ok(/rel="stylesheet" href="styles\.css\?v=\d+"/.test(html), 'styles blocking');
ok(/rel="stylesheet" href="fixes\.css\?v=\d+"/.test(html), 'fixes blocking');
for (const f of ['search.css', 'profile.css', 'v2.css', 'v2-screener.css'])
  ok(new RegExp(`rel="preload" as="style" data-async-css[^>]*href="${f.replace('.', '\\.')}\\?v=\\d+"`).test(html), f + ' async');
ok(html.includes('fonts.googleapis.com') && html.includes('data-async-css') && html.includes('display=swap'), 'fonts async + swap');
ok(boot.includes("look==='v2'") && boot.includes('data-v2-css'), 'v2 sheets blocking in V2 only');
ok(boot.includes('DOMContentLoaded'), 'async-css fallback swap');
// Icons: subset, not the 511KB bundle; every used icon present
ok(html.includes('vendor/lucide-subset.js?v=') && !html.includes('lucide.min.js'), 'icon subset loaded');
const subset = read('vendor/lucide-subset.js');
ok(subset.length < 20000, 'subset under 20KB: ' + subset.length);
const used = new Set([...(html + app + read('chatbot.js') + read('v2.js') + read('v2-screener.js')).matchAll(/data-lucide="([a-z0-9-]+)"/g)].map(m => m[1]));
for (const name of used) ok(subset.includes(`"${name}"`), 'icon in subset: ' + name);
// CLS reserves + composited animation
for (const sel of ['.home-cards{min-height', '.home-card{min-height', '.top-actions{min-width', '.filter-toggle{min-height', '.table-footer{min-height'])
  ok((styles + fixes).includes(sel), 'CLS reserve ' + sel);
ok(styles.includes('@keyframes nerd-bob{0%,100%{transform:') && !/@keyframes nerd-bob\{[^}]*margin/.test(styles), 'nerd-bob transform only');
ok(fixes.includes('size-adjust'), 'font metric fallback');
// Deferred data: universe only for data views, ownership on demand, chunked
ok(app.includes('function ensureUniverse()'), 'ensureUniverse');
ok(!/loadUniverse\(\); refreshStrip\(\);/.test(app), 'no eager universe+strip on home');
ok(app.includes("['screener', 'watchlists', 'portfolio', 'discover'].includes(name)) ensureUniverse()"), 'showView loads universe');
ok(!app.includes('loadOwnership();\n  } catch'), 'no eager ownership after summary');
ok(app.includes('await yieldToMain()') && app.includes('chunkStart += 700'), 'summary chunked/yielding');
ok(app.includes('navigator.modelContext'), 'guarded WebMCP');
// A11y table headers
const ths = [...html.matchAll(/<th [^>]*data-sort=[^>]*>/g)];
ok(ths.length >= 30 && ths.every(m => m[0].includes('scope="col"') && m[0].includes('aria-sort=')), 'th scope+aria-sort: ' + ths.length);
ok(app.includes("th.setAttribute('aria-sort'") && app.includes("th.setAttribute('aria-hidden', 'true')"), 'aria-sort/aria-hidden managed');
ok(html.includes('chatbot.js?v=') && html.includes('v2-screener.js?v='), 'chatbot + v2 screener preserved');
console.log(`test_perf_seo_a11y.js PASS (${n} checks)`);
