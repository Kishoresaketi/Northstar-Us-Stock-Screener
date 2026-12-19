// Tests for Phase 8 research answers (deterministic, computed from
// stored reported financials; no AI model involved).
// Run: node tests/test_research.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'research.js'), 'utf8');
const api = (() => eval(src + `
;({ RESEARCH_QUESTIONS, researchAnswers, researchGrowth, researchCash,
    researchSbc, researchDilution, researchDebt, researchPeers,
    researchValuation, researchRisks, researchPercentile })`))();
const { RESEARCH_QUESTIONS, researchAnswers, researchGrowth, researchCash,
  researchSbc, researchDilution, researchDebt, researchPeers,
  researchValuation, researchRisks, researchPercentile } = api;

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkHas(text, needle, label) {
  checks++;
  assert.ok(String(text).includes(needle), `${label} (missing "${needle}" in: ${text})`);
}
function checkLacks(text, needle, label) {
  checks++;
  assert.ok(!String(text).toLowerCase().includes(needle.toLowerCase()),
    `${label} (unexpected "${needle}" in: ${text})`);
}
const allText = a => [a.headline, ...a.lines, a.source].join('\n');

// --- Question catalogue ---
check(RESEARCH_QUESTIONS.length, 8, 'eight research questions');
check(RESEARCH_QUESTIONS.map(q => q[0]).join(','),
  'growth,cash,sbc,dilution,debt,peers,valuation,risks', 'question ids in order');

// --- Fixtures ---
function yr(fy, over = {}) {
  return Object.assign({
    fy, revenue: 1000, cogs: 400, operating_income: 200, net_income: 150,
    eps: 1.5, assets: 5000, equity: 2000, debt: 1000, cash: 500,
    shares: 100, interest: 20, depreciation: 50, cfo: 300, capex: 100,
    fcf: 200, sbc: 30, dividends: 0,
  }, over);
}
const healthy = {
  symbol: 'TEST', name: 'TEST CO',
  metrics: { pe: 20, ps: 5, pfcf: 25, ev_ebitda: 15, growth: 0.1, roe: 0.2,
    roce: 0.18, debt_equity: 0.5, current_ratio: 2, period_label: 'Q4 FY2025' },
  annual: [yr(2021, { revenue: 800, shares: 105 }),
    yr(2022, { revenue: 900, shares: 103 }),
    yr(2023, { revenue: 1000, shares: 101 }),
    yr(2024, { revenue: 1100, shares: 100 }),
    yr(2025, { revenue: 1155, shares: 98 })],
  quarterly: [
    { label: 'Q4 FY2024', end: '2024-12-31', revenue: 280 },
    { label: 'Q4 FY2025', end: '2025-12-31', revenue: 300 }],
  peers: [
    { symbol: 'AAA', pe: 10, ps: 2, pfcf: 12, ev_ebitda: 8, growth: 0.05, roe: 0.1, roce: 0.09, debt_equity: 1 },
    { symbol: 'BBB', pe: 30, ps: 8, pfcf: 40, ev_ebitda: 22, growth: 0.2, roe: 0.3, roce: 0.27, debt_equity: 0.2 }],
};

// Growth: 2025 growth 5% vs prior avg (12.5+11.1+10)/3 = 11.2% -> slowed.
let a = researchGrowth(healthy);
check(a.available, true, 'growth answerable');
checkHas(a.headline, 'Yes, on the stored figures', 'growth slowed verdict');
checkHas(allText(a), 'FY2025: revenue $1,155', 'growth cites revenue figure');
checkHas(allText(a), 'Q4 FY2025 (ended 2025-12-31)', 'growth cites quarter end date');
checkHas(allText(a), 'segment', 'growth states segment data absent');
// Not slowed: accelerating.
a = researchGrowth({ annual: [yr(2022, { revenue: 100 }), yr(2023, { revenue: 110 }),
  yr(2024, { revenue: 121 }), yr(2025, { revenue: 145 })], quarterly: [] });
checkHas(a.headline, 'Not on the stored figures', 'growth not slowed verdict');
// Missing annual.
a = researchGrowth({ annual: [], quarterly: [] });
check(a.available, false, 'growth unavailable without annual');
checkHas(allText(a), 'Nothing is estimated', 'growth missing-data honesty');

// Cash: healthy positive; burning negative.
a = researchCash(healthy);
checkHas(a.headline, 'Yes in FY2025', 'cash yes verdict');
checkHas(allText(a), 'cash conversion', 'cash conversion cited');
checkHas(allText(a), 'accruals ratio', 'accruals cited');
a = researchCash({ annual: [yr(2025, { cfo: -50, fcf: -150, net_income: -80 })] });
checkHas(a.headline, 'Not in FY2025', 'cash burn verdict');
a = researchCash({ annual: [] });
check(a.available, false, 'cash unavailable without annual');

// SBC: healthy 30/1155 = 2.6% rev, 10% CFO -> not high. High fixture.
a = researchSbc(healthy);
checkHas(a.headline, 'Not high by the rule', 'sbc not high verdict');
checkHas(allText(a), 'Rule used here', 'sbc rule stated');
a = researchSbc({ annual: [yr(2025, { sbc: 200, revenue: 1000, cfo: 300 })] });
checkHas(a.headline, 'High by the rule', 'sbc high verdict (20% of revenue)');
a = researchSbc({ annual: [yr(2025, { sbc: null })] });
check(a.available, false, 'sbc unavailable when not reported');
checkHas(allText(a), 'not reported in the stored annual filings', 'sbc missing honesty');

// Dilution: shrinking, growing, flat.
a = researchDilution(healthy);
checkHas(a.headline, 'Net shrinkage', 'dilution shrinkage verdict');
checkHas(allText(a), 'Buyback spending is not a stored field', 'buyback absence stated');
a = researchDilution({ annual: [yr(2024, { shares: 100 }), yr(2025, { shares: 110 })] });
checkHas(a.headline, 'Net dilution', 'dilution verdict');
checkHas(allText(a), '+10.0%', 'dilution percentage cited');
a = researchDilution({ annual: [yr(2024, { shares: 100 }), yr(2025, { shares: 100.2 })] });
checkHas(a.headline, 'Broadly flat', 'dilution flat verdict');

// Debt: rising net debt; net cash.
a = researchDebt({ annual: [yr(2022, { debt: 500, cash: 400 }),
  yr(2025, { debt: 2000, cash: 300 })] });
checkHas(a.headline, 'Net debt is higher', 'debt rising verdict');
checkHas(allText(a), 'interest cover', 'interest cover cited');
a = researchDebt(healthy);
checkHas(a.headline, 'Net debt is not higher', 'debt not rising verdict');
a = researchDebt({ annual: [yr(2025, { debt: null })] });
check(a.available, false, 'debt unavailable when not reported');

// Peers: medians computed, peers named; no peers honest.
a = researchPeers(healthy);
check(a.available, true, 'peers answerable');
checkHas(allText(a), 'AAA, BBB', 'peers named');
checkHas(allText(a), 'P/E: this company 20.0x, peer median 20.0x', 'peer median P/E');
checkHas(allText(a), 'no ranking verdict', 'peers no verdict language');
a = researchPeers({ metrics: {}, peers: [] });
check(a.available, false, 'peers unavailable without peer set');

// Valuation: percentile math + wording; waiting state; thin history.
check(researchPercentile(20, [10, 15, 20, 25]).pct, 63, 'midrank percentile');
check(researchPercentile(20, [10, 15]), null, 'percentile needs 3 year-ends');
const hist = [2020, 2021, 2022, 2023, 2024].map(fy =>
  ({ fy, pe: 10, ps: 2, pfcf: 12, evEbitda: 8 }));
a = researchValuation(healthy, hist);
check(a.available, true, 'valuation answerable with history');
checkHas(a.headline, 'yes against its own history', 'valuation pricey verdict');
checkHas(allText(a), 'FY2020–FY2024', 'valuation periods stated');
checkHas(allText(a), 'not about value', 'valuation disclaimer');
a = researchValuation(healthy, null);
check(a.available, false, 'valuation waiting state');
checkHas(a.headline, 'Waiting on price history', 'valuation waiting headline');
a = researchValuation({ metrics: { pe: null, ps: null, pfcf: null, ev_ebitda: null } }, hist);
check(a.available, false, 'valuation unrankable without current multiples');

// Risks: flags fire on stressed fixture, none on healthy.
const stressed = { metrics: { current_ratio: 0.8, period_label: 'Q4 FY2025' },
  annual: [yr(2022, { revenue: 1000, operating_income: 250 }),
    yr(2023, { revenue: 980, operating_income: 200 }),
    yr(2024, { revenue: 950, operating_income: 140 }),
    yr(2025, { revenue: 900, operating_income: 90, debt: 4000, cash: 100,
      equity: 1000, interest: 80, fcf: -60, cfo: 40, capex: 100 })] };
a = researchRisks(stressed);
checkHas(allText(a), 'Leverage: net debt', 'risk leverage flag');
checkHas(allText(a), 'Liquidity: current ratio', 'risk liquidity flag');
checkHas(allText(a), 'Interest cover', 'risk cover flag');
checkHas(allText(a), 'Margin compression', 'risk margin flag');
checkHas(allText(a), 'Cash burn', 'risk cash burn flag');
checkHas(allText(a), 'Revenue decline', 'risk revenue flag');
checkHas(allText(a), 'not assessed here', 'risk non-financial honesty');
a = researchRisks(healthy);
checkHas(a.headline, 'No computed financial flag fires', 'healthy risks none');
checkHas(allText(a), 'thresholds', 'risk thresholds stated');

// Whole panel: 8 answers, no recommendation language anywhere.
const answers = researchAnswers(healthy, hist);
check(answers.length, 8, 'panel returns eight answers');
check(answers.every(x => x.headline && x.lines.length && x.source), true,
  'every answer has headline, lines, source');
const banned = ['buy', 'sell', 'recommend', 'undervalued', 'overvalued',
  'price target', 'should invest', 'attractive'];
function checkNoWord(text, word, label) {
  checks++;
  const re = new RegExp(`\\b${word.replace(/ /g, '\\s+')}\\b`, 'i');
  assert.ok(!re.test(text), `${label} (unexpected "${word}" in: ${text})`);
}
answers.forEach(x => banned.forEach(word =>
  checkNoWord(allText(x), word, `no "${word}" in ${x.id} answer`)));
const stressedAnswers = researchAnswers(stressed, hist);
stressedAnswers.forEach(x => banned.forEach(word =>
  checkNoWord(allText(x), word, `no "${word}" in stressed ${x.id} answer`)));
// Empty company: every answer honest, none crashes.
const empty = researchAnswers({ symbol: 'ARM', metrics: {}, annual: [], quarterly: [], peers: [] }, null);
check(empty.length, 8, 'empty company still returns eight answers');
check(empty.every(x => x.available === false), true, 'empty company all unavailable');

// Wiring pins.
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const profile = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'profile.css'), 'utf8');
checkHas(html, 'id="research"', 'research section in index');
checkHas(html, 'Research answers, computed from reported data', 'honest section title');
checkHas(html, 'No AI model', 'honest no-AI labelling');
checkHas(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), 'research.js?v=1', 'research.js lazy-loaded by app.js (Phase 12)');
checkHas(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), 'profile.js?v=38', 'profile.js cache bust');
checkHas(html, 'profile.css?v=16', 'profile.css cache bust');

checkHas(html, 'profile.css?v=16', 'profile.css cache bust');
checkHas(profile, 'renderResearch(data)', 'renderResearch wired');
checkHas(profile, 'clearResearchPanel', 'research clears on navigation');
checkHas(css, '.research-item', 'research styles present');
checkLacks(html, 'chatbot', 'no chatbot pretence');

console.log(`test_research.js: ${checks} checks passed`);
