// Tests for the risk measures (Phase 8).
// Run: node tests/test_profile_risks.js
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

eval(extractFunction('riskMeasures'));

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkClose(actual, expected, label, tol = 0.001) {
  checks++;
  assert.ok(actual != null && Math.abs(actual - expected) <= tol, `${label} (got ${actual}, want ${expected} ± ${tol})`);
}

const annual = [
  { fy: 2022, net_income: 100, cfo: 120, fcf: 90, assets: 1000, equity: 500, debt: 200, cash: 50, operating_income: 150, interest: 10, depreciation: 20 },
  { fy: 2023, net_income: 110, cfo: 130, fcf: 100, assets: 1100, equity: 550, debt: 220, cash: 60, operating_income: 160, interest: 11, depreciation: 22 },
  { fy: 2024, net_income: 120, cfo: 140, fcf: 110, assets: 1200, equity: 600, debt: 240, cash: 70, operating_income: 170, interest: 12, depreciation: 25 },
  { fy: 2025, net_income: 150, cfo: 180, fcf: 140, assets: 1500, equity: 700, debt: 350, cash: 100, operating_income: 200, interest: 20, depreciation: 30 },
];
const m = riskMeasures(annual);
check(m.fy, 2025, 'latest year is used');
checkClose(m.debtEquity, 0.5, 'debt over equity');
checkClose(m.debtEquity3y, 0.4, 'debt over equity three years ago');
checkClose(m.interestCoverage, 10, 'operating income over interest');
checkClose(m.netDebt, 250, 'net debt is debt minus cash');
checkClose(m.debtToFcf, 250 / 140, 'net debt over free cash flow');
// Net debt 250 over EBITDA 200 + 30 = 230.
checkClose(m.netDebtEbitda, 250 / 230, 'net debt over EBITDA');
checkClose(m.cashToDebt, 100 / 350, 'cash over debt');

// Missing inputs leave measures unknown, never zero.
const gappy = riskMeasures([
  { fy: 2025, net_income: 150, cfo: 180, fcf: -10, assets: 1500, equity: 700, debt: 350, cash: 100, operating_income: 200, interest: null, depreciation: 30 },
]);
check(gappy.interestCoverage, null, 'no interest expense means no coverage');
check(gappy.debtToFcf, null, 'negative free cash flow means no repayment time');
checkClose(gappy.debtEquity, 0.5, 'a present measure still computes');
check(gappy.debtEquity3y, null, 'fewer than four years means no three-year trend');
checkClose(gappy.netDebtEbitda, 250 / 230, 'net debt / EBITDA does not need the interest bill');
// No depreciation, or a non-positive EBITDA, means no leverage ratio.
check(riskMeasures([
  { fy: 2025, net_income: 150, cfo: 180, fcf: 140, assets: 1500, equity: 700, debt: 350, cash: 100, operating_income: 200, interest: 20, depreciation: null },
]).netDebtEbitda, null, 'no depreciation means no EBITDA');
check(riskMeasures([
  { fy: 2025, net_income: -50, cfo: 180, fcf: 140, assets: 1500, equity: 700, debt: 350, cash: 100, operating_income: -40, interest: 20, depreciation: 30 },
]).netDebtEbitda, null, 'a non-positive EBITDA means no leverage ratio');

// No annuals means no measures.
check(riskMeasures([]), null, 'empty input gives no measures');
check(riskMeasures(null), null, 'null input gives no measures');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
