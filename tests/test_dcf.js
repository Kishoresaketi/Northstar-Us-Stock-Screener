// Tests for the DCF valuation math (Phase 7).
// Run: node tests/test_dcf.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'dcf.js'), 'utf8');

function extractFunction(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in dcf.js`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

for (const name of ['dcfEnterpriseValue', 'dcfPerShare', 'impliedGrowthRate']) {
  eval(extractFunction(name));
}

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkClose(actual, expected, label, tol = 0.01) {
  checks++;
  assert.ok(actual != null && Math.abs(actual - expected) <= tol, `${label} (got ${actual}, want ${expected} ± ${tol})`);
}

// --- Perpetuity check: no growth, no terminal growth, 10% discount ---
// A flat 100 a year forever is worth 100 / 0.10 = 1000, however many
// explicit years are projected (the terminal value fills the rest).
checkClose(dcfEnterpriseValue({ fcf: 100, years: 5, growthRate: 0, discountRate: 0.10, terminalGrowth: 0 }), 1000, 'flat FCF perpetuity is FCF / discount rate');
checkClose(dcfEnterpriseValue({ fcf: 100, years: 10, growthRate: 0, discountRate: 0.10, terminalGrowth: 0 }), 1000, 'perpetuity value does not depend on the projection length');

// --- Monotonicity: value rises with growth, falls with discount ---
const base = dcfEnterpriseValue({ fcf: 100, years: 5, growthRate: 0.05, discountRate: 0.10, terminalGrowth: 0.025 });
const faster = dcfEnterpriseValue({ fcf: 100, years: 5, growthRate: 0.10, discountRate: 0.10, terminalGrowth: 0.025 });
const dearer = dcfEnterpriseValue({ fcf: 100, years: 5, growthRate: 0.05, discountRate: 0.12, terminalGrowth: 0.025 });
check(faster > base, true, 'higher growth raises the value');
check(dearer < base, true, 'higher discount lowers the value');
check(base > 1000, true, '5% growth beats the flat perpetuity');

// --- Per-share: enterprise value minus net debt, over the share count ---
checkClose(dcfPerShare({ fcf: 100, years: 5, growthRate: 0, discountRate: 0.10, terminalGrowth: 0, shares: 100, netDebt: 200 }), 8, 'per-share value nets out debt');
checkClose(dcfPerShare({ fcf: 100, years: 5, growthRate: 0, discountRate: 0.10, terminalGrowth: 0, shares: 100, netDebt: -100 }), 11, 'net cash adds to the per-share value');
check(dcfPerShare({ fcf: 100, years: 5, growthRate: 0, discountRate: 0.10, terminalGrowth: 0, shares: null }), null, 'no share count means no per-share value');

// --- Unusable inputs return null, never a number ---
check(dcfEnterpriseValue({ fcf: 0, years: 5, growthRate: 0.05, discountRate: 0.10, terminalGrowth: 0.025 }), null, 'zero FCF has no DCF value');
check(dcfEnterpriseValue({ fcf: -50, years: 5, growthRate: 0.05, discountRate: 0.10, terminalGrowth: 0.025 }), null, 'negative FCF has no DCF value');
check(dcfEnterpriseValue({ fcf: 100, years: 5, growthRate: 0.05, discountRate: 0.025, terminalGrowth: 0.025 }), null, 'discount at or below terminal growth is undefined');
check(dcfEnterpriseValue({ fcf: 100, years: 5, growthRate: null, discountRate: 0.10, terminalGrowth: 0.025 }), null, 'missing growth rate is undefined');
check(dcfEnterpriseValue({ fcf: 100, years: 0, growthRate: 0.05, discountRate: 0.10, terminalGrowth: 0.025 }), null, 'zero projection years is undefined');

// --- Reverse DCF round-trips: build a price from a known growth rate,
// then recover that rate from the price ---
const known = { fcf: 100, shares: 100, netDebt: 200, years: 5, discountRate: 0.10, terminalGrowth: 0.025 };
const evAt5 = dcfEnterpriseValue({ ...known, growthRate: 0.05 });
const priceAt5 = (evAt5 - known.netDebt) / known.shares;
checkClose(impliedGrowthRate({ ...known, price: priceAt5 }), 0.05, 'reverse DCF recovers a 5% implied growth rate', 0.001);
const evAt12 = dcfEnterpriseValue({ ...known, growthRate: 0.12 });
const priceAt12 = (evAt12 - known.netDebt) / known.shares;
checkClose(impliedGrowthRate({ ...known, price: priceAt12 }), 0.12, 'reverse DCF recovers a 12% implied growth rate', 0.001);
// A price below the value at -50% growth has no implied rate.
const evAtMinus50 = dcfEnterpriseValue({ ...known, growthRate: -0.5 });
const lowPrice = (evAtMinus50 - known.netDebt) / known.shares * 0.5;
check(impliedGrowthRate({ ...known, price: lowPrice }), null, 'a price below the -50% growth value has no implied rate');
check(impliedGrowthRate({ ...known, price: null }), null, 'no price means no implied rate');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
