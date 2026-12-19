// Tests for Phase 9 watchlists + portfolio upgrades (pure logic in
// watchlist.js: no DOM, no storage, no network).
// Run: node tests/test_watchlist.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'watchlist.js'), 'utf8');
const api = (() => eval(src + `
;({ WL_METRICS, WL_STARRED_ID, wlMetricByKey, wlDefaultColumns, wlDisplayValue,
    wlMetricUnit, normalizeWatchlists, wlCreateList, wlRenameList, wlDeleteList,
    wlAddTicker, wlRemoveTicker, wlSetColumns, wlSetNote, wlSetActive,
    evaluateFundamentalAlerts, metricChangesFromAnnual, seriesReturn,
    equalWeightPerformance, portfolioPerformance, portfolioAllocations,
    validateWatchlistImport, wlValidDateString, wlValidHoldingNumbers, normalizePortfolio })`))();
const { WL_METRICS, WL_STARRED_ID, wlMetricByKey, wlDefaultColumns, wlDisplayValue,
  wlMetricUnit, normalizeWatchlists, wlCreateList, wlRenameList, wlDeleteList,
  wlAddTicker, wlRemoveTicker, wlSetColumns, wlSetNote, wlSetActive,
  evaluateFundamentalAlerts, metricChangesFromAnnual, seriesReturn,
  equalWeightPerformance, portfolioPerformance, portfolioAllocations,
  validateWatchlistImport, wlValidDateString, wlValidHoldingNumbers, normalizePortfolio } = api;

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkClose(actual, expected, label, tol = 1e-9) {
  checks++;
  assert.ok(actual != null && Math.abs(actual - expected) <= tol,
    `${label} (got ${actual}, want ${expected} ± ${tol})`);
}
function checkHas(text, needle, label) {
  checks++;
  assert.ok(String(text).includes(needle), `${label} (missing "${needle}" in: ${text})`);
}
const DAY = 86400;
const NOW = 1800000000; // fixed "now" so windows are deterministic

// --- Metric catalogue ---
check(WL_METRICS.length, 23, '23 stored metrics offered');
check(wlDefaultColumns().join(','), 'price,change,cap,pe,roe,growth', 'default columns');
check(wlMetricByKey('roe').field, 'roeNum', 'roe reads roeNum');
check(wlMetricByKey('nope'), null, 'unknown metric key is null');
checkClose(wlDisplayValue(wlMetricByKey('roe'), 0.15), 15, 'pct decimal converts to percent');
checkClose(wlDisplayValue(wlMetricByKey('change'), -7.81), -7.81, 'pctPoints stays in percent units');
checkClose(wlDisplayValue(wlMetricByKey('pe'), 30), 30, 'multiple stays raw');
check(wlDisplayValue(wlMetricByKey('roe'), null), null, 'missing value stays missing');
check(wlMetricUnit(wlMetricByKey('roe')), '%', 'pct unit hint');
check(wlMetricUnit(wlMetricByKey('price')), '$', 'usd unit hint');

// --- Migration + normalization ---
let state = normalizeWatchlists(null, ['NVDA', 'amzn', 'NVDA', 'bad ticker!']);
check(state.lists.length, 1, 'missing raw migrates to one list');
check(state.lists[0].id, WL_STARRED_ID, 'migrated list is starred');
check(state.lists[0].name, 'Starred', 'migrated list is named Starred');
check(state.lists[0].tickers.join(','), 'NVDA,AMZN', 'favorites uppercased, deduped, invalid dropped');
check(state.activeId, WL_STARRED_ID, 'migrated active list is starred');
check(state.lists[0].columns.join(','), wlDefaultColumns().join(','), 'migrated columns are defaults');

state = normalizeWatchlists('corrupt', ['AAPL']);
check(state.lists[0].tickers.join(','), 'AAPL', 'corrupt raw still migrates favorites');
state = normalizeWatchlists({ lists: 'nope', activeId: 42 }, []);
check(state.lists.length, 1, 'corrupt lists repaired to starred only');
check(state.lists[0].tickers.length, 0, 'no favorites, empty starred');

state = normalizeWatchlists({
  activeId: 'growth',
  lists: [
    { id: 'growth', name: 'Growth', tickers: ['nvda', 'NVDA', 'MSFT'],
      columns: ['price', 'bogus', 'roe', 'price'],
      notes: { NVDA: 'AI leader', MSFT: 42, TSLA: 'not in list', AMZN: '  ' } },
    { id: 'growth', name: 'Growth copy', tickers: ['AMZN'], columns: [], notes: {} },
    { id: 'bad', name: '   ', tickers: ['AAPL'], columns: [], notes: {} },
    'garbage',
    { name: 'No id list', tickers: ['META'], columns: ['pe'], notes: {} },
  ],
}, ['TSLA']);
check(state.lists.length, 3, 'invalid-name and garbage lists dropped, duplicate id merged');
check(state.lists[0].id, 'starred', 'starred ensured and first');
check(state.lists[0].tickers.join(','), 'TSLA', 'starred holds the favorites');
const growth = state.lists.find(l => l.id === 'growth');
check(growth.tickers.join(','), 'NVDA,MSFT,AMZN', 'tickers deduped and duplicate list merged');
check(growth.columns.join(','), 'price,roe', 'invalid/duplicate columns filtered');
check(growth.notes.NVDA, 'AI leader', 'note kept for listed ticker');
check(growth.notes.MSFT, undefined, 'non-string note dropped');
check(growth.notes.TSLA, undefined, 'note for unlisted ticker dropped');
check(state.activeId, 'growth', 'valid activeId kept');
state = normalizeWatchlists({ activeId: 'gone', lists: [] }, ['NVDA']);
check(state.activeId, 'starred', 'invalid activeId falls back to first list');

// Starred union: favorites never lost, existing order kept.
state = normalizeWatchlists({
  activeId: 'starred',
  lists: [{ id: 'starred', name: 'My stars', tickers: ['MSFT'], columns: ['price'], notes: {} }],
}, ['NVDA', 'MSFT']);
check(state.lists[0].tickers.join(','), 'MSFT,NVDA', 'starred unions favorites without reordering');
check(state.lists[0].name, 'My stars', 'custom starred name kept');
// Note length cap.
const longNote = 'x'.repeat(5000);
state = normalizeWatchlists({
  lists: [{ id: 'a', name: 'A', tickers: ['NVDA'], columns: ['price'], notes: { NVDA: longNote } }],
}, []);
check(state.lists.find(l => l.id === 'a').notes.NVDA.length, 2000, 'note capped at 2000 chars');

// --- CRUD ---
let base = normalizeWatchlists(null, ['NVDA']);
let r = wlCreateList(base, '  AI   names ');
check(r.error, null, 'create list ok');
check(r.state.lists.length, 2, 'create adds a list');
check(r.state.lists[1].name, 'AI names', 'name trimmed and collapsed');
check(r.state.activeId, r.state.lists[1].id, 'new list becomes active');
check(base.lists.length, 1, 'create does not mutate the input state');
r = wlCreateList(base, 'starred');
checkHas(r.error, 'already exists', 'duplicate name rejected');
r = wlCreateList(base, '   ');
check(r.error != null, true, 'blank name rejected');
r = wlCreateList(base, 'x'.repeat(61));
check(r.error != null, true, 'overlong name rejected');

const withAi = wlCreateList(base, 'AI names').state;
const aiId = withAi.activeId;
r = wlRenameList(withAi, aiId, 'Semis');
check(r.error, null, 'rename ok');
check(r.state.lists.find(l => l.id === aiId).name, 'Semis', 'rename applied');
r = wlRenameList(withAi, aiId, 'Starred');
checkHas(r.error, 'already exists', 'rename to existing name rejected');
r = wlRenameList(withAi, 'gone', 'X');
check(r.error != null, true, 'rename of missing list rejected');

r = wlDeleteList(withAi, WL_STARRED_ID);
checkHas(r.error, 'cannot be deleted', 'starred cannot be deleted');
check(r.state.lists.length, 2, 'failed delete changes nothing');
r = wlDeleteList(withAi, aiId);
check(r.error, null, 'delete ok');
check(r.state.lists.length, 1, 'delete removes the list');
check(r.state.activeId, WL_STARRED_ID, 'deleting the active list falls back to starred');
r = wlDeleteList(withAi, 'gone');
check(r.error != null, true, 'delete of missing list rejected');

const known = new Set(['NVDA', 'AMZN', 'MSFT']);
r = wlAddTicker(withAi, aiId, 'amzn', known);
check(r.error, null, 'add ticker ok');
check(r.state.lists.find(l => l.id === aiId).tickers.join(','), 'AMZN', 'ticker uppercased on add');
r = wlAddTicker(r.state, aiId, 'AMZN', known);
checkHas(r.error, 'already in', 'duplicate ticker rejected with message');
r = wlAddTicker(withAi, aiId, 'ZZZZ', known);
checkHas(r.error, 'not in the Northstar company universe', 'unknown ticker rejected honestly');
r = wlAddTicker(withAi, aiId, 'bad ticker!', known);
check(r.error != null, true, 'malformed ticker rejected');
r = wlAddTicker(withAi, 'gone', 'AMZN', known);
check(r.error != null, true, 'add to missing list rejected');
r = wlAddTicker(withAi, aiId, 'AMZN', ['AMZN']);
check(r.error, null, 'known tickers may be passed as an array');

let noted = wlAddTicker(withAi, aiId, 'AMZN', known).state;
noted = wlSetNote(noted, aiId, 'AMZN', 'AWS growth is the thesis.').state;
check(noted.lists.find(l => l.id === aiId).notes.AMZN, 'AWS growth is the thesis.', 'note set');
r = wlRemoveTicker(noted, aiId, 'AMZN');
check(r.error, null, 'remove ticker ok');
check(r.state.lists.find(l => l.id === aiId).tickers.length, 0, 'ticker removed');
check(r.state.lists.find(l => l.id === aiId).notes.AMZN, undefined, 'note removed with ticker');
r = wlRemoveTicker(withAi, aiId, 'AMZN');
checkHas(r.error, 'not in', 'removing an absent ticker rejected');

r = wlSetColumns(withAi, aiId, ['pe', 'bogus', 'divYield', 'pe']);
check(r.error, null, 'set columns ok');
check(r.state.lists.find(l => l.id === aiId).columns.join(','), 'pe,divYield', 'columns filtered and deduped');
r = wlSetColumns(withAi, aiId, []);
checkHas(r.error, 'at least one column', 'empty columns rejected');
r = wlSetColumns(withAi, aiId, ['bogus']);
check(r.error != null, true, 'all-invalid columns rejected');

r = wlSetNote(withAi, aiId, 'AMZN', 'not listed');
check(r.error != null, true, 'note for unlisted ticker rejected');
let cleared = wlSetNote(noted, aiId, 'AMZN', '   ');
check(cleared.error, null, 'blank note ok');
check(cleared.state.lists.find(l => l.id === aiId).notes.AMZN, undefined, 'blank note clears');
check(wlSetNote(noted, aiId, 'AMZN', longNote).state.lists.find(l => l.id === aiId).notes.AMZN.length,
  2000, 'note capped on set');

r = wlSetActive(withAi, WL_STARRED_ID);
check(r.state.activeId, WL_STARRED_ID, 'set active ok');
r = wlSetActive(withAi, 'gone');
check(r.error != null, true, 'set active to missing list rejected');

// --- Fundamental alerts ---
const byTicker = {
  NVDA: { ticker: 'NVDA', roeNum: 0.55, peNum: 32, changeNum: -7.81, divYieldNum: null },
  AMZN: { ticker: 'AMZN', roeNum: 0.12, peNum: 28, changeNum: 1.5, divYieldNum: 0 },
};
const alerts = [
  { id: 'a1', ticker: 'NVDA', metric: 'roe', side: 'above', value: 15, triggered: false, createdAt: 1 },
  { id: 'a2', ticker: 'AMZN', metric: 'roe', side: 'above', value: 15, triggered: false, createdAt: 1 },
  { id: 'a3', ticker: 'NVDA', metric: 'change', side: 'below', value: -5, triggered: false, createdAt: 1 },
  { id: 'a4', ticker: 'NVDA', metric: 'divYield', side: 'above', value: 1, triggered: false, createdAt: 1 },
  { id: 'a5', ticker: 'ZZZZ', metric: 'roe', side: 'above', value: 15, triggered: false, createdAt: 1 },
  { id: 'a6', ticker: 'NVDA', metric: 'pe', side: 'below', value: 40, triggered: true, createdAt: 1, triggeredAt: 2 },
  { id: 'a7', ticker: 'AMZN', metric: 'pe', side: 'below', value: 28, triggered: false, createdAt: 1 },
];
const evaluated = evaluateFundamentalAlerts(alerts, byTicker, 'Summary Dec 12, 2026', 999);
check(evaluated.newlyTriggered.map(h => h.alert.id).join(','), 'a1,a3,a7',
  'pct conversion, pctPoints and at-threshold alerts trigger');
checkClose(evaluated.newlyTriggered[0].actual, 55, 'actual reported in display percent');
check(evaluated.newlyTriggered[0].periodLabel, 'Summary Dec 12, 2026', 'period label carried through');
check(evaluated.alerts.find(a => a.id === 'a1').triggered, true, 'triggered flag set on copy');
check(evaluated.alerts.find(a => a.id === 'a1').triggeredAt, 999, 'triggeredAt stamped');
check(evaluated.alerts.find(a => a.id === 'a2').triggered, false, 'unmet alert stays waiting');
check(evaluated.unevaluated.join(','), 'a4,a5', 'missing metric and missing stock are unevaluated');
check(alerts[0].triggered, false, 'input alerts are not mutated');
const again = evaluateFundamentalAlerts(evaluated.alerts, byTicker, 'Summary Dec 12, 2026', 1000);
check(again.newlyTriggered.length, 0, 'already-triggered alerts do not re-trigger');
check(evaluateFundamentalAlerts(null, null, null).alerts.length, 0, 'no alerts, no crash');
check(evaluateFundamentalAlerts(
  [{ id: 'x', ticker: 'NVDA', metric: 'bogus', side: 'above', value: 1, triggered: false }],
  byTicker, null).unevaluated.join(','), 'x', 'unknown metric is unevaluated, not triggered');
// Map input works too.
check(evaluateFundamentalAlerts(alerts.slice(0, 1), new Map(Object.entries(byTicker)), null, 1)
  .newlyTriggered.length, 1, 'byTicker may be a Map');

// --- Metric changes from annual financials ---
const annual = [
  { fy: 2024, revenue: 1000, operating_income: 200, net_income: 150, eps: 2 },
  { fy: 2025, revenue: 1200, operating_income: 300, net_income: 150, eps: 3 },
];
let changes = metricChangesFromAnnual(annual);
check(changes.fy, 2025, 'latest FY reported');
check(changes.priorFy, 2024, 'prior FY reported');
checkClose(changes.opMarginDeltaPp, 5, 'op margin 20% -> 25% is +5pp');
checkClose(changes.netMarginDeltaPp, -2.5, 'net margin 15% -> 12.5% is -2.5pp');
checkClose(changes.revenueGrowth, 0.2, 'revenue growth is a decimal fraction');
checkClose(changes.epsChangePct, 0.5, 'EPS change is a decimal fraction');
check(metricChangesFromAnnual([annual[0]]), null, 'one year is not enough');
check(metricChangesFromAnnual([]), null, 'no years, null');
check(metricChangesFromAnnual(null), null, 'null annual, null');
changes = metricChangesFromAnnual([
  { fy: 2024, revenue: 0, operating_income: 10, net_income: null, eps: 0 },
  { fy: 2025, revenue: 100, operating_income: 10, net_income: 5, eps: 1 },
]);
check(changes.opMarginDeltaPp, null, 'zero prior revenue: margin delta not computable');
check(changes.netMarginDeltaPp, null, 'missing prior net income: not computable');
check(changes.revenueGrowth, null, 'zero prior revenue: growth not computable');
check(changes.epsChangePct, null, 'zero prior EPS: change not computable');
changes = metricChangesFromAnnual([
  { fy: 2024, revenue: 100, operating_income: -10, net_income: -20, eps: -2 },
  { fy: 2025, revenue: 100, operating_income: 10, net_income: 10, eps: 1 },
]);
checkClose(changes.epsChangePct, 1.5, 'EPS improvement from a loss reads positive');
checkClose(changes.opMarginDeltaPp, 20, 'margin swing from negative computed in pp');
// Unsorted input is sorted by FY.
check(metricChangesFromAnnual([annual[1], annual[0]]).fy, 2025, 'annual sorted by FY');

// --- Series returns ---
const fullSeries = [
  [NOW - 6 * 365.25 * DAY, 50],
  [NOW - 5 * 365.25 * DAY, 100],
  [NOW - 365.25 * DAY, 150],
  [NOW, 200],
];
let ret = seriesReturn(fullSeries, 5, NOW);
checkClose(ret.ret, 1, '5Y return doubles from the cutoff point');
check(ret.partial, false, 'full window is not partial');
ret = seriesReturn(fullSeries, 1, NOW);
checkClose(ret.ret, 200 / 150 - 1, '1Y return uses the point at the 1Y cutoff');
const shortSeries = [[NOW - 2 * 365.25 * DAY, 100], [NOW, 120]];
ret = seriesReturn(shortSeries, 5, NOW);
checkClose(ret.ret, 0.2, 'short series return uses its earliest point');
check(ret.partial, true, 'short series is flagged partial');
check(seriesReturn([[NOW, 100]], 1, NOW), null, 'one point is not a return');
check(seriesReturn([], 1, NOW), null, 'empty series, null');
check(seriesReturn(null, 1, NOW), null, 'null series, null');
check(seriesReturn([[NOW - DAY, 0], [NOW, 100]], 1, NOW), null, 'nonpositive price dropped');
check(seriesReturn([[NOW - 10 * 365.25 * DAY, 100], [NOW - 9 * 365.25 * DAY, 110]], 5, NOW),
  null, 'series ending before the window has no return');
ret = seriesReturn([[NOW, 200], [NOW - 365.25 * DAY, 100], ['junk', 5], [NOW - 2 * DAY, null]], 1, NOW);
checkClose(ret.ret, 1, 'unsorted points and junk rows handled');

// --- Equal-weight performance ---
let perf = equalWeightPerformance({ NVDA: fullSeries, AMZN: shortSeries, MSFT: null }, 5, NOW);
checkClose(perf.ret, (1 + 0.2) / 2, 'equal-weight average of per-ticker returns');
check(perf.count, 2, 'two tickers counted');
check(perf.partialCount, 1, 'one partial history counted');
check(perf.missing.join(','), 'MSFT', 'missing history listed, not zeroed');
perf = equalWeightPerformance({}, 5, NOW);
check(perf.ret, null, 'no series, no figure');
check(perf.count, 0, 'no series, zero count');

// --- Portfolio performance + allocations ---
const holdings = [
  { ticker: 'NVDA', shares: 10, cost: 100 },
  { ticker: 'AMZN', shares: 5, cost: 100 },
  { ticker: 'MSFT', shares: 1, cost: 100 },
];
const rows = [
  { ticker: 'NVDA', value: 3000 },
  { ticker: 'AMZN', value: 1000 },
  { ticker: 'MSFT', value: null },
];
perf = portfolioPerformance(holdings, rows,
  { NVDA: fullSeries, AMZN: shortSeries, MSFT: fullSeries }, 5, NOW);
checkClose(perf.ret, (3000 * 1 + 1000 * 0.2) / 4000, 'value-weighted return');
check(perf.included.join(','), 'NVDA,AMZN', 'valued holdings with history included');
check(perf.excluded.join(','), 'MSFT', 'unvalued holding excluded and listed');
check(perf.partialCount, 1, 'partial holding counted');
perf = portfolioPerformance(holdings, rows, {}, 5, NOW);
check(perf.ret, null, 'no history at all, no figure');
check(perf.excluded.length, 3, 'all holdings excluded without history');

let allocations = portfolioAllocations(rows);
checkClose(allocations[0].allocation, 0.75, 'allocation share of total value');
checkClose(allocations[1].allocation, 0.25, 'allocations sum to one');
check(allocations[2].allocation, null, 'unvalued row allocation is null, not 0%');
check(portfolioAllocations([{ ticker: 'X', value: null }])[0].allocation, null,
  'no total value, allocation null');
check(portfolioAllocations([]).length, 0, 'empty rows, empty allocations');

// --- Import validation ---
let imported = validateWatchlistImport({
  version: 1,
  watchlists: {
    activeId: 'ai',
    lists: [
      { id: 'starred', name: 'Starred', tickers: ['NVDA', 'ZZZZ'], columns: ['price'], notes: { NVDA: 'core' } },
      { id: 'ai', name: 'AI', tickers: ['AMZN'], columns: ['pe', 'bogus'], notes: {} },
    ],
  },
  portfolio: [
    { ticker: 'NVDA', shares: 10, cost: 100, date: '2024-01-15' },
    { ticker: 'ZZZZ', shares: 1, cost: 1 },
    { ticker: 'AMZN', shares: -2, cost: 100 },
    { ticker: 'AMZN', shares: 2, cost: 150, date: '15/01/2024' },
    { ticker: 'NVDA', shares: 12, cost: 110 },
  ],
  fundAlerts: [
    { id: 'f1', ticker: 'NVDA', metric: 'roe', side: 'above', value: 15, triggered: false, createdAt: 5 },
    { ticker: 'AMZN', metric: 'bogus', side: 'above', value: 1 },
    { ticker: 'ZZZZ', metric: 'roe', side: 'above', value: 1 },
  ],
}, known);
check(imported.state.lists.find(l => l.id === 'starred').tickers.join(','), 'NVDA',
  'unknown ticker dropped from imported list');
check(imported.state.lists.find(l => l.id === 'starred').notes.NVDA, 'core', 'imported note kept');
check(imported.state.activeId, 'ai', 'imported active list kept');
check(imported.portfolio.length, 2, 'bad holdings dropped, duplicate replaced');
check(imported.portfolio.find(h => h.ticker === 'NVDA').shares, 12, 'last duplicate holding wins');
check(imported.portfolio.find(h => h.ticker === 'AMZN').date, undefined, 'bad purchase date dropped');
check(imported.fundAlerts.length, 1, 'bad fundamental alerts dropped');
check(imported.errors.length >= 6, true, 'every dropped item gets an error note');
checkHas(imported.errors.join(' '), 'ZZZZ', 'unknown tickers named in errors');

imported = validateWatchlistImport(null, known);
check(imported.state.lists[0].id, 'starred', 'corrupt import still yields a starred list');
check(imported.portfolio.length, 0, 'corrupt import yields no holdings');
check(imported.errors.length, 1, 'corrupt import reports one error');
imported = validateWatchlistImport({ version: 99, watchlists: [], portfolio: 'junk' }, known);
checkHas(imported.errors.join(' '), 'version 99', 'unknown export version noted');
check(imported.state.lists.length, 1, 'bare-array watchlists accepted');
imported = validateWatchlistImport({ watchlists: { lists: 'junk' } }, known);
checkHas(imported.errors.join(' '), 'no usable watchlists', 'unusable watchlists noted, not thrown');


// --- Audit D guards ---
check(portfolioAllocations([{ ticker: 'X', value: NaN }, { ticker: 'Y', value: 100 }])[0].allocation,
  null, 'NaN value allocation is null, not NaN');
checkClose(portfolioAllocations([{ ticker: 'X', value: NaN }, { ticker: 'Y', value: 100 }])[1].allocation,
  1, 'NaN value does not poison allocation total');
check(portfolioAllocations([{ ticker: 'X', value: -50 }, { ticker: 'Y', value: 100 }])[0].allocation,
  null, 'negative value allocation is null');
perf = portfolioPerformance(
  [{ ticker: 'NVDA', shares: 1, cost: 1 }, { ticker: 'NVDA', shares: 1, cost: 1 }],
  [{ ticker: 'NVDA', value: 1000 }], { NVDA: fullSeries }, 5, NOW);
check(perf.included.length, 1, 'duplicate holding not double-weighted in performance');
check(wlValidDateString('2024-02-29'), true, 'leap day is real');
check(wlValidDateString('2023-02-29'), false, 'non-leap Feb 29 rejected');
check(wlValidDateString('2024-02-31'), false, 'Feb 31 rejected');
check(wlValidDateString('2024-13-01'), false, 'month 13 rejected');
check(wlValidHoldingNumbers(10, 100), true, 'normal holding numbers valid');
check(wlValidHoldingNumbers(1e308, 1e308), false, 'overflow basis rejected');
check(normalizePortfolio([{ ticker: 'NVDA', shares: 1e308, cost: 1e308 }]).length, 0,
  'stored overflow holding dropped on load');
check(normalizePortfolio([{ ticker: 'NVDA', shares: 1, cost: 1, date: '2024-02-31' }])[0].date,
  undefined, 'stored impossible date dropped on load');
imported = validateWatchlistImport({ version: 1, watchlists: [], portfolio: [
  { ticker: 'NVDA', shares: 1e308, cost: 1e308 }] }, known);
check(imported.portfolio.length, 0, 'imported overflow holding skipped');

// --- Wiring pins: ids and cache-bust versions the UI depends on ---
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
for (const needle of ['watchlist.js?v=4', 'app.js?v=33', 'styles.css?v=16',
  'id="wlTabs"', 'id="wlCreateForm"', 'id="wlRenameForm"', 'id="wlDeleteList"',
  'id="wlAddForm"', 'id="wlColumns"', 'id="watchlistTable"', 'id="watchlistEmpty"',
  'id="wlPerfSwitch"', 'id="wlPerformance"', 'id="fundAlertForm"', 'id="wlFundAlerts"',
  'id="wlPriceAlerts"', 'id="wlExport"', 'id="wlImport"', 'id="portfolioDate"',
  'id="portfolioAsOf"', 'id="portfolioPerfSwitch"', 'id="portfolioPerformance"',
  'id="thesisNotes"',
  'In-app alerts, checked when the app loads and on refresh while open. Not real-time monitoring; no email/push.',
  'Earnings calendar: not available',
  'Local tracker stored in this browser only, in local storage.']) {
  checkHas(html, needle, `index.html carries ${needle.slice(0, 40)}`);
}
check(html.indexOf('watchlist.js?v=4') < html.indexOf('app.js?v=33'),
  true, 'watchlist.js loads before app.js');
const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
for (const needle of ['profile.js?v=38', 'northstar.v2.watchlists', 'northstar.v1.fundAlerts',
  'normalizeWatchlists(lsGet(LS_KEYS.watchlists, null), [...favorites])',
  'syncStarredFromFavorites', 'syncFavoritesFromStarred',
  'evaluateFundamentalAlertsNow', 'portfolioAllocations(rows)',
  'validateWatchlistImport(parsed, wlKnownTickers())']) {
  checkHas(appSrc, needle, `app.js wires ${needle.slice(0, 40)}`);
}
const profileSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
checkHas(profileSrc, 'renderThesisNotes(symbol)', 'profile renders thesis notes');
checkHas(profileSrc, "localStorage.getItem('northstar.v2.watchlists')",
  'profile reads watchlist storage directly');

console.log(`test_watchlist.js: ${checks} checks passed`);
