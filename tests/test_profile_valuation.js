// Tests for the Phase 5 batch 5a profile valuation section (Dec 7, 2026):
// the current P/E, EV/EBITDA, price/FCF and price/sales ranked against
// the company's own year-end history, plus the peer valuation table with
// the company first and the peer median last. Forward P/E stays unbuilt
// (no free analyst estimates) and is not tested as a value anywhere.
// Run: node tests/test_profile_valuation.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'profile.css'), 'utf8');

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

eval(extractFunction('fmtNum'));
eval(extractFunction('histValRows'));
eval(extractFunction('valuationPercentile'));
eval(extractFunction('valuationPercentileSentence'));
eval(extractFunction('median'));
eval(extractFunction('peerValuationRows'));

let checks = 0;
function check(cond, label) { checks++; assert.ok(cond, label); }
function checkEq(actual, expected, label) { checks++; assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`); }

// --- histValRows: EV/EBITDA and P/FCF per year -------------------------
const CLOSE = fy => Date.UTC(fy, 11, 31) / 1000;
function annualRow(fy, over) {
  return Object.assign({
    fy, eps: 2, revenue: 1000, shares: 100, equity: 500,
    operating_income: 200, depreciation: 50, debt: 100, cash: 40, fcf: 150,
  }, over || {});
}
const pts2020_2024 = [2020, 2021, 2022, 2023, 2024].map(fy => [CLOSE(fy), 100 + (fy - 2020) * 10]);
const rows = histValRows([2020, 2021, 2022, 2023, 2024].map(fy => annualRow(fy)), pts2020_2024);
checkEq(rows.length, 5, 'histValRows returns one row per fiscal year');
// FY2020: close 100, shares 100, debt 100, cash 40 -> EV 10060; EBITDA 250 -> 40.2x
checkEq(rows[0].evEbitda.toFixed(1), '40.2', 'EV/EBITDA FY2020');
// FY2020: close 100, FCF/share 1.5 -> 66.7x
checkEq(rows[0].pfcf.toFixed(1), '66.7', 'P/FCF FY2020');
checkEq(rows[0].pe, 50, 'P/E unchanged by the 5a extension');
checkEq(rows[0].ps, 10, 'P/S unchanged by the 5a extension');
// FY2024: close 140 -> EV 14060 / 250 = 56.2x; P/FCF 140 / 1.5 = 93.3x
checkEq(rows[4].evEbitda.toFixed(1), '56.2', 'EV/EBITDA FY2024');
checkEq(rows[4].pfcf.toFixed(1), '93.3', 'P/FCF FY2024');

const edge = histValRows([
  annualRow(2020, { debt: null }),          // EV unknown -> evEbitda null
  annualRow(2021, { operating_income: -300 }), // EBITDA -250 -> null
  annualRow(2022, { fcf: -10 }),            // cash-burning -> pfcf null
  annualRow(2023, { eps: -1 }),             // negative EPS -> pe null
  annualRow(2024, { depreciation: null }),  // EBITDA unknown -> null
], pts2020_2024);
checkEq(edge[0].evEbitda, null, 'EV/EBITDA null when debt missing');
checkEq(edge[0].pfcf.toFixed(1), '66.7', 'P/FCF still computes when debt missing');
checkEq(edge[1].evEbitda, null, 'EV/EBITDA null when EBITDA negative');
checkEq(edge[2].pfcf, null, 'P/FCF null when FCF negative');
checkEq(edge[3].pe, null, 'P/E null when EPS negative');
checkEq(edge[4].evEbitda, null, 'EV/EBITDA null when depreciation missing');
// No close within 14 days of Dec 31 -> every multiple null that year.
const noClose = histValRows([annualRow(2020)], [[CLOSE(2020) - 30 * 86400, 100]]);
checkEq(noClose[0].close, null, 'close null when no point near Dec 31');
checkEq(noClose[0].pe, null, 'P/E null when close missing');
checkEq(noClose[0].evEbitda, null, 'EV/EBITDA null when close missing');
checkEq(noClose[0].pfcf, null, 'P/FCF null when close missing');

// --- valuationPercentile ----------------------------------------------
checkEq(valuationPercentile(15, [10, 12, 14, 16, 18]).pct, 60, 'percentile: 3 of 5 below');
checkEq(valuationPercentile(15, [10, 12, 14, 16, 18]).n, 5, 'percentile reports n');
checkEq(valuationPercentile(9, [10, 12, 14]).pct, 0, 'percentile 0 when below all history');
checkEq(valuationPercentile(20, [10, 12, 14]).pct, 100, 'percentile 100 when above all history');
checkEq(valuationPercentile(12, [10, 12, 12, 14]).pct, 50, 'midrank: ties count half (2 below + 0.5*2 equal)/4');
checkEq(valuationPercentile(12, [12, 12, 12]).pct, 50, 'all-equal history scores 50, not 0');
checkEq(valuationPercentile(15, [10, 12]), null, 'fewer than 3 year-ends -> null');
checkEq(valuationPercentile(15, [10, null, 12, null]), null, 'nulls do not count toward the 3');
checkEq(valuationPercentile(null, [10, 12, 14]), null, 'no current value -> null');
checkEq(valuationPercentile(15, [10, null, 12, 14]).pct, 100, 'nulls filtered before ranking (3 of 3 below)');

// --- valuationPercentileSentence ---------------------------------------
check(valuationPercentileSentence(null, { pct: 50, n: 10 }).startsWith('No current value'), 'sentence: no current value');
check(valuationPercentileSentence(20, null).startsWith('Not enough history'), 'sentence: too little history');
checkEq(valuationPercentileSentence(10, { pct: 20, n: 10 }), 'Cheaper than 80% of the last 10 year-ends — cheaper than this company usually trades.', 'sentence: cheap');
checkEq(valuationPercentileSentence(40, { pct: 80, n: 10 }), 'Pricier than 80% of the last 10 year-ends — pricier than this company usually trades.', 'sentence: pricey');
checkEq(valuationPercentileSentence(20, { pct: 50, n: 10 }), 'Around the middle of the last 10 year-ends — about typical for this company.', 'sentence: middle');
check(valuationPercentileSentence(20, { pct: 39, n: 10 }).startsWith('Cheaper'), 'sentence: 39 is cheap');
check(valuationPercentileSentence(20, { pct: 61, n: 10 }).startsWith('Pricier'), 'sentence: 61 is pricey');
check(valuationPercentileSentence(20, { pct: 40, n: 10 }).startsWith('Around'), 'sentence: 40 is middle');

// --- median ------------------------------------------------------------
checkEq(median([3, 1, 2]), 2, 'median odd count');
checkEq(median([4, 1, 2, 3]), 2.5, 'median even count averages the middle two');
checkEq(median([null, 5, null, 1]), 3, 'median ignores nulls');
checkEq(median([]), null, 'median of nothing is null');
checkEq(median([null, null]), null, 'median of only nulls is null');

// --- peerValuationRows --------------------------------------------------
const data = {
  name: 'Acme Inc.', symbol: 'ACME',
  metrics: { pe: 20, ev_ebitda: 12, pfcf: 25, ps: 4 },
  peers: [
    { name: 'Peer One', pe: 15, ev_ebitda: 10, pfcf: 20, ps: 3 },
    { name: 'Peer Two', pe: 25, ev_ebitda: null, pfcf: 30, ps: null },
    { name: 'Peer Three', pe: null, ev_ebitda: 14, pfcf: null, ps: 5 },
  ],
};
const pr = peerValuationRows(data);
checkEq(pr.length, 5, 'peer rows: company + 3 peers + median');
checkEq(pr[0][0], 'Acme Inc.', 'company row first');
checkEq(pr[0][1], '20.0', 'company P/E');
checkEq(pr[1][2], '10.0', 'peer EV/EBITDA shown');
checkEq(pr[2][2], '—', 'peer missing EV/EBITDA shows a dash');
checkEq(pr[2][4], '—', 'peer missing P/S shows a dash');
checkEq(pr[3][1], '—', 'peer missing P/E shows a dash');
checkEq(pr[4][0], 'Peer median (n=3)', 'median row last, labelled with peer count');
checkEq(pr[4][1], '20.0', 'median P/E over the two reporting peers');
checkEq(pr[4][2], '12.0', 'median EV/EBITDA over the two reporting peers');
checkEq(pr[4][3], '25.0', 'median P/FCF over the two reporting peers');
checkEq(pr[4][4], '4.0', 'median P/S over the two reporting peers');
const noPeers = peerValuationRows({ name: 'Solo', symbol: 'SOLO', metrics: { pe: 10, ev_ebitda: 8, pfcf: 12, ps: 2 }, peers: [] });
checkEq(noPeers.length, 2, 'no peers: company + median only');
checkEq(noPeers[1][0], 'Peer median (n=0)', 'median row with n=0');
checkEq(noPeers[1][1], '—', 'median of no peers is a dash');
const noCurrent = peerValuationRows({ name: 'Loss Co', symbol: 'LOSS', metrics: { pe: null, ev_ebitda: null, pfcf: null, ps: 3 }, peers: [] });
checkEq(noCurrent[0][1], '—', 'company missing P/E shows a dash, not a guess');

// --- Wiring pins ---------------------------------------------------------
function checkContains(haystack, needle, label) { checks++; assert.ok(haystack.includes(needle), label); }
checkContains(html, 'id="valmultiples"', 'index.html has the valuation multiples section');
checkContains(html, 'id="valPctTable"', 'index.html has the percentile table');
checkContains(html, 'id="peerValTable"', 'index.html has the peer valuation table');
checkContains(html, 'id="valPctMethod"', 'index.html has the percentile method note');
checkContains(html, 'id="peerValNote"', 'index.html has the peer note');
checkContains(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), 'profile.js?v=38', 'app.js lazy-loads profile.js?v=38 (Phase 12)');
checkContains(html, 'profile.css?v=16', 'index.html loads profile.css?v=16');

checkContains(html, '<a href="#valmultiples" data-profile-group="valuation" data-profile-section="valmultiples">Valuation multiples</a>', 'nav links to the new section');
checkContains(html, 'profile.css?v=16', 'index.html loads profile.css?v=16');
checkContains(src, 'renderValMultiples(data);', 'renderFinancials calls renderValMultiples');
checkContains(src, "'valPctTable', 'peerValTable'", 'new tables are in the 3c clear list');
checkContains(src, "'valPctMethod', 'peerValNote'", 'new notes are in the 3c clear list');
checkContains(css, '#peerValTable tbody tr:first-child td', 'CSS highlights the company row');
checkContains(css, '#peerValTable tbody tr:last-child td', 'CSS highlights the peer median row');
checkContains(src, 'function renderValMultiples(', 'renderValMultiples exists');
checkContains(src, 'function valuationPercentile(', 'valuationPercentile exists');
checkContains(src, 'function peerValuationRows(', 'peerValuationRows exists');

// Batch 5b wiring: the customizable DCF calculator panel, its inputs
// and outputs, and the render call. Assumptions are labelled as such.
checkContains(html, 'Customizable DCF calculator', 'index.html has the DCF calculator panel');
checkContains(html, 'Assumptions, not reported data', 'calculator inputs are labelled assumptions');
for (const id of ['dcfGrowth', 'dcfMargin', 'dcfTax', 'dcfCapex', 'dcfDep', 'dcfWc', 'dcfWacc', 'dcfTerminal', 'dcfReset', 'dcfOutputs', 'dcfNote', 'dcfSensWacc', 'dcfSensGrowth']) {
  checkContains(html, `id="${id}"`, `index.html has #${id}`);
}
checkContains(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), 'dcf.js?v=3', 'app.js lazy-loads dcf.js?v=3 (Phase 12)');
checkContains(src, 'renderDcfCalculator(data, true);', 'renderFinancials calls renderDcfCalculator');
checkContains(src, 'function renderDcfCalculator(', 'renderDcfCalculator exists');
checkContains(css, '.dcf-base-cell', 'CSS highlights the sensitivity base cell');
checkContains(css, '.dcf-edited input', 'CSS marks edited assumption inputs');

console.log(`test_profile_valuation: ${checks} checks passed`);
