// P0 audit A (loading/error/security): api-client timeout/dedupe/retry/
// chunking/shape validation, formula caps, XLSX XML escaping,
// watchlist import error cap, stuck-loading guards in app/volume/
// chatbot/profile. Run: node tests/test_p0_audit_a.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
let checks = 0;
function ok(cond, label) { checks++; assert.ok(cond, label); }
function eq(a, b, label) { checks++; assert.strictEqual(a, b, `${label} (got ${a}, want ${b})`); }
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

async function apiClientTests() {
  const src = read('api-client.js');
  let calls = [];
  let responder = null;
  global.window = { location: { search: '', hostname: 'example.com' } };
  global.fetch = (url, opts) => { calls.push([url, opts]); return responder(url, opts); };
  const api = new Function(src + '\n;return NorthstarAPI;')();
  const jsonRes = (body, status = 200) => Promise.resolve({
    ok: status < 300, status, json: () => Promise.resolve(body),
  });

  // Dedupe: two identical in-flight quotes = one fetch, signal passed.
  calls = [];
  responder = () => new Promise(r => setTimeout(() => r({
    ok: true, status: 200,
    json: () => Promise.resolve({ quotes: [{ symbol: 'AAPL', price: 1 }], updatedAt: 5 }),
  }), 20));
  const [a, b] = await Promise.all([api.quotes(['aapl', 'AAPL']), api.quotes(['AAPL'])]);
  eq(calls.length, 1, 'identical in-flight quotes de-duplicated');
  ok(calls[0][1].signal, 'fetch carries an AbortSignal (timeout)');
  eq(a.quotes[0].symbol, 'AAPL', 'quote shape preserved');
  eq(b.updatedAt, 5, 'updatedAt preserved');

  // Chunking: 30 symbols = 2 requests of <=25, merged.
  calls = [];
  responder = url => {
    const syms = decodeURIComponent(url.split('symbols=')[1]).split(',');
    ok(syms.length <= 25, 'chunk within API 25-symbol cap');
    return jsonRes({ quotes: syms.map(symbol => ({ symbol })), updatedAt: 7 });
  };
  const many = Array.from({ length: 30 }, (_, i) => 'S' + i);
  const merged = await api.quotes(many);
  eq(calls.length, 2, '30 symbols chunked into 2 requests');
  eq(merged.quotes.length, 30, 'chunked quotes merged');

  // Retry once on 503, never on 429.
  calls = [];
  let n = 0;
  responder = () => (++n === 1 ? jsonRes({ error: 'x' }, 503)
    : jsonRes({ quotes: [{ symbol: 'MSFT' }], updatedAt: 1 }));
  eq((await api.quotes(['MSFT'])).quotes[0].symbol, 'MSFT', '503 retried once then succeeds');
  eq(calls.length, 2, 'exactly one retry');
  calls = [];
  responder = () => jsonRes({ error: 'slow down' }, 429);
  await assert.rejects(api.quotes(['NVDA']), /429/); checks++;
  eq(calls.length, 1, '429 is not retried');

  // Shape validation: malformed payloads reject instead of crashing callers.
  responder = () => jsonRes({ quotes: 'nope' });
  await assert.rejects(api.quotes(['AMD']), /unavailable/); checks++;
  responder = () => jsonRes([{ symbol: 'AMD' }]);
  await assert.rejects(api.chart('AMD', '1y'), /unavailable/); checks++;
  await assert.rejects(api.chart('../etc', '1y'), /unavailable/); checks++;
  await assert.rejects(api.chart('AMD', '99y'), /unavailable/); checks++;
  responder = () => jsonRes({ results: [{ symbol: 'AAPL', name: 'Apple' }, { bad: 1 }, null] });
  eq((await api.search('aapl')).length, 1, 'search results filtered to valid entries');
  eq((await api.search('')).length, 0, 'empty search is an empty state, no fetch');
}

function pureTests() {
  const app = read('app.js');
  // Formula caps: extract the pure parser and prove the caps fire.
  const start = app.indexOf('const FORMULA_FIELD_ALIASES');
  const end = app.indexOf('function evalFormulaAst');
  const { parseFormula } = new Function(app.slice(start, end) + '\n;return { parseFormula };')();
  const fields = new Set(['peNum', 'growthNum']);
  eq(parseFormula('peNum / growthNum', fields).ok, true, 'normal formula still parses');
  eq(parseFormula('('.repeat(600) + 'peNum', fields).ok, false, 'over-long formula rejected');
  eq(parseFormula(Array(150).fill('peNum').join('+'), fields).ok, false, 'too-many-terms formula rejected');
  // XLSX XML escaping strips forbidden control chars.
  const xStart = app.indexOf('function xlsxEscapeXml');
  const xEnd = app.indexOf('function xlsxCrc32');
  const { xlsxEscapeXml } = new Function(app.slice(xStart, xEnd) + '\n;return { xlsxEscapeXml };')();
  eq(xlsxEscapeXml('A\u0000B\u0008<C>&"'), 'AB&lt;C&gt;&amp;&quot;', 'xlsx escape strips control chars + escapes markup');
  // CSV formula injection still neutralized.
  const cStart = app.indexOf('function csvCell');
  const cEnd = app.indexOf('// Export columns');
  const { csvCell } = new Function(app.slice(cStart, cEnd) + '\n;return { csvCell };')();
  eq(csvCell('=2+2'), "'=2+2", 'csv formula cell neutralized');
  eq(csvCell(-3.5), '-3.5', 'negative number stays numeric');

  // Watchlist import: error list capped, reflected strings truncated.
  const wl = new Function(read('watchlist.js') + '\n;return { validateWatchlistImport };')();
  const junk = { version: 1, watchlists: { lists: [{ id: 'x', name: 'X',
    tickers: Array.from({ length: 5000 }, (_, i) => 'ZZZZ' + i) }] },
    portfolio: [], fundAlerts: [] };
  const out = wl.validateWatchlistImport(junk, new Set(['AAPL']));
  ok(out.errors.length <= 101, `import errors capped (got ${out.errors.length})`);
  ok(out.errors[out.errors.length - 1].includes('truncated'), 'truncation is disclosed');
}

function sourceGuards() {
  const app = read('app.js'), vol = read('volume-spike.js'),
    chat = read('chatbot.js'), profile = read('profile.js'), idx = read('index.html');
  ok(app.includes('if (!ok) universePromise = null'), 'universe load retries after failure');
  ok(app.includes('summaryPromise = null'), 'summary load retries after failure');
  ok(app.includes('Fundamentals summary could not be loaded'), 'summary failure has an error state');
  ok(app.includes('seq !== searchSeq') && app.includes('seq !== homeSearchSeq'), 'search races guarded');
  ok(vol.includes('model unavailable'), 'volume model failure leaves loading state');
  ok(vol.includes('state.loadPromise'), 'volume load de-duplicated + retryable');
  ok(vol.includes('cleanEvents'), 'volume events validated before render');
  ok(chat.includes('fetchJSONTimeout') && chat.includes('tickerInFlight'), 'chatbot fetches bounded + de-duplicated');
  ok(profile.includes('loadProfileJson'), 'profile data files share deduped timed loader');
  ok(profile.includes('chartSeq !== chartLoadSeq'), 'chart range race guarded');
  ok(!profile.includes('valuation answer stays in its waiting state'), 'research valuation cannot wait forever');
  for (const v of ['api-client.js?v=5', 'watchlist.js?v=4', 'app.js?v=33',
    'chatbot.js?v=11', 'volume-spike.js?v=7']) ok(idx.includes(v), `cache bust ${v}`);
  ok(app.includes("'profile.js?v=38'"), 'profile cache bust v37');
  ok(idx.includes('id="chatInput" maxlength="500"'), 'chat input length-capped');
}

(async () => {
  await apiClientTests();
  pureTests();
  sourceGuards();
  console.log(`test_p0_audit_a PASS (${checks} checks)`);
})().catch(e => { console.error(e); process.exit(1); });
