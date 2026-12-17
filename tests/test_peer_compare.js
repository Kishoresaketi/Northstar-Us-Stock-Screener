// Tests for the peer-comparison math (Phase 7).
// Run: node tests/test_peer_compare.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'peer-compare.js'), 'utf8');

// Eval the whole module and pull its globals out of the eval scope
// (wrapped so the eval's function declarations stay contained).
const api = (() => eval(src + `
;({ PEER_MAX, PEER_METRICS, PEER_DEFAULT_COLUMNS, peerMetricsFromFinancials,
    peerPerformance, rebaseSeries, peerBestWorst, addPeer, removePeer,
    normalizePeerGroup, peerCompareCsv, peerCompareExportRows })`))();
const { PEER_MAX, PEER_METRICS, PEER_DEFAULT_COLUMNS, peerMetricsFromFinancials,
  peerPerformance, rebaseSeries, peerBestWorst, addPeer, removePeer,
  normalizePeerGroup, peerCompareCsv, peerCompareExportRows } = api;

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
function checkDeep(actual, expected, label) {
  checks++;
  assert.deepStrictEqual(actual, expected, label);
}

// --- Metric catalogue: exact keys in order, sane metadata ---
check(PEER_MAX, 10, 'peer list caps at ten companies');
checkDeep(PEER_METRICS.map(m => m.key),
  ['revGrowth', 'epsGrowth', 'grossMargin', 'opMargin', 'netMargin', 'roic',
   'roe', 'fcfMargin', 'debtEquity', 'netDebt', 'pe', 'evEbitda', 'ps',
   'pfcf', 'perf1y', 'perf3y', 'perf5y'],
  'metrics are in the contracted order');
checkDeep(PEER_DEFAULT_COLUMNS,
  ['revGrowth', 'epsGrowth', 'grossMargin', 'opMargin', 'netMargin', 'roic',
   'roe', 'fcfMargin', 'debtEquity', 'pe', 'evEbitda', 'perf1y', 'perf3y'],
  'default columns are the contracted subset');
for (const metric of PEER_METRICS) {
  check(['signedPct', 'pct', 'num1', 'num2', 'cap'].includes(metric.format), true,
    `${metric.key} has a known format`);
  check(['high', 'low', null].includes(metric.better), true,
    `${metric.key} has a known better direction`);
  check(typeof metric.label === 'string' && metric.label.length > 0, true,
    `${metric.key} has a label`);
  check(typeof metric.period === 'string' && metric.period.length > 0, true,
    `${metric.key} has a period label`);
  check(typeof metric.definition === 'string' && metric.definition.endsWith('.'), true,
    `${metric.key} has a plain-sentence definition`);
}
const byKey = Object.fromEntries(PEER_METRICS.map(m => [m.key, m]));
check(byKey.revGrowth.format, 'signedPct', 'revenue growth is a signed percentage');
check(byKey.debtEquity.better, 'low', 'lower debt / equity is better');
check(byKey.netDebt.format, 'cap', 'net debt is a money figure');
check(byKey.pe.period, 'Price', 'P/E is labelled with the price period');
check(byKey.perf1y.period, 'Price only', 'price change is labelled price only');

// --- Extraction from a full stored record ---
const full = peerMetricsFromFinancials({
  symbol: 'NVDA', name: 'NVIDIA CORP',
  metrics: {
    growth: 0.8338, gross_margin: 0.7467, op_margin: 0.6521, net_margin: 0.6366,
    roic: 0.6637, roe: 1.2262, fcf_margin: 0.4931, debt_equity: 0.0602,
    net_debt: -1138000000, pe: 19.51, ev_ebitda: 18.69, ps: 12.42, pfcf: 25.19,
    period_label: 'Q2 FY2027',
  },
  annual: [{ fy: 2025, eps: 2.0 }, { fy: 2026, eps: 3.0 }],
});
check(full.symbol, 'NVDA', 'symbol passes through');
check(full.name, 'NVIDIA CORP', 'name passes through');
check(full.periodLabel, 'Q2 FY2027', 'period label passes through');
checkClose(full.values.revGrowth, 0.8338, 'revenue growth from metrics.growth');
checkClose(full.values.epsGrowth, 0.5, 'EPS growth from the annual rows');
check(full.epsGrowthNote, null, 'no EPS note when growth is meaningful');
checkClose(full.values.grossMargin, 0.7467, 'gross margin extracted');
checkClose(full.values.opMargin, 0.6521, 'operating margin extracted');
checkClose(full.values.netMargin, 0.6366, 'net margin extracted');
checkClose(full.values.roic, 0.6637, 'ROIC extracted');
checkClose(full.values.roe, 1.2262, 'ROE extracted');
checkClose(full.values.fcfMargin, 0.4931, 'stored FCF margin extracted');
checkClose(full.values.debtEquity, 0.0602, 'debt / equity extracted');
check(full.values.netDebt, -1138000000, 'net debt keeps its sign (net cash)');
checkClose(full.values.pe, 19.51, 'P/E extracted');
checkClose(full.values.evEbitda, 18.69, 'EV / EBITDA extracted');
checkClose(full.values.ps, 12.42, 'price / sales extracted');
checkClose(full.values.pfcf, 25.19, 'price / FCF extracted');
check(full.values.perf1y, null, 'price change starts null, filled from chart data');
check(full.values.perf3y, null, '3Y price change starts null');
check(full.values.perf5y, null, '5Y price change starts null');
checkDeep(Object.keys(full.values).sort(), PEER_METRICS.map(m => m.key).sort(),
  'values holds exactly the metric keys');

// --- Extraction with missing and non-finite figures: null, never zero ---
const empty = peerMetricsFromFinancials({});
check(empty.symbol, null, 'missing symbol is null');
check(empty.name, null, 'missing name is null');
check(empty.periodLabel, null, 'missing period label is null');
check(empty.epsGrowthNote, null, 'missing annual data carries no EPS note');
check(Object.values(empty.values).every(v => v === null), true,
  'every value is null when nothing was reported');
const junk = peerMetricsFromFinancials({
  symbol: 'JUNK', name: 'Junk Co',
  metrics: { growth: NaN, pe: Infinity, roe: 'high', gross_margin: null },
  annual: 'not-an-array',
});
check(junk.values.revGrowth, null, 'NaN growth becomes null');
check(junk.values.pe, null, 'infinite P/E becomes null');
check(junk.values.roe, null, 'a string ROE becomes null');
check(junk.values.grossMargin, null, 'null margin stays null');
check(junk.values.epsGrowth, null, 'a non-array annual field gives no EPS growth');

// --- FCF margin fallback: only from reported FCF over positive revenue ---
const fallback = peerMetricsFromFinancials({
  metrics: { fcf_margin: null, fcf_ttm: 25, revenue_ttm: 100 },
});
checkClose(fallback.values.fcfMargin, 0.25, 'FCF margin falls back to FCF / revenue');
const storedWins = peerMetricsFromFinancials({
  metrics: { fcf_margin: 0.4, fcf_ttm: 25, revenue_ttm: 100 },
});
checkClose(storedWins.values.fcfMargin, 0.4, 'the stored FCF margin wins over the fallback');
check(peerMetricsFromFinancials({ metrics: { fcf_ttm: 25, revenue_ttm: 0 } }).values.fcfMargin,
  null, 'zero revenue cannot produce an FCF margin');
check(peerMetricsFromFinancials({ metrics: { revenue_ttm: 100 } }).values.fcfMargin,
  null, 'missing FCF cannot produce an FCF margin');
check(peerMetricsFromFinancials({ metrics: { fcf_ttm: 25 } }).values.fcfMargin,
  null, 'missing revenue cannot produce an FCF margin');

// --- EPS growth honesty ---
const epsOf = annual => peerMetricsFromFinancials({ metrics: {}, annual });
checkClose(epsOf([{ fy: 2024, eps: 1 }, { fy: 2025, eps: 1.5 }]).values.epsGrowth, 0.5,
  'normal EPS growth');
checkClose(epsOf([{ fy: 2024, eps: 2 }, { fy: 2025, eps: -1 }]).values.epsGrowth, -1.5,
  'a swing into loss is a real negative growth figure');
checkClose(epsOf([{ fy: 2024, eps: 2 }, { fy: 2025, eps: 0 }]).values.epsGrowth, -1,
  'EPS falling to zero is -100%');
const priorZero = epsOf([{ fy: 2024, eps: 0 }, { fy: 2025, eps: 1.5 }]);
check(priorZero.values.epsGrowth, null, 'zero prior EPS gives no growth percentage');
check(priorZero.epsGrowthNote.includes('not meaningful'), true,
  'zero prior EPS is explained as not meaningful');
check(priorZero.epsGrowthNote.includes('FY2024') && priorZero.epsGrowthNote.includes('FY2025'),
  true, 'the EPS note names both fiscal years');
const priorNegative = epsOf([{ fy: 2024, eps: -0.5 }, { fy: 2025, eps: 1.5 }]);
check(priorNegative.values.epsGrowth, null, 'negative prior EPS gives no growth percentage');
check(priorNegative.epsGrowthNote.includes('not positive'), true,
  'negative prior EPS is explained');
check(epsOf([]).values.epsGrowth, null, 'no annual rows, no EPS growth');
check(epsOf([{ fy: 2025, eps: 1.5 }]).values.epsGrowth, null,
  'a single annual row has nothing to compare against');
const priorMissing = epsOf([{ fy: 2024, eps: null }, { fy: 2025, eps: 1.5 }]);
check(priorMissing.values.epsGrowth, null, 'missing prior EPS gives no growth');
check(priorMissing.epsGrowthNote, null, 'missing prior EPS carries no note');
checkClose(epsOf([{ fy: 2023, eps: 1 }, { fy: 2024, eps: 2 }, { fy: 2025, eps: null }]).values.epsGrowth,
  1, 'the latest row carrying an EPS is the comparison point');

// --- Price performance windows ---
const DAY = 86400;
const YEAR = 365.25 * DAY;
const LAST = 1800000000;
checkClose(peerPerformance([[LAST - YEAR, 100], [LAST - YEAR / 2, 110], [LAST, 150]], 1),
  0.5, 'one-year price change is close to close');
checkClose(peerPerformance([[LAST - 3 * YEAR, 50], [LAST, 150]], 3), 2,
  'three-year price change');
checkClose(peerPerformance([[LAST - YEAR, 100], [LAST, 80]], 1), -0.2,
  'a falling price gives a negative change');
check(peerPerformance([[LAST - 200 * DAY, 100], [LAST, 150]], 1), null,
  'history shorter than the window returns null, not a shorter span');
checkClose(peerPerformance([[LAST - YEAR + 44 * DAY, 100], [LAST, 120]], 1), 0.2,
  'a start point within 45 days of the target is used');
check(peerPerformance([[LAST - YEAR + 46 * DAY, 100], [LAST, 120]], 1), null,
  'a start point beyond the 45-day tolerance is not used');
check(peerPerformance([[LAST - YEAR - 100 * DAY, 90], [LAST - YEAR + 46 * DAY, 100], [LAST, 120]], 1),
  null, 'a gap around the start date returns null even with long history');
checkClose(peerPerformance(
  [[LAST - YEAR - 44 * DAY, 50], [LAST - YEAR + 10 * DAY, 100], [LAST, 120]], 1),
  0.2, 'the point closest to the target date wins');
check(peerPerformance([], 1), null, 'no points, no performance');
check(peerPerformance([[LAST, 100]], 1), null, 'one point, no performance');
check(peerPerformance(null, 1), null, 'missing points, no performance');
check(peerPerformance([[LAST - YEAR, 0], [LAST, 100]], 1), null,
  'a zero starting close is unusable');
check(peerPerformance([[LAST - YEAR, 100], [LAST, -5]], 1), null,
  'a non-positive final close is unusable');
check(peerPerformance([[LAST - YEAR, 100], [LAST, 150]], 0), null,
  'a zero-year window is undefined');

// --- Rebasing for the overlay chart ---
const rebased = rebaseSeries(
  [[1000, 50], [2000, 80], [3000, 100], [4000, 60]], 2000);
checkDeep(rebased, [{ ts: 2000, value: 100 }, { ts: 3000, value: 125 }, { ts: 4000, value: 75 }],
  'series rebases to 100 at the first point on or after the start');
checkDeep(rebaseSeries([[1000, 50]], 0), [], 'a single point cannot be rebased');
checkDeep(rebaseSeries([[1000, 50], [2000, 0], [3000, null]], 0), [],
  'non-positive and missing closes are dropped before rebasing');
checkDeep(rebaseSeries([[1000, 50], [2000, 60]], 5000), [],
  'a start after the series ends gives an empty series');
checkDeep(rebaseSeries(null, 0), [], 'missing points give an empty series');

// --- Best / worst highlighting ---
const bwRows = [
  { revGrowth: 0.5, pe: 30, netDebt: 100, roe: 0.2 },
  { revGrowth: 0.5, pe: 10, netDebt: -50, roe: 0.2 },
  { revGrowth: 0.1, pe: null, netDebt: 100, roe: null },
];
const bw = peerBestWorst(bwRows, ['revGrowth', 'pe', 'netDebt', 'roe', 'notAMetric']);
checkDeep(bw.revGrowth, { best: 0, worst: 2 }, 'high-is-better ties go to the first row');
checkDeep(bw.pe, { best: 1, worst: 0 }, 'low-is-better inverts best and worst, nulls skipped');
checkDeep(bw.netDebt, { best: 1, worst: 0 }, 'net cash is the best net debt');
check('roe' in bw, false, 'identical values produce no best or worst');
check('notAMetric' in bw, false, 'unknown keys are ignored');
checkDeep(peerBestWorst([{ pe: 10 }, { pe: null }], ['pe']), {},
  'a single reported value produces no best or worst');
checkDeep(peerBestWorst([], ['pe']), {}, 'no rows, no best or worst');
// No catalogue metric has a null direction, so flip one temporarily to
// prove directionless metrics are never judged.
byKey.roe.better = null;
try {
  checkDeep(peerBestWorst([{ roe: 0.1 }, { roe: 0.3 }], ['roe']), {},
    'a metric with no better direction is not judged');
} finally {
  byKey.roe.better = 'high';
}

// --- Peer list editing ---
const added = addPeer(['AMD'], ' intc ', 'NVDA');
checkDeep(added.list, ['AMD', 'INTC'], 'addPeer normalizes and appends the ticker');
check(added.error, null, 'a successful add has no error');
const original = ['AMD'];
addPeer(original, 'INTC', 'NVDA');
checkDeep(original, ['AMD'], 'addPeer does not mutate the input list');
const subjectAdd = addPeer(['AMD'], 'nvda', 'NVDA');
check(subjectAdd.error.includes('NVDA'), true, 'adding the subject is refused by name');
checkDeep(subjectAdd.list, ['AMD'], 'a refused add leaves the list unchanged');
check(addPeer(['AMD'], ' amd ', 'NVDA').error.includes('already'),
  true, 'adding a duplicate is refused');
const fullList = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
check(addPeer(fullList, 'K', 'NVDA').error.includes('full'),
  true, 'adding past the cap is refused');
check(addPeer([], '  ', 'NVDA').error != null, true, 'an empty ticker is refused');
checkDeep(removePeer(['AMD', 'INTC'], ' amd '), ['INTC'],
  'removePeer normalizes the ticker');
checkDeep(removePeer(['AMD'], 'INTC'), ['AMD'], 'removing an absent peer changes nothing');
checkDeep(removePeer(null, 'AMD'), [], 'removing from a missing list gives an empty list');

// --- Saved peer groups ---
const group = normalizePeerGroup({
  name: '  Chip peers  ', subject: ' nvda ',
  peers: ['amd', 'INTC', 'AMD', 'NVDA', 'AVGO'],
  columns: ['pe', 'bogus', 'revGrowth', 'pe'],
  savedAt: 1765000000000,
});
checkDeep(group, {
  name: 'Chip peers', subject: 'NVDA', peers: ['AMD', 'INTC', 'AVGO'],
  columns: ['pe', 'revGrowth'], savedAt: 1765000000000,
}, 'a valid group is trimmed, uppercased, deduped and filtered');
checkDeep(normalizePeerGroup({ name: 'G', subject: 'NVDA', peers: ['AMD'] }).columns,
  PEER_DEFAULT_COLUMNS, 'missing columns fall back to the defaults');
checkDeep(normalizePeerGroup(
  { name: 'G', subject: 'NVDA', peers: ['AMD'], columns: ['bogus'] }).columns,
  PEER_DEFAULT_COLUMNS, 'all-unknown columns fall back to the defaults');
check(normalizePeerGroup({ name: 'G', subject: 'NVDA', peers: ['AMD'] }).savedAt, null,
  'missing savedAt is null');
check(normalizePeerGroup(
  { name: 'G', subject: 'NVDA', peers: ['AMD'], savedAt: 'yesterday' }).savedAt, null,
  'a non-numeric savedAt is null');
const manyPeers = normalizePeerGroup({
  name: 'G', subject: 'NVDA',
  peers: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'P11', 'P12'],
});
check(manyPeers.peers.length, PEER_MAX, 'the peer list is capped at PEER_MAX');
check(normalizePeerGroup({ name: 'x'.repeat(60), subject: 'NVDA', peers: ['AMD'] }) != null,
  true, 'a 60-character name is accepted');
check(normalizePeerGroup(null), null, 'a missing group is invalid');
check(normalizePeerGroup({ name: '   ', subject: 'NVDA', peers: ['AMD'] }), null,
  'a blank name is invalid');
check(normalizePeerGroup({ name: 'x'.repeat(61), subject: 'NVDA', peers: ['AMD'] }), null,
  'a name over 60 characters is invalid');
check(normalizePeerGroup({ name: 'G', subject: '', peers: ['AMD'] }), null,
  'a blank subject is invalid');
check(normalizePeerGroup({ name: 'G', subject: 42, peers: ['AMD'] }), null,
  'a non-string subject is invalid');
check(normalizePeerGroup({ name: 'G', subject: 'NVDA', peers: 'AMD' }), null,
  'a non-array peer list is invalid');
check(normalizePeerGroup({ name: 'G', subject: 'NVDA', peers: [] }), null,
  'a group needs at least one peer');
check(normalizePeerGroup({ name: 'G', subject: 'NVDA', peers: ['NVDA'] }), null,
  'a group of only the subject has no peers');
check(normalizePeerGroup({ name: 'G', subject: 'NVDA', peers: ['', null, 7] }), null,
  'a group with no usable peer tickers is invalid');

// --- CSV export ---
const csvRows = [
  { symbol: 'NVDA', name: 'NVIDIA CORP', periodLabel: 'Q2 FY2027',
    values: { revGrowth: 0.8338, grossMargin: 0.7467, pe: 19.50950596,
      debtEquity: 0.06018703, netDebt: -1138000000, ps: null } },
  { symbol: 'ACME', name: 'Acme, "Widgets" Inc.', periodLabel: null,
    values: { revGrowth: -0.0525, grossMargin: null, pe: 8, debtEquity: 1.5,
      netDebt: 250000000, ps: 2.34567 } },
];
const csv = peerCompareCsv(
  { subject: 'NVDA', subjectName: 'NVIDIA CORP', generatedDate: '2026-12-13',
    peerSymbols: ['AMD', 'INTC'] },
  csvRows,
  ['revGrowth', 'grossMargin', 'pe', 'debtEquity', 'netDebt', 'ps', 'bogus']);
const csvLines = csv.split('\n');
check(csvLines[0], 'Northstar peer comparison — NVIDIA CORP (NVDA)', 'CSV title line');
check(csvLines[1], 'Generated,2026-12-13', 'CSV generated line');
check(csvLines[2], 'Peers,AMD,INTC', 'CSV peers line');
check(csvLines[3].includes('SEC filings via EDGAR'), true, 'CSV sources note names EDGAR');
check(csvLines[3].includes('blank = not reported'), true, 'CSV note explains blank cells');
check(csvLines[3].includes('price-only, not total return'), true,
  'CSV note states price change is not total return');
check(csvLines[4], '', 'a blank line separates the title block from the table');
check(csvLines[5],
  'Ticker,Company,Period,Revenue growth (%),Gross margin (%),P/E,Debt / equity,Net debt,Price / sales',
  'CSV header labels percentage columns with (%) and drops unknown keys');
check(csvLines[6], 'NVDA,NVIDIA CORP,Q2 FY2027,83.38,74.67,19.5095,0.0602,-1138000000,',
  'CSV row: percentages as points, numbers rounded, raw dollars, blank for missing');
check(csvLines[7], 'ACME,"Acme, ""Widgets"" Inc.",,-5.25,,8,1.5,250000000,2.3457',
  'CSV row: company names with commas and quotes are quoted, missing period is blank');
check(csv.endsWith('\n'), true, 'CSV ends with a newline');

// --- Excel export rows ---
const exported = peerCompareExportRows(csvRows,
  ['revGrowth', 'grossMargin', 'pe', 'netDebt', 'ps']);
checkDeep(exported.columns,
  [['symbol', 'Ticker'], ['name', 'Company'], ['periodLabel', 'Period'],
   ['revGrowth', 'Revenue growth (%)'], ['grossMargin', 'Gross margin (%)'],
   ['pe', 'P/E'], ['netDebt', 'Net debt'], ['ps', 'Price / sales']],
  'export columns pair keys with labels');
checkDeep(exported.rows[0],
  { symbol: 'NVDA', name: 'NVIDIA CORP', periodLabel: 'Q2 FY2027',
    revGrowth: 83.38, grossMargin: 74.67, pe: 19.5095,
    netDebt: -1138000000, ps: null },
  'export row: numeric percentages, null for missing');
checkDeep(exported.rows[1],
  { symbol: 'ACME', name: 'Acme, "Widgets" Inc.', periodLabel: null,
    revGrowth: -5.25, grossMargin: null, pe: 8, netDebt: 250000000, ps: 2.3457 },
  'export row: missing period and margin are null, not blank strings');
checkDeep(peerCompareExportRows([], ['pe']), { columns: [['symbol', 'Ticker'],
  ['name', 'Company'], ['periodLabel', 'Period'], ['pe', 'P/E']], rows: [] },
  'exporting no companies still returns the columns');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
