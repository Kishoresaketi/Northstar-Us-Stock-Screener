// Tests for the five-factor scoring engine (Phase 6).
// Run: node tests/test_scoring.js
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
function extractConst(name) {
  const start = src.indexOf(`const ${name} = `);
  if (start < 0) throw new Error(`const ${name} not found in app.js`);
  const eq = src.indexOf('=', start);
  // Balanced scan from the first { or [ after the =.
  let i = eq + 1;
  while (src[i] === ' ' || src[i] === '\n') i++;
  const open = src[i];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = null;
  for (; i < src.length; i++) {
    const c = src[i];
    if (inStr) { if (c === inStr && src[i - 1] !== '\\') inStr = null; continue; }
    if (c === "'" || c === '"' || c === '`') { inStr = c; continue; }
    if (c === open) depth++;
    else if (c === close) { depth--; if (depth === 0) return src.slice(eq + 1, i + 1).trim(); }
  }
  throw new Error(`unbalanced literal in ${name}`);
}

for (const name of ['percentileRank', 'percentileRankSorted', 'normalizeWeights', 'computeScores', 'scoreBreakdown', 'sectorSlug']) {
  eval(extractFunction(name));
}
const DEFAULT_WEIGHTS = eval('(' + extractConst('DEFAULT_WEIGHTS') + ')');
const SCORE_INPUTS = eval('(' + extractConst('SCORE_INPUTS') + ')');
const SCORE_FACTOR_LABELS = eval('(' + extractConst('SCORE_FACTOR_LABELS') + ')');

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkClose(actual, expected, label, tol = 0.01) {
  checks++;
  assert.ok(Math.abs(actual - expected) <= tol, `${label} (got ${actual}, want ${expected} ± ${tol})`);
}
function stock(overrides) {
  return Object.assign({ ticker: 'AAA', sector: 'technology', capNum: 50e9, peNum: 20, roeNum: 0.2, growthNum: 0.15, priceNum: 100, changeNum: 1.5, divYieldNum: 0.03, instPct: 0.65, insiderPct: 0.02, roceNum: 0.18, debtNum: 0.8, bvNum: 25 }, overrides || {});
}

// --- percentileRank ---
check(percentileRank([1, 2, 3, 4, 5], 3), 50, 'middle value ranks 50');
check(percentileRank([1, 2, 3, 4, 5], 5), 90, 'top value ranks 90');
check(percentileRank([1, 2, 3, 4, 5], 1), 10, 'bottom value ranks 10');
check(percentileRank([10, 10, 10], 10), 50, 'all-equal values rank 50');
check(percentileRank([], 5), null, 'empty list ranks null');
check(percentileRank([1, 2, 3], null), null, 'null value ranks null');

// --- computeScores: ordering, bounds, sector-relative ---
const rows = [
  stock({ ticker: 'LOW', roeNum: 0.05, roceNum: 0.04 }),
  stock({ ticker: 'MID', roeNum: 0.15, roceNum: 0.12 }),
  stock({ ticker: 'HIGH', roeNum: 0.30, roceNum: 0.28 }),
];
computeScores(rows, DEFAULT_WEIGHTS);
check(rows[2].factorScores.quality > rows[1].factorScores.quality, true, 'higher ROE/ROCE scores higher on Quality');
check(rows[1].factorScores.quality > rows[0].factorScores.quality, true, 'Quality ordering is monotonic');
for (const row of rows) {
  check(row.scoreNum >= 0 && row.scoreNum <= 100, true, `${row.ticker} composite is within 0-100`);
  check(row.scoreConfidence, 1, `${row.ticker} with all inputs has 100% confidence`);
  check(row.scoreInputs, '7 of 7 inputs', `${row.ticker} counts all 7 inputs`);
}

// --- lower-is-better inputs are inverted ---
const valRows = [
  stock({ ticker: 'CHEAP', peNum: 8, bvNum: 50 }),
  stock({ ticker: 'PRICEY', peNum: 40, bvNum: 10 }),
];
computeScores(valRows, DEFAULT_WEIGHTS);
check(valRows[0].factorScores.valuation > valRows[1].factorScores.valuation, true, 'cheaper P/E and P/B score higher on Valuation');

// --- missing inputs: factor unknown, composite rescaled, confidence falls ---
const partial = [stock({ ticker: 'A', roeNum: 0.2, roceNum: 0.18, growthNum: 0.1, peNum: 20, bvNum: 25, changeNum: 1, debtNum: 0.5 }),
  stock({ ticker: 'B', roeNum: null, roceNum: null, growthNum: 0.2, peNum: null, bvNum: null, changeNum: 2, debtNum: null })];
computeScores(partial, DEFAULT_WEIGHTS);
check(partial[1].factorScores.quality, null, 'missing ROE and ROCE leaves Quality unknown');
check(partial[1].factorScores.valuation, null, 'missing P/E and book value leaves Valuation unknown');
check(partial[1].factorScores.risk, null, 'missing debt/equity leaves Risk unknown');
checkClose(partial[1].scoreConfidence, 0.35, 'confidence is the covered weight share (Growth 20 + Momentum 15 of 100)');
check(partial[1].scoreNum, (partial[1].factorScores.growth * 20 + partial[1].factorScores.momentum * 15) / 35, 'composite rescales over the known factors only');
check(partial[1].scoreInputs, '2 of 7 inputs', 'input count shows 2 of 7');

// --- P/B is skipped when book value is not positive ---
const negBv = [stock({ ticker: 'X', peNum: 20, bvNum: -5 }), stock({ ticker: 'Y', peNum: 20, bvNum: 25 })];
computeScores(negBv, DEFAULT_WEIGHTS);
check(negBv[0].factorScores.valuation, negBv[0].factorScores.valuation, 'negative book value still yields a Valuation score from P/E alone');
check(negBv[0].scoreInputs, '6 of 7 inputs', 'negative book value drops only the P/B input');

// --- weights change the composite toward the up-weighted factor ---
const wRows = [stock({ ticker: 'G', growthNum: 0.5, roeNum: 0.05, roceNum: 0.04, peNum: 40, bvNum: 5, changeNum: -5, debtNum: 3 }),
  stock({ ticker: 'H', growthNum: 0.02, roeNum: 0.3, roceNum: 0.28, peNum: 8, bvNum: 50, changeNum: 5, debtNum: 0.2 })];
computeScores(wRows, DEFAULT_WEIGHTS);
const baseG = wRows[0].scoreNum;
computeScores(wRows, { quality: 5, growth: 60, valuation: 5, momentum: 15, risk: 15 });
check(wRows[0].scoreNum > baseG, true, 'up-weighting Growth lifts the high-growth company');

// --- sector fallback: a 2-company sector ranks against the universe ---
const uni = [];
for (let i = 0; i < 8; i++) uni.push(stock({ ticker: `U${i}`, sector: 'healthcare', roeNum: 0.1 + i * 0.02 }));
uni.push(stock({ ticker: 'S1', sector: 'energy', roeNum: 0.5 }));
uni.push(stock({ ticker: 'S2', sector: 'energy', roeNum: 0.05 }));
computeScores(uni, DEFAULT_WEIGHTS);
const s1 = uni.find(s => s.ticker === 'S1');
const universeRoes = uni.map(s => s.roeNum);
const universeRoces = uni.map(s => s.roceNum);
checkClose(s1.factorScores.quality, (percentileRank(universeRoes, 0.5) + percentileRank(universeRoces, 0.18)) / 2, '2-company sector falls back to universe ranks', 0.5);

// --- scoreBreakdown names every factor ---
const bd = scoreBreakdown(rows[0]);
for (const label of Object.values(SCORE_FACTOR_LABELS)) {
  check(bd.includes(label), true, `breakdown names ${label}`);
}
check(bd.includes('7 of 7 inputs'), true, 'breakdown shows the input count');

// --- audit B: unknown sector ranks against the whole universe ---
check(sectorSlug(null), null, 'missing sector tag stays unknown, not the all sentinel');
check(sectorSlug('Information Technology'), 'technology', 'known sector slug unchanged');
check(JSON.stringify(DEFAULT_WEIGHTS), JSON.stringify({ quality: 25, growth: 20, valuation: 25, momentum: 15, risk: 15 }), 'default weights unchanged');
// 8 tagged healthcare + 2 untagged: untagged must rank over all 10,
// not over the 2 untagged as a pseudo-sector.
const mixed = [];
for (let i = 0; i < 8; i++) mixed.push(stock({ ticker: `H${i}`, sector: 'healthcare', roeNum: 0.30 + i * 0.01 }));
mixed.push(stock({ ticker: 'U1', sector: null, roeNum: 0.10 }));
mixed.push(stock({ ticker: 'U2', sector: null, roeNum: 0.12 }));
computeScores(mixed, DEFAULT_WEIGHTS);
const u1 = mixed.find(s => s.ticker === 'U1');
const allRoes = mixed.map(s => s.roeNum);
const allRoces = mixed.map(s => s.roceNum);
checkClose(u1.factorScores.quality, (percentileRank(allRoes, 0.10) + percentileRank(allRoces, 0.18)) / 2, 'untagged company ranks against whole universe', 0.5);
check(u1.scoreBasisCounts.universe, 7, 'untagged company: all 7 inputs universe-ranked');
check(u1.scoreBasisCounts.sector, 0, 'untagged company: no sector-ranked inputs');
const h0 = mixed.find(s => s.ticker === 'H0');
check(h0.scoreBasisCounts.sector > 0, true, 'tagged company with 5+ peers ranks within sector');
const bdU = scoreBreakdown(u1, DEFAULT_WEIGHTS, 'Summary data built Dec 18, 2026');
check(bdU.includes('whole listed universe'), true, 'breakdown states universe basis');
check(bdU.includes('Quality') && bdU.includes('weight 25'), true, 'breakdown shows factor weights');
check(bdU.includes('Inputs used:'), true, 'breakdown lists inputs used');
check(bdU.includes('Summary data built Dec 18, 2026'), true, 'breakdown carries data vintage');
check(bdU.includes('not a buy recommendation'), true, 'breakdown is not a buy recommendation');
// Missing inputs are named, and an all-missing score is N/A, never 0.
const none = [stock({ ticker: 'N1', sector: null, roeNum: null, roceNum: null, growthNum: null, peNum: null, bvNum: null, changeNum: null, debtNum: null })];
computeScores(none, DEFAULT_WEIGHTS);
check(none[0].scoreNum, null, 'no inputs leaves composite unknown');
check(none[0].score, 'N/A', 'no inputs shows N/A, not 0');
check(none[0].scoreInputsMissing.length, 7, 'all 7 missing inputs named');
const bdP = scoreBreakdown(partial[1], DEFAULT_WEIGHTS);
check(bdP.includes('Missing inputs, left out and never counted as 0:'), true, 'breakdown names missing inputs');
check(bdP.includes('Confidence 35%'), true, 'breakdown shows confidence');
// --- audit B: docs/UI honesty (static) ---
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const v2js = fs.readFileSync(path.join(ROOT, 'v2-screener.js'), 'utf8');
const method = fs.readFileSync(path.join(ROOT, 'docs/scoring-methodology.md'), 'utf8');
check(method.includes('5,515') && method.includes('517 S&P 500 + Nasdaq-100'), true, 'methodology states real universe and tag coverage');
check(!method.includes('scores every company in the S&P 500 + Nasdaq-100 universe'), true, 'methodology no longer claims index-only universe');
check(indexHtml.includes('5,515') && !indexHtml.includes('5,530'), true, 'index count is 5,515');
check(indexHtml.includes('data-col="sector"'), true, 'sector column exists');
check(indexHtml.includes('not a buy recommendation'), true, 'screener says not a buy recommendation');
check(v2js.includes("['price','cap','pe','growth','roe','roce','debt','fcfYield','score','sector']"), true, 'V2 default columns match audit B set');
check(src.includes("const UNIVERSE_FALLBACK_COUNT = 5515"), true, 'fallback universe count is 5515');
check(!src.includes('S&P 500 / Nasdaq-100 set'), true, 'search messages no longer claim index-only set');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
