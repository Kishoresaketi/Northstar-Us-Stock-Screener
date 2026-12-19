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
// SORT_NUM is read from app.js, not copied here: the test must fail if
// a sort key is added to the app without a matching summary field, or
// vice versa.
function extractObjectLiteral(name) {
  const start = src.indexOf(`const ${name} = {`);
  if (start < 0) throw new Error(`const ${name} not found in app.js`);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(src.indexOf('{', start), i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}
const SORT_NUM = eval('(' + extractObjectLiteral('BASE_SORT_NUM') + ')');
let sortKey = 'cap';
let sortDir = 'desc';

for (const name of ['capBucketOf', 'passesFilters', 'sortRows', 'computeCoverage', 'missingFilterCounts', 'rowsToCsv', 'csvCell', 'evalRule', 'evalFilterGroup', 'countAdvancedRules', 'emptyAdvancedGroup', 'parseFormula', 'evalFormulaAst', 'applyColumnOrder', 'moveColumn', 'xlsxEscapeXml', 'xlsxCrc32', 'xlsxColumnLetter', 'xlsxZip', 'rowsToXlsx', 'exportColumns', 'advancedFieldOptions', 'advancedRulePaths', 'replaceFieldRules', 'missingAdvancedCounts', 'moveChildInGroup', 'isPercentField', 'ruleValueForDisplay', 'ruleValueFromInput', 'convertRuleValueForField', 'normalizeFormulaExpr', 'viewFromHash', 'escapeHtml', 'renderAdvancedRule', 'syncAdvancedRulePctUI']) {
  eval(extract(name));
}

// renderAdvancedRule calls formulaColumns() for the field picker; the
// stub returns no formulas, so the picker lists the 38 summary fields.
function formulaColumns() { return []; }

// MISSING_GROUPS, CSV_COLUMNS and PRESET_SCREENS are consts in app.js;
// a const declared inside a direct eval does not leak, so extract the
// array literals and assign them here.
function extractArrayLiteral(name) {
  const start = src.indexOf(`const ${name} = [`);
  if (start < 0) throw new Error(`const ${name} not found in app.js`);
  let i = src.indexOf('[', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '[') depth++;
    else if (src[i] === ']') { depth--; if (depth === 0) return src.slice(src.indexOf('[', start), i + 1); }
  }
  throw new Error(`unbalanced brackets in ${name}`);
}
const MISSING_GROUPS = eval('(' + extractArrayLiteral('MISSING_GROUPS') + ')');
const CAP_BUCKETS = eval('(' + extractArrayLiteral('CAP_BUCKETS') + ')');
const CSV_COLUMNS = eval('(' + extractArrayLiteral('CSV_COLUMNS') + ')');
const PRESET_SCREENS = eval('(' + extractArrayLiteral('PRESET_SCREENS') + ')');
const PERCENT_FIELD_KEYS = eval('(' + extractArrayLiteral('PERCENT_FIELD_KEYS') + ')');
const FORMULA_FIELD_ALIASES = eval('(' + extractArrayLiteral('FORMULA_FIELD_ALIASES') + ')');
const PRESET_FILTER_DEFAULTS = eval('(' + extractObjectLiteral('PRESET_FILTER_DEFAULTS') + ')');
const FILTER_RESETS = eval('(' + extractObjectLiteral('FILTER_RESETS') + ')');

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, label);
}

function baseFilters(overrides) {
  return Object.assign({ cap: 'all', roe: 'all', growth: 'any', peMin: null, peMax: null, tech: 'any', divYield: 'any', instOwn: 'any', insiderOwn: 'any', roce: 'any', debt: 'any', score: 'any', peg: 'any', ps: 'any', pfcf: 'any', fcfYield: 'any', roa: 'any', grossMargin: 'any', opMargin: 'any', netMargin: 'any', quickRatio: 'any', currentRatio: 'any', interestCoverage: 'any', revCagr3y: 'any', revCagr5y: 'any', epsCagr3y: 'any', epsCagr5y: 'any', fcfGrowth: 'any', advanced: null }, overrides || {});
}
function stock(overrides) {
  return Object.assign({ ticker: 'AAA', capNum: 50e9, peNum: 20, roeNum: 0.2, growthNum: 0.15, priceNum: 100, changeNum: 1.5, divYieldNum: 0.03, instPct: 0.65, insiderPct: 0.02, roceNum: 0.18, debtNum: 0.8, scoreNum: 85, evNum: 55e9, psNum: 4, pfcfNum: 20, fcfYieldNum: 0.04, pegNum: 1.5, roaNum: 0.12, grossMarginNum: 0.5, opMarginNum: 0.2, netMarginNum: 0.15, quickRatioNum: 1.2, currentRatioNum: 1.8, interestCoverageNum: 4, revCagr3yNum: 0.15, revCagr5yNum: 0.12, epsCagr3yNum: 0.15, epsCagr5yNum: 0.12, fcfGrowthNum: 0.15, fcfTtmNum: 2e9, netDebtNum: 5e9, fcfMarginNum: 0.2, roicNum: 0.12, cashConversionNum: 1.5, netDebtEbitdaNum: 1.2, evEbitdaNum: 12, sharesCagr3yNum: 0.03, sbcPctNum: 0.02 }, overrides || {});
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

// --- ROCE and debt/equity filters (Phase 5): thresholds, missing excluded ---
check(passesFilters(stock({ roceNum: 0.18 }), baseFilters({ roce: '15' })), true, 'ROCE 18% passes >15%');
check(passesFilters(stock({ roceNum: 0.12 }), baseFilters({ roce: '15' })), false, 'ROCE 12% fails >15%');
check(passesFilters(stock({ roceNum: null }), baseFilters({ roce: '10' })), false, 'missing ROCE excluded by ROCE filter');
check(passesFilters(stock({ debtNum: 0.4 }), baseFilters({ debt: '0.5' })), true, 'debt/equity 0.4 passes <0.5');
check(passesFilters(stock({ debtNum: 0.9 }), baseFilters({ debt: '0.5' })), false, 'debt/equity 0.9 fails <0.5');
check(passesFilters(stock({ debtNum: 1.5 }), baseFilters({ debt: '2' })), true, 'debt/equity 1.5 passes <2.0');
check(passesFilters(stock({ debtNum: null }), baseFilters({ debt: '1' })), false, 'missing debt/equity excluded by debt filter');

// --- Coverage counts (Phase 5) ---
const covRows = [stock({ peNum: 20, roceNum: null }), stock({ peNum: null, roceNum: 0.2 }), stock({ peNum: 15, roceNum: 0.1 })];
const cov = computeCoverage(covRows);
check(cov.peNum, 2, 'coverage counts P/E present in 2 of 3');
check(cov.roceNum, 2, 'coverage counts ROCE present in 2 of 3');
check(cov.capNum, 3, 'coverage counts market cap present in 3 of 3');

// --- Missing-data counts (Phase 5): only companies excluded SOLELY because
// the needed value is missing; a company failing the value itself is not counted ---
const missRows = [
  stock({ ticker: 'A', peNum: 25 }),                 // passes P/E 10-30
  stock({ ticker: 'B', peNum: 5 }),                  // fails P/E on value
  stock({ ticker: 'C', peNum: null }),               // missing P/E, would pass
  stock({ ticker: 'D', peNum: null, roeNum: 0.1 }),  // missing P/E, fails ROE too
  stock({ ticker: 'E', peNum: 25, roeNum: null }),   // missing ROE, passes P/E
];
check(JSON.stringify(missingFilterCounts(missRows, baseFilters({ peMin: 10, peMax: 30 }))), JSON.stringify({ pe: 2 }), 'both P/E-missing companies that would otherwise pass are counted');
check(JSON.stringify(missingFilterCounts(missRows, baseFilters({ peMin: 10, peMax: 30, roe: '15' }))), JSON.stringify({ roe: 1, pe: 1 }), 'missing counts are per filter with the other filters applied');
// Ownership filters do not count missing values while ownership data is loading.
ownershipLoaded = false;
check(JSON.stringify(missingFilterCounts([stock({ instPct: null })], baseFilters({ instOwn: '50' }))), JSON.stringify({}), 'no ownership missing-count before ownership loads');
ownershipLoaded = true;
check(JSON.stringify(missingFilterCounts([stock({ instPct: null }), stock({ instPct: 0.6 })], baseFilters({ instOwn: '50' }))), JSON.stringify({ instOwn: 1 }), 'missing institutional pct counted once loaded');

// --- Small cap (Phase 2 batch 2b): under $2B ---
check(passesFilters(stock({ capNum: 1e9 }), baseFilters({ cap: 'small' })), true, 'small cap passes small');
check(passesFilters(stock({ capNum: 5e9 }), baseFilters({ cap: 'small' })), false, 'mid cap fails small');
check(passesFilters(stock({ capNum: null }), baseFilters({ cap: 'small' })), false, 'missing cap excluded by small filter');

// --- Batch 2b valuation filters: PEG, P/S, P/FCF, FCF yield ---
check(passesFilters(stock({ pegNum: 0.8 }), baseFilters({ peg: '1' })), true, 'PEG 0.8 passes <1');
check(passesFilters(stock({ pegNum: 1.5 }), baseFilters({ peg: '1' })), false, 'PEG 1.5 fails <1');
check(passesFilters(stock({ pegNum: 1.5 }), baseFilters({ peg: '2' })), true, 'PEG 1.5 passes <2');
check(passesFilters(stock({ pegNum: null }), baseFilters({ peg: '1' })), false, 'missing PEG excluded by PEG filter');
check(passesFilters(stock({ psNum: 1.5 }), baseFilters({ ps: '2' })), true, 'P/S 1.5 passes <2');
check(passesFilters(stock({ psNum: 3 }), baseFilters({ ps: '2' })), false, 'P/S 3 fails <2');
check(passesFilters(stock({ psNum: 3 }), baseFilters({ ps: '5' })), true, 'P/S 3 passes <5');
check(passesFilters(stock({ pfcfNum: 12 }), baseFilters({ pfcf: '15' })), true, 'P/FCF 12 passes <15');
check(passesFilters(stock({ pfcfNum: 20 }), baseFilters({ pfcf: '15' })), false, 'P/FCF 20 fails <15');
check(passesFilters(stock({ pfcfNum: 20 }), baseFilters({ pfcf: '25' })), true, 'P/FCF 20 passes <25');
check(passesFilters(stock({ fcfYieldNum: 0.06 }), baseFilters({ fcfYield: '5' })), true, '6% FCF yield passes >5%');
check(passesFilters(stock({ fcfYieldNum: 0.04 }), baseFilters({ fcfYield: '5' })), false, '4% FCF yield fails >5%');
check(passesFilters(stock({ fcfYieldNum: 0.04 }), baseFilters({ fcfYield: '3' })), true, '4% FCF yield passes >3%');
check(passesFilters(stock({ fcfYieldNum: null }), baseFilters({ fcfYield: '3' })), false, 'missing FCF yield excluded');

// --- Batch 2b profitability filters: ROA and margins ---
check(passesFilters(stock({ roaNum: 0.12 }), baseFilters({ roa: '10' })), true, 'ROA 12% passes >10%');
check(passesFilters(stock({ roaNum: 0.08 }), baseFilters({ roa: '10' })), false, 'ROA 8% fails >10%');
check(passesFilters(stock({ grossMarginNum: 0.5 }), baseFilters({ grossMargin: '40' })), true, 'gross margin 50% passes >40%');
check(passesFilters(stock({ grossMarginNum: 0.3 }), baseFilters({ grossMargin: '40' })), false, 'gross margin 30% fails >40%');
check(passesFilters(stock({ grossMarginNum: 0.65 }), baseFilters({ grossMargin: '60' })), true, 'gross margin 65% passes >60%');
check(passesFilters(stock({ grossMarginNum: null }), baseFilters({ grossMargin: '40' })), false, 'missing gross margin excluded');
check(passesFilters(stock({ opMarginNum: 0.2 }), baseFilters({ opMargin: '15' })), true, 'operating margin 20% passes >15%');
check(passesFilters(stock({ opMarginNum: 0.1 }), baseFilters({ opMargin: '15' })), false, 'operating margin 10% fails >15%');
check(passesFilters(stock({ netMarginNum: 0.15 }), baseFilters({ netMargin: '10' })), true, 'net margin 15% passes >10%');
check(passesFilters(stock({ netMarginNum: 0.05 }), baseFilters({ netMargin: '10' })), false, 'net margin 5% fails >10%');

// --- Batch 2b health filters: quick, current, interest coverage ---
check(passesFilters(stock({ quickRatioNum: 1.2 }), baseFilters({ quickRatio: '1' })), true, 'quick ratio 1.2 passes >1');
check(passesFilters(stock({ quickRatioNum: 0.8 }), baseFilters({ quickRatio: '1' })), false, 'quick ratio 0.8 fails >1');
check(passesFilters(stock({ quickRatioNum: 1.6 }), baseFilters({ quickRatio: '1.5' })), true, 'quick ratio 1.6 passes >1.5');
check(passesFilters(stock({ currentRatioNum: 1.8 }), baseFilters({ currentRatio: '1.5' })), true, 'current ratio 1.8 passes >1.5');
check(passesFilters(stock({ currentRatioNum: 1.2 }), baseFilters({ currentRatio: '1.5' })), false, 'current ratio 1.2 fails >1.5');
check(passesFilters(stock({ currentRatioNum: 2.5 }), baseFilters({ currentRatio: '2' })), true, 'current ratio 2.5 passes >2');
check(passesFilters(stock({ interestCoverageNum: 4 }), baseFilters({ interestCoverage: '3' })), true, 'interest coverage 4x passes >3x');
check(passesFilters(stock({ interestCoverageNum: 2 }), baseFilters({ interestCoverage: '3' })), false, 'interest coverage 2x fails >3x');
check(passesFilters(stock({ interestCoverageNum: 6 }), baseFilters({ interestCoverage: '5' })), true, 'interest coverage 6x passes >5x');
check(passesFilters(stock({ interestCoverageNum: null }), baseFilters({ interestCoverage: '3' })), false, 'missing interest coverage excluded');

// --- Batch 2b growth filters: revenue/EPS CAGRs and FCF growth ---
check(passesFilters(stock({ revCagr3yNum: 0.15 }), baseFilters({ revCagr3y: '10' })), true, 'revenue CAGR 3Y 15% passes >10%');
check(passesFilters(stock({ revCagr3yNum: 0.05 }), baseFilters({ revCagr3y: '10' })), false, 'revenue CAGR 3Y 5% fails >10%');
check(passesFilters(stock({ revCagr3yNum: 0.25 }), baseFilters({ revCagr3y: '20' })), true, 'revenue CAGR 3Y 25% passes >20%');
check(passesFilters(stock({ revCagr5yNum: 0.12 }), baseFilters({ revCagr5y: '10' })), true, 'revenue CAGR 5Y 12% passes >10%');
check(passesFilters(stock({ revCagr5yNum: 0.18 }), baseFilters({ revCagr5y: '15' })), true, 'revenue CAGR 5Y 18% passes >15%');
check(passesFilters(stock({ revCagr5yNum: 0.12 }), baseFilters({ revCagr5y: '15' })), false, 'revenue CAGR 5Y 12% fails >15%');
check(passesFilters(stock({ epsCagr3yNum: 0.15 }), baseFilters({ epsCagr3y: '10' })), true, 'EPS CAGR 3Y 15% passes >10%');
check(passesFilters(stock({ epsCagr3yNum: 0.25 }), baseFilters({ epsCagr3y: '20' })), true, 'EPS CAGR 3Y 25% passes >20%');
check(passesFilters(stock({ epsCagr5yNum: 0.12 }), baseFilters({ epsCagr5y: '10' })), true, 'EPS CAGR 5Y 12% passes >10%');
check(passesFilters(stock({ fcfGrowthNum: 0.15 }), baseFilters({ fcfGrowth: '10' })), true, 'FCF growth 15% passes >10%');
check(passesFilters(stock({ fcfGrowthNum: 0.05 }), baseFilters({ fcfGrowth: '10' })), false, 'FCF growth 5% fails >10%');
check(passesFilters(stock({ fcfGrowthNum: 0.25 }), baseFilters({ fcfGrowth: '20' })), true, 'FCF growth 25% passes >20%');
check(passesFilters(stock({ revCagr3yNum: null }), baseFilters({ revCagr3y: '10' })), false, 'missing revenue CAGR excluded');

// --- Sorting by the new metrics (batch 2b): missing values still last ---
sortKey = 'peg'; sortDir = 'asc';
check(JSON.stringify(tickers(sortRows([stock({ ticker: 'B', pegNum: 2 }), stock({ ticker: 'A', pegNum: null }), stock({ ticker: 'C', pegNum: 0.5 })]))), JSON.stringify(['C', 'B', 'A']), 'PEG asc, missing last');
sortKey = 'revCagr3y'; sortDir = 'desc';
check(JSON.stringify(tickers(sortRows([stock({ ticker: 'B', revCagr3yNum: 0.1 }), stock({ ticker: 'A', revCagr3yNum: 0.3 }), stock({ ticker: 'C', revCagr3yNum: null })]))), JSON.stringify(['A', 'B', 'C']), 'revenue CAGR 3Y desc, missing last');
// Every new sort key maps to a real summary field.
for (const key of ['ev', 'ps', 'pfcf', 'fcfYield', 'peg', 'roa', 'grossMargin', 'opMargin', 'netMargin', 'quickRatio', 'currentRatio', 'interestCoverage', 'revCagr3y', 'revCagr5y', 'epsCagr3y', 'epsCagr5y', 'fcfGrowth', 'fcfTtm', 'netDebt', 'fcfMargin', 'roic', 'cashConversion', 'netDebtEbitda', 'evEbitda', 'sharesCagr3y', 'sbcPct']) {
  check(typeof SORT_NUM[key], 'string', `SORT_NUM has ${key}`);
  check(SORT_NUM[key].endsWith('Num'), true, `${key} maps to a numeric field`);
}
// Phase 4 sort keys sort missing values last, like the rest.
sortKey = 'roic'; sortDir = 'desc';
check(JSON.stringify(tickers(sortRows([stock({ ticker: 'B', roicNum: 0.1 }), stock({ ticker: 'A', roicNum: null }), stock({ ticker: 'C', roicNum: 0.2 })]))), JSON.stringify(['C', 'B', 'A']), 'ROIC desc, missing last');
sortKey = 'netDebtEbitda'; sortDir = 'asc';
check(JSON.stringify(tickers(sortRows([stock({ ticker: 'B', netDebtEbitdaNum: 2 }), stock({ ticker: 'A', netDebtEbitdaNum: null }), stock({ ticker: 'C', netDebtEbitdaNum: 1 })]))), JSON.stringify(['C', 'B', 'A']), 'net debt / EBITDA asc, missing last');

// --- Coverage and missing counts cover the new fields ---
const cov2 = computeCoverage([stock({ pegNum: 1.2, revCagr3yNum: null }), stock({ pegNum: null, revCagr3yNum: 0.2 }), stock({ pegNum: 2, revCagr3yNum: 0.1 })]);
check(cov2.pegNum, 2, 'coverage counts PEG present in 2 of 3');
check(cov2.revCagr3yNum, 2, 'coverage counts revenue CAGR 3Y present in 2 of 3');
check(JSON.stringify(missingFilterCounts([stock({ pegNum: null }), stock({ pegNum: 0.5 })], baseFilters({ peg: '1' }))), JSON.stringify({ peg: 1 }), 'missing PEG counted for the PEG filter');

// --- CSV export (batch 2b): header, quoting, empty for missing ---
const csvRows = [
  { ticker: 'AAA', name: 'Acme, Inc.', sector: 'technology', priceNum: 100, changeNum: 1.5, capNum: 50e9, evNum: 55e9, peNum: 20, psNum: 4, pfcfNum: 20, fcfYieldNum: 0.04, pegNum: 1.5, roeNum: 0.2, roaNum: 0.12, growthNum: 0.15, revCagr3yNum: 0.15, revCagr5yNum: 0.12, epsCagr3yNum: 0.15, epsCagr5yNum: 0.12, fcfGrowthNum: 0.15, fcfTtmNum: 2e9, netDebtNum: 5e9, roceNum: 0.18, debtNum: 0.8, grossMarginNum: 0.5, opMarginNum: 0.2, netMarginNum: 0.15, quickRatioNum: 1.2, currentRatioNum: 1.8, interestCoverageNum: 4, divYieldNum: 0.03, instPct: 0.65, insiderPct: 0.02, scoreNum: 85, fcfMarginNum: 0.2, roicNum: 0.12, cashConversionNum: 1.5, netDebtEbitdaNum: 1.2, evEbitdaNum: 12, sharesCagr3yNum: 0.03, sbcPctNum: 0.02 },
  { ticker: 'BBB', name: 'Beta "Quotes" Co', sector: 'energy', priceNum: null, changeNum: null, capNum: null, evNum: null, peNum: null, psNum: null, pfcfNum: null, fcfYieldNum: null, pegNum: null, roeNum: null, roaNum: null, growthNum: null, revCagr3yNum: null, revCagr5yNum: null, epsCagr3yNum: null, epsCagr5yNum: null, fcfGrowthNum: null, fcfTtmNum: null, netDebtNum: null, roceNum: null, debtNum: null, grossMarginNum: null, opMarginNum: null, netMarginNum: null, quickRatioNum: null, currentRatioNum: null, interestCoverageNum: null, divYieldNum: null, instPct: null, insiderPct: null, scoreNum: null, fcfMarginNum: null, roicNum: null, cashConversionNum: null, netDebtEbitdaNum: null, evEbitdaNum: null, sharesCagr3yNum: null, sbcPctNum: null },
];
const csv = rowsToCsv(csvRows);
const csvLines = csv.split('\n');
check(csvLines.length, 3, 'CSV has a header plus one line per row');
check(csvLines[0].startsWith('Ticker,Name,Sector,Price,'), true, 'CSV header starts with Ticker, Name, Sector, Price');
check(csvLines[0].includes('PEG'), true, 'CSV header includes PEG');
check(csvLines[0].includes('Revenue CAGR 3Y'), true, 'CSV header includes revenue CAGR 3Y');
check(csvLines[0].includes('ROIC'), true, 'CSV header includes ROIC');
check(csvLines[0].includes('Net debt / EBITDA'), true, 'CSV header includes net debt / EBITDA');
check(csvLines[0].includes('SBC / revenue'), true, 'CSV header includes SBC / revenue');
check(csvLines[1].includes('"Acme, Inc."'), true, 'CSV quotes a name containing a comma');
check(csvLines[1].includes('1.5'), true, 'CSV carries the raw PEG value');
check(csvLines[2].startsWith('BBB,"Beta ""Quotes"" Co",energy'), true, 'CSV doubles quotes inside a quoted name');
check(csvLines[2].split(',').every((cell, i) => i < 3 || cell === ''), true, 'CSV leaves missing numbers empty');
check(rowsToCsv([]).split('\n').length, 1, 'CSV of no rows is just the header');
check(csvCell('plain'), 'plain', 'csvCell leaves plain text alone');
check(csvCell(null), '', 'csvCell renders null as empty');

// --- Predefined screens (batch 2b): well-formed, and a stock that
// satisfies every one of them passes each preset's filters ---
check(PRESET_SCREENS.length, 6, 'six predefined screens');
const presetIds = new Set(PRESET_SCREENS.map(p => p.id));
check(presetIds.size, PRESET_SCREENS.length, 'preset ids are unique');
const generous = stock({ capNum: 1e9, pegNum: 0.8, psNum: 1.5, pfcfNum: 12, fcfYieldNum: 0.06, roeNum: 0.3, roaNum: 0.2, growthNum: 0.25, revCagr3yNum: 0.25, revCagr5yNum: 0.2, epsCagr3yNum: 0.25, epsCagr5yNum: 0.2, fcfGrowthNum: 0.25, roceNum: 0.25, debtNum: 0.4, grossMarginNum: 0.65, opMarginNum: 0.3, netMarginNum: 0.25, quickRatioNum: 2, currentRatioNum: 2.5, interestCoverageNum: 6 });
const bare = stock({ capNum: null, pegNum: null, psNum: null, pfcfNum: null, fcfYieldNum: null, roeNum: null, roaNum: null, growthNum: null, revCagr3yNum: null, revCagr5yNum: null, epsCagr3yNum: null, epsCagr5yNum: null, fcfGrowthNum: null, roceNum: null, debtNum: null, grossMarginNum: null, opMarginNum: null, netMarginNum: null, quickRatioNum: null, currentRatioNum: null, interestCoverageNum: null });
for (const preset of PRESET_SCREENS) {
  for (const key of Object.keys(preset.filters)) {
    check(key in PRESET_FILTER_DEFAULTS, true, `preset ${preset.id} uses a known filter key (${key})`);
  }
  // Batch 2j: presets carry no sort any more — applying one preserves
  // the current sort, so there is no sort key to validate here.
  check(passesFilters(generous, Object.assign({}, PRESET_FILTER_DEFAULTS, preset.filters)), true, `generous stock passes preset ${preset.id}`);
  check(passesFilters(bare, Object.assign({}, PRESET_FILTER_DEFAULTS, preset.filters)), false, `stock with missing values fails preset ${preset.id}`);
}

// --- Advanced filters (batch 2c): rules, groups, nesting ---
function rule(field, op, value, value2) { return { type: 'rule', field, op, value, value2: value2 === undefined ? null : value2 }; }
function group(op, children) { return { type: 'group', op, children }; }
check(evalRule(stock({}), rule('peNum', '>', 10)), true, 'P/E 20 > 10');
check(evalRule(stock({}), rule('peNum', '>', 20)), false, 'P/E 20 is not > 20');
check(evalRule(stock({}), rule('peNum', '>=', 20)), true, 'P/E 20 >= 20');
check(evalRule(stock({}), rule('peNum', '<', 30)), true, 'P/E 20 < 30');
check(evalRule(stock({}), rule('peNum', '<=', 20)), true, 'P/E 20 <= 20');
check(evalRule(stock({}), rule('peNum', '=', 20)), true, 'P/E 20 equals 20');
check(evalRule(stock({}), rule('peNum', '=', 21)), false, 'P/E 20 does not equal 21');
check(evalRule(stock({}), rule('peNum', 'between', 10, 30)), true, 'P/E 20 is between 10 and 30');
check(evalRule(stock({}), rule('peNum', 'between', 10, 20)), true, 'between bounds are inclusive');
check(evalRule(stock({}), rule('peNum', 'between', 25, 30)), false, 'P/E 20 is not between 25 and 30');
check(evalRule(stock({}), rule('peNum', 'between', 30, 10)), true, 'between accepts reversed bounds');
check(evalRule(stock({}), rule('peNum', 'between', 10, null)), true, 'between with no max is inert until both ends are entered');
check(evalRule(stock({}), rule('peNum', '>', null)), true, 'a rule with no value is inert');
check(evalRule(stock({ peNum: null }), rule('peNum', '>', 10)), false, 'missing value is excluded by the rule');
check(evalRule(stock({}), rule('peNum', '!=', 10)), false, 'unknown operator fails closed');
check(evalRule(stock({}), { type: 'group', op: 'and', children: [] }), false, 'a group is not a rule');
check(evalRule(stock({}), rule('noSuchField', '>', 10)), false, 'an unknown field excludes (missing value)');

check(evalFilterGroup(stock({}), group('and', [])), true, 'empty group passes');
check(evalFilterGroup(stock({}), group('and', [rule('peNum', '>', 10), rule('roeNum', '>', 0.15)])), true, 'AND passes when all rules pass');
check(evalFilterGroup(stock({}), group('and', [rule('peNum', '>', 10), rule('roeNum', '>', 0.25)])), false, 'AND fails when one rule fails');
check(evalFilterGroup(stock({}), group('or', [rule('peNum', '>', 25), rule('roeNum', '>', 0.15)])), true, 'OR passes when one rule passes');
check(evalFilterGroup(stock({}), group('or', [rule('peNum', '>', 25), rule('roeNum', '>', 0.25)])), false, 'OR fails when no rule passes');
check(evalFilterGroup(stock({}), group('and', [rule('peNum', '>', 10), group('or', [rule('roeNum', '>', 0.25), rule('growthNum', '>', 0.1)])])), true, 'nested OR inside AND passes');
check(evalFilterGroup(stock({}), group('and', [rule('peNum', '>', 10), group('or', [rule('roeNum', '>', 0.25), rule('growthNum', '>', 0.2)])])), false, 'nested OR inside AND fails when its rules fail');
check(evalFilterGroup(stock({}), group('xor', [rule('peNum', '>', 10)])), false, 'unknown group operator fails closed');
check(evalFilterGroup(stock({}), null), false, 'null group fails closed');
check(evalFilterGroup(stock({ peNum: null }), group('or', [rule('peNum', '>', 10), rule('roeNum', '>', 0.15)])), true, 'OR can pass on the other rule when one value is missing');

check(countAdvancedRules(group('and', [])), 0, 'empty group has no rules');
check(countAdvancedRules(group('and', [rule('peNum', '>', 10), group('or', [rule('roeNum', '>', 0.15), rule('growthNum', '>', 0.1)])])), 3, 'rule count recurses into nested groups');
check(JSON.stringify(emptyAdvancedGroup()), JSON.stringify({ type: 'group', op: 'and', children: [] }), 'empty advanced group is an AND group with no children');

// --- Advanced rules AND with the dropdown filters in passesFilters ---
check(passesFilters(stock({}), baseFilters({ advanced: group('and', [rule('peNum', '<', 25)]) })), true, 'advanced rule passes with the dropdowns');
check(passesFilters(stock({}), baseFilters({ advanced: group('and', [rule('peNum', '<', 15)]) })), false, 'advanced rule can exclude on its own');
check(passesFilters(stock({}), baseFilters({ advanced: group('and', []) })), true, 'empty advanced group adds no constraint');
check(passesFilters(stock({}), baseFilters({ advanced: null })), true, 'no advanced tree adds no constraint');
check(passesFilters(stock({}), baseFilters({ roe: '15', advanced: group('and', [rule('peNum', '<', 10)]) })), false, 'advanced rule ANDs with a passing dropdown filter');
check(passesFilters(stock({ roeNum: 0.1 }), baseFilters({ roe: '15', advanced: group('and', [rule('peNum', '<', 25)]) })), false, 'a failing dropdown filter still excludes with a passing advanced rule');

// --- FILTER_RESETS (batch 2c fix): every dropdown filter clears, and
// Reset all covers the batch-2b filters whose pills were dead before ---
for (const key of ['cap', 'roe', 'growth', 'peMin', 'peMax', 'tech', 'divYield', 'instOwn', 'insiderOwn', 'roce', 'debt', 'score', 'peg', 'ps', 'pfcf', 'fcfYield', 'roa', 'grossMargin', 'opMargin', 'netMargin', 'quickRatio', 'currentRatio', 'interestCoverage', 'revCagr3y', 'revCagr5y', 'epsCagr3y', 'epsCagr5y', 'fcfGrowth']) {
  check(key in FILTER_RESETS, true, `FILTER_RESETS covers ${key}`);
  check(Array.isArray(FILTER_RESETS[key]) && FILTER_RESETS[key].length === 2, true, `FILTER_RESETS[${key}] is a [selector, default] pair`);
  check(FILTER_RESETS[key][0].startsWith('#'), true, `FILTER_RESETS[${key}] names a DOM id`);
  check(key in baseFilters(), true, `FILTER_RESETS[${key}] maps to a real filter`);
}
check('advanced' in FILTER_RESETS, false, 'advanced rules clear through their own branch, not FILTER_RESETS');
check(JSON.stringify(PRESET_FILTER_DEFAULTS.advanced), JSON.stringify({ type: 'group', op: 'and', children: [] }), 'applying a preset clears the advanced rules');

// --- Advanced field picker: every field is a real stock field ---
const ADVANCED_FIELDS = CSV_COLUMNS.filter(([key]) => key !== 'ticker' && key !== 'name' && key !== 'sector');
check(ADVANCED_FIELDS.length, 38, 'advanced picker offers 38 numeric fields');
const sortFields = new Set(Object.values(SORT_NUM));
for (const [key] of ADVANCED_FIELDS) {
  check(sortFields.has(key) || ['divYieldNum', 'instPct', 'insiderPct'].includes(key), true, `advanced field ${key} is a real stock field`);
}

// --- Custom formulas (batch 2d): parse + evaluate ---
const FORMULA_FIELDS = new Set(['peNum', 'roeNum', 'growthNum', 'pegNum', 'capNum', 'priceNum']);
function formulaValue(expr, s) {
  const parsed = parseFormula(expr, FORMULA_FIELDS);
  if (!parsed.ok) return `ERR:${parsed.error}`;
  return evalFormulaAst(parsed.ast, s);
}
check(parseFormula('peNum + 1', FORMULA_FIELDS).ok, true, 'valid formula parses');
check(parseFormula('peNum +', FORMULA_FIELDS).ok, false, 'invalid formula fails to parse');
check(evalFormulaAst(null, stock({})), null, 'null AST evaluates to no value');
check(formulaValue('peNum', stock({})), 20, 'a bare field evaluates');
check(formulaValue('peNum + 5', stock({})), 25, 'addition');
check(formulaValue('peNum * 2 + 1', stock({})), 41, 'multiplication binds tighter than addition');
check(formulaValue('(peNum + 5) * 2', stock({})), 50, 'parentheses override precedence');
check(formulaValue('peNum / growthNum', stock({})), 20 / 0.15, 'division of two fields');
check(formulaValue('-peNum', stock({})), -20, 'unary minus');
check(formulaValue('roeNum * 5', stock({})), 1, 'field times a number');
check(formulaValue('2.5 * peNum', stock({})), 50, 'decimal numbers');
check(formulaValue('peNum - roeNum', stock({})), 19.8, 'subtraction of two fields');
check(formulaValue('peNum / 0', stock({})), null, 'division by zero gives no value');
check(formulaValue('peNum / peNum', stock({ peNum: 0 })), null, 'zero divided by zero gives no value');
check(formulaValue('pegNum', stock({ pegNum: null })), null, 'missing field gives no value');
check(formulaValue('pegNum + peNum', stock({ pegNum: null })), null, 'null propagates through arithmetic');
check(formulaValue('nope', stock({})).startsWith('ERR:Unknown field'), true, 'unknown field is a parse error');
check(formulaValue('', stock({})).startsWith('ERR:'), true, 'empty formula is a parse error');
check(formulaValue('peNum +', stock({})).startsWith('ERR:'), true, 'trailing operator is a parse error');
check(formulaValue('(peNum', stock({})).startsWith('ERR:'), true, 'unbalanced parenthesis is a parse error');
check(formulaValue('peNum @ 2', stock({})).startsWith('ERR:'), true, 'bad character is a parse error');
check(formulaValue('peNum 20', stock({})).startsWith('ERR:'), true, 'two values in a row is a parse error');
check(formulaValue('PE', stock({})).startsWith('ERR:Unknown field'), true, 'field names are case-sensitive');

// --- Column ordering (batch 2e): drag-and-drop helpers ---
const ORDER_COLS = [['price', 'Price'], ['cap', 'Market cap'], ['pe', 'P/E'], ['roe', 'ROE']];
check(JSON.stringify(applyColumnOrder(ORDER_COLS, ['pe', 'price', 'cap', 'roe'])), JSON.stringify([['pe', 'P/E'], ['price', 'Price'], ['cap', 'Market cap'], ['roe', 'ROE']]), 'columns follow the stored order');
check(JSON.stringify(applyColumnOrder(ORDER_COLS, ['roe'])), JSON.stringify([['roe', 'ROE'], ['price', 'Price'], ['cap', 'Market cap'], ['pe', 'P/E']]), 'keys missing from the order stay last, in original order');
check(JSON.stringify(applyColumnOrder(ORDER_COLS, ['pe', 'gone', 'price'])), JSON.stringify([['pe', 'P/E'], ['price', 'Price'], ['cap', 'Market cap'], ['roe', 'ROE']]), 'stale order keys are dropped');
check(JSON.stringify(applyColumnOrder(ORDER_COLS, [])), JSON.stringify(ORDER_COLS), 'empty order keeps the default order');
check(JSON.stringify(applyColumnOrder([], ['pe'])), JSON.stringify([]), 'no columns, no order');
check(JSON.stringify(moveColumn(['a', 'b', 'c', 'd'], 'd', 'b')), JSON.stringify(['a', 'd', 'b', 'c']), 'dragging a column lands it before the drop target');
check(JSON.stringify(moveColumn(['a', 'b', 'c'], 'a', 'c')), JSON.stringify(['b', 'a', 'c']), 'dragging the first column before the last');
check(JSON.stringify(moveColumn(['a', 'b', 'c'], 'b', 'missing')), JSON.stringify(['a', 'c', 'b']), 'dropping on an unknown target moves to the end');
check(JSON.stringify(moveColumn(['a', 'b', 'c'], 'b', 'b')), JSON.stringify(['a', 'b', 'c']), 'dropping a column on itself changes nothing');
check(JSON.stringify(moveColumn(['a', 'b', 'c'], 'missing', 'a')), JSON.stringify(['missing', 'a', 'b', 'c']), 'dragging an unknown key inserts it at the target');

// --- Excel export (batch 2f): real .xlsx, dependency-free writer ---
check(xlsxCrc32(new TextEncoder().encode('123456789')), 0xCBF43926, 'CRC-32 matches the standard check value');
check(xlsxCrc32(new TextEncoder().encode('')), 0, 'CRC-32 of empty input is zero');
check(xlsxColumnLetter(1), 'A', 'column 1 is A');
check(xlsxColumnLetter(26), 'Z', 'column 26 is Z');
check(xlsxColumnLetter(27), 'AA', 'column 27 is AA');
check(xlsxColumnLetter(52), 'AZ', 'column 52 is AZ');
check(xlsxColumnLetter(53), 'BA', 'column 53 is BA');
check(xlsxColumnLetter(702), 'ZZ', 'column 702 is ZZ');
check(xlsxColumnLetter(703), 'AAA', 'column 703 is AAA');
check(xlsxColumnLetter(CSV_COLUMNS.length), 'AO', '41 export columns end at AO');
check(xlsxEscapeXml('A & B <C> "D"'), 'A &amp; B &lt;C&gt; &quot;D&quot;', 'XML escaping covers & < > and quotes');
const xlsxBytes = rowsToXlsx(csvRows);
check(xlsxBytes instanceof Uint8Array, true, 'xlsx output is a Uint8Array');
check(xlsxBytes[0] === 0x50 && xlsxBytes[1] === 0x4B && xlsxBytes[2] === 0x03 && xlsxBytes[3] === 0x04, true, 'xlsx output starts with the ZIP local-file signature');
const xlsxText = Buffer.from(xlsxBytes).toString('utf8');
for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml', 'xl/styles.xml']) {
  check(xlsxText.includes(part), true, `xlsx contains ${part}`);
}
check(xlsxText.includes('<sheet name="Screen" sheetId="1"'), true, 'workbook names the sheet Screen');
check(xlsxText.includes('<c r="A1" s="1" t="s">'), true, 'header cells use the bold style');
check(xlsxText.includes('Acme, Inc.'), true, 'a company name lands in the shared strings');
check(xlsxText.includes('Beta &quot;Quotes&quot; Co'), true, 'quotes are XML-escaped in shared strings');
check(xlsxText.includes('<c r="D2"><v>100</v></c>'), true, 'price is a real Excel number cell');
check(xlsxText.includes('<c r="L2"><v>1.5</v></c>'), true, 'PEG is a real Excel number cell');
const row3 = xlsxText.slice(xlsxText.indexOf('<row r="3">'), xlsxText.indexOf('</row>', xlsxText.indexOf('<row r="3">')));
check(row3.includes('r="A3"') && row3.includes('r="B3"') && row3.includes('r="C3"'), true, 'the all-missing row keeps its ticker, name and sector cells');
check(row3.includes('r="D3"'), false, 'the all-missing row has no price cell');
check(xlsxText.includes('<dimension ref="A1:AO3"/>'), true, 'dimension covers the header plus two data rows');
const xlsxEmpty = Buffer.from(rowsToXlsx([])).toString('utf8');
check(xlsxEmpty.includes('<dimension ref="A1:AO1"/>'), true, 'empty export has a header-only dimension');
check(xlsxEmpty.includes('<row r="2">'), false, 'empty export has no data rows');
const ampBytes = rowsToXlsx([{ ticker: 'CCC', name: 'A & B', sector: 'x', priceNum: 5 }]);
check(Buffer.from(ampBytes).toString('utf8').includes('A &amp; B'), true, 'ampersand is XML-escaped in shared strings');

// --- Formulas as Advanced fields and in exports (batch 2g) ---
check(advancedFieldOptions([]).length, 38, 'field picker lists the 38 summary fields with no formulas');
check(advancedFieldOptions([]).some(([k]) => k === 'peNum'), true, 'field picker includes P/E');
check(JSON.stringify(advancedFieldOptions([['formula:f1', 'My Ratio']]).slice(-1)), JSON.stringify([['formula:f1', 'My Ratio']]), 'field picker appends formula fields');
check(evalRule(stock({ 'formula:f1': 2.5 }), { type: 'rule', field: 'formula:f1', op: '>', value: 2 }), true, 'a formula rule passes when the value clears the threshold');
check(evalRule(stock({ 'formula:f1': 1.5 }), { type: 'rule', field: 'formula:f1', op: '>', value: 2 }), false, 'a formula rule fails below the threshold');
check(evalRule(stock({}), { type: 'rule', field: 'formula:f1', op: '>', value: 2 }), false, 'a missing formula value excludes the company');
check(evalRule(stock({ 'formula:f1': 2.5 }), { type: 'rule', field: 'formula:f1', op: 'between', value: 2, value2: 3 }), true, 'between works on a formula field');
check(JSON.stringify(exportColumns([])), JSON.stringify(CSV_COLUMNS), 'export columns are the CSV set with no formulas');
check(exportColumns([['formula:f1', 'My Ratio']]).length, CSV_COLUMNS.length + 1, 'export columns append one per formula');
const formulaRows = [
  { ticker: 'AAA', name: 'Acme, Inc.', sector: 'technology', priceNum: 100, 'formula:f1': 2.5 },
  { ticker: 'BBB', name: 'Beta', sector: 'energy', priceNum: null, 'formula:f1': null },
];
const formulaCols = exportColumns([['formula:f1', 'My Ratio']]);
const formulaCsv = rowsToCsv(formulaRows, formulaCols);
check(formulaCsv.split('\n')[0].endsWith('My Ratio'), true, 'CSV header ends with the formula name');
check(formulaCsv.split('\n')[1].endsWith('2.5'), true, 'CSV carries the formula value');
check(formulaCsv.split('\n')[2].endsWith(','), true, 'CSV leaves a missing formula value empty');
const formulaXlsx = Buffer.from(rowsToXlsx(formulaRows, formulaCols)).toString('utf8');
check(formulaXlsx.includes('My Ratio'), true, 'Excel shared strings include the formula name');
check(formulaXlsx.includes('<v>2.5</v>'), true, 'Excel carries the formula value as a number');

// --- Advanced-rule missing counts + rule reordering (batch 2h) ---
const advTree = { type: 'group', op: 'and', children: [
  { type: 'rule', field: 'peNum', op: '>', value: 10 },
  { type: 'group', op: 'or', children: [
    { type: 'rule', field: 'roeNum', op: '>', value: 0.2 },
    { type: 'rule', field: 'pegNum', op: '<', value: 1 },
  ] },
] };
check(JSON.stringify(advancedRulePaths(advTree, '').map(([p]) => p)), JSON.stringify(['0', '1.0', '1.1']), 'rule paths list every rule with its dotted path');
check(JSON.stringify(advancedRulePaths({ type: 'group', op: 'and', children: [] }, '')), JSON.stringify([]), 'an empty group has no rule paths');
const replaced = replaceFieldRules(advTree, 'roeNum');
check(replaced.children[1].children[0].type, 'group', 'replacing a field swaps in an always-true group');
check(advTree.children[1].children[0].type, 'rule', 'replace does not mutate the original tree');
check(evalFilterGroup(stock({ peNum: 20, roeNum: null, pegNum: null }), replaced), true, 'the replaced field no longer constrains');
check(evalFilterGroup(stock({ peNum: 20, roeNum: null, pegNum: null }), advTree), false, 'the original tree still excludes the missing-value stock');
function advFilters(tree, overrides) {
  return Object.assign(baseFilters({}), { advanced: tree }, overrides || {});
}
const missStocks = [
  stock({ ticker: 'A', peNum: 20, roeNum: 0.3 }),
  stock({ ticker: 'B', peNum: null, roeNum: 0.3 }),
  stock({ ticker: 'C', peNum: null, roeNum: 0.1 }),
  stock({ ticker: 'D', peNum: 5, roeNum: 0.3 }),
];
const missTree = { type: 'group', op: 'and', children: [{ type: 'rule', field: 'peNum', op: '>', value: 10 }] };
check(JSON.stringify(missingAdvancedCounts(missStocks, advFilters(missTree), missTree)), JSON.stringify({ peNum: 2 }), 'advanced count finds the two stocks hidden only by a missing P/E');
const orTree = { type: 'group', op: 'or', children: [
  { type: 'rule', field: 'peNum', op: '>', value: 10 },
  { type: 'rule', field: 'roeNum', op: '>', value: 0.2 },
] };
const orStocks = [
  stock({ ticker: 'A', peNum: null, roeNum: 0.3 }),
  stock({ ticker: 'B', peNum: null, roeNum: 0.1 }),
  stock({ ticker: 'C', peNum: 20, roeNum: null }),
];
check(JSON.stringify(missingAdvancedCounts(orStocks, advFilters(orTree), orTree)), JSON.stringify({ peNum: 1 }), 'OR: a stock passing via the other branch is not blamed on the missing value');
const overlapFilters = advFilters(missTree, { peMin: 5 });
check(JSON.stringify(missingAdvancedCounts(missStocks, overlapFilters, missTree)), JSON.stringify({ peNum: 2 }), 'a stock lacking P/E needed by both dropdown and rule is counted once, in the advanced bucket');
check(JSON.stringify(missingFilterCounts(missStocks, overlapFilters)), JSON.stringify({}), 'the dropdown bucket stays empty when the advanced rule covers the same field');
const inertTree = { type: 'group', op: 'and', children: [{ type: 'rule', field: 'peNum', op: '>', value: null }] };
check(JSON.stringify(missingAdvancedCounts(missStocks, advFilters(inertTree), inertTree)), JSON.stringify({}), 'a rule with no value typed counts nothing');
const twoRules = { type: 'group', op: 'and', children: [
  { type: 'rule', field: 'peNum', op: '>', value: 10 },
  { type: 'rule', field: 'peNum', op: '<', value: 30 },
] };
check(JSON.stringify(missingAdvancedCounts(missStocks, advFilters(twoRules), twoRules)), JSON.stringify({ peNum: 2 }), 'two rules on one field count each company once');
check(JSON.stringify(moveChildInGroup(['a', 'b', 'c', 'd'], 1, 3)), JSON.stringify(['a', 'c', 'b', 'd']), 'dragging a rule lands it before the drop target');
check(JSON.stringify(moveChildInGroup(['a', 'b', 'c'], 2, 0)), JSON.stringify(['c', 'a', 'b']), 'dragging the last rule to the front');
check(JSON.stringify(moveChildInGroup(['a', 'b', 'c'], 1, 1)), JSON.stringify(['a', 'b', 'c']), 'dropping a rule on itself changes nothing');
check(JSON.stringify(moveChildInGroup(['a', 'b', 'c'], 0, 9)), JSON.stringify(['b', 'c', 'a']), 'dropping on an unknown target moves to the end');
check(JSON.stringify(moveChildInGroup(['a', 'b', 'c'], 5, 0)), JSON.stringify(['a', 'b', 'c']), 'an unknown dragged index changes nothing');

// --- Batch 2j, fix 3: an empty rule is inert everywhere ---
const emptyRule = { type: 'rule', field: 'peNum', op: '>', value: null };
check(evalRule(stock({ peNum: null }), emptyRule), true, 'empty rule passes a stock missing the value');
check(evalRule(stock({ peNum: 5 }), emptyRule), true, 'empty rule passes a stock with the value');
check(evalFilterGroup(stock({ peNum: null }), { type: 'group', op: 'and', children: [emptyRule] }), true, 'empty rule inside an AND group is inert');
check(evalFilterGroup(stock({ peNum: null }), { type: 'group', op: 'or', children: [emptyRule, { type: 'rule', field: 'roeNum', op: '>', value: 0.9 }] }), true, 'empty rule inside an OR group is inert');
check(evalRule(stock({ peNum: null }), { type: 'rule', field: 'peNum', op: 'between', value: 10, value2: null }), true, 'a between rule with no second value is inert');
check(evalRule(stock({ peNum: null }), { type: 'rule', field: 'peNum', op: '>', value: 10 }), false, 'a valued rule still excludes a stock missing the value');

// --- Batch 2j, fix 4: percentage rules are typed as percent, stored as fractions ---
check(isPercentField('roeNum'), true, 'ROE is a percent field');
check(isPercentField('peNum'), false, 'P/E is not a percent field');
check(isPercentField('revCagr3yNum'), true, 'revenue CAGR 3Y is a percent field');
check(isPercentField('instPct'), true, 'institutional ownership is a percent field');
// Phase 4: ratio fields are percents; multiples are not.
check(isPercentField('roicNum'), true, 'ROIC is a percent field');
check(isPercentField('fcfMarginNum'), true, 'FCF margin is a percent field');
check(isPercentField('sharesCagr3yNum'), true, 'share dilution 3Y is a percent field');
check(isPercentField('sbcPctNum'), true, 'SBC / revenue is a percent field');
check(isPercentField('netDebtEbitdaNum'), false, 'net debt / EBITDA is a multiple, not a percent');
check(isPercentField('evEbitdaNum'), false, 'EV / EBITDA is a multiple, not a percent');
check(isPercentField('cashConversionNum'), false, 'cash conversion is a multiple, not a percent');
check(ruleValueFromInput('roeNum', '50'), 0.5, 'typing 50 for ROE stores 0.5');
check(ruleValueFromInput('roeNum', '5'), 0.05, 'typing 5 for ROE stores 0.05');
check(ruleValueFromInput('peNum', '15'), 15, 'typing 15 for P/E stores 15');
check(ruleValueFromInput('roeNum', ''), null, 'an empty input stores no value');
check(ruleValueFromInput('roeNum', 'abc'), null, 'a non-number stores no value');
check(ruleValueForDisplay('roeNum', 0.5), '50', 'a stored 0.5 displays as 50');
check(ruleValueForDisplay('peNum', 15), '15', 'a stored P/E displays as typed');
check(ruleValueForDisplay('roeNum', null), '', 'a missing value displays empty');
check(convertRuleValueForField(0.5, 'roeNum', 'peNum'), 50, 'switching ROE to P/E keeps the displayed 50');
check(convertRuleValueForField(50, 'peNum', 'roeNum'), 0.5, 'switching P/E to ROE keeps the displayed 50');
check(convertRuleValueForField(0.5, 'roeNum', 'roaNum'), 0.5, 'switching between two percent fields changes nothing');
check(convertRuleValueForField(null, 'roeNum', 'peNum'), null, 'a missing value stays missing on field switch');
// The old bug, end to end: ROE > 50 must mean over 50%, not over 5000%.
check(evalRule(stock({ roeNum: 0.6 }), { type: 'rule', field: 'roeNum', op: '>', value: ruleValueFromInput('roeNum', '50') }), true, 'ROE 60% passes "more than 50"');
check(evalRule(stock({ roeNum: 0.4 }), { type: 'rule', field: 'roeNum', op: '>', value: ruleValueFromInput('roeNum', '50') }), false, 'ROE 40% fails "more than 50"');

// --- Batch 2j, fix 7: friendly formula field names ---
const FORMULA_FIELDS_2J = new Set([...ADVANCED_FIELDS.map(([key]) => key), 'revenueTtmNum', 'sharesNum', 'epsNum', 'bvNum']);
function formulaValue2j(expr, s) {
  const parsed = parseFormula(expr, FORMULA_FIELDS_2J);
  if (!parsed.ok) return `ERR:${parsed.error}`;
  return evalFormulaAst(parsed.ast, s);
}
check(normalizeFormulaExpr('Revenue / Shares'), 'revenueTtmNum / sharesNum', 'Revenue / Shares maps to internal fields');
check(normalizeFormulaExpr('Revenue CAGR 3Y'), 'revCagr3yNum', 'longest alias wins over Revenue');
check(normalizeFormulaExpr('Revenue'), 'revenueTtmNum', 'bare Revenue maps to trailing revenue');
check(normalizeFormulaExpr('Market cap / Price'), 'capNum / priceNum', 'Market cap / Price maps');
check(normalizeFormulaExpr('P/E'), 'peNum', 'P/E maps');
check(normalizeFormulaExpr('P/S'), 'psNum', 'P/S maps');
check(normalizeFormulaExpr('P/FCF'), 'pfcfNum', 'P/FCF maps');
check(normalizeFormulaExpr('FCF yield'), 'fcfYieldNum', 'FCF yield beats FCF');
check(normalizeFormulaExpr('FCF'), 'fcfTtmNum', 'bare FCF maps to FCF (TTM)');
check(normalizeFormulaExpr('pegNum / growthNum'), 'pegNum / growthNum', 'internal keys are never rewritten');
check(normalizeFormulaExpr('revenue / shares'), 'revenueTtmNum / sharesNum', 'aliases match case-insensitively');
check(normalizeFormulaExpr('Debt / equity'), 'debtNum', 'Debt / equity maps');
check(normalizeFormulaExpr('1D change'), 'changeNum', '1D change maps');
check(normalizeFormulaExpr('Score'), 'scoreNum', 'Score maps');
check(formulaValue2j('Revenue / Shares', stock({ revenueTtmNum: 100e9, sharesNum: 2e9 })), 50, 'Revenue / Shares evaluates');
check(formulaValue2j('P/E', stock({})), 20, 'P/E evaluates');
check(formulaValue2j('Revenue CAGR 3Y', stock({})), 0.15, 'Revenue CAGR 3Y evaluates');
check(formulaValue2j('peNum', stock({})), 20, 'internal keys still work');
check(FORMULA_FIELD_ALIASES.length, 41, '41 friendly aliases cover every formula field');
for (const [alias, internal] of FORMULA_FIELD_ALIASES) {
  check(FORMULA_FIELDS_2J.has(internal), true, `alias ${alias} maps to a real field`);
}
// Phase 4 aliases resolve to the new numeric fields.
check(normalizeFormulaExpr('FCF margin'), 'fcfMarginNum', 'FCF margin maps');
check(normalizeFormulaExpr('ROIC'), 'roicNum', 'ROIC maps');
check(normalizeFormulaExpr('Cash conversion'), 'cashConversionNum', 'Cash conversion maps');
check(normalizeFormulaExpr('Net debt / EBITDA'), 'netDebtEbitdaNum', 'Net debt / EBITDA maps');
check(normalizeFormulaExpr('EV / EBITDA'), 'evEbitdaNum', 'EV / EBITDA maps');
check(normalizeFormulaExpr('Share dilution 3Y'), 'sharesCagr3yNum', 'Share dilution 3Y maps');
check(normalizeFormulaExpr('SBC / revenue'), 'sbcPctNum', 'SBC / revenue maps');
check(formulaValue2j('ROIC', stock({ roicNum: 0.12 })), 0.12, 'ROIC evaluates');
check(formulaValue2j('Net debt / EBITDA', stock({ netDebtEbitdaNum: 1.2 })), 1.2, 'Net debt / EBITDA evaluates');

// --- Batch 2j, fix 8: a hidden popover/toast must not render ---
const fixesCss = fs.readFileSync(path.join(ROOT, 'fixes.css'), 'utf8');
check(fixesCss.includes('.popover[hidden]{display:none}'), true, 'fixes.css hides a hidden popover');
check(fixesCss.includes('.toast[hidden]{display:none}'), true, 'fixes.css hides a hidden toast');
// Dec 14, 2026: production still showed the empty popover box because
// main never got the batch 2j guard; branch now carries one global
// guard so no display-ruled element (.nav-badge, .filter-content,
// .icon-button, .chart-legend) can render while hidden.
check(fixesCss.includes('[hidden]{display:none!important}'), true, 'fixes.css has the global hidden guard');

// --- Batch 2j, fix 9: the URL hash restores the view ---
check(JSON.stringify(viewFromHash('#screener')), JSON.stringify({ view: 'screener' }), '#screener restores the screener');
check(JSON.stringify(viewFromHash('#watchlists')), JSON.stringify({ view: 'watchlists' }), '#watchlists restores watchlists');
check(JSON.stringify(viewFromHash('#portfolio')), JSON.stringify({ view: 'portfolio' }), '#portfolio restores the portfolio');
check(JSON.stringify(viewFromHash('#discover')), JSON.stringify({ view: 'discover' }), '#discover restores discover');
check(JSON.stringify(viewFromHash('#profile-NVDA')), JSON.stringify({ profile: 'NVDA' }), '#profile-NVDA restores the NVDA profile');
check(JSON.stringify(viewFromHash('#profile-brk-b')), JSON.stringify({ profile: 'BRK-B' }), 'profile tickers keep their dash');
check(viewFromHash(''), null, 'an empty hash restores nothing');
check(viewFromHash('#home'), null, '#home restores nothing (home is the default)');
check(viewFromHash('#unknown'), null, 'an unknown hash restores nothing');

// --- Batch 2j, fix 10: presets carry no sort, so applying one keeps the current sort ---
for (const preset of PRESET_SCREENS) {
  check(Object.prototype.hasOwnProperty.call(preset, 'sort'), false, `preset ${preset.id} carries no sort`);
}
check(PRESET_SCREENS.length, 6, 'six predefined screens');

// --- Batch 2l, gap 1: PEG dropdown offers Under 5 / 10 / 20, not just 1 / 2 ---
check(passesFilters(stock({ pegNum: 4.5 }), baseFilters({ peg: '5' })), true, 'PEG 4.5 passes <5');
check(passesFilters(stock({ pegNum: 4.5 }), baseFilters({ peg: '2' })), false, 'PEG 4.5 fails <2');
check(passesFilters(stock({ pegNum: 8 }), baseFilters({ peg: '10' })), true, 'PEG 8 passes <10');
check(passesFilters(stock({ pegNum: 8 }), baseFilters({ peg: '5' })), false, 'PEG 8 fails <5');
check(passesFilters(stock({ pegNum: 15 }), baseFilters({ peg: '20' })), true, 'PEG 15 passes <20');
check(passesFilters(stock({ pegNum: 15 }), baseFilters({ peg: '10' })), false, 'PEG 15 fails <10');
check(passesFilters(stock({ pegNum: 20 }), baseFilters({ peg: '20' })), false, 'PEG exactly 20 fails <20 (strict)');
check(passesFilters(stock({ pegNum: null }), baseFilters({ peg: '20' })), false, 'missing PEG excluded by <20');
// Pills exist for the new bands (wiring pins on app.js source).
check(src.includes("if (filters.peg === '5') pills.push(['peg', 'PEG: < 5']);"), true, 'PEG <5 has a pill');
check(src.includes("if (filters.peg === '10') pills.push(['peg', 'PEG: < 10']);"), true, 'PEG <10 has a pill');
check(src.includes("if (filters.peg === '20') pills.push(['peg', 'PEG: < 20']);"), true, 'PEG <20 has a pill');
// The dropdown offers the new bands (wiring pin on index.html).
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
check(indexHtml.includes('<option value="5">Under 5</option>'), true, 'PEG dropdown offers Under 5');
check(indexHtml.includes('<option value="10">Under 10</option>'), true, 'PEG dropdown offers Under 10');
check(indexHtml.includes('<option value="20">Under 20</option>'), true, 'PEG dropdown offers Under 20');
// Real data: Under 20 returns substantially more than Under 2.
const summaryJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/fundamentals-summary.json'), 'utf8'));
const pegValues = Object.values(summaryJson).map(t => t.peg).filter(v => v != null);
check(pegValues.length, 281, 'real summary carries PEG for 281 tickers');
check(pegValues.filter(v => v < 2).length, 204, 'real data: PEG Under 2 returns 204');
check(pegValues.filter(v => v < 20).length, 274, 'real data: PEG Under 20 returns 274');

// --- Batch 2l, gap 2: the % indicator is visible, including after a field switch ---
const roeRuleHtml = renderAdvancedRule({ type: 'rule', field: 'roeNum', op: '>', value: 0.5, value2: null }, '0');
check(roeRuleHtml.includes('placeholder="e.g. 50%"'), true, 'a percent rule input shows an e.g. 50% placeholder');
check(roeRuleHtml.includes('<span class="adv-pct-suffix" data-adv-pct="value">%</span>'), true, 'a percent rule shows a visible % suffix');
check(roeRuleHtml.includes('aria-label="Value, in percent"'), true, 'a percent rule input is labelled as percent');
const peRuleHtml = renderAdvancedRule({ type: 'rule', field: 'peNum', op: '>', value: 15, value2: null }, '0');
check(peRuleHtml.includes('placeholder="Value"'), true, 'a plain rule input keeps the Value placeholder');
check(peRuleHtml.includes('<span class="adv-pct-suffix" data-adv-pct="value" hidden>%</span>'), true, 'a plain rule hides its % suffix');
const roeBetweenHtml = renderAdvancedRule({ type: 'rule', field: 'roeNum', op: 'between', value: 0.1, value2: 0.3 }, '0');
check(roeBetweenHtml.includes('placeholder="Max %"'), true, 'a percent between rule shows Max % on the second input');
check(roeBetweenHtml.includes('<span class="adv-pct-suffix" data-adv-pct="value2">%</span>'), true, 'a percent between rule shows a % suffix on the second input');
// Field switch: the % indicator follows the new field (the live bug: it did not).
function fakeAdvInput() {
  return { placeholder: '', value: '', setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k]; } };
}
function fakeAdvRow(vInput, v2Input, suffixes) {
  return {
    querySelector(sel) {
      if (sel === '[data-adv-value]') return vInput;
      if (sel === '[data-adv-value2]') return v2Input;
      return null;
    },
    querySelectorAll(sel) { return sel === '[data-adv-pct]' ? suffixes : []; },
  };
}
const vIn = fakeAdvInput();
const v2In = fakeAdvInput();
const suf = [{ hidden: true }, { hidden: true }];
const fakeRow = fakeAdvRow(vIn, v2In, suf);
syncAdvancedRulePctUI(fakeRow, { field: 'roeNum' });
check(vIn.placeholder, 'e.g. 50%', 'switching to a percent field sets the e.g. 50% placeholder');
check(vIn['aria-label'], 'Value, in percent', 'switching to a percent field sets the percent aria-label');
check(v2In.placeholder, 'Max %', 'switching to a percent field sets the Max % placeholder');
check(suf[0].hidden, false, 'switching to a percent field unhides the % suffix');
check(suf[1].hidden, false, 'switching to a percent field unhides the second % suffix');
syncAdvancedRulePctUI(fakeRow, { field: 'peNum' });
check(vIn.placeholder, 'Value', 'switching back to a plain field restores the Value placeholder');
check(vIn['aria-label'], 'Value', 'switching back to a plain field restores the plain aria-label');
check(suf[0].hidden, true, 'switching back to a plain field hides the % suffix');
check(suf[1].hidden, true, 'switching back to a plain field hides the second % suffix');
// The suffix is styled, not stretched (wiring pin on styles.css).
const stylesCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
check(stylesCss.includes('.adv-pct-suffix{flex:0 0 auto}'), true, 'styles.css keeps the % suffix from stretching');
check(indexHtml.includes('app.js?v=33'), true, 'index.html loads app.js?v=33');
check(indexHtml.includes('styles.css?v=16'), true, 'index.html loads styles.css?v=16');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
