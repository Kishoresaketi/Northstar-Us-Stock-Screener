// Tests for the portfolio math and CSV parsing (Phase 10).
// Run: node tests/test_portfolio.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function extractFunction(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in app.js`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

eval(extractFunction('portfolioRows'));
eval(extractFunction('parsePortfolioCsv'));
eval(extractFunction('portfolioRisk'));

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkClose(actual, expected, label, tol = 0.001) {
  checks++;
  assert.ok(actual != null && Math.abs(actual - expected) <= tol, `${label} (got ${actual}, want ${expected} ± ${tol})`);
}

const stocks = [
  { ticker: 'NVDA', name: 'NVIDIA', icon: 'NV', priceNum: 150 },
  { ticker: 'AAPL', name: 'Apple', icon: 'AP', priceNum: 200 },
  { ticker: 'MSFT', name: 'Microsoft', icon: 'MI', priceNum: null },
];
const holdings = [
  { ticker: 'NVDA', shares: 10, cost: 100 },
  { ticker: 'AAPL', shares: 5, cost: 220 },
  { ticker: 'MSFT', shares: 4, cost: 300 },
];
const { rows, totals } = portfolioRows(holdings, stocks);
check(rows.length, 3, 'one row per holding');
checkClose(rows[0].basis, 1000, 'cost basis is shares times cost');
checkClose(rows[0].value, 1500, 'value is shares times price');
checkClose(rows[0].gain, 500, 'gain is value minus basis');
checkClose(rows[0].gainPct, 0.5, 'gain percent is gain over basis');
checkClose(rows[1].gain, -100, 'a loss is negative');
check(rows[2].value, null, 'a holding with no price has no value');
check(rows[2].gain, null, 'a holding with no price has no gain');
checkClose(totals.totalCost, 3300, 'total cost sums every holding');
checkClose(totals.totalValue, 2500, 'total value sums only priced holdings');
checkClose(totals.totalGain, -800, 'total gain is total value minus total cost');
check(totals.valued, 2, 'valued counts only priced holdings');

// An empty portfolio has zero totals.
const empty = portfolioRows([], stocks);
check(empty.rows.length, 0, 'empty holdings give no rows');
check(empty.totals.totalCost, 0, 'empty holdings give zero cost');

// CSV parsing: good lines import, bad lines are reported and skipped.
const known = ['NVDA', 'AAPL', 'MSFT'];
const parsed = parsePortfolioCsv('NVDA,10,100\naapl,5,220\nBAD,2,50\nMSFT,0,300\nAAPL,5,-10\nMSFT,4\nNVDA,10,abc\n', known);
check(parsed.holdings.length, 2, 'only valid lines import');
check(parsed.holdings[0].ticker, 'NVDA', 'first valid line imports');
check(parsed.holdings[1].ticker, 'AAPL', 'tickers are uppercased on import');
check(parsed.errors.length, 5, 'every bad line gets one error');
check(parsed.errors[0].includes('BAD'), true, 'an unknown ticker is reported');
check(parsed.errors[1].includes('Line 4'), true, 'zero shares are reported');
check(parsed.errors[2].includes('Line 5'), true, 'a negative cost is reported');
check(parsed.errors[3].includes('Line 6'), true, 'a short line is reported');
check(parsed.errors[4].includes('Line 7'), true, 'a non-numeric cost is reported');

// Blank lines are ignored.
const blanks = parsePortfolioCsv('\nNVDA,10,100\n\n', known);
check(blanks.holdings.length, 1, 'blank lines are ignored');
check(blanks.errors.length, 0, 'blank lines produce no errors');

// Concentration: the largest holding and the sector split are shares
// of total valued holdings only.
const riskStocks = [
  { ticker: 'NVDA', name: 'NVIDIA', icon: 'NV', sector: 'technology', priceNum: 150 },
  { ticker: 'AAPL', name: 'Apple', icon: 'AP', sector: 'technology', priceNum: 200 },
  { ticker: 'JNJ', name: 'Johnson & Johnson', icon: 'JJ', sector: 'healthcare', priceNum: 150 },
  { ticker: 'MSFT', name: 'Microsoft', icon: 'MI', sector: 'technology', priceNum: null },
];
const riskRows = portfolioRows([
  { ticker: 'NVDA', shares: 10, cost: 100 },
  { ticker: 'AAPL', shares: 5, cost: 220 },
  { ticker: 'JNJ', shares: 10, cost: 150 },
  { ticker: 'MSFT', shares: 4, cost: 300 },
], riskStocks);
const risk = portfolioRisk(riskRows.rows, riskRows.totals);
check(risk.largestTicker, 'NVDA', 'the largest holding by value is named');
checkClose(risk.largestPct, 1500 / 4000, 'the largest holding share is its value over the total');
check(risk.sectors.length, 2, 'the sector split has one entry per sector');
check(risk.sectors[0].sector, 'technology', 'sectors are ordered largest first');
checkClose(risk.sectors[0].pct, 2500 / 4000, 'the technology share counts only valued holdings');
checkClose(risk.sectors[1].pct, 1500 / 4000, 'the healthcare share counts only valued holdings');

// No valued holdings means no concentration to report.
check(portfolioRisk([], { totalValue: 0 }), null, 'no holdings means no risk line');
check(portfolioRisk(riskRows.rows.filter(r => r.value == null), { totalValue: 0 }), null, 'no valued holdings means no risk line');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
