// Tests for the earnings-quality math (Phase 8).
// Run: node tests/test_profile_earnings_quality.js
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

eval(extractFunction('earningsQualityRows'));

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkClose(actual, expected, label, tol = 0.001) {
  checks++;
  assert.ok(actual != null && Math.abs(actual - expected) <= tol, `${label} (got ${actual}, want ${expected} ± ${tol})`);
}

// Six years of annuals: the window keeps the last five, and the first
// kept year's accruals use the year before the window for average assets.
const annual = [
  { fy: 2020, net_income: 80, cfo: 100, fcf: 70, assets: 900 },
  { fy: 2021, net_income: 100, cfo: 120, fcf: 90, assets: 1000 },
  { fy: 2022, net_income: 110, cfo: 99, fcf: 80, assets: 1100 },
  { fy: 2023, net_income: 120, cfo: 150, fcf: 110, assets: 1200 },
  { fy: 2024, net_income: 130, cfo: 130, fcf: 100, assets: 1300 },
  { fy: 2025, net_income: 150, cfo: 180, fcf: 140, assets: 1500 },
];
const rows = earningsQualityRows(annual);
check(rows.length, 5, 'the window keeps the last five years');
check(rows[0].fy, 2021, 'the first kept year is 2021');
checkClose(rows[0].conversion, 1.2, 'cash conversion is CFO over net income');
checkClose(rows[0].accruals, (100 - 120) / 950, 'accruals use average assets across the window edge');
checkClose(rows[1].conversion, 0.9, 'conversion below one when CFO trails profit');
checkClose(rows[4].conversion, 1.2, 'latest year conversion');
checkClose(rows[4].accruals, (150 - 180) / 1400, 'latest year accruals');
check(rows[4].fcf, 140, 'free cash flow passes through');

// Missing inputs leave cells unknown, never zero.
const gappy = earningsQualityRows([
  { fy: 2024, net_income: 100, cfo: null, fcf: 50, assets: 1000 },
  { fy: 2025, net_income: null, cfo: 120, fcf: 90, assets: 1100 },
]);
check(gappy[0].conversion, null, 'no CFO means no conversion');
check(gappy[0].accruals, null, 'no CFO means no accruals');
check(gappy[1].conversion, null, 'no net income means no conversion');
check(gappy[1].accruals, null, 'no net income means no accruals');
check(gappy[1].fcf, 90, 'a present value still passes through');

// No annuals means no rows.
check(earningsQualityRows([]).length, 0, 'empty input gives no rows');
check(earningsQualityRows(null).length, 0, 'null input gives no rows');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
