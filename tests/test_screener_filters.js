#!/usr/bin/env node
// Local verification for the screener filters (Phase 2): P/E min/max,
// today's-move, dividend-yield and ownership filters, missing-value
// exclusion, and sorting in both directions with missing values last.
// Extracts the pure functions from app.js and runs them against a
// hand-built fixture. No DOM, no network, no push.
//
// Run:  node tests/test_screener_filters.js
//
// NOTE: no 'use strict' here on purpose — the extracted functions are
// loaded with a direct eval in sloppy mode so their declarations land
// in this file's scope.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function extract(name) {
  let start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in app.js`);
  if (src.slice(start - 6, start) === 'async ') start -= 6;
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

// Free variables the extracted functions read from app.js scope.
let ownershipLoaded = false;
const SORT_NUM = { cap: 'capNum', pe: 'peNum', roe: 'roeNum', growth: 'growthNum', price: 'priceNum', change: 'changeNum' };
let sortKey = 'cap';
let sortDir = 'desc';

for (const name of ['passesFilters', 'sortRows']) {
  eval(extract(name));
}

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, label);
}

function baseFilters(overrides) {
  return Object.assign({ cap: 'all', roe: 'all', growth: 'any', peMin: null, peMax: null, tech: 'any', divYield: 'any', instOwn: 'any', insiderOwn: 'any' }, overrides || {});
}
function stock(overrides) {
  return Object.assign({ ticker: 'AAA', capNum: 50e9, peNum: 20, roeNum: 0.2, growthNum: 0.15, priceNum: 100, changeNum: 1.5, divYieldNum: 0.03, instPct: 0.65, insiderPct: 0.02 }, overrides || {});
}

// --- P/E range: bounds inclusive, missing P/E excluded, never guessed ---
check(passesFilters(stock({ peNum: 20 }), baseFilters({ peMin: 10, peMax: 30 })), true, 'P/E 20 inside 10-30 passes');
check(passesFilters(stock({ peNum: 10 }), baseFilters({ peMin: 10 })), true, 'P/E equal to min passes');
check(passesFilters(stock({ peNum: 30 }), baseFilters({ peMax: 30 })), true, 'P/E equal to max passes');
check(passesFilters(stock({ peNum: 5 }), baseFilters({ peMin: 10 })), false, 'P/E below min fails');
check(passesFilters(stock({ peNum: 40 }), baseFilters({ peMax: 30 })), false, 'P/E above max fails');
check(passesFilters(stock({ peNum: null }), baseFilters({ peMin: 10 })), false, 'missing P/E excluded by min filter');
check(passesFilters(stock({ peNum: null }), baseFilters({})), true, 'missing P/E passes with no P/E filter');
check(passesFilters(stock({ peNum: -5 }), baseFilters({ peMin: 0 })), false, 'negative P/E fails a min of 0');

// --- Today's move: gainers / losers / big movers ---
check(passesFilters(stock({ changeNum: 2 }), baseFilters({ tech: 'gainers' })), true, 'gainer passes gainers');
check(passesFilters(stock({ changeNum: -2 }), baseFilters({ tech: 'gainers' })), false, 'loser fails gainers');
check(passesFilters(stock({ changeNum: -2 }), baseFilters({ tech: 'losers' })), true, 'loser passes losers');
check(passesFilters(stock({ changeNum: 0 }), baseFilters({ tech: 'gainers' })), false, 'flat day is neither gainer nor loser');
check(passesFilters(stock({ changeNum: 3.5 }), baseFilters({ tech: 'big' })), true, '3.5% move is big');
check(passesFilters(stock({ changeNum: -3 }), baseFilters({ tech: 'big' })), true, '-3% move is big');
check(passesFilters(stock({ changeNum: 2.9 }), baseFilters({ tech: 'big' })), false, '2.9% move is not big');
check(passesFilters(stock({ changeNum: null }), baseFilters({ tech: 'gainers' })), false, 'missing change excluded by move filter');

// --- Dividend yield: thresholds, missing excluded ---
check(passesFilters(stock({ divYieldNum: 0.03 }), baseFilters({ divYield: '2' })), true, '3% yield passes >2%');
check(passesFilters(stock({ divYieldNum: 0.01 }), baseFilters({ divYield: '2' })), false, '1% yield fails >2%');
check(passesFilters(stock({ divYieldNum: 0.05 }), baseFilters({ divYield: '4' })), true, '5% yield passes >4%');
check(passesFilters(stock({ divYieldNum: null }), baseFilters({ divYield: '2' })), false, 'missing yield excluded by yield filter');

// --- Ownership: unloaded data never excludes; loaded data filters ---
ownershipLoaded = false;
check(passesFilters(stock({ instPct: null }), baseFilters({ instOwn: '50' })), true, 'ownership filter passes while data is still loading');
ownershipLoaded = true;
check(passesFilters(stock({ instPct: 0.65 }), baseFilters({ instOwn: '50' })), true, '65% institutional passes >50%');
check(passesFilters(stock({ instPct: 0.4 }), baseFilters({ instOwn: '50' })), false, '40% institutional fails >50%');
check(passesFilters(stock({ instPct: 0.75 }), baseFilters({ instOwn: '70' })), true, '75% passes >70%');
check(passesFilters(stock({ instPct: 0.2 }), baseFilters({ instOwn: 'under30' })), true, '20% passes under-30%');
check(passesFilters(stock({ instPct: 0.5 }), baseFilters({ instOwn: 'under30' })), false, '50% fails under-30%');
check(passesFilters(stock({ instPct: null }), baseFilters({ instOwn: '50' })), false, 'missing institutional pct excluded once loaded');
check(passesFilters(stock({ insiderPct: 0.06 }), baseFilters({ insiderOwn: '5' })), true, '6% insider passes >5%');
check(passesFilters(stock({ insiderPct: 0.005 }), baseFilters({ insiderOwn: '1' })), false, '0.5% insider fails >1%');

// --- Existing filters still behave ---
check(passesFilters(stock({ capNum: 50e9 }), baseFilters({ cap: 'large' })), true, 'large cap passes');
check(passesFilters(stock({ capNum: 5e9 }), baseFilters({ cap: 'large' })), false, 'mid cap fails large');
check(passesFilters(stock({ capNum: null }), baseFilters({ cap: 'large' })), false, 'missing cap excluded by cap filter');

// --- Sorting: both directions, missing values always last ---
function tickers(rows) { return rows.map(s => s.ticker); }
const rows = [stock({ ticker: 'B', peNum: 10 }), stock({ ticker: 'A', peNum: null }), stock({ ticker: 'C', peNum: 30 })];
sortKey = 'pe'; sortDir = 'desc';
check(JSON.stringify(tickers(sortRows(rows))), JSON.stringify(['C', 'B', 'A']), 'P/E desc, missing last');
sortDir = 'asc';
check(JSON.stringify(tickers(sortRows(rows))), JSON.stringify(['B', 'C', 'A']), 'P/E asc, missing last');
sortKey = 'cap'; sortDir = 'desc';
const capRows = [stock({ ticker: 'X', capNum: null }), stock({ ticker: 'Y', capNum: 5e9 }), stock({ ticker: 'Z', capNum: 5e9 })];
check(JSON.stringify(tickers(sortRows(capRows))), JSON.stringify(['Y', 'Z', 'X']), 'ties break by ticker, missing last');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
