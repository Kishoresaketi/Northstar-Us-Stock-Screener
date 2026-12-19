#!/usr/bin/env node
// Local verification for Phase 3 (Professional Company Analysis).
// Extracts the pure Phase 3 helpers from profile.js and runs them against
// fixture data plus the real data/financials/*.json files — no DOM, no
// network, no push.
//
// Run:  node tests/test_phase3_company.js
//
// NOTE: no 'use strict' here on purpose — the extracted functions are
// loaded with a direct eval in sloppy mode so their declarations land
// in this file's scope.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');

// Extract top-level function declarations by name (brace matching).
// Keeps a preceding "async " so async functions stay async.
function extract(name) {
  let start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in profile.js`);
  if (src.slice(start - 6, start) === 'async ') start -= 6;
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

// Minimal DOM stub: records table HTML per id.
const tables = {};
const switches = {};
global.document = {
  querySelector(sel) {
    if (sel.startsWith('#') && sel.endsWith('Table')) {
      const id = sel.slice(1);
      tables[id] = tables[id] || { innerHTML: '' };
      return tables[id];
    }
    if (sel.startsWith('#') && (sel.endsWith('Eyebrow') || sel.endsWith('Subtitle') || sel.endsWith('Note'))) {
      return { textContent: '' };
    }
    return { textContent: '' };
  },
  querySelectorAll(sel) {
    if (sel.includes('PeriodSwitch')) {
      const id = sel.match(/#(\w+)/)[1];
      switches[id] = switches[id] || [{ dataset: { period: 'yearly' }, classList: { toggle() {} } }];
      return switches[id];
    }
    return [];
  },
};

// Statement-table state lives at module level in profile.js; the
// extracted render functions reference these bindings, so define them
// here before eval.
const statementBuilt = {};
const statementSort = {};
const statementFilter = {};
let profitData = null;
let periodData = null;

const fns = ['fmtMillions', 'fmtCap', 'fmtPct', 'fmtSignedPct', 'fmtNum',
  'fmtDollars', 'fmtDays', 'fmtDate', 'cellNumber', 'filterStatementRows',
  'sortStatementRows', 'histValRows', 'earningsHistoryRows',
  'marginTrendCard', 'growthConsistencyCard', 'escapeHtml', 'table',
  'emptyTable', 'applyStatementView', 'storeStatementTable', 'currencyOf', 'currencyUnitLabel', 'parseQuarterLabel', 'consecutiveQuarters', 'ttmFor',
  'ttmCashflow', 'ttmRatios', 'halfYearly', 'halfYearlyRatios',
  'profitRowsFor', 'balanceRowsFor', 'cashflowRowsFor', 'ratiosRowsFor',
  'renderProfit', 'renderPeriodSection', 'renderBalance', 'renderCashflow',
  'renderRatios', 'renderEarningsHistory', 'renderHistVal', 'descriptionState'];
for (const name of fns) eval(extract(name));

let checks = 0;
function check(actual, expected, label) {
  checks++;
  if (actual !== expected) throw new Error(`FAIL: ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function checkClose(actual, expected, label, tol = 0.001) {
  checks++;
  if (actual == null || Math.abs(actual - expected) > tol) throw new Error(`FAIL: ${label}: expected ~${expected}, got ${actual}`);
}
function checkContains(haystack, needle, label) {
  checks++;
  if (!String(haystack).includes(needle)) throw new Error(`FAIL: ${label}: expected to contain ${JSON.stringify(needle)}`);
}

// --- fmtDate ---
check(fmtDate('2026-09-26'), 'Sep 26, 2026', 'Sep 26 2026 formats as Sep 26, 2026');
check(fmtDate('2023-12-31'), 'Dec 31, 2023', 'Dec 31 2023 formats as Dec 31, 2023');
check(fmtDate(null), '—', 'null date formats as a dash');
check(fmtDate(''), '—', 'empty date formats as a dash');

// --- descriptionState (batch 3b) ---
check(descriptionState(null).text, 'No business description is available for this company.', 'no entry shows the honest not-available line');
check(descriptionState(null).url, null, 'no entry has no source URL');
check(descriptionState({ extract: '' }).text, 'No business description is available for this company.', 'empty extract shows the honest not-available line');
const descEntry = { extract: 'Apple Inc. is a technology company.', url: 'https://en.wikipedia.org/wiki/Apple_Inc.' };
check(descriptionState(descEntry).text, 'Apple Inc. is a technology company.', 'description renders the stored extract');
check(descriptionState(descEntry).url, 'https://en.wikipedia.org/wiki/Apple_Inc.', 'description keeps the article URL for attribution');
check(descriptionState({ extract: 'Text only.' }).url, null, 'description without a URL has no source link');

// --- cellNumber ---
check(cellNumber('$12,345'), 12345, 'dollar millions parse back to a number');
check(cellNumber('12.3%'), 12.3, 'percent parses back to a number');
check(cellNumber('-4.2%'), -4.2, 'negative percent parses back negative');
check(cellNumber('—'), null, 'dash parses to null');
check(cellNumber(''), null, 'empty parses to null');
check(cellNumber('$1.23'), 1.23, 'dollar amount parses back to a number');

// --- filterStatementRows / sortStatementRows ---
const stmtRows = [
  ['Revenue', '$1,000', '$1,100'],
  ['Operating income', '$200', '$220'],
  ['Net income', '$150', '—'],
  ['Tax %', '20.0%', '21.0%'],
];
check(filterStatementRows(stmtRows, 'rev').length, 1, 'search filters by metric name');
check(filterStatementRows(stmtRows, 'INCOME').length, 2, 'search is case-insensitive');
check(filterStatementRows(stmtRows, '').length, 4, 'empty search keeps all rows');
check(sortStatementRows(stmtRows, 1, -1)[0][0], 'Revenue', 'descending sort puts the largest value first');
check(sortStatementRows(stmtRows, 1, 1)[0][0], 'Tax %', 'ascending sort puts the smallest displayed value first (percent rows sort by their number)');
check(sortStatementRows(stmtRows, 2, -1)[3][0], 'Net income', 'blanks sort last even when descending');
check(sortStatementRows(stmtRows, 0, 1)[0][0], 'Net income', 'alphabetical sort starts at Net income');
const withDates = [['Period ended', 'Sep 26, 2026', 'Jun 27, 2026'], ...stmtRows];
check(sortStatementRows(withDates, 1, -1)[0][0], 'Period ended', 'the Period ended row stays pinned at the top when sorting');

// --- Fixtures ---
const annual = [
  { fy: 2021, revenue: 500, net_income: 100, eps: 2.00, equity: 400, shares: 50 },
  { fy: 2022, revenue: 550, net_income: 110, eps: 2.20, equity: 440, shares: 50 },
  { fy: 2023, revenue: 520, net_income: 104, eps: 2.08, equity: 460, shares: 50 },
  { fy: 2024, revenue: 600, net_income: 132, eps: 2.64, equity: 500, shares: 50 },
  { fy: 2025, revenue: 660, net_income: 145, eps: 2.90, equity: 550, shares: 50 },
  { fy: 2026, revenue: 700, net_income: 175, eps: 3.50, equity: 600, shares: 50 },
];
// One chart point near Dec 31 of each fiscal year (weekly closes).
const pts = annual.map(r => [Date.UTC(r.fy, 11, 30) / 1000, 100 + (r.fy - 2021) * 10]);

// --- histValRows ---
const hv = histValRows(annual, pts);
check(hv.length, 6, 'historical valuation covers all six fiscal years');
check(hv[0].close, 100, 'FY2021 year-end close is the nearest Dec 31 point');
checkClose(hv[5].pe, 150 / 3.5, 'FY2026 P/E is close over EPS');
checkClose(hv[5].ps, 150 / (700 / 50), 'FY2026 P/S is close over revenue per share');
checkClose(hv[5].pb, 150 / (600 / 50), 'FY2026 P/B is close over book value per share');
const negEps = histValRows([{ fy: 2026, revenue: 700, net_income: -10, eps: -0.20, equity: 600, shares: 50 }], pts);
check(negEps[0].pe, null, 'P/E is null on a loss year');
const noShares = histValRows([{ fy: 2026, revenue: 700, net_income: 175, eps: 3.50, equity: 600, shares: null }], pts);
check(noShares[0].ps, null, 'P/S is null when shares outstanding are missing');
check(noShares[0].pb, null, 'P/B is null when shares outstanding are missing');
check(histValRows(annual, []).every(r => r.close == null), true, 'no chart history means no year-end closes');
const farPts = [[Date.UTC(2026, 5, 30) / 1000, 150]];
check(histValRows([{ fy: 2026, revenue: 700, net_income: 175, eps: 3.50, equity: 600, shares: 50 }], farPts)[0].close, null, 'a close more than 14 days from Dec 31 does not count as the year-end close');

// --- earningsHistoryRows ---
const quarters = [
  { label: 'Q1 FY2025', end: '2024-12-28', revenue: 100, net_income: 20, eps: 1.00 },
  { label: 'Q2 FY2025', end: '2025-03-29', revenue: 110, net_income: 22, eps: 1.10 },
  { label: 'Q3 FY2025', end: '2025-06-28', revenue: 120, net_income: 24, eps: 1.20 },
  { label: 'Q4 FY2025', end: '2025-09-27', revenue: 130, net_income: 26, eps: 1.30 },
  { label: 'Q1 FY2026', end: '2025-12-27', revenue: 120, net_income: 24, eps: 1.20 },
  { label: 'Q2 FY2026', end: '2026-03-28', revenue: 132, net_income: 27, eps: 1.35 },
  { label: 'Q3 FY2026', end: '2026-06-27', revenue: 144, net_income: 29, eps: 1.45 },
  { label: 'Q4 FY2026', end: '2026-09-26', revenue: 156, net_income: 31, eps: 1.56 },
];
const eh = earningsHistoryRows(quarters);
check(eh.length, 8, 'earnings history covers all eight quarters');
check(eh[0].label, 'Q4 FY2026', 'earnings history is newest first');
check(eh[0].end, '2026-09-26', 'earnings history carries the period-end date');
checkClose(eh[0].yoyEps, (1.56 - 1.30) / 1.30, 'Q4 FY2026 YoY EPS growth is vs Q4 FY2025');
checkClose(eh[3].yoyEps, (1.20 - 1.00) / 1.00, 'Q1 FY2026 YoY EPS growth is vs Q1 FY2025');
check(earningsHistoryRows(quarters.slice(0, 4))[0].yoyEps, null, 'YoY EPS is null when the year-ago quarter is missing');

// --- marginTrendCard / growthConsistencyCard ---
const marginUp = marginTrendCard(annual);
check(marginUp[0], 'Margin trend', 'margin trend card is titled');
checkContains(marginUp[1], '25.0%', 'margin trend names the latest net margin');
checkContains(marginUp[1], '20.0%', 'margin trend names the earlier net margin');
check(marginTrendCard(annual.slice(0, 1)), null, 'margin trend needs at least two years');
const consistency = growthConsistencyCard(annual);
check(consistency[0], 'Growth consistency', 'growth consistency card is titled');
checkContains(consistency[1], '4 of the last 5', 'revenue grew in 4 of the last 5 year-over-year comparisons');
check(growthConsistencyCard(annual.slice(0, 2)), null, 'growth consistency needs at least three years');

// --- TTM rows ---
const M = 1000000;
const q4 = [
  { label: 'Q1 FY2026', revenue: 100 * M, cogs: 60 * M, expenses: 20 * M, operating_income: 20 * M, other_income: 1 * M, interest: 2 * M, depreciation: 3 * M, pbt: 18 * M, tax: 4 * M, net_income: 14 * M, eps: 0.28, assets: 500 * M, equity: 300 * M, debt: 100 * M, cash: 50 * M, payables: 30 * M, cfo: 25 * M, capex: 5 * M, fcf: 20 * M, dividends: 2 * M, receivables: 40 * M, inventory: 30 * M, curr_assets: 150 * M, curr_liab: 80 * M },
  { label: 'Q2 FY2026', revenue: 110 * M, cogs: 66 * M, expenses: 22 * M, operating_income: 22 * M, other_income: 1 * M, interest: 2 * M, depreciation: 3 * M, pbt: 20 * M, tax: 4 * M, net_income: 16 * M, eps: 0.32, assets: 520 * M, equity: 310 * M, debt: 100 * M, cash: 55 * M, payables: 32 * M, cfo: 27 * M, capex: 6 * M, fcf: 21 * M, dividends: 2 * M, receivables: 42 * M, inventory: 32 * M, curr_assets: 155 * M, curr_liab: 82 * M },
  { label: 'Q3 FY2026', revenue: 120 * M, cogs: 72 * M, expenses: 24 * M, operating_income: 24 * M, other_income: 1 * M, interest: 2 * M, depreciation: 3 * M, pbt: 22 * M, tax: 5 * M, net_income: 17 * M, eps: 0.34, assets: 540 * M, equity: 320 * M, debt: 100 * M, cash: 60 * M, payables: 34 * M, cfo: 29 * M, capex: 6 * M, fcf: 23 * M, dividends: 2 * M, receivables: 44 * M, inventory: 34 * M, curr_assets: 160 * M, curr_liab: 84 * M },
  { label: 'Q4 FY2026', revenue: 130 * M, cogs: 78 * M, expenses: 26 * M, operating_income: 26 * M, other_income: 1 * M, interest: 2 * M, depreciation: 3 * M, pbt: 24 * M, tax: 5 * M, net_income: 19 * M, eps: 0.38, assets: 560 * M, equity: 330 * M, debt: 100 * M, cash: 65 * M, payables: 36 * M, cfo: 31 * M, capex: 7 * M, fcf: 24 * M, dividends: 2 * M, receivables: 46 * M, inventory: 36 * M, curr_assets: 165 * M, curr_liab: 86 * M },
];
const cf = ttmCashflow(q4);
check(cf.cfo, 112 * M, 'TTM cash from operations sums the last four quarters');
check(cf.fcf, 88 * M, 'TTM free cash flow sums the last four quarters');
check(ttmCashflow(q4.slice(0, 3)), null, 'TTM cash flow is null with fewer than four quarters');
const tr = ttmRatios(q4);
checkClose(tr.roe, 66 / 330, 'TTM ROE is TTM net income over the latest equity');
checkClose(tr.opm, 92 / 460, 'TTM operating margin is TTM operating income over TTM revenue');
checkClose(tr.debt_equity, 100 / 330, 'TTM debt/equity uses the latest balances');
checkClose(tr.asset_turnover, 460 / 560, 'TTM asset turnover is TTM revenue over latest assets');

profitData = { annual, quarterly: q4 };
periodData = { annual, quarterly: q4, ratios: [], quarterly_ratios: [] };
const pttm = profitRowsFor('ttm');
check(pttm.headers.join('|'), 'Metric|TTM', 'P&L TTM view has a single TTM column');
check(pttm.rows[0][1], '$460', 'P&L TTM revenue is the four-quarter sum');
check(pttm.rows.find(r => r[0] === 'Net income')[1], '$66', 'P&L TTM net income is the four-quarter sum');
const bttm = balanceRowsFor('ttm');
check(bttm.headers[1], 'Q4 FY2026', 'balance-sheet TTM shows the latest quarter');
check(bttm.rows[0][1], '$65', 'balance-sheet TTM cash is the latest quarter-end balance');
const cttm = cashflowRowsFor('ttm');
check(cttm.rows[0][1], '$112', 'cash-flow TTM cash from operations is the four-quarter sum');
const rttm = ratiosRowsFor('ttm');
check(rttm.headers.join('|'), 'Ratio|TTM', 'ratios TTM view has a single TTM column');
check(rttm.rows[0][1], '20.0%', 'ratios TTM ROE renders as a percent');

// --- renderProfit('ttm') renders through the statement store ---
renderProfit('ttm');
checkContains(tables.profitTable.innerHTML, 'TTM', 'renderProfit TTM renders the TTM column');
checkContains(tables.profitTable.innerHTML, '$460', 'renderProfit TTM renders the TTM revenue');
renderBalance('ttm');
checkContains(tables.balanceTable.innerHTML, 'Q4 FY2026', 'renderBalance TTM renders the latest quarter');
renderCashflow('ttm');
checkContains(tables.cashflowTable.innerHTML, '$112', 'renderCashflow TTM renders the TTM cash flow');
renderRatios('ttm');
checkContains(tables.ratiosTable.innerHTML, '20.0%', 'renderRatios TTM renders the TTM ROE');

// --- renderEarningsHistory ---
renderEarningsHistory({ quarterly: quarters });
checkContains(tables.earningsHistoryTable.innerHTML, 'Q4 FY2026', 'earnings history renders the latest quarter');
checkContains(tables.earningsHistoryTable.innerHTML, 'Sep 26, 2026', 'earnings history renders the period-end date');
checkContains(tables.earningsHistoryTable.innerHTML, '+20.0%', 'earnings history renders YoY EPS growth');

// --- Real data: AAPL ---
const aapl = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/financials/AAPL.json'), 'utf8'));
profitData = { annual: aapl.annual, quarterly: aapl.quarterly };
periodData = { annual: aapl.annual, quarterly: aapl.quarterly, ratios: aapl.ratios, quarterly_ratios: aapl.quarterly_ratios || [] };
const aaplPttm = profitRowsFor('ttm');
check(aaplPttm.headers[1], 'TTM', 'AAPL P&L TTM view has a TTM column');
check(aaplPttm.rows[0][1].startsWith('$'), true, 'AAPL P&L TTM revenue renders');
const aaplEh = earningsHistoryRows(aapl.quarterly);
check(aaplEh.length, aapl.quarterly.length, 'AAPL earnings history covers all reported quarters');
// The Dec 6 rebuild landed the derived-Q4 end dates in the static
// files, so all twelve quarters carry dates now (the live API serves
// them too).
check(aaplEh.filter(r => r.end != null).length, aapl.quarterly.length, 'AAPL earnings history carries period-end dates on every quarter');
const aaplHv = histValRows(aapl.annual, JSON.parse(fs.readFileSync(path.join(ROOT, 'data/chart/AAPL-10y.json'), 'utf8')).points);
check(aaplHv.filter(r => r.pe != null).length >= 8, true, 'AAPL has a P/E for most of the last ten years');
// P/S and P/B need the shares field, which the Dec 6 rebuild landed in
// the static files; the fixture above already proves the math.
check(aaplHv.filter(r => r.ps != null).length >= 8, true, 'AAPL has a P/S for most of the last ten years');
check(aaplHv.filter(r => r.pb != null).length >= 8, true, 'AAPL has a P/B for most of the last ten years');
check(marginTrendCard(aapl.annual) != null, true, 'AAPL gets a margin-trend card');
check(growthConsistencyCard(aapl.annual) != null, true, 'AAPL gets a growth-consistency card');

// --- description wiring (batch 3b) ---
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
checkContains(indexHtml, 'id="companyDescription"', 'index.html has the company description block');
checkContains(indexHtml, 'id="companyDescriptionText"', 'index.html has the description text element');
checkContains(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), 'profile.js?v=38', 'app.js lazy-loads profile.js?v=38 (Phase 12)');
checkContains(indexHtml, 'profile.css?v=16', 'index.html loads profile.css?v=16');

checkContains(indexHtml, 'profile.css?v=16', 'index.html loads profile.css?v=16');
checkContains(src, 'company-descriptions.json', 'profile.js loads the descriptions data');
checkContains(src, 'CC BY-SA', 'profile.js attributes the Wikipedia text');

// --- renderHistVal (async, stubbed chart) ---
async function main() {
  global.NorthstarAPI = { chart: async () => ({ points: pts }) };
  await renderHistVal({ symbol: 'TEST', annual });
  checkContains(tables.histValTable.innerHTML, 'FY2026', 'historical valuation renders the latest fiscal year');
  checkContains(tables.histValTable.innerHTML, '42.9', 'historical valuation renders the FY2026 P/E');
  global.NorthstarAPI = { chart: async () => { throw new Error('no history'); } };
  await renderHistVal({ symbol: 'TEST', annual });
  checkContains(tables.histValTable.innerHTML, 'cannot be computed', 'missing chart history shows an honest empty state');
  console.log(`ALL CHECKS PASSED (${checks} checks)`);
}
// --- batch 3c: stale-profile flash ---
// Persistent DOM stub for the clear functions: every selector returns the
// same element object, so the tests can seed stale content and assert it
// was cleared. Replaces global.document after main() has run.
const els3c = new Map();
function el3c(sel) {
  if (!els3c.has(sel)) els3c.set(sel, { innerHTML: '', textContent: '', hidden: false, value: '', classList: { add() {}, remove() {}, toggle() {} } });
  return els3c.get(sel);
}
// The clear functions read the table/note id lists from profile.js;
// parse the real lists out of the source so the tests stay tied to them.
const tableIds3c = src.match(/const PROFILE_TABLE_IDS = \[([^\]]+)\]/)[1].split(',').map(s => s.trim().replace(/['"]/g, ''));
const noteIds3c = src.match(/const PROFILE_NOTE_IDS = \[([^\]]+)\]/)[1].split(',').map(s => s.trim().replace(/['"]/g, ''));
// The extracted clear functions close over these module-level lists.
const PROFILE_TABLE_IDS = tableIds3c;
const PROFILE_NOTE_IDS = noteIds3c;
// Batch 5b: clearProfileExtras also blanks the DCF calculator fields.
const dcfFieldsSrc = src.slice(src.indexOf('const DCF_FIELDS = ['), src.indexOf('];', src.indexOf('const DCF_FIELDS = [')));
const DCF_FIELDS = [...dcfFieldsSrc.matchAll(/\['(dcf\w+)', '(\w+)', '([^']+)'\]/g)].map(m => [m[1], m[2], m[3]]);
let dcfDefaults = null;
let profileNavSeq = 0;
// Phase 7: clearProfileExtras also resets the peer comparison panel.
let peerCmpState = null;
let peerCmpSearchTimer = null;
let insiderTxData = null;
let insiderTxLoaded = false;
// Phase 6 batch 6a: loadInsiderTx reads the shared header list.
const INSIDER_TX_HEADERS = ['Transaction date', 'Filing date', 'Insider', 'Transaction', 'Shares', 'Price', 'Value', 'Shares after'];
const fns3c = ['profileNavToken', 'isCurrentProfileNav', 'clearProfileTables', 'clearProfileExtras', 'setPriceHistoryMessage', 'setChartSummaryMessage', 'setDescriptionMessage', 'clearProfileShell', 'clearProfileForNavigation', 'renderFinancialsUnavailable', 'table', 'emptyTable', 'escapeHtml', 'fmtDate', 'fmtShares', 'fmtDollars', 'fmtMillions', 'insiderTxRows', 'insiderTxNoteText', 'loadInsiderTx', 'peerCmpEl', 'peerCmpSetMessage', 'resetPeerComparePanel', 'clearResearchPanel'];
for (const name of fns3c) eval(extract(name));

async function main3c() {
  const before = checks;
  global.document = {
    querySelector(sel) { return el3c(sel); },
    querySelectorAll() { return []; },
  };
  // Wiring pins: the token guard lives in every async profile load, and
  // openProfile clears before it fetches.
  checkContains(src, 'const navSeq = ++profileNavSeq;', 'openProfile bumps the navigation sequence');
  checkContains(src, 'clearProfileForNavigation();', 'openProfile clears stale content before fetching');
  // loadChart has a default object parameter (opts = {}), which the
  // brace-matching extract() mistakes for the function body, so check
  // its source slice directly instead of extracting it.
  const loadChartStart = src.indexOf('async function loadChart');
  const loadChartSrc = src.slice(loadChartStart, src.indexOf('\n// --- Price history', loadChartStart));
  checkContains(loadChartSrc, 'isCurrentProfileNav', 'loadChart checks the navigation token after its await');
  checkContains(loadChartSrc, "svg.innerHTML = '';", 'loadChart clears the drawn chart on a fresh load');
  for (const name of ['renderHistVal', 'renderTechnicals', 'loadShareholding', 'loadInsiderTx', 'loadDescription', 'loadDocuments', 'refreshProfileQuote']) {
    checkContains(extract(name), 'isCurrentProfileNav', `${name} checks the navigation token after its await`);
  }
  checkContains(extract('renderFinancialsUnavailable'), 'clearProfileShell', 'renderFinancialsUnavailable reuses the shared shell clear');
  check(tableIds3c.includes('earningsTable') && tableIds3c.includes('dividendsTable') && tableIds3c.includes('risksTable') && tableIds3c.includes('technicalsTable'), true, 'table clear list covers earnings, dividends, risks and technicals tables');
  check((indexHtml.match(/id="earningsNote"/g) || []).length, 1, 'earningsNote id appears exactly once (no duplicate)');
  checkContains(indexHtml, 'id="earningsQualityNote"', 'index.html has the earnings-quality note under its own id');

  // clearProfileForNavigation: seed every section with stale content.
  const seedStale = () => {
    for (const id of tableIds3c) el3c('#' + id).innerHTML = '<tbody><tr><td>STALE AAPL ROW</td></tr></tbody>';
    for (const id of noteIds3c) el3c('#' + id).textContent = 'STALE AAPL NOTE';
    el3c('#valScenarios').innerHTML = '<article>STALE DCF</article>';
    el3c('#valNote').textContent = 'STALE VAL NOTE';
    el3c('#valImplied').textContent = 'STALE IMPLIED';
    el3c('#valComps').textContent = 'STALE COMPS';
    el3c('#dcfOutputs').innerHTML = '<article>STALE CALCULATOR</article>';
    el3c('#dcfSensWacc').innerHTML = 'STALE SENSITIVITY';
    el3c('#dcfSensGrowth').innerHTML = 'STALE SENSITIVITY';
    el3c('#dcfNote').textContent = 'STALE CALCULATOR NOTE';
    for (const [id] of DCF_FIELDS) { el3c('#' + id).value = '99'; el3c('#src-' + id).textContent = 'STALE SOURCE'; }
    el3c('#priceHistoryBody').innerHTML = 'STALE PRICES';
    el3c('#priceHistoryTable').innerHTML = '<tbody><tr><td>STALE PRICE ROW</td></tr></tbody>';
    el3c('#chartSummary').textContent = 'STALE SUMMARY LINE';
    el3c('#companyDescriptionText').textContent = 'STALE APPLE DESCRIPTION';
    el3c('#companyDescriptionSource').innerHTML = 'STALE SOURCE';
    el3c('#companyDescription').hidden = true;
    el3c('#profileUpdated').textContent = 'Updated STALE';
    el3c('#chartLegend').hidden = false;
    el3c('#dataNotes').hidden = false;
    el3c('#dataNotesList').innerHTML = '<li>STALE NOTE</li>';
    el3c('#growthGrid').innerHTML = '<article>STALE GROWTH</article>';
    el3c('#prosList').innerHTML = '<li>STALE PRO</li>';
    statementBuilt.quarterlyTable = { headers: [], rows: [] };
    statementSort.quarterlyTable = { col: 1, dir: 1 };
    profitData = { annual: [] };
    periodData = { annual: [] };
  };
  seedStale();
  clearProfileForNavigation();
  for (const id of tableIds3c) {
    checkContains(el3c('#' + id).innerHTML, 'Loading filings…', `navigation clears ${id} to a loading state`);
    check(el3c('#' + id).innerHTML.includes('STALE'), false, `navigation leaves no stale rows in ${id}`);
  }
  check(el3c('#valScenarios').innerHTML, '', 'navigation empties the valuation scenarios');
  check(el3c('#valNote').textContent, 'Loading valuation…', 'navigation shows a valuation loading state');
  check(el3c('#valImplied').textContent, '', 'navigation clears the implied-growth note');
  check(el3c('#valComps').textContent, '', 'navigation clears the peer-comparison note');
  check(el3c('#dcfOutputs').innerHTML, '', 'navigation empties the DCF calculator outputs');
  check(el3c('#dcfSensWacc').innerHTML, '', 'navigation empties the WACC sensitivity grid');
  check(el3c('#dcfSensGrowth').innerHTML, '', 'navigation empties the growth sensitivity grid');
  check(el3c('#dcfNote').textContent, '', 'navigation clears the DCF calculator note');
  for (const [id] of DCF_FIELDS) {
    check(el3c('#' + id).value, '', `navigation blanks the ${id} assumption input`);
    check(el3c('#src-' + id).textContent, '', `navigation clears the ${id} source label`);
  }
  for (const id of noteIds3c) check(el3c('#' + id).textContent, '', `navigation clears the ${id} note`);
  checkContains(el3c('#priceHistoryBody').innerHTML, 'Loading price history…', 'navigation shows a price-history loading state');
  check(el3c('#chartSummary').textContent, 'Loading…', 'navigation clears the chart summary line to a loading state');
  check(el3c('#priceHistoryNote').textContent, '', 'navigation clears the price-history note');
  checkContains(el3c('#priceHistoryTable').innerHTML, 'Loading price history…', 'navigation clears the price-history table to a loading state');
  check(el3c('#companyDescriptionText').textContent, 'Loading business description…', 'navigation shows a description loading state');
  check(el3c('#companyDescriptionSource').innerHTML, '', 'navigation clears the description source');
  check(el3c('#companyDescription').hidden, false, 'navigation keeps the description block visible with its loading state');
  check(el3c('#profileUpdated').textContent, 'Loading…', 'navigation shows a loading timestamp');
  check(el3c('#chartLegend').hidden, true, 'navigation hides the chart legend');
  check(el3c('#dataNotes').hidden, true, 'navigation hides the data-notes block');
  check(el3c('#dataNotesList').innerHTML, '', 'navigation empties the data-notes list');
  checkContains(el3c('#growthGrid').innerHTML, 'Loading filings…', 'navigation shows a growth loading state');
  check(Object.keys(statementBuilt).length, 0, 'navigation drops stored statement rows');
  check(Object.keys(statementSort).length, 0, 'navigation drops stored statement sorts');
  check(profitData, null, 'navigation drops the profit data');
  check(periodData, null, 'navigation drops the period data');

  // renderFinancialsUnavailable: the error path clears the same sections.
  seedStale();
  renderFinancialsUnavailable('No SEC filings found for this ticker.');
  for (const id of tableIds3c) checkContains(el3c('#' + id).innerHTML, 'No SEC filings found for this ticker.', `error state writes the message into ${id}`);
  check(el3c('#valScenarios').innerHTML, '', 'error state empties the valuation scenarios');
  check(el3c('#companyDescriptionText').textContent, 'No business description is available for this company.', 'error state shows the honest description line');
  checkContains(el3c('#priceHistoryBody').innerHTML, 'No SEC filings found for this ticker.', 'error state writes the message into the price-history body');
  check(el3c('#chartSummary').textContent, 'No SEC filings found for this ticker.', 'error state writes the message into the chart summary line');

  // Navigation token: a token from before a navigation is stale after it.
  profileNavSeq = 0;
  const tok = profileNavToken();
  check(isCurrentProfileNav(tok), true, 'token is current before any navigation');
  profileNavSeq++;
  check(isCurrentProfileNav(tok), false, 'token is stale after a navigation');
  check(isCurrentProfileNav(profileNavToken()), true, 'a fresh token is current');

  // Race: a late-resolving stale insider load must not overwrite the new
  // ticker. The fetch stub returns a promise the test resolves by hand.
  profileNavSeq = 0;
  insiderTxLoaded = false;
  insiderTxData = null;
  let fetchResolve;
  global.fetch = () => new Promise(resolve => { fetchResolve = resolve; });
  el3c('#insiderTxTable').innerHTML = '<tbody><tr><td>Loading filings…</td></tr></tbody>';
  const staleLoad = loadInsiderTx('AAPL');
  profileNavSeq++; // the user navigated to another ticker mid-fetch
  fetchResolve({ ok: true, json: async () => ({ entries: { AAPL: { transactions: [{ date: '2026-11-16', owner: 'STALE OWNER', code: 'S', label: 'Open-market sale', shares: 100, price: 150, value: 15000, shares_after: 1000 }] } } }) });
  await staleLoad;
  check(el3c('#insiderTxTable').innerHTML.includes('STALE OWNER'), false, 'stale insider load does not write the old ticker');
  check(el3c('#insiderTxTable').innerHTML.includes('Loading filings…'), true, 'stale insider load leaves the loading state in place');
  // Positive control: a current-token load renders.
  insiderTxLoaded = false;
  insiderTxData = null;
  let fetchResolve2;
  global.fetch = () => new Promise(resolve => { fetchResolve2 = resolve; });
  const currentLoad = loadInsiderTx('NVDA');
  fetchResolve2({ ok: true, json: async () => ({ entries: { NVDA: { transactions: [{ date: '2026-11-17', owner: 'CURRENT OWNER', code: 'S', label: 'Open-market sale', shares: 200, price: 160, value: 32000, shares_after: 2000 }] } } }) });
  await currentLoad;
  check(el3c('#insiderTxTable').innerHTML.includes('CURRENT OWNER'), true, 'current insider load renders the new ticker');
  console.log(`BATCH 3C CHECKS PASSED (${checks - before} checks)`);
}
main().then(() => main3c()).catch(error => { console.error(error.message); process.exit(1); });
