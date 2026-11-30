// Tests for the dividend math (Phase 8).
// Run: node tests/test_profile_dividends.js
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

eval(extractFunction('dividendRows'));

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkClose(actual, expected, label, tol = 0.001) {
  checks++;
  assert.ok(actual != null && Math.abs(actual - expected) <= tol, `${label} (got ${actual}, want ${expected} ± ${tol})`);
}

// Six years of annuals: the window keeps the last five.
const annual = [
  { fy: 2020, dividends: 5, net_income: 100, fcf: 80 },
  { fy: 2021, dividends: 10, net_income: 100, fcf: 90 },
  { fy: 2022, dividends: 11, net_income: 110, fcf: 100 },
  { fy: 2023, dividends: 0, net_income: 120, fcf: 110 },
  { fy: 2024, dividends: 13, net_income: 130, fcf: 100 },
  { fy: 2025, dividends: 15, net_income: 150, fcf: 140 },
];
const rows = dividendRows(annual);
check(rows.length, 5, 'the window keeps the last five years');
check(rows[0].fy, 2021, 'the first kept year is 2021');
checkClose(rows[0].payout, 0.1, 'payout is dividends over net income');
checkClose(rows[0].fcfPayout, 10 / 90, 'free-cash-flow payout is dividends over FCF');
check(rows[2].dividends, 0, 'a zero dividend passes through');
check(rows[2].payout, 0, 'a zero dividend means a zero payout');
checkClose(rows[4].payout, 0.1, 'latest year payout');
checkClose(rows[4].fcfPayout, 15 / 140, 'latest year free-cash-flow payout');

// Missing inputs leave cells unknown, never zero.
const gappy = dividendRows([
  { fy: 2024, dividends: null, net_income: 100, fcf: 50 },
  { fy: 2025, dividends: 10, net_income: null, fcf: -5 },
]);
check(gappy[0].payout, null, 'no dividend means no payout');
check(gappy[0].fcfPayout, null, 'no dividend means no free-cash-flow payout');
check(gappy[1].payout, null, 'no net income means no payout');
check(gappy[1].fcfPayout, null, 'negative free cash flow means no free-cash-flow payout');

// No annuals means no rows.
check(dividendRows([]).length, 0, 'empty input gives no rows');
check(dividendRows(null).length, 0, 'null input gives no rows');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
