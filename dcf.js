// Pure DCF valuation math (Phase 7). No DOM, no network, no estimates
// hidden inside: every assumption (growth, discount, terminal growth)
// is an explicit parameter the caller supplies and shows.
//
// Conventions: FCF is trailing-twelve-month free cash flow in currency
// units; rates are decimals (0.05 = 5%). A DCF is meaningless for
// non-positive FCF, so those cases return null rather than a number.
// Audit (workstream C): the breakdown is the single source for the
// enterprise value, so the explicit-period PV, terminal PV and
// terminal share shown in the UI always sum to the headline value:
//   EV = sum_t FCF*(1+g)^t/(1+r)^t  +  [FCF*(1+g)^n*(1+tg)/(r-tg)]/(1+r)^n
//   terminalShare = PV(terminal value) / EV   (null when EV <= 0: a
//   share of a non-positive total is not a meaningful percentage).
// No mid-year discounting: year-t cash flow is discounted t full years.
function dcfEnterpriseValueBreakdown(params) {
  const fcf = params.fcf;
  const years = params.years == null ? 5 : params.years;
  const growthRate = params.growthRate;
  const discountRate = params.discountRate;
  const terminalGrowth = params.terminalGrowth;
  if (fcf == null || !Number.isFinite(fcf) || fcf <= 0) return null;
  if (discountRate == null || !Number.isFinite(discountRate) || discountRate <= 0) return null;
  // Negative terminal growth is mathematically valid (a shrinking
  // perpetuity) and the calculator already allows it; only tg <= -100%
  // or tg >= discount rate is undefined.
  if (terminalGrowth == null || !Number.isFinite(terminalGrowth) || terminalGrowth <= -1) return null;
  if (discountRate <= terminalGrowth) return null;
  if (growthRate == null || !Number.isFinite(growthRate) || growthRate <= -1) return null;
  if (!Number.isInteger(years) || years < 1 || years > 20) return null;
  let explicitPv = 0;
  let projected = fcf;
  for (let year = 1; year <= years; year++) {
    projected *= (1 + growthRate);
    explicitPv += projected / Math.pow(1 + discountRate, year);
  }
  const terminalFcf = projected * (1 + terminalGrowth);
  const terminalValue = terminalFcf / (discountRate - terminalGrowth);
  const terminalPv = terminalValue / Math.pow(1 + discountRate, years);
  const enterpriseValue = explicitPv + terminalPv;
  return {
    enterpriseValue, explicitPv, terminalValue, terminalPv,
    terminalShare: enterpriseValue > 0 ? terminalPv / enterpriseValue : null,
  };
}

function dcfEnterpriseValue(params) {
  const breakdown = dcfEnterpriseValueBreakdown(params);
  return breakdown == null ? null : breakdown.enterpriseValue;
}

// Terminal-share warning bands (audit workstream C). The share itself
// is reported at every level; only the wording escalates. >=75% is
// the warning threshold: three quarters of the value then rests on
// assumptions about years after the explicit projection. >100% can
// only happen when the explicit-period PV is negative.
function dcfTerminalWarning(share) {
  if (share == null || !Number.isFinite(share)) {
    return { level: 'undefined', message: 'Terminal share is not meaningful here because the enterprise value is not positive.' };
  }
  if (share < 0) {
    return { level: 'negative', message: 'Warning: the terminal value is negative under these assumptions, so the explicit projection is carrying the whole value.' };
  }
  if (share > 1) {
    return { level: 'dominant', message: 'Warning: the terminal value is more than 100% of enterprise value, which means the explicit-period cash flows have negative present value. The result is almost entirely a terminal assumption.' };
  }
  if (share >= 0.9) {
    return { level: 'dominant', message: 'Warning: at least 90% of this value comes from the terminal value, not the five projected years. Treat small changes in WACC or terminal growth as decisive.' };
  }
  if (share >= 0.75) {
    return { level: 'high', message: 'Warning: at least 75% of this value comes from the terminal value. The result leans heavily on the terminal assumptions.' };
  }
  if (share >= 0.5) {
    return { level: 'watch', message: 'More than half of this value comes from the terminal value rather than the five projected years.' };
  }
  return { level: 'none', message: 'Less than half of this value comes from the terminal value.' };
}

// FCF-DCF sensitivity: value per share as discount rate (rows, the
// FCF model's WACC analogue) and terminal growth (columns) vary
// around the base case. Null cell = undefined combination (discount
// at or below terminal growth, or missing shares/net debt), never a
// clamped number.
function dcfFcfSensitivity(params, discountValues, terminalValues) {
  return discountValues.map(discountRate => terminalValues.map(terminalGrowth =>
    dcfPerShare(Object.assign({}, params, { discountRate, terminalGrowth }))));
}

function dcfPerShare(params) {
  const ev = dcfEnterpriseValue(params);
  if (ev == null) return null;
  const shares = params.shares;
  if (shares == null || !Number.isFinite(shares) || shares <= 0) return null;
  // Missing net debt is unknown, never zero debt (Phase 11).
  if (params.netDebt == null || !Number.isFinite(params.netDebt)) return null;
  return (ev - params.netDebt) / shares;
}

function impliedGrowthRate(params) {  // Reverse DCF: the constant FCF growth rate that makes the DCF value
  // equal the current price. Found by bisection over -50% to +50%
  // growth; the value rises with the growth rate, so a solution exists
  // only when the target sits between the values at those bounds. The
  // growth rate may exceed the discount rate during the explicit years
  // (only the terminal growth must stay below the discount rate).
  // Returns the rate as a decimal, or null.
  const fcf = params.fcf;
  const shares = params.shares;
  const price = params.price;
  const years = params.years == null ? 5 : params.years;
  const discountRate = params.discountRate;
  const terminalGrowth = params.terminalGrowth;
  if (fcf == null || !Number.isFinite(fcf) || fcf <= 0) return null;
  if (shares == null || !Number.isFinite(shares) || shares <= 0) return null;
  if (price == null || !Number.isFinite(price) || price <= 0) return null;
  if (discountRate == null || !Number.isFinite(discountRate)) return null;
  if (terminalGrowth == null || !Number.isFinite(terminalGrowth) || terminalGrowth <= -1) return null;
  if (discountRate == null || discountRate <= 0 || discountRate <= terminalGrowth) return null;
  if (params.netDebt == null || !Number.isFinite(params.netDebt)) return null;
  const netDebt = params.netDebt;
  const targetEv = price * shares + netDebt;
  const valueAt = (g) => dcfEnterpriseValue({ fcf, years, growthRate: g, discountRate, terminalGrowth });
  let lo = -0.5;
  let hi = 0.5;
  const vLo = valueAt(lo);
  const vHi = valueAt(hi);
  if (vLo == null || vHi == null) return null;
  if (targetEv < vLo || targetEv > vHi) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const v = valueAt(mid);
    if (v == null) return null;
    if (Math.abs(v - targetEv) / targetEv < 1e-6) return mid;
    if (v < targetEv) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function medianValue(values) {
  const nums = (values || []).filter(v => v != null && Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function dcfScenarios(params) {
  // Bear / base / bull DCF values plus the reverse-DCF implied growth rate
  // and a peer P/E comparison, from one company's reported figures.
  // params: { fcf, shares, netDebt, price, growth, epsTtm, peerPes,
  //           baseGrowth, baseDiscount, baseTerminal }.
  // The base case defaults to the company's revenue growth, clamped to
  // 0-15%, at a 10% discount rate and 2.5% terminal growth; the caller
  // may override the base growth, discount or terminal growth (the
  // profile's editable assumptions). Bear is fixed at 0% growth, 12%
  // discount, 2% terminal growth; bull grows 5 points above the base
  // growth (capped at 20%), at an 8% discount and 3% terminal growth.
  // Returns the values plus a `missing` list naming any input that was
  // absent, so the caller can say plainly what is unavailable instead
  // of showing a number built on a guess.
  const fcf = params.fcf;
  const shares = params.shares;
  const netDebt = (params.netDebt != null && Number.isFinite(params.netDebt)) ? params.netDebt : null;
  const price = params.price;
  const missing = [];
  if (fcf == null || !Number.isFinite(fcf) || fcf <= 0) missing.push('free cash flow');
  if (shares == null || !Number.isFinite(shares) || shares <= 0) missing.push('shares outstanding');
  if (price == null || !Number.isFinite(price) || price <= 0) missing.push('current price');
  if (netDebt == null) missing.push('net debt');
  // Missing growth is unknown, never a fabricated 0% base case; an
  // explicit user-supplied baseGrowth still runs the model.
  const growthKnown = params.baseGrowth != null
    || (params.growth != null && Number.isFinite(params.growth));
  if (!growthKnown) missing.push('revenue growth');
  const baseGrowth = params.baseGrowth != null ? params.baseGrowth
    : (growthKnown ? Math.min(Math.max(params.growth, 0), 0.15) : 0);
  const baseDiscount = params.baseDiscount != null ? params.baseDiscount : 0.10;
  const baseTerminal = params.baseTerminal != null ? params.baseTerminal : 0.025;
  const bullGrowth = Math.min(baseGrowth + 0.05, 0.20);
  // An edited base case can be undefined (discount at or below
  // terminal growth) while the fixed bear/bull cases still compute;
  // name that instead of returning a null the caller might dereference.
  const invalid = [];
  if (!Number.isFinite(baseGrowth) || baseGrowth <= -1) invalid.push('base growth must be above -100%');
  if (!Number.isFinite(baseDiscount) || baseDiscount <= 0) invalid.push('base discount rate must be above 0%');
  else if (Number.isFinite(baseTerminal) && baseDiscount <= baseTerminal) invalid.push('base discount rate must be above terminal growth');
  if (!Number.isFinite(baseTerminal) || baseTerminal <= -1) invalid.push('terminal growth must be above -100%');
  const run = (growthRate, discountRate, terminalGrowth) => {
    const breakdown = dcfEnterpriseValueBreakdown({ fcf, years: 5, growthRate, discountRate, terminalGrowth });
    const value = dcfPerShare({ fcf, shares, netDebt, years: 5, growthRate, discountRate, terminalGrowth });
    if (value == null || breakdown == null) return null;
    // (value - price) / price is upside versus the current price, not
    // a textbook margin of safety ((value - price) / value); the UI
    // labels it "vs current price". marginOfSafety is kept as a
    // deprecated alias so existing callers/tests do not break.
    const upsideVsPrice = price != null && price > 0 ? (value - price) / price : null;
    return {
      value,
      growthRate, discountRate, terminalGrowth,
      upsideVsPrice, marginOfSafety: upsideVsPrice,
      enterpriseValue: breakdown.enterpriseValue,
      explicitPv: breakdown.explicitPv,
      terminalPv: breakdown.terminalPv,
      terminalShare: breakdown.terminalShare,
      terminalWarning: dcfTerminalWarning(breakdown.terminalShare),
    };
  };
  const peerMedianPe = medianValue(params.peerPes);
  const epsTtm = params.epsTtm;
  return {
    missing,
    invalid,
    base: missing.length ? null : run(baseGrowth, baseDiscount, baseTerminal),
    bear: missing.length ? null : run(0, 0.12, 0.02),
    bull: missing.length ? null : run(bullGrowth, 0.08, 0.03),
    impliedGrowth: missing.length ? null : impliedGrowthRate({ fcf, shares, netDebt, price, years: 5, discountRate: baseDiscount, terminalGrowth: baseTerminal }),
    peerMedianPe,
    peerCount: (params.peerPes || []).filter(v => v != null && Number.isFinite(v) && v > 0).length,
    peerImpliedPrice: (peerMedianPe != null && epsTtm != null && epsTtm > 0) ? peerMedianPe * epsTtm : null,
  };
}

// --- Customizable DCF calculator (Phase 5 batch 5b) -------------------
// A revenue-driven free-cash-flow-to-firm model: revenue grows at the
// assumed rate, operating margin and tax give NOPAT, depreciation is
// added back, capital expenditure and the working-capital build are
// subtracted. Every input is an explicit assumption the caller shows;
// nothing here estimates a missing figure. Rates are decimals.
//
// params: { revenue, revenueGrowth, operatingMargin, taxRate,
//           capexPct, depreciationPct, workingCapitalPct, wacc,
//           terminalGrowth, years (default 5), netDebt, shares }.
// capexPct / depreciationPct / workingCapitalPct are fractions of
// revenue (working capital is the operating working-capital level as a
// fraction of revenue, so each year invests that fraction of the
// revenue increase). Returns null when the assumptions cannot produce
// a meaningful value (missing figures, WACC at or below terminal
// growth); equityValue / perShare are null when net debt or the share
// count is not reported, while enterpriseValue still computes.
function dcfModel(params) {
  const revenue = params.revenue;
  const growth = params.revenueGrowth;
  const margin = params.operatingMargin;
  const taxRate = params.taxRate;
  const capexPct = params.capexPct;
  const depreciationPct = params.depreciationPct;
  const workingCapitalPct = params.workingCapitalPct;
  const wacc = params.wacc;
  const terminalGrowth = params.terminalGrowth;
  const years = params.years == null ? 5 : params.years;
  const finite = v => v != null && Number.isFinite(v);
  if (!finite(revenue) || revenue <= 0) return null;
  if (!finite(growth) || growth <= -1) return null;
  if (!finite(margin)) return null;
  if (!finite(taxRate) || taxRate < 0 || taxRate >= 1) return null;
  if (!finite(capexPct) || capexPct < 0) return null;
  if (!finite(depreciationPct) || depreciationPct < 0) return null;
  if (!finite(workingCapitalPct)) return null;
  if (!finite(wacc) || wacc <= 0) return null;
  if (!finite(terminalGrowth) || terminalGrowth <= -1) return null;
  if (wacc <= terminalGrowth) return null;
  if (!Number.isInteger(years) || years < 1 || years > 20) return null;
  const freeCashFlow = (rev, prevRev) =>
    rev * margin * (1 - taxRate)
    + rev * depreciationPct
    - rev * capexPct
    - workingCapitalPct * (rev - prevRev);
  let explicitPv = 0;
  let prevRevenue = revenue;
  const projectedFcf = [];
  for (let year = 1; year <= years; year++) {
    const rev = prevRevenue * (1 + growth);
    const fcf = freeCashFlow(rev, prevRevenue);
    projectedFcf.push(fcf);
    explicitPv += fcf / Math.pow(1 + wacc, year);
    prevRevenue = rev;
  }
  const terminalRevenue = prevRevenue * (1 + terminalGrowth);
  const terminalFcf = freeCashFlow(terminalRevenue, prevRevenue);
  const terminalValue = terminalFcf / (wacc - terminalGrowth);
  const terminalPv = terminalValue / Math.pow(1 + wacc, years);
  const enterpriseValue = explicitPv + terminalPv;
  const netDebt = params.netDebt;
  const shares = params.shares;
  const equityValue = finite(netDebt) ? enterpriseValue - netDebt : null;
  const perShare = (equityValue != null && finite(shares) && shares > 0)
    ? equityValue / shares : null;
  const terminalShare = enterpriseValue > 0 ? terminalPv / enterpriseValue : null;
  return { enterpriseValue, equityValue, perShare, terminalValue, projectedFcf,
    explicitPv, terminalPv, terminalShare,
    terminalWarning: dcfTerminalWarning(terminalShare) };
}

// Bear / base / bull for the calculator: the base is the user's own
// assumptions; bear and bull shift them by fixed, shown amounts
// (growth and margin ∓5 points, WACC ±2 points, terminal growth
// ∓0.5 points). A shifted case that breaks the WACC > terminal-growth
// rule comes back null rather than being quietly clamped.
function dcfCalculatorScenarios(params) {
  const shift = (dGrowth, dMargin, dWacc, dTerminal) => dcfModel(Object.assign({}, params, {
    revenueGrowth: params.revenueGrowth + dGrowth,
    operatingMargin: params.operatingMargin + dMargin,
    wacc: params.wacc + dWacc,
    terminalGrowth: params.terminalGrowth + dTerminal,
  }));
  return {
    bear: shift(-0.05, -0.05, 0.02, -0.005),
    base: dcfModel(params),
    bull: shift(0.05, 0.05, -0.02, 0.005),
  };
}

// Sensitivity grid: value per share as two assumptions vary. Returns a
// row-major grid; a cell is null when that combination is undefined
// (for example WACC at or below terminal growth) or the per-share
// value cannot be computed from the reported figures.
function dcfSensitivity(params, rowKey, rowValues, colKey, colValues) {
  return rowValues.map(rowValue => colValues.map(colValue => {
    const varied = Object.assign({}, params);
    varied[rowKey] = rowValue;
    varied[colKey] = colValue;
    const result = dcfModel(varied);
    return result == null ? null : result.perShare;
  }));
}

// Default assumptions for the calculator, derived from reported
// figures where they exist. A default that cannot be derived is null
// with an "unavailable" source — the caller shows it as not reported
// and waits for the user's own assumption instead of inventing one.
// WACC and terminal growth have no reported source, so they start at
// the same plain assumptions as the FCF DCF above (10% / 2.5%).
//
// reported: { revenueTtm, growth, opMargin, shares, netDebt,
//             annual: [...], quarterly: [...] } using the stored
// financials field names. Returns { values, sources, base, missing }:
// values holds the eight assumption defaults (decimals or null),
// sources a per-input { kind, detail } label ('reported',
// 'assumption' or 'unavailable'), base the reported revenue / shares /
// net debt the model starts from (with labels), and missing the names
// of base figures that are not reported at all.
function dcfCalculatorDefaults(reported) {
  const annual = reported.annual || [];
  const quarterly = reported.quarterly || [];
  const finite = v => v != null && Number.isFinite(v);
  const pct = v => `${(v * 100).toFixed(1)}%`;
  const latestAnnual = annual.length ? annual[annual.length - 1] : {};
  // Most recent annual row (within the last three) carrying a value.
  const recentAnnual = pick => {
    for (let i = annual.length - 1; i >= Math.max(0, annual.length - 3); i--) {
      const value = pick(annual[i]);
      if (value != null) return { value, fy: annual[i].fy };
    }
    return null;
  };

  const missing = [];
  let revenue = null;
  let revenueLabel = null;
  if (finite(reported.revenueTtm) && reported.revenueTtm > 0) {
    revenue = reported.revenueTtm;
    revenueLabel = 'trailing-twelve-month revenue';
  } else if (finite(latestAnnual.revenue) && latestAnnual.revenue > 0) {
    revenue = latestAnnual.revenue;
    revenueLabel = `FY${latestAnnual.fy} revenue`;
  } else {
    missing.push('revenue');
  }

  let shares = null;
  let sharesLabel = null;
  if (finite(reported.shares) && reported.shares > 0) {
    shares = reported.shares;
    sharesLabel = 'shares outstanding';
  } else {
    const found = recentAnnual(row => (finite(row.shares) && row.shares > 0) ? row.shares : null);
    if (found) { shares = found.value; sharesLabel = `FY${found.fy} shares`; }
    else missing.push('shares outstanding');
  }

  let netDebt = null;
  let netDebtLabel = null;
  if (finite(reported.netDebt)) {
    netDebt = reported.netDebt;
    netDebtLabel = 'net debt';
  } else {
    for (let i = quarterly.length - 1; i >= 0 && netDebt == null; i--) {
      if (finite(quarterly[i].debt) && finite(quarterly[i].cash)) {
        netDebt = quarterly[i].debt - quarterly[i].cash;
        netDebtLabel = `net debt (${quarterly[i].label || 'latest quarter'})`;
      }
    }
    if (netDebt == null) {
      const found = recentAnnual(row => (finite(row.debt) && finite(row.cash)) ? row.debt - row.cash : null);
      if (found) { netDebt = found.value; netDebtLabel = `net debt (FY${found.fy})`; }
      else missing.push('net debt');
    }
  }

  const values = {};
  const sources = {};
  const set = (key, value, kind, detail) => {
    values[key] = value;
    sources[key] = { kind, detail };
  };

  // Revenue growth: reported growth, capped to 0-15% like the FCF DCF
  // base case; the cap is stated in the label when it bites.
  let reportedGrowth = finite(reported.growth) ? reported.growth : null;
  let growthSource = 'reported revenue growth';
  if (reportedGrowth == null && annual.length >= 2) {
    const last = annual[annual.length - 1];
    const prior = annual[annual.length - 2];
    if (finite(last.revenue) && finite(prior.revenue) && prior.revenue > 0) {
      reportedGrowth = last.revenue / prior.revenue - 1;
      growthSource = `FY${last.fy} revenue growth`;
    }
  }
  if (reportedGrowth == null) {
    set('revenueGrowth', null, 'unavailable', 'Revenue growth is not reported. Enter your own assumption.');
  } else {
    const capped = Math.min(Math.max(reportedGrowth, 0), 0.15);
    set('revenueGrowth', capped, 'reported',
      capped === reportedGrowth
        ? `Starts at the ${growthSource} of ${pct(reportedGrowth)}.`
        : `Reported growth is ${pct(reportedGrowth)}; the default is capped at ${pct(capped)} so one strong year does not drive the whole model.`);
  }

  // Operating margin: TTM where reported, else the latest fiscal year.
  if (finite(reported.opMargin)) {
    set('operatingMargin', reported.opMargin, 'reported',
      `Starts at the reported trailing-twelve-month operating margin of ${pct(reported.opMargin)}.`);
  } else {
    const found = recentAnnual(row => (finite(row.operating_income) && finite(row.revenue) && row.revenue > 0)
      ? row.operating_income / row.revenue : null);
    if (found) {
      set('operatingMargin', found.value, 'reported',
        `Starts at the FY${found.fy} operating margin of ${pct(found.value)}.`);
    } else {
      set('operatingMargin', null, 'unavailable', 'Operating margin is not reported. Enter your own assumption.');
    }
  }

  // Tax rate: the most recent effective rate (tax / profit before
  // tax). A rate outside 0-60% is shown but not used as a default.
  const taxFound = recentAnnual(row => (finite(row.tax) && finite(row.pbt) && row.pbt > 0)
    ? row.tax / row.pbt : null);
  if (!taxFound) {
    set('taxRate', null, 'unavailable', 'No reported tax rate could be derived. Enter your own assumption.');
  } else if (taxFound.value < 0 || taxFound.value > 0.6) {
    set('taxRate', null, 'unavailable',
      `The FY${taxFound.fy} effective tax rate was ${pct(taxFound.value)}, outside the 0-60% range a default can use. Enter your own assumption.`);
  } else {
    set('taxRate', taxFound.value, 'reported',
      `Starts at the FY${taxFound.fy} effective tax rate of ${pct(taxFound.value)} (tax / profit before tax).`);
  }

  // Capital expenditure and depreciation, as fractions of revenue.
  const capexFound = recentAnnual(row => (finite(row.capex) && row.capex >= 0 && finite(row.revenue) && row.revenue > 0)
    ? row.capex / row.revenue : null);
  if (capexFound) {
    set('capexPct', capexFound.value, 'reported',
      `Starts at FY${capexFound.fy} capital expenditure, ${pct(capexFound.value)} of revenue.`);
  } else {
    set('capexPct', null, 'unavailable', 'Capital expenditure is not reported. Enter your own assumption.');
  }
  const depFound = recentAnnual(row => (finite(row.depreciation) && row.depreciation >= 0 && finite(row.revenue) && row.revenue > 0)
    ? row.depreciation / row.revenue : null);
  if (depFound) {
    set('depreciationPct', depFound.value, 'reported',
      `Starts at FY${depFound.fy} depreciation, ${pct(depFound.value)} of revenue.`);
  } else {
    set('depreciationPct', null, 'unavailable', 'Depreciation is not reported. Enter your own assumption.');
  }

  // Operating working capital (receivables + inventory - payables) as
  // a fraction of the base revenue, from the most recent quarter that
  // reports the components. Inventory is excluded, and the label says
  // so, when a company does not report it.
  let wcSet = false;
  if (revenue != null) {
    for (let i = quarterly.length - 1; i >= 0 && !wcSet; i--) {
      const q = quarterly[i];
      if (finite(q.receivables) && finite(q.payables)) {
        const hasInventory = finite(q.inventory);
        const level = q.receivables + (hasInventory ? q.inventory : 0) - q.payables;
        set('workingCapitalPct', level / revenue, 'reported',
          `Starts at ${q.label || 'the latest quarter'} operating working capital (receivables${hasInventory ? ' + inventory' : ''} - payables${hasInventory ? '' : '; inventory not reported, excluded'}), ${pct(level / revenue)} of revenue.`);
        wcSet = true;
      }
    }
  }
  if (!wcSet) {
    set('workingCapitalPct', null, 'unavailable',
      'Working-capital components are not reported for this company. Enter your own assumption (operating working capital as a share of revenue; it can be negative).');
  }

  set('wacc', 0.10, 'assumption', 'Pure assumption: no reported figure exists for the discount rate.');
  set('terminalGrowth', 0.025, 'assumption', 'Pure assumption: growth after the five projection years.');

  return {
    values,
    sources,
    base: { revenue, revenueLabel, shares, sharesLabel, netDebt, netDebtLabel },
    missing,
  };
}
