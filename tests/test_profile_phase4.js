// Tests for the Phase 4 profile math: the working-capital trend view,
// and the ROIC / FCF margin / cash conversion / net debt-EBITDA fields
// in the half-yearly and TTM ratio builders.
// Run: node tests/test_profile_phase4.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');

function extractFunction(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in profile.js`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

for (const name of ['parseQuarterLabel', 'consecutiveQuarters', 'halfYearly', 'halfYearlyRatios', 'ttmFor', 'ttmCashflow', 'ttmRatios', 'workingCapitalRows']) {
  eval(extractFunction(name));
}
// halfYearly reads the field lists, which are consts in profile.js —
// const/let never leak out of an eval, so put them on globalThis,
// where the eval'd functions resolve them as bare identifiers.
for (const name of ['HALF_FLOW_FIELDS', 'HALF_STOCK_FIELDS']) {
  const m = src.match(new RegExp(`const ${name} = (\\[[^\\]]*\\]);`));
  if (!m) throw new Error(`${name} not found in profile.js`);
  globalThis[name] = eval(m[1]);
}

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkClose(actual, expected, label, tol = 0.001) {
  checks++;
  assert.ok(actual != null && Math.abs(actual - expected) <= tol, `${label} (got ${actual}, want ${expected} ± ${tol})`);
}

// Four quarters of FY2025 that sum to a clean full year: revenue 1000,
// operating income 200, PBT 210, tax 42, net income 150, CFO 250,
// capex 50, FCF 200, depreciation 30. Quarter-end balances are the
// year-end ones on Q4.
function quarter(label, over) {
  return Object.assign({
    label, revenue: 250, cogs: 150, operating_income: 50, pbt: 50, tax: 10,
    net_income: 37, cfo: 60, capex: 12, fcf: 48, depreciation: 8,
    cash: 200, assets: 2000, debt: 500, equity: 1000,
    curr_assets: 800, curr_liab: 400, receivables: 100, inventory: 120, payables: 90,
  }, over);
}
const quarterly = [
  quarter('Q1 FY2025', { revenue: 240, cogs: 144, operating_income: 48, pbt: 51, tax: 10, net_income: 36, cfo: 60, capex: 12, fcf: 48, depreciation: 7 }),
  quarter('Q2 FY2025', { revenue: 250, cogs: 150, operating_income: 50, pbt: 53, tax: 11, net_income: 38, cfo: 70, capex: 13, fcf: 57, depreciation: 8 }),
  quarter('Q3 FY2025', { revenue: 260, cogs: 156, operating_income: 52, pbt: 56, tax: 11, net_income: 39, cfo: 60, capex: 13, fcf: 47, depreciation: 7 }),
  quarter('Q4 FY2025', { revenue: 250, cogs: 150, operating_income: 50, pbt: 50, tax: 10, net_income: 37, cfo: 60, capex: 12, fcf: 48, depreciation: 8 }),
];

// --- TTM ratios: the trailing year is the full fiscal year ---
const ttm = ttmRatios(quarterly);
// NOPAT 200 x (1 - 42/210) = 160 over equity 1000 + debt 500.
checkClose(ttm.roic, 160 / 1500, 'TTM ROIC');
checkClose(ttm.fcf_margin, 0.20, 'TTM FCF margin');
checkClose(ttm.cash_conversion, 250 / 150, 'TTM cash conversion');
checkClose(ttm.net_debt_ebitda, 300 / 230, 'TTM net debt / EBITDA');

// A missing depreciation quarter kills EBITDA but not ROIC.
const gappy = quarterly.map(q => Object.assign({}, q));
gappy[2].depreciation = null;
const gappyTtm = ttmRatios(gappy);
check(gappyTtm.net_debt_ebitda, null, 'no depreciation means no net debt / EBITDA');
checkClose(gappyTtm.roic, 160 / 1500, 'ROIC does not need depreciation');
checkClose(gappyTtm.fcf_margin, 0.20, 'FCF margin does not need depreciation');

// A loss year kills cash conversion but not the FCF margin.
const lossy = quarterly.map(q => Object.assign({}, q, { net_income: -10 }));
const lossyTtm = ttmRatios(lossy);
check(lossyTtm.cash_conversion, null, 'negative trailing income means no cash conversion');
checkClose(lossyTtm.fcf_margin, 0.20, 'FCF margin still computes on a loss year');

// Fewer than four quarters means no TTM ratios at all.
check(ttmRatios(quarterly.slice(0, 3)), null, 'three quarters give no TTM ratios');

// --- Half-yearly ratios: H2 trails the full year; H1 has no prior half ---
const halves = halfYearly(quarterly);
check(halves.length, 2, 'four quarters make two halves');
const hRatios = halfYearlyRatios(halves);
check(hRatios[0].roic, null, 'H1 has no preceding half, so no trailing ROIC');
check(hRatios[0].fcf_margin, null, 'H1 has no preceding half, so no trailing FCF margin');
checkClose(hRatios[1].roic, 160 / 1500, 'H2 ROIC trails the full year');
checkClose(hRatios[1].fcf_margin, 0.20, 'H2 FCF margin trails the full year');
checkClose(hRatios[1].cash_conversion, 250 / 150, 'H2 cash conversion trails the full year');
checkClose(hRatios[1].net_debt_ebitda, 300 / 230, 'H2 net debt / EBITDA trails the full year');

// --- Working capital trends: the last five years, values pass through ---
const ratios = [];
for (let fy = 2020; fy <= 2025; fy++) {
  ratios.push({
    fy, working_capital_days: 10 + fy - 2020, ccc: 20 + fy - 2020,
    current_ratio: 1.5, debtor_days: 30, inventory_days: 20, payable_days: 40,
  });
}
const wc = workingCapitalRows(ratios);
check(wc.length, 5, 'the window keeps the last five years');
check(wc[0].fy, 2021, 'the first kept year is 2021');
check(wc[4].fy, 2025, 'the latest year is 2025');
checkClose(wc[4].ccc, 25, 'cash conversion cycle passes through');
checkClose(wc[4].workingCapitalDays, 15, 'working capital days pass through');
checkClose(wc[4].currentRatio, 1.5, 'current ratio passes through');

// Missing inputs leave cells unknown, never zero.
const gappyWc = workingCapitalRows([
  { fy: 2024, working_capital_days: null, ccc: null, current_ratio: null, debtor_days: null, inventory_days: null, payable_days: null },
  { fy: 2025, working_capital_days: 12, ccc: 22, current_ratio: 1.6, debtor_days: 31, inventory_days: 21, payable_days: 41 },
]);
check(gappyWc[0].ccc, null, 'no CCC inputs means no CCC');
check(gappyWc[1].ccc, 22, 'a present value still passes through');

// No ratios means no rows.
check(workingCapitalRows([]).length, 0, 'empty input gives no rows');
check(workingCapitalRows(null).length, 0, 'null input gives no rows');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
