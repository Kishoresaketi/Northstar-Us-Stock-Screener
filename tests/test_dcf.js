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

for (const name of ['dcfEnterpriseValueBreakdown', 'dcfEnterpriseValue', 'dcfTerminalWarning', 'dcfFcfSensitivity', 'dcfPerShare', 'impliedGrowthRate', 'medianValue', 'dcfScenarios', 'dcfModel', 'dcfCalculatorScenarios', 'dcfSensitivity', 'dcfCalculatorDefaults']) {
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

// --- Median: odd, even, and empty inputs ---
check(medianValue([10, 20, 30]), 20, 'median of three values');
check(medianValue([10, 20, 30, 40]), 25, 'median of four values averages the middle two');
check(medianValue([null, 0, -5]), null, 'no positive values means no median');
check(medianValue([]), null, 'empty list means no median');

// --- Scenarios: flat FCF at a 10% discount is a perpetuity worth 1000 ---
// With 100 shares and 200 net debt, the base per-share value is 8 and the
// margin of safety is zero at a price of 8. Bear is worth less, bull more.
const flat = dcfScenarios({ fcf: 100, shares: 100, netDebt: 200, price: 8, growth: 0, epsTtm: 1.5, peerPes: [10, 20, 30] });
check(flat.missing.length, 0, 'complete inputs have nothing missing');
// Base: flat 100 a year for 5 years at 10%, then 2.5% terminal growth:
// explicit PV 379.08 + terminal PV 848.59 = 1227.67 enterprise value.
checkClose(flat.base.value, 10.28, 'base per-share value from the flat-FCF case');
checkClose(flat.base.marginOfSafety, 0.285, 'margin of safety against the current price', 0.01);
check(flat.bear.value < flat.base.value, true, 'bear case is worth less than base');
check(flat.bull.value > flat.base.value, true, 'bull case is worth more than base');
// Round-trip: price the company at its base value and the reverse DCF
// recovers the base growth rate.
const atBase = dcfScenarios({ fcf: 100, shares: 100, netDebt: 200, price: flat.base.value, growth: 0, epsTtm: 1.5, peerPes: [] });
checkClose(atBase.impliedGrowth, 0, 'reverse DCF recovers zero implied growth at the base price', 0.001);
checkClose(flat.peerMedianPe, 20, 'peer median P/E from three peers');
checkClose(flat.peerImpliedPrice, 30, 'peer implied price is median P/E times EPS');

// --- Scenarios: missing inputs are named, values stay null ---
const noFcf = dcfScenarios({ fcf: null, shares: 100, netDebt: 0, price: 8, growth: 0 });
check(noFcf.missing.includes('free cash flow'), true, 'missing FCF is named');
check(noFcf.base, null, 'no base value without FCF');
check(noFcf.impliedGrowth, null, 'no implied growth without FCF');
const negFcf = dcfScenarios({ fcf: -10, shares: 100, netDebt: 0, price: 8, growth: 0 });
check(negFcf.missing.includes('free cash flow'), true, 'negative FCF counts as missing');
const noPeers = dcfScenarios({ fcf: 100, shares: 100, netDebt: 0, price: 8, growth: 0, epsTtm: 1.5, peerPes: [] });
check(noPeers.peerMedianPe, null, 'no peer P/Es means no peer median');
check(noPeers.peerImpliedPrice, null, 'no peer median means no peer implied price');

// --- Scenarios: base growth follows revenue growth, clamped to 0-15% ---
const fast = dcfScenarios({ fcf: 100, shares: 100, netDebt: 0, price: 8, growth: 0.40, epsTtm: 1.5, peerPes: [] });
checkClose(fast.base.growthRate, 0.15, 'base growth is clamped to 15%');
const shrinking = dcfScenarios({ fcf: 100, shares: 100, netDebt: 0, price: 8, growth: -0.10, epsTtm: 1.5, peerPes: [] });
checkClose(shrinking.base.growthRate, 0, 'negative revenue growth floors the base growth at zero');
// An edited base growth overrides the revenue growth.
const edited = dcfScenarios({ fcf: 100, shares: 100, netDebt: 0, price: 8, growth: 0, baseGrowth: 0.07, epsTtm: 1.5, peerPes: [] });
checkClose(edited.base.growthRate, 0.07, 'an edited base growth overrides the default');

// --- Customizable calculator (Phase 5 batch 5b): known-input model ---
// Revenue 1000, no growth, 20% operating margin, 25% tax, capex and
// depreciation both 5% of revenue, working capital 10% of revenue.
// Free cash flow is a flat 1000 x 20% x 75% = 150 a year (capex and
// depreciation cancel, no revenue increase means no working-capital
// build), so at a 10% WACC and no terminal growth the enterprise
// value is the perpetuity 150 / 0.10 = 1500.
const calc = { revenue: 1000, revenueGrowth: 0, operatingMargin: 0.20, taxRate: 0.25,
  capexPct: 0.05, depreciationPct: 0.05, workingCapitalPct: 0.10,
  wacc: 0.10, terminalGrowth: 0, shares: 100, netDebt: 500 };
const calcBase = dcfModel(calc);
checkClose(calcBase.enterpriseValue, 1500, 'calculator: flat free cash flow is a perpetuity');
checkClose(calcBase.equityValue, 1000, 'calculator: equity value nets out debt');
checkClose(calcBase.perShare, 10, 'calculator: value per share');
checkClose(calcBase.terminalValue, 1500, 'calculator: terminal value at zero terminal growth');
checkClose(calcBase.projectedFcf[0], 150, 'calculator: first projected free cash flow');
// With 10% revenue growth, year-one revenue is 1100 and the
// working-capital build is 10% of the 100 increase:
// FCF = 1100 x 20% x 75% - 10 = 155.
checkClose(dcfModel({ ...calc, revenueGrowth: 0.10 }).projectedFcf[0], 155,
  'calculator: working-capital build comes out of free cash flow');
// Higher capex lowers the value; a negative working-capital share
// (suppliers fund the business) raises it.
check(dcfModel({ ...calc, capexPct: 0.10 }).enterpriseValue < 1500, true, 'calculator: more capex, less value');
check(dcfModel({ ...calc, revenueGrowth: 0.10, workingCapitalPct: -0.10 }).enterpriseValue
  > dcfModel({ ...calc, revenueGrowth: 0.10 }).enterpriseValue, true, 'calculator: negative working capital adds value');

// --- Calculator guards: undefined assumptions return null ---
check(dcfModel({ ...calc, wacc: 0.025, terminalGrowth: 0.025 }), null, 'calculator: WACC equal to terminal growth is undefined');
check(dcfModel({ ...calc, wacc: 0.02, terminalGrowth: 0.025 }), null, 'calculator: WACC below terminal growth is undefined');
check(dcfModel({ ...calc, revenue: null }), null, 'calculator: no reported revenue, no model');
check(dcfModel({ ...calc, taxRate: 1 }), null, 'calculator: a 100% tax rate is undefined');
check(dcfModel({ ...calc, capexPct: -0.05 }), null, 'calculator: negative capex is undefined');
check(dcfModel({ ...calc, revenueGrowth: null }), null, 'calculator: a missing assumption is undefined');
// Missing share count or net debt: enterprise value still computes,
// the per-share value stays null instead of assuming zero debt.
const noSharesCalc = dcfModel({ ...calc, shares: null });
checkClose(noSharesCalc.enterpriseValue, 1500, 'calculator: enterprise value without a share count');
check(noSharesCalc.perShare, null, 'calculator: no share count, no per-share value');
check(dcfModel({ ...calc, netDebt: null }).equityValue, null, 'calculator: no net debt, no equity value');

// --- Calculator bear/base/bull ordering and the shifted guard ---
const calcCases = dcfCalculatorScenarios({ ...calc, revenueGrowth: 0.10, terminalGrowth: 0.025 });
check(calcCases.bear.perShare < calcCases.base.perShare, true, 'calculator: bear below base');
check(calcCases.bull.perShare > calcCases.base.perShare, true, 'calculator: bull above base');
// A base WACC only just above terminal growth makes the bull shift
// (WACC -2 points) undefined; it returns null, never a clamped value.
check(dcfCalculatorScenarios({ ...calc, wacc: 0.04, terminalGrowth: 0.025 }).bull, null,
  'calculator: bull shift through the WACC guard is undefined');

// --- Sensitivity grid: centre is the base, axes move the right way ---
const sensParams = { ...calc, revenueGrowth: 0.10, terminalGrowth: 0.025 };
const waccGrid = dcfSensitivity(sensParams, 'wacc', [0.08, 0.10, 0.12],
  'terminalGrowth', [0.015, 0.025, 0.035]);
checkClose(waccGrid[1][1], dcfModel(sensParams).perShare, 'sensitivity: centre cell is the base value', 0.0001);
check(waccGrid[0][1] > waccGrid[1][1] && waccGrid[1][1] > waccGrid[2][1], true,
  'sensitivity: value falls as WACC rises');
check(waccGrid[1][0] < waccGrid[1][1] && waccGrid[1][1] < waccGrid[1][2], true,
  'sensitivity: value rises as terminal growth rises');
const growthGrid = dcfSensitivity(sensParams, 'revenueGrowth', [0.05, 0.10, 0.15],
  'operatingMargin', [0.15, 0.20, 0.25]);
check(growthGrid[0][1] < growthGrid[1][1] && growthGrid[1][1] < growthGrid[2][1], true,
  'sensitivity: value rises as revenue growth rises');
check(growthGrid[1][0] < growthGrid[1][1] && growthGrid[1][1] < growthGrid[1][2], true,
  'sensitivity: value rises as operating margin rises');
// A combination at or below the guard is a null cell, not a number.
check(dcfSensitivity(sensParams, 'wacc', [0.02], 'terminalGrowth', [0.025])[0][0], null,
  'sensitivity: WACC at or below terminal growth is a blank cell');

// --- Calculator defaults from reported figures ---
const reported = {
  revenueTtm: 1100, growth: 0.40, opMargin: 0.22, shares: 100, netDebt: 180,
  annual: [
    { fy: 2024, revenue: 800, operating_income: 160, tax: 30, pbt: 150, capex: 40, depreciation: 24, shares: 90, debt: 300, cash: 100 },
    { fy: 2025, revenue: 1000, operating_income: 220, tax: 44, pbt: 200, capex: 60, depreciation: 30, shares: 95, debt: 320, cash: 120 },
  ],
  quarterly: [{ label: 'Q4 FY2025', receivables: 150, inventory: 50, payables: 80, debt: 310, cash: 130 }],
};
const defaults = dcfCalculatorDefaults(reported);
checkClose(defaults.values.revenueGrowth, 0.15, 'defaults: reported growth capped at 15%');
check(defaults.sources.revenueGrowth.kind, 'reported', 'defaults: growth labelled reported');
checkClose(defaults.values.operatingMargin, 0.22, 'defaults: TTM operating margin');
checkClose(defaults.values.taxRate, 0.22, 'defaults: FY2025 effective tax rate 44/200');
checkClose(defaults.values.capexPct, 0.06, 'defaults: capex 60/1000 of revenue');
checkClose(defaults.values.depreciationPct, 0.03, 'defaults: depreciation 30/1000 of revenue');
checkClose(defaults.values.workingCapitalPct, 120 / 1100, 'defaults: working capital (150+50-80)/1100', 0.0001);
checkClose(defaults.values.wacc, 0.10, 'defaults: WACC is a plain 10% assumption');
check(defaults.sources.wacc.kind, 'assumption', 'defaults: WACC labelled assumption');
check(defaults.missing.length, 0, 'defaults: nothing missing with full reporting');
// Fallbacks: annual revenue/shares and quarterly net debt stand in
// when the TTM metrics are absent, each labelled with its period.
const fallback = dcfCalculatorDefaults({ ...reported, revenueTtm: null, shares: null, netDebt: null, growth: null });
checkClose(fallback.base.revenue, 1000, 'defaults: FY2025 revenue when TTM revenue is absent');
checkClose(fallback.base.shares, 95, 'defaults: FY2025 shares when share count is absent');
checkClose(fallback.base.netDebt, 180, 'defaults: quarterly debt minus cash when net debt is absent');
checkClose(fallback.values.revenueGrowth, 0.15, 'defaults: annual growth 1000/800 capped at 15%');
// Nothing reported: defaults stay null and are named unavailable;
// only the two pure assumptions (WACC, terminal growth) have values.
const empty = dcfCalculatorDefaults({});
check(empty.values.revenueGrowth, null, 'defaults: no growth figure, no default');
check(empty.values.taxRate, null, 'defaults: no tax figure, no default');
check(empty.values.workingCapitalPct, null, 'defaults: no working-capital figure, no default');
check(empty.sources.workingCapitalPct.kind, 'unavailable', 'defaults: missing working capital labelled unavailable');
check(empty.missing.includes('revenue'), true, 'defaults: missing revenue is named');
check(empty.missing.includes('net debt'), true, 'defaults: missing net debt is named');
checkClose(empty.values.wacc, 0.10, 'defaults: WACC assumption survives missing data');
// An effective tax rate outside 0-60% is shown in the label but
// never used as a default.
const oddTax = dcfCalculatorDefaults({ ...reported,
  annual: [{ fy: 2025, revenue: 1000, operating_income: 220, tax: 90, pbt: 100, capex: 60, depreciation: 30 }] });
check(oddTax.values.taxRate, null, 'defaults: a 90% effective tax rate is not a default');
check(oddTax.sources.taxRate.detail.includes('90.0%'), true, 'defaults: the reported odd tax rate is still shown');
// Inventory not reported: working capital is receivables minus
// payables, and the label says inventory was excluded.
const noInventory = dcfCalculatorDefaults({ ...reported,
  quarterly: [{ label: 'Q4 FY2025', receivables: 150, inventory: null, payables: 80 }] });
checkClose(noInventory.values.workingCapitalPct, 70 / 1100, 'defaults: working capital without inventory', 0.0001);
check(noInventory.sources.workingCapitalPct.detail.includes('excluded'), true,
  'defaults: excluded inventory is stated in the label');


// --- Audit C: independent closed-form verification (not the loop) ---
// Explicit PV is a geometric series: FCF*q*(1-q^n)/(1-q), q=(1+g)/(1+r).
{
  const fcf=100,g=0.05,r=0.10,tg=0.025,n=5,q=(1+g)/(1+r);
  const explicitClosed = fcf*q*(1-Math.pow(q,n))/(1-q);
  const terminalClosed = fcf*Math.pow(1+g,n)*(1+tg)/(r-tg)/Math.pow(1+r,n);
  const bd = dcfEnterpriseValueBreakdown({fcf,years:n,growthRate:g,discountRate:r,terminalGrowth:tg});
  checkClose(bd.explicitPv, explicitClosed, 'audit: explicit PV matches geometric-series closed form', 1e-9);
  checkClose(bd.terminalPv, terminalClosed, 'audit: terminal PV matches Gordon-growth closed form', 1e-9);
  checkClose(bd.explicitPv+bd.terminalPv, bd.enterpriseValue, 'audit: explicit + terminal PV = EV', 1e-9);
  checkClose(bd.terminalShare, terminalClosed/(explicitClosed+terminalClosed), 'audit: terminal share = PV(terminal)/EV', 1e-12);
  check(bd.terminalShare > 0.5 && bd.terminalShare < 0.75, true, 'audit: flat-ish base terminal share in watch band');
}
// Negative terminal growth is valid; growth <= -100% and discount <= 0 are not.
check(dcfEnterpriseValue({fcf:100,years:5,growthRate:0,discountRate:0.10,terminalGrowth:-0.02}) < 1000, true, 'audit: negative terminal growth computes below flat perpetuity');
check(dcfEnterpriseValue({fcf:100,years:5,growthRate:-1,discountRate:0.10,terminalGrowth:0}), null, 'audit: -100% growth undefined');
check(dcfEnterpriseValue({fcf:100,years:5,growthRate:0,discountRate:0,terminalGrowth:-0.02}), null, 'audit: zero discount undefined');
// Warning bands at boundaries.
check(dcfTerminalWarning(0.49).level,'none','audit: <50% no warning');
check(dcfTerminalWarning(0.5).level,'watch','audit: 50% watch');
check(dcfTerminalWarning(0.75).level,'high','audit: 75% high warning');
check(dcfTerminalWarning(0.9).level,'dominant','audit: 90% dominant warning');
check(dcfTerminalWarning(1.2).level,'dominant','audit: >100% dominant warning');
check(dcfTerminalWarning(-0.1).level,'negative','audit: negative terminal warning');
check(dcfTerminalWarning(null).level,'undefined','audit: null share undefined');
// Edited base discount <= terminal: named invalid, base null, bear/bull still compute (no crash path).
{
  const bad = dcfScenarios({fcf:100,shares:100,netDebt:0,price:8,growth:0.05,baseGrowth:0.05,baseDiscount:0.02,baseTerminal:0.025});
  check(bad.base,null,'audit: undefined edited base is null');
  check(bad.invalid.some(m=>m.includes('above terminal growth')),true,'audit: undefined edited base is named');
  check(bad.bear!=null && bad.bull!=null,true,'audit: fixed bear/bull survive an undefined edited base');
  check(bad.impliedGrowth,null,'audit: no implied growth under undefined base discount');
}
// Scenario terminal shares + upside alias; ordering only guaranteed for default-style bases.
checkClose(flat.base.upsideVsPrice, flat.base.marginOfSafety, 'audit: upsideVsPrice is the (value-price)/price figure', 1e-12);
check(flat.base.terminalShare>0 && flat.base.terminalShare<1,true,'audit: scenario carries terminal share');
checkClose(flat.base.explicitPv+flat.base.terminalPv, flat.base.enterpriseValue,'audit: scenario PV parts sum to EV',1e-9);
// FCF sensitivity WACC(discount) x terminal: centre=base, monotonic, guard blank, hand cell.
{
  const params={fcf:100,shares:100,netDebt:200,years:5,growthRate:0.05};
  const grid=dcfFcfSensitivity(params,[0.08,0.10,0.12],[0.015,0.025,0.035]);
  checkClose(grid[1][1], dcfPerShare({...params,discountRate:0.10,terminalGrowth:0.025}),'audit: FCF sensitivity centre is base',1e-12);
  check(grid[0][1]>grid[1][1] && grid[1][1]>grid[2][1],true,'audit: FCF sensitivity falls as discount rises');
  check(grid[1][0]<grid[1][1] && grid[1][1]<grid[1][2],true,'audit: FCF sensitivity rises as terminal growth rises');
  check(dcfFcfSensitivity(params,[0.02],[0.025])[0][0],null,'audit: FCF sensitivity guard cell blank');
  // Hand: g=0,r=10%,tg=0 => EV=1000, per share (1000-200)/100=8.
  checkClose(dcfFcfSensitivity({fcf:100,shares:100,netDebt:200,years:5,growthRate:0},[0.10],[0])[0][0],8,'audit: FCF sensitivity hand-checked perpetuity cell',1e-9);
}
// Calculator breakdown sums; >100% terminal share when explicit PV negative.
{
  const m=dcfModel({...calc,revenueGrowth:0.10,terminalGrowth:0.025});
  checkClose(m.explicitPv+m.terminalPv,m.enterpriseValue,'audit: calculator PV parts sum to EV',1e-9);
  checkClose(m.terminalShare,m.terminalPv/m.enterpriseValue,'audit: calculator terminal share',1e-12);
  // Margin deeply negative early via huge capex, terminal still negative -> share sign handled, no fake %.
  const neg=dcfModel({...calc,operatingMargin:-0.5,terminalGrowth:0.025});
  check(neg.enterpriseValue<0 && neg.terminalShare===null,true,'audit: non-positive EV has null terminal share, not a percentage');
  check(neg.terminalWarning.level,'undefined','audit: non-positive EV warning is undefined');
}

console.log(`ALL CHECKS PASSED (${checks} checks)`);
