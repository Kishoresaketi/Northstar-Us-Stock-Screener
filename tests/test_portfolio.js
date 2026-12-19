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

// watchlist.js loads before app.js in the browser; mirror that here so
// the real date/basis validators are the ones under test.
const wlSrc = fs.readFileSync(path.join(ROOT, 'watchlist.js'), 'utf8');
function extractWl(name) {
  const start = wlSrc.indexOf(`function ${name}(`);
  let depth = 0;
  for (let i = wlSrc.indexOf('{', start); i < wlSrc.length; i++) {
    if (wlSrc[i] === '{') depth++;
    else if (wlSrc[i] === '}') { depth--; if (!depth) return wlSrc.slice(start, i + 1); }
  }
  throw new Error(name);
}
globalThis.WL_MAX_BASIS = Number.MAX_SAFE_INTEGER;
eval(extractWl('wlValidDateString'));
eval(extractWl('wlValidHoldingNumbers'));
eval(extractFunction('portfolioRows'));
eval(extractFunction('parseCsvRows'));
eval(extractFunction('parsePortfolioNumber'));
eval(extractFunction('parsePortfolioCsv'));
eval(extractFunction('csvCell'));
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
checkClose(totals.valuedCost, 2100, 'valued cost sums only priced holdings');
checkClose(totals.unvaluedCost, 1200, 'unvalued cost reported separately');
checkClose(totals.totalGain, 400, 'gain excludes unpriced cost (was -800: cost charged, value excluded)');
checkClose(totals.totalGainPct, 400 / 2100, 'gain percent denominator is priced cost');
check(totals.valued, 2, 'valued counts only priced holdings');

// An empty portfolio has zero totals.
const empty = portfolioRows([], stocks);
check(empty.rows.length, 0, 'empty holdings give no rows');
check(empty.totals.totalCost, 0, 'empty holdings give zero cost');


// Day gain / weighted yield / bad prices.
const dayStocks = [
  { ticker: 'NVDA', name: 'NVIDIA', icon: 'NV', priceNum: 110, changeNum: 10, divYieldNum: 0.01 },
  { ticker: 'AAPL', name: 'Apple', icon: 'AP', priceNum: 90, changeNum: -10, divYieldNum: null },
  { ticker: 'MSFT', name: 'Microsoft', icon: 'MI', priceNum: NaN, changeNum: 5, divYieldNum: 0.02 },
  { ticker: 'TSLA', name: 'Tesla', icon: 'TS', priceNum: -5, changeNum: 5, divYieldNum: 0.02 },
];
const day = portfolioRows([
  { ticker: 'NVDA', shares: 10, cost: 100 }, { ticker: 'AAPL', shares: 10, cost: 100 },
  { ticker: 'MSFT', shares: 1, cost: 100 }, { ticker: 'TSLA', shares: 1, cost: 100 },
], dayStocks);
checkClose(day.totals.dayGain, 0, 'day gain backs out percent move (+100 and -100)');
check(day.totals.dayCovered, 2, 'day coverage counts priced holdings with a move');
checkClose(day.totals.weightedDivYield, 0.01, 'weighted yield over covered value only');
check(day.rows[2].value, null, 'NaN price is no price');
check(day.rows[3].value, null, 'negative price is no price');
const unpriced = portfolioRows(holdings, stocks.map(st => ({ ...st, priceNum: null })));
check(unpriced.totals.totalGain, null, 'no priced holdings means no gain figure');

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


// Header, quotes, $/separators, BOM, CRLF, date column.
const headed = parsePortfolioCsv('\uFEFFticker,shares,cost,date\r\n"NVDA","1,000","$100.50",2024-01-15\r\nAAPL,5,220,2024-02-31\r\n', known);
check(headed.holdings.length, 2, 'header row not imported as holding');
check(headed.holdings[0].shares, 1000, 'quoted thousands separator parses');
checkClose(headed.holdings[0].cost, 100.5, 'dollar cost parses');
check(headed.holdings[0].date, '2024-01-15', 'date column imports');
check(headed.holdings[1].date, undefined, 'impossible calendar date dropped');
check(headed.errors.length, 1, 'impossible date reported');
const broker = parsePortfolioCsv('Symbol,Quantity,Average Cost\nNVDA,10,100\n', known);
check(broker.holdings.length, 1, 'symbol/quantity/average-cost headers map');
const priceOnly = parsePortfolioCsv('ticker,shares,price\nNVDA,10,150\n', known);
check(priceOnly.holdings.length, 0, 'bare price column never imported as cost');
const dup = parsePortfolioCsv('NVDA,10,100\nNVDA,12,110\n', known);
check(dup.holdings.length, 1, 'duplicate ticker imports once');
check(dup.holdings[0].shares, 12, 'last duplicate wins');
check(dup.errors[0].includes('replaces an earlier row'), true, 'duplicate reported');
const hostile = parsePortfolioCsv('=cmd|calc,10,100\nNVDA,0x10,100\nAAPL,1e308,1e308\nMSFT,,100\n', known);
check(hostile.holdings.length, 0, 'formula ticker, hex, overflow basis, blank shares rejected');
check(hostile.errors.length, 4, 'each hostile row reported');
const dated = parsePortfolioCsv('NVDA,10,100,2023-06-01\n', known);
check(dated.holdings[0].date, '2023-06-01', 'headerless date column imports');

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
checkClose(risk.top3Pct, 1, 'top-3 share');
checkClose(risk.effectivePositions, 1 / ((1500/4000)**2 + (1000/4000)**2 + (1500/4000)**2), 'effective positions 1/HHI');
check(risk.best.ticker, 'NVDA', 'best position by percent');
check(risk.worst.ticker, 'AAPL', 'worst position by percent');
checkClose(risk.sectors[1].pct, 1500 / 4000, 'the healthcare share counts only valued holdings');

// No valued holdings means no concentration to report.
check(portfolioRisk([], { totalValue: 0 }), null, 'no holdings means no risk line');
check(portfolioRisk(riskRows.rows.filter(r => r.value == null), { totalValue: 0 }), null, 'no valued holdings means no risk line');


// CSV export cells: formula injection neutralized, numbers stay numeric.
for (const payload of ['=2+5', '+2+5', '-2+5', '@SUM(A1)', ' =cmd', '\t=cmd', '\r=cmd', '\uFEFF=cmd', '|calc']) {
  const cell = csvCell(payload);
  check(cell.startsWith("'") || cell.startsWith("\"'"), true, 'formula payload neutralized ' + JSON.stringify(payload));
}
check(csvCell(-5), '-5', 'numeric negative stays numeric');
check(csvCell('BRK.B'), 'BRK.B', 'plain ticker untouched');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
