// Phase 11 audit follow-up, client side: currency labels read the
// stored currency (honest fallback), EPS is labelled net income /
// shares, histVal dashes split-suspect years, TTM windows require
// label-consecutive quarters, stale quarters get a data note, and
// the screener summary label prefers the data build stamp.
// Run: node tests/test_phase11_audit_followup.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkHas(text, needle, label) {
  checks++;
  assert.ok(String(text).includes(needle), `${label} (missing "${needle}")`);
}
function extract(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}
const profileSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
const fns = ['fin', 'currencyOf', 'currencyUnitLabel', 'fmtMillions',
  'fmtDate', 'parseQuarterLabel', 'consecutiveQuarters', 'ttmFor',
  'ttmCashflow', 'ttmGrowthFor', 'histValRows', 'dataNotesFor',
  'profileFreshnessLabel'];
for (const name of fns) eval(extract(profileSrc, name));

// Currency label: stored currency wins, missing is honest.
check(currencyUnitLabel({ currency: 'USD' }), 'in USD millions', 'USD label');
check(currencyUnitLabel({ metrics: { currency: 'eur' } }), 'in EUR millions', 'metrics currency label');
checkHas(currencyUnitLabel({}), 'currency not stored', 'missing currency fallback');
checkHas(currencyUnitLabel(null), 'currency not stored', 'null data fallback');

// EPS label is what the figure is, everywhere in profile.js.
check(profileSrc.includes('EPS diluted'), false, 'no EPS diluted label remains');
checkHas(profileSrc, 'EPS (net income / shares)', 'EPS relabelled');

// Consecutive TTM: scrambled/duplicate labels never slice-sum.
const q = (label, revenue) => ({ label, revenue, cfo: revenue / 2, capex: 10, fcf: revenue / 2 - 10 });
const good = [q('Q3 FY2025', 100), q('Q4 FY2025', 110), q('Q1 FY2026', 120), q('Q2 FY2026', 130)];
check(ttmFor(good).revenue, 460, 'consecutive TTM sums');
const scrambled = [q('Q3 FY2026', 100), q('Q4 FY2026', 110), q('Q3 FY2027', 120), q('Q1 FY2027', 130)];
check(ttmFor(scrambled), null, 'scrambled labels give no TTM');
check(ttmCashflow(scrambled), null, 'scrambled labels give no TTM cash flow');
const dup = [q('Q1 FY2026', 100), q('Q1 FY2026', 999), q('Q3 FY2026', 120), q('Q4 FY2026', 130)];
check(ttmFor(dup), null, 'duplicate label with a gap gives no TTM');
const eight = [100, 110, 120, 130].map((v, i) => q(`Q${i + 1} FY2025`, v))
  .concat([200, 220, 240, 260].map((v, i) => q(`Q${i + 1} FY2026`, v)));
check(ttmGrowthFor(eight, 'revenue'), 1,
  'TTM growth over 8 consecutive quarters');

// histVal split guard: share jump years dash, neighbours compute.
const annual = [
  { fy: 2023, revenue: 500, net_income: 100, eps: 2, equity: 400, shares: 50, debt: 100, cash: 50, operating_income: 150, depreciation: 10, fcf: 80 },
  { fy: 2024, revenue: 550, net_income: 110, eps: 0.22, equity: 440, shares: 500, debt: 100, cash: 50, operating_income: 160, depreciation: 10, fcf: 88 },
  { fy: 2025, revenue: 600, net_income: 132, eps: 0.264, equity: 500, shares: 500, debt: 100, cash: 50, operating_income: 180, depreciation: 10, fcf: 96 },
  { fy: 2026, revenue: 660, net_income: 145, eps: 0.29, equity: 550, shares: 500, debt: 100, cash: 50, operating_income: 190, depreciation: 10, fcf: 100 },
];
const pts = annual.map(r => [Date.UTC(r.fy, 11, 30) / 1000, 100]);
const hv = histValRows(annual, pts);
check(hv[0].pe, null, 'pre-split year P/E dashed');
check(hv[1].pe, null, 'split year P/E dashed');
check(hv[1].splitSuspect, true, 'split year flagged');
check(Math.round(hv[3].pe), Math.round(100 / 0.29), 'post-split year computes');
const epsHuge = histValRows([{ fy: 2026, revenue: 700, net_income: 175, eps: 10740, equity: 600, shares: 50 }], pts);
check(epsHuge[0].pe, null, '|EPS| over 1000 dashed');

// Stale-quarter + currency + anchor data notes.
const asOf = Math.floor(Date.UTC(2026, 11, 6) / 1000);
const stale = dataNotesFor({
  asOf, annual: [{ fy: 2014, equity: 100, cfo: 1, capex: 1, fcf: 1 }],
  quarterly: [{ label: 'Q1 FY2018', end: '2018-03-31', revenue: 10, operating_income: 1 }],
  metrics: { period_label: 'Q3 FY2026', cap: 100 },
}, asOf);
checkHas(stale.join(' '), 'latest stored quarter is Q1 FY2018', 'stale quarter note');
checkHas(stale.join(' '), 'currency is not stored', 'currency note');
checkHas(stale.join(' '), 'FY2014', 'stale anchor note');
const fresh = dataNotesFor({
  asOf, currency: 'USD',
  annual: [{ fy: 2025, equity: 100, cfo: 1, capex: 1, fcf: 1 }],
  quarterly: [{ label: 'Q3 FY2026', end: '2026-09-30', revenue: 10, operating_income: 1 }],
  metrics: { period_label: 'Q3 FY2026', cap: 100, currency: 'USD', data_notes: [] },
}, asOf);
check(fresh.some(n => n.includes('latest stored quarter')), false, 'fresh quarter has no stale note');
check(fresh.some(n => n.includes('currency is not stored')), false, 'stored currency has no note');

// Freshness label carries balance-sheet FY + currency.
const label = profileFreshnessLabel(
  { asOf, source: 'SEC EDGAR', currency: 'USD',
    metrics: { period_label: 'Q3 FY2026', balance_sheet_fy: 2025 } }, asOf);
checkHas(label, 'Balance sheet: FY2025', 'balance sheet FY in freshness label');
checkHas(label, 'Currency: USD', 'currency in freshness label');

// Screener summary vintage label prefers the build stamp.
const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
let summaryDataDate = 'Dec 6, 2026';
let summaryFileDate = 'Nov 17, 2026';
eval(extract(appSrc, 'summaryVintageLabel'));
check(summaryVintageLabel(), 'Summary data built Dec 6, 2026', 'build stamp preferred');
summaryDataDate = '';
checkHas(summaryVintageLabel(), 'file date, not a filing date', 'file-date fallback labelled');
checkHas(appSrc, "profile.js?v=38", 'profile cache bust v36');

checkHas(appSrc, "profile.js?v=38", 'profile cache bust v37');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
checkHas(html, 'app.js?v=33', 'app cache bust v22');
checkHas(html, 'api-client.js?v=5', 'api-client bust unchanged');
checkHas(appSrc, "dcf.js?v=3", 'dcf bust unchanged');
checkHas(appSrc, "peer-compare.js?v=3", 'peer-compare bust unchanged');
checkHas(html, 'watchlist.js?v=4', 'watchlist bust unchanged');

checkHas(html, 'api-client.js?v=5', 'api-client bust unchanged');
checkHas(html, 'watchlist.js?v=4', 'watchlist bust unchanged');
checkHas(html, 'app.js?v=33', 'app cache bust v32');
checkHas(html, 'api-client.js?v=5', 'api-client bust v3');
checkHas(appSrc, "dcf.js?v=3", 'dcf bust v3');
checkHas(appSrc, "peer-compare.js?v=3", 'peer-compare bust v3');
checkHas(html, 'watchlist.js?v=4', 'watchlist bust v3');

checkHas(appSrc, "peer-compare.js?v=3", 'peer-compare bust unchanged');
checkHas(html, 'watchlist.js?v=4', 'watchlist bust unchanged');

console.log(`test_phase11_audit_followup: ${checks} checks passed`);
