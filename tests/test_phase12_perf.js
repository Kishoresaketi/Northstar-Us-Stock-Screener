#!/usr/bin/env node
// Phase 12 (performance + testing hardening): the optimizations and
// the test gaps the master plan lists that earlier suites did not
// cover — percentile-rank equivalence after the binary-search change,
// pagination edges, sorting stability/nulls/negatives, XSS escaping of
// user text, api-client failure shapes, the lazy profile loader, and
// cache/responsive wiring pins. AND/OR logic and financial formulas
// are already covered (test_screener_filters.js, test_dcf.js,
// test_scoring.js) and are not duplicated here.
//
// Run:  node tests/test_phase12_perf.js
// No 'use strict': extracted functions land in this scope via eval,
// same pattern as test_screener_filters.js.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extract(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in app.js`);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}
function extractLiteral(name, open) {
  const start = src.indexOf(`const ${name} = ${open}`);
  if (start < 0) throw new Error(`const ${name} not found in app.js`);
  let i = src.indexOf(open, start);
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === open) depth++;
    else if (src[i] === close) { depth--; if (depth === 0) return src.slice(src.indexOf(open, start), i + 1); }
  }
  throw new Error(`unbalanced literal in ${name}`);
}

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`);
}
function checkDeep(actual, expected, label) {
  checks++;
  assert.deepStrictEqual(actual, expected, label);
}
function checkHas(haystack, needle, label) {
  checks++;
  assert.ok(haystack.includes(needle), `${label}: missing ${JSON.stringify(needle)}`);
}
function checkLacks(haystack, needle, label) {
  checks++;
  assert.ok(!haystack.includes(needle), `${label}: must not contain ${JSON.stringify(needle)}`);
}

// Free variables the extracted functions read from app.js scope.
let ownershipLoaded = true;
let sortKey = 'cap';
let sortDir = 'desc';
let currentPage = 1;
const SORT_NUM = eval('(' + extractLiteral('BASE_SORT_NUM', '{') + ')');
const DEFAULT_WEIGHTS = eval('(' + extractLiteral('DEFAULT_WEIGHTS', '{') + ')');
const SCORE_INPUTS = eval('(' + extractLiteral('SCORE_INPUTS', '{') + ')');
const CAP_BUCKETS = eval('(' + extractLiteral('CAP_BUCKETS', '[') + ')');
for (const name of ['percentileRank', 'percentileRankSorted', 'normalizeWeights',
  'computeScores', 'capBucketOf', 'passesFilters', 'evalRule', 'evalFilterGroup', 'sortRows',
  'pageLabels', 'escapeHtml', 'loadProfileScripts']) {
  eval(extract(name));
}

// --- percentileRankSorted == percentileRank, exactly -----------------
// Deterministic pseudo-random lists with heavy ties, negatives and
// singletons: the binary search must reproduce the scan's
// (below + equal / 2) / length value bit for bit.
let seed = 1234567;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
for (let trial = 0; trial < 60; trial++) {
  const n = [0, 1, 2, 5, 37, 500][trial % 6];
  const values = Array.from({ length: n }, () => Math.round((rnd() - 0.4) * 10) / 2);
  const sorted = [...values].sort((a, b) => a - b);
  for (const probe of [-5, -0.5, 0, 0.5, 2, 99]) {
    check(percentileRankSorted(sorted, probe), percentileRank(values, probe),
      `rank equivalence n=${n} probe=${probe}`);
  }
}
check(percentileRankSorted([1, 2, 3], null), null, 'sorted rank of null is null');
check(percentileRankSorted([1, 2, 3], NaN), null, 'sorted rank of NaN is null');
check(percentileRankSorted([], 1), null, 'sorted rank of empty list is null');

// --- computeScores unchanged by the Phase 12 rewrite -----------------
// Reference: the pre-Phase-12 algorithm (full-scan ranks, universe
// fallback for sectors under 5), reimplemented here from the spec.
function referenceScores(stocks, weights) {
  const w = normalizeWeights(weights);
  const totalWeight = Object.values(w).reduce((a, b) => a + b, 0);
  const lists = {};
  for (const inputs of Object.values(SCORE_INPUTS)) {
    for (const input of inputs) {
      const entry = { universe: [], sectors: {} };
      for (const stock of stocks) {
        const v = input.get(stock);
        if (v == null || !Number.isFinite(v)) continue;
        entry.universe.push(v);
        const sec = stock.sector || 'all';
        (entry.sectors[sec] = entry.sectors[sec] || []).push(v);
      }
      lists[input.key] = entry;
    }
  }
  return stocks.map(stock => {
    let weighted = 0; let weightSum = 0; let present = 0; let total = 0;
    for (const [factor, inputs] of Object.entries(SCORE_INPUTS)) {
      let sum = 0; let n = 0;
      for (const input of inputs) {
        total++;
        const value = input.get(stock);
        if (value == null || !Number.isFinite(value)) continue;
        const entry = lists[input.key];
        const sectorList = entry.sectors[stock.sector || 'all'] || [];
        const rank = percentileRank(sectorList.length >= 5 ? sectorList : entry.universe, value);
        if (rank == null) continue;
        sum += input.dir === 'low' ? 100 - rank : rank;
        n++; present++;
      }
      if (n) { weighted += (sum / n) * (w[factor] || 0); weightSum += w[factor] || 0; }
    }
    return {
      scoreNum: weightSum > 0 ? weighted / weightSum : null,
      confidence: totalWeight > 0 ? weightSum / totalWeight : 0,
      inputs: `${present} of ${total} inputs`,
    };
  });
}
function scoreStock(i, sector) {
  return {
    ticker: 'T' + i, sector,
    roeNum: i % 7 === 0 ? null : (rnd() - 0.3), roceNum: rnd() - 0.2,
    growthNum: rnd() - 0.4, peNum: i % 5 === 0 ? null : rnd() * 60 - 10,
    priceNum: rnd() * 400, bvNum: rnd() * 80 - 5,
    changeNum: rnd() * 8 - 4, debtNum: rnd() * 4,
  };
}
// Mix of a big sector (ranked within sector), a 3-stock sector and a
// missing sector (both universe fallback), with nulls and negatives.
const scoreRows = [
  ...Array.from({ length: 60 }, (_, i) => scoreStock(i, 'technology')),
  ...Array.from({ length: 3 }, (_, i) => scoreStock(100 + i, 'energy')),
  scoreStock(200, null), scoreStock(201, ''),
];
const expected = referenceScores(scoreRows.map(s => ({ ...s })), null);
computeScores(scoreRows, null);
scoreRows.forEach((stock, i) => {
  check(stock.scoreNum, expected[i].scoreNum, `scoreNum unchanged row ${i}`);
  check(stock.scoreConfidence, expected[i].confidence, `confidence unchanged row ${i}`);
  check(stock.scoreInputs, expected[i].inputs, `scoreInputs unchanged row ${i}`);
});
checkDeep(computeScores([], null), [], 'computeScores of no stocks is empty');

// --- Pagination edges -------------------------------------------------
currentPage = 1;
checkDeep(pageLabels(1), [1], 'one page, one label');
checkDeep(pageLabels(2), [1, 2], 'two pages');
checkDeep(pageLabels(3), [1, 2, 3], 'three pages');
checkDeep(pageLabels(36), [1, 2, 3, '…', 36], 'first page of 36 jumps to last');
currentPage = 18;
checkDeep(pageLabels(36), [1, 2, 3, '…', 17, 18, 19, '…', 36], 'middle page neighbourhood');
currentPage = 36;
checkDeep(pageLabels(36), [1, 2, 3, '…', 35, 36], 'last page');
currentPage = 369; // ceil(5530 / 15): the full-universe last page
checkDeep(pageLabels(369), [1, 2, 3, '…', 368, 369], 'full-universe last page');
currentPage = 4;
checkDeep(pageLabels(6), [1, 2, 3, 4, 5, 6], 'no ellipsis when pages are contiguous');
for (let total = 1; total <= 400; total++) {
  for (const page of [1, 2, Math.ceil(total / 2), total].filter(p => p <= total)) {
    currentPage = page;
    const labels = pageLabels(total);
    const nums = labels.filter(l => typeof l === 'number');
    assert.strictEqual(new Set(nums).size, nums.length, `no duplicate labels total=${total} page=${page}`);
    assert.ok(nums.every(n => n >= 1 && n <= total), `labels in range total=${total} page=${page}`);
    assert.ok(nums.includes(page), `current page labelled total=${total} page=${page}`);
    assert.ok(labels.length <= 9, `pager stays compact total=${total} page=${page}`);
  }
}
checks += 4;
currentPage = 1;

// --- Sorting: nulls last both ways, ties by ticker, negatives --------
function row(ticker, capNum) { return { ticker, capNum }; }
const sortFixture = [row('BBB', 10), row('AAA', 10), row('CCC', null), row('DDD', -5), row('EEE', 0), row('FFF', null)];
sortKey = 'cap'; sortDir = 'desc';
checkDeep(sortRows(sortFixture).map(r => r.ticker), ['AAA', 'BBB', 'EEE', 'DDD', 'CCC', 'FFF'],
  'desc: ties by ticker, zero above negative, nulls last by ticker');
sortDir = 'asc';
checkDeep(sortRows(sortFixture).map(r => r.ticker), ['DDD', 'EEE', 'AAA', 'BBB', 'CCC', 'FFF'],
  'asc: negative first, nulls still last');
checkDeep(sortRows([]), [], 'sorting no rows');
checkDeep(sortRows([row('ONE', null)]).map(r => r.ticker), ['ONE'], 'single null row');
const nanRows = [row('ZZZ', NaN), row('AAA', 1)];
sortDir = 'desc';
checkDeep(sortRows(nanRows).map(r => r.ticker), sortRows(nanRows).map(r => r.ticker),
  'NaN value sorts deterministically (ticker tiebreak), never throws');
const untouched = [row('BBB', 2), row('AAA', 1)];
sortRows(untouched);
checkDeep(untouched.map(r => r.ticker), ['BBB', 'AAA'], 'sortRows does not mutate its input');

// --- Negative values and missing data in screener conditions ---------
function baseFilters(overrides) {
  return Object.assign({ cap: 'all', roe: 'all', growth: 'any', peMin: null, peMax: null,
    tech: 'any', divYield: 'any', instOwn: 'any', insiderOwn: 'any', roce: 'any',
    debt: 'any', score: 'any', peg: 'any', ps: 'any', pfcf: 'any', fcfYield: 'any',
    roa: 'any', grossMargin: 'any', opMargin: 'any', netMargin: 'any', quickRatio: 'any',
    currentRatio: 'any', interestCoverage: 'any', revCagr3y: 'any', revCagr5y: 'any',
    epsCagr3y: 'any', epsCagr5y: 'any', fcfGrowth: 'any', advanced: null }, overrides || {});
}
const neg = { ticker: 'NEG', capNum: 5e8, peNum: -12, roeNum: -0.4, growthNum: -0.3,
  changeNum: -4.5, divYieldNum: 0, roceNum: -0.1, debtNum: -0.5, scoreNum: 5,
  pegNum: -1, psNum: 0.5, pfcfNum: -8, fcfYieldNum: -0.02, roaNum: -0.2,
  grossMarginNum: -0.1, opMarginNum: -0.3, netMarginNum: -0.5, quickRatioNum: 0.4,
  currentRatioNum: 0.8, interestCoverageNum: -2, revCagr3yNum: -0.1,
  revCagr5yNum: -0.05, epsCagr3yNum: -0.2, epsCagr5yNum: -0.1, fcfGrowthNum: -0.6,
  instPct: 0.1, insiderPct: 0 };
check(passesFilters(neg, baseFilters({ peMax: 20 })), true, 'negative P/E passes a P/E ceiling');
check(passesFilters(neg, baseFilters({ peMin: 0 })), false, 'negative P/E fails a P/E floor of 0');
check(passesFilters(neg, baseFilters({ roe: '15' })), false, 'negative ROE fails ROE filter');
check(passesFilters(neg, baseFilters({ debt: '0.5' })), true, 'net-cash (negative debt/equity) passes low-debt');
check(passesFilters(neg, baseFilters({ tech: 'losers' })), true, 'negative change is a loser');
check(passesFilters(neg, baseFilters({ tech: 'big' })), true, '-4.5% is a big move');
check(passesFilters(neg, baseFilters({ divYield: '2' })), false, 'zero yield fails yield filter');
check(passesFilters(neg, baseFilters({ peg: '1' })), true, 'negative PEG passes PEG ceiling (documented behaviour)');
check(passesFilters(neg, baseFilters({ instOwn: 'under30' })), true, 'low institutional ownership passes under-30');
const allNull = Object.fromEntries(Object.keys(neg).map(k => [k, k === 'ticker' ? 'NUL' : null]));
check(passesFilters(allNull, baseFilters({})), true, 'all-missing row passes with no filters');
check(passesFilters(allNull, baseFilters({ cap: 'small' })), false, 'missing cap excluded by cap filter');
check(passesFilters(allNull, baseFilters({ score: '70' })), false, 'missing score excluded by score filter');
check(evalRule(neg, { type: 'rule', field: 'roeNum', op: 'between', value: -0.5, value2: 0 }),
  true, 'advanced between covers negative range');
check(evalRule(neg, { type: 'rule', field: 'roeNum', op: 'between', value: 0, value2: -0.5 }),
  true, 'advanced between accepts reversed bounds');
check(evalRule(allNull, { type: 'rule', field: 'roeNum', op: '<', value: 0 }),
  false, 'missing value excluded by advanced rule');
check(evalFilterGroup(allNull, { type: 'group', op: 'or', children: [
  { type: 'rule', field: 'roeNum', op: '<', value: 0 },
  { type: 'rule', field: 'peNum', op: '>', value: 0 }] }),
  false, 'OR of two missing-value rules fails, never guesses');

// --- XSS escaping of user text ---------------------------------------
const payload = '<img src=x onerror="alert(1)">';
check(escapeHtml(payload), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;', 'script-shaped text escaped');
check(escapeHtml(`a & b <c> "d" 'e'`), 'a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39;', 'all five specials escaped');
check(escapeHtml('plain text 123'), 'plain text 123', 'plain text untouched');
check(escapeHtml(42), '42', 'numbers stringified');
// The render sites for user-controlled text must escape it: thesis
// notes and list names (profile + watchlist view), search results,
// saved-screen names and alert tickers.
checkHas(src, '${escapeHtml(note)}', 'watchlist thesis note escaped');
checkHas(src, '${escapeHtml(l.name)}', 'watchlist name escaped');
checkHas(src, '${escapeHtml(result.name)}', 'search result name escaped');
checkHas(src, '${escapeHtml(s.name)}', 'saved screen name escaped');
const profileSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
checkHas(profileSrc, '${escapeHtml(n.note)}', 'profile thesis note escaped');
checkHas(profileSrc, '${escapeHtml(n.list)}', 'profile thesis list name escaped');

// --- Lazy profile loader ----------------------------------------------
const PROFILE_SCRIPTS = ['dcf.js?v=3', 'peer-compare.js?v=3', 'research.js?v=1', 'profile.js?v=38'];

const PROFILE_SCRIPTS = ['dcf.js?v=3', 'peer-compare.js?v=3', 'research.js?v=1', 'profile.js?v=38'];
const PROFILE_SCRIPTS = ['dcf.js?v=3', 'peer-compare.js?v=3', 'research.js?v=1', 'profile.js?v=38'];
checkHas(src, `const PROFILE_SCRIPTS = [${PROFILE_SCRIPTS.map(s => `'${s}'`).join(', ')}];`,
  'loader script list matches the pinned versions');
const profileScriptsLoaded = new Set();
let profileScriptsPromise = null;
const inserted = [];
let failNext = null;
global.document = {
  createElement() { return { src: '', onload: null, onerror: null, remove() { this.removed = true; } }; },
  head: { appendChild(script) {
    inserted.push(script.src);
    queueMicrotask(() => {
      if (failNext === script.src) { failNext = null; script.onerror(); }
      else script.onload();
    });
  } },
};
(async () => {
  await loadProfileScripts();
  checkDeep(inserted, PROFILE_SCRIPTS, 'profile scripts load once, in order');
  await loadProfileScripts();
  check(inserted.length, 4, 'second load inserts nothing (consts cannot redeclare)');

  // Failure resets for retry and never re-inserts what already loaded.
  profileScriptsLoaded.clear();
  profileScriptsPromise = null;
  inserted.length = 0;
  failNext = 'research.js?v=1';
  let rejected = false;
  try { await loadProfileScripts(); } catch (e) { rejected = true; }
  check(rejected, true, 'failed script load rejects');
  checkDeep(inserted, ['dcf.js?v=3', 'peer-compare.js?v=3', 'research.js?v=1'],

  checkDeep(inserted, ['dcf.js?v=3', 'peer-compare.js?v=3', 'research.js?v=1'],
    'load stops at the failed script');
  inserted.length = 0;
  await loadProfileScripts();
  checkDeep(inserted, ['research.js?v=1', 'profile.js?v=38'],
    'retry resumes from the failed script only');

  // Concurrent first clicks share one load.
  profileScriptsLoaded.clear();
  profileScriptsPromise = null;
  inserted.length = 0;
  await Promise.all([loadProfileScripts(), loadProfileScripts(), loadProfileScripts()]);
  check(inserted.length, 4, 'concurrent loads insert each script once');
  delete global.document;

  // --- Initial-load wiring pins ---------------------------------------
  checkHas(html, '<script src="vendor/lucide-subset.js?v=1" defer></script>',
    'lucide deferred and versioned (was render-blocking, unversioned)');
  for (const tag of ['api-client.js?v=5', 'watchlist.js?v=4', 'app.js?v=33']) {

  for (const tag of ['api-client.js?v=5', 'watchlist.js?v=4', 'app.js?v=33']) {
    checkHas(html, `<script src="${tag}" defer></script>`, `${tag} deferred`);
  }
  for (const eager of ['dcf.js', 'peer-compare.js', 'research.js', 'profile.js']) {
    checkLacks(html, `<script src="${eager}`, `${eager} not loaded eagerly`);
  }
  check(html.indexOf('vendor/lucide-subset.js') < html.indexOf('api-client.js'),
    true, 'lucide still executes before app code (defer preserves order)');
  check(html.indexOf('watchlist.js') < html.indexOf('app.js?v=33'),
    true, 'watchlist.js before app.js');
  checkHas(src, 'restoreViewFromHash();', 'app.js restores the hash view without profile modules');
  checkHas(profileSrc, 'if (!window.__northstarProfileOpened) restoreViewFromHash();',
    'profile.js does not double-restore after a lazy open');

  // --- Cache headers (vercel.json) -------------------------------------
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const bySource = Object.fromEntries(vercel.headers.map(h => [h.source, h]));
  const security = bySource['/(.*)'].headers.map(h => h.key);
  for (const key of ['Content-Security-Policy', 'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy']) {
    check(security.includes(key), true, `security header ${key} kept`);
  }
  const immutable = vercel.headers.find(h => h.headers.some(x => x.value.includes('immutable')));
  check(immutable.source, '/(.*)\\.(js|css)', 'immutable rule matches JS/CSS only');
  checkDeep(immutable.has, [{ type: 'query', key: 'v' }],
    'immutable only for ?v=-versioned URLs, never the HTML shell');
  const dataRule = vercel.headers.find(h => h.source.includes('fundamentals-summary'));
  checkHas(dataRule.headers[0].value, 'stale-while-revalidate', 'summary/search JSON revalidates in background');
  check(vercel.headers.some(h => h.source.includes('/api')), false,
    'no cache rule touches /api (handlers keep no-store)');

  // --- Responsive layout pins -------------------------------------------
  checkHas(html, '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    'viewport meta present');
  const styles = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  const profileCss = fs.readFileSync(path.join(ROOT, 'profile.css'), 'utf8');
  const fixes = fs.readFileSync(path.join(ROOT, 'fixes.css'), 'utf8');
  checkHas(styles, '@media(max-width:800px)', 'styles.css mobile breakpoint');
  checkHas(profileCss, '@media(max-width:800px)', 'profile.css mobile breakpoint');
  checkHas(fixes, '@media', 'fixes.css mobile breakpoint');
  checkHas(styles, '.table-wrap{overflow-x:auto}', 'screener table scrolls inside its wrap');
  checkHas(profileCss, '.data-table-wrap{overflow:auto}', 'profile tables scroll inside their wrap');
  checkHas(styles, '.mobile-nav{display:flex', 'mobile nav appears at the breakpoint');
  checkHas(styles, '.filters-panel{position:fixed', 'filters become a drawer on mobile');
  // No fixed pixel width wider than a phone outside max-width caps:
  // a bare width:NNNNpx would force horizontal page overflow.
  for (const [name, css] of [['styles.css', styles], ['profile.css', profileCss], ['fixes.css', fixes]]) {
    const offenders = [...css.matchAll(/(?<![-\w])width:(\d+)px/g)]
      .map(m => Number(m[1])).filter(w => w > 800);
    checkDeep(offenders, [], `${name} has no fixed width over 800px`);
  }

  // --- api-client failure shapes -----------------------------------------
  const apiSrc = fs.readFileSync(path.join(ROOT, 'api-client.js'), 'utf8');
  function loadClient({ hostname = 'example.vercel.app', search = '', fetchImpl }) {
    const window = { location: { hostname, search } };
    const fn = new Function('window', 'fetch', 'URLSearchParams',
      `${apiSrc}\nreturn NorthstarAPI;`);
    return fn(window, fetchImpl, URLSearchParams);
  }
  const okJson = body => async () => ({ ok: true, status: 200, json: async () => body });

  // Upstream 503: error carries the status, callers show unavailable.
  let client = loadClient({ fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({ error: 'x' }) }) });
  let err = await client.quotes(['AAPL']).catch(e => e);
  check(err.status, 503, 'api-client surfaces upstream status');
  // Malformed JSON body rejects instead of returning garbage.
  client = loadClient({ fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } }) });
  err = await client.chart('AAPL', '1y').catch(e => e);
  check(err instanceof SyntaxError, true, 'malformed JSON rejects');
  // Network failure / timeout-shaped rejection propagates.
  client = loadClient({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  err = await client.financials('AAPL').catch(e => e);
  check(err instanceof TypeError, true, 'network failure propagates');
  // Injection-shaped symbols are rejected before any fetch (P0 audit:
  // stronger than the old URL-encode-and-send behaviour).
  let seenUrl = '';
  client = loadClient({ fetchImpl: async url => { seenUrl = url; return { ok: true, status: 200, json: async () => (url.includes('fundamentals') ? { fundamentals: { AAPL: {}, 'BRK.B': {} } } : { points: [] }) }; } });
  err = await client.chart('A&B?range=max', '1y').catch(e => e);
  check(err.message, 'Chart data unavailable', 'injection-shaped chart symbol rejected');
  check(seenUrl, '', 'rejected symbol never fetched');
  err = await client.financials('../etc/passwd').catch(e => e);
  check(err.message, 'Financials unavailable', 'path-shaped financials symbol rejected');
  check(seenUrl, '', 'rejected financials symbol never fetched');
  await client.fundamentals(['AAPL', 'BRK.B']);
  check(seenUrl, '/api/fundamentals?symbols=AAPL%2CBRK.B', 'fundamentals symbols encoded');
  // Empty search never hits the network.
  let calls = 0;
  client = loadClient({ fetchImpl: async () => { calls++; return { ok: true, status: 200, json: async () => ({ results: [] }) }; } });
  checkDeep(await client.search('   '), [], 'blank search returns empty');
  check(calls, 0, 'blank search makes no request');
  // Static mode: partial quote failure keeps the good quotes; total
  // failure throws so the UI can say unavailable.
  client = loadClient({ hostname: 'x.github.io', fetchImpl: async url => {
    if (url.includes('FAIL')) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ symbol: 'AAPL', price: 1, generatedAt: 7 }) };
  } });
  const partial = await client.quotes(['AAPL', 'FAIL']);
  check(partial.quotes.length, 1, 'static quotes keep successes');
  check(partial.updatedAt, 7, 'static quotes updatedAt from files');
  err = await client.quotes(['FAIL']).catch(e => e);
  check(err.message, 'Quote data unavailable', 'static quotes all-fail throws');
  // Static file names sanitize path-shaped symbols.
  seenUrl = '';
  client = loadClient({ hostname: 'x.github.io', fetchImpl: async url => { seenUrl = url; return { ok: true, status: 200, json: async () => ({}) }; } });
  err = await client.financials('../../secret').catch(e => e);
  check(err.message, 'Financials unavailable', 'static path-shaped symbol rejected');
  check(seenUrl, '', 'static rejected symbol never fetched');
  // Static search: prefix matches first, capped at 10.
  const index = Array.from({ length: 15 }, (_, i) => ({ symbol: 'AA' + i, name: 'Co ' + i, sector: null }));
  index.push({ symbol: 'ZZZ', name: 'Aardvark', sector: null });
  client = loadClient({ hostname: 'x.github.io', fetchImpl: okJson(index) });
  const results = await client.search('aa');
  check(results.length, 10, 'static search capped at 10');
  check(results[0].symbol.startsWith('AA'), true, 'static search prefix matches first');

  console.log(`test_phase12_perf.js: ${checks} checks passed`);
})().catch(error => { console.error(error); process.exit(1); });
