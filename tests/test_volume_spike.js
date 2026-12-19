// Quiet volume-spike scanner: wiring, filters, sort, coverage honesty.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const vs = fs.readFileSync(path.join(root, 'volume-spike.js'), 'utf8');
let fail = 0; const ok = (c, m) => { if (!c) { console.error('FAIL', m); fail++; } };
ok(index.includes('id="navVolume"') && index.includes('Extra Add-on') && index.includes('href="#extra-addon"') && index.includes('id="volumeView"') && index.includes('id="volumeRoot"'), 'nav + view');
ok(index.includes('volume-spike.js?v=7') && index.includes('volume-spike.css?v=5') && index.includes('app.js?v=33'), 'assets wired + cache-busted routing');

ok(index.includes('volume-spike.js?v=7') && index.includes('volume-spike.css?v=5') && index.includes('app.js?v=33'), 'assets wired + cache-busted routing');
ok(app.includes("volume: document.querySelector('#volumeView')"), 'showView hides other mains');
ok(app.includes("'extra-addon'].includes(raw)"), 'hash route');
ok(vs.includes('/api/volume_scan'), 'live scan endpoint');
ok(vs.includes('BSE.NS') && vs.includes('29 Sep 2026'), 'BSE example');
ok(vs.includes('northstar.v1.volumeSymbols') && vs.includes('northstar.v1.alerts'), 'watch/alert hooks');
// Pure filter/sort logic, extracted without a DOM.
global.window = {}; global.document = { querySelector: () => null, addEventListener: () => {}, readyState: 'loading' };
global.localStorage = { getItem: () => null, setItem: () => {} };
eval(vs.replace("document.addEventListener('DOMContentLoaded', build);", '').replace("if (document.readyState !== 'loading') build();", '').replace(/window\.addEventListener\('hashchange'[\s\S]*?\}\);/, ''));
const { filterEvents, sortEvents, dayColorOf, dayBadge, predictWith, probPct, displayedProb, probCell } = window.__volumeSpike;
const now = new Date().toISOString().slice(0, 10);
const rows = [
  { symbol: 'BSE.NS', name: 'BSE Limited', market: 'IN', date: now, multiple20: 7, dayChangePct: 3.3, direction: 'breakout', score: 60 },
  { symbol: 'AAOI', name: 'Applied Optoelectronics', market: 'US', date: now, multiple20: 4, dayChangePct: 0.5, direction: 'flat', score: 55 },
  { symbol: 'OLD', name: 'Old Co', market: 'US', date: '2020-01-01', multiple20: 9, dayChangePct: 0.1, direction: 'breakdown', score: 90 }
];
const base = { market: 'ALL', minMultiple: 3, maxDay: 3.5, days: 180, direction: 'ALL', query: '' };
ok(filterEvents(rows, base).length === 2, 'date window drops old');
ok(filterEvents(rows, { ...base, market: 'IN' })[0].symbol === 'BSE.NS', 'India filter');
ok(filterEvents(rows, { ...base, maxDay: 1 }).length === 1, 'flatness filter');
ok(filterEvents(rows, { ...base, minMultiple: 5 }).length === 1, 'multiple filter');
ok(sortEvents(rows, 'score', -1)[0].symbol === 'OLD', 'sort by score');
ok(dayColorOf(rows[0]) === 'green' && dayBadge(rows[0]).includes('▲ Green day +3.3%'), 'green badge');
ok(dayColorOf({ dayChangePct: -1.2 }) === 'red' && dayBadge({ dayChangePct: -1.2, closeVsOpenPct: -0.5 }).includes('▼ Red day -1.2%'), 'red badge');
ok(filterEvents(rows, { ...base, dayColor: 'green' }).length === 2 && filterEvents(rows, { ...base, dayColor: 'red' }).length === 0, 'day color filter');
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/volume-spikes.json'), 'utf8'));
ok(data.coverage && data.coverage.india.seed >= 100, 'india seed coverage stated');
const bse = data.events.find(e => e.symbol === 'BSE.NS' && e.date === '2026-09-29');
ok(bse && bse.dayColor === 'green' && bse.dayChangePct > 0, 'BSE green day in aggregate');
ok(vs.includes('Probability +20') && vs.includes('vsProb') && vs.includes('Kotak Mahindra') && vs.includes('not financial advice'), 'probability column + thesis');
ok(filterEvents([{ ...rows[0], probUp20: 0.42 }, { ...rows[1], probUp20: 0.2 }], { ...base, minProbUp: 0.35 }).length === 1, 'min probability filter');
const model = JSON.parse(fs.readFileSync(path.join(root, 'data/volume-model.json'), 'utf8'));
const kotak = data.events.find(e => e.symbol === 'KOTAKBANK.NS' && e.date === '2026-10-01');
ok(kotak && kotak.candleColor === 'red' && kotak.follow20Pct > 5, 'Kotak red candle breakout in aggregate');
const pred = predictWith(model.models.h20_persist, kotak);
ok(pred && Math.abs(pred.up + pred.flat + pred.down - 1) < 0.01 && pred.drivers.length, 'JS predict sums to 1 with drivers');
ok(probPct(0.396) === '39.6%' && probPct(0.4) === '40.0%', 'probabilities show one decimal');
ok(filterEvents([{ ...rows[0], probUp20: 0.396 }], { ...base, minProbUp: 0.4 }).length === 0, '39.6% excluded by 40%+ filter');
ok(filterEvents([{ ...rows[0], probUp20: 0.3996 }], { ...base, minProbUp: 0.4 }).length === 1 && probPct(0.3996) === '40.0%', 'displayed 40.0% passes 40%+ filter');
ok(probCell({ prediction: { h20: { up: 0.396, flat: 0.35, down: 0.254 }, provisional: false } }).includes('39.6% up'), 'prob cell one decimal');
ok(vs.includes('10:33 IST') && vs.includes('₹4,226') && vs.includes('+32.1%') && vs.includes('₹4,317.10') && vs.includes('+34.9%') && vs.includes('latest close in the scan'), 'BSE intraday vs close reconciled with timestamps');
ok(bse && Math.abs(bse.sincePct - 34.91) < 0.01 && Math.abs(bse.latestPrice - 4317.1) < 0.01, 'BSE since spike matches fetched close');
const vsCss = fs.readFileSync(path.join(root, 'volume-spike.css'), 'utf8');
ok(vs.includes('vs-company') && vs.includes('vs-ticker') && vsCss.includes('width:130px') && vsCss.includes('table-layout:fixed') && vsCss.includes('min-width:0') && vs.includes('vs-c-actions') && vs.includes('aria-label="Chart ' ) && vsCss.includes('white-space:normal'), 'company column narrow and wraps');
const rowSrc = vs.slice(vs.indexOf('function rowHtml'), vs.indexOf('function render'));
ok(vs.includes("['volume', 'Volume'], ['probUp20'") && rowSrc.indexOf('fmtVol(e.volume)') < rowSrc.indexOf('probCell(e)') && rowSrc.indexOf('probCell(e)') < rowSrc.indexOf('money(e)'), 'probability column immediately after volume');
console.log(fail ? `${fail} failures` : 'test_volume_spike PASS');
process.exit(fail ? 1 : 0);
