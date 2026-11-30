// Pure DCF valuation math (Phase 7). No DOM, no network, no estimates
// hidden inside: every assumption (growth, discount, terminal growth)
// is an explicit parameter the caller supplies and shows.
//
// Conventions: FCF is trailing-twelve-month free cash flow in currency
// units; rates are decimals (0.05 = 5%). A DCF is meaningless for
// non-positive FCF, so those cases return null rather than a number.
function dcfEnterpriseValue(params) {
  const fcf = params.fcf;
  const years = params.years == null ? 5 : params.years;
  const growthRate = params.growthRate;
  const discountRate = params.discountRate;
  const terminalGrowth = params.terminalGrowth;
  if (fcf == null || !Number.isFinite(fcf) || fcf <= 0) return null;
  if (discountRate == null || !Number.isFinite(discountRate)) return null;
  if (terminalGrowth == null || !Number.isFinite(terminalGrowth) || terminalGrowth < 0) return null;
  if (discountRate <= terminalGrowth) return null;
  if (growthRate == null || !Number.isFinite(growthRate)) return null;
  if (!Number.isInteger(years) || years < 1 || years > 20) return null;
  let pv = 0;
  let projected = fcf;
  for (let year = 1; year <= years; year++) {
    projected *= (1 + growthRate);
    pv += projected / Math.pow(1 + discountRate, year);
  }
  const terminalFcf = projected * (1 + terminalGrowth);
  const terminalValue = terminalFcf / (discountRate - terminalGrowth);
  pv += terminalValue / Math.pow(1 + discountRate, years);
  return pv;
}

function dcfPerShare(params) {
  const ev = dcfEnterpriseValue(params);
  if (ev == null) return null;
  const shares = params.shares;
  if (shares == null || !Number.isFinite(shares) || shares <= 0) return null;
  const netDebt = params.netDebt || 0;
  return (ev - netDebt) / shares;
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
  if (terminalGrowth == null || !Number.isFinite(terminalGrowth) || terminalGrowth < 0) return null;
  if (discountRate <= terminalGrowth) return null;
  const netDebt = params.netDebt || 0;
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
  const netDebt = params.netDebt || 0;
  const price = params.price;
  const missing = [];
  if (fcf == null || !Number.isFinite(fcf) || fcf <= 0) missing.push('free cash flow');
  if (shares == null || !Number.isFinite(shares) || shares <= 0) missing.push('shares outstanding');
  if (price == null || !Number.isFinite(price) || price <= 0) missing.push('current price');
  const baseGrowth = params.baseGrowth != null ? params.baseGrowth
    : Math.min(Math.max(params.growth || 0, 0), 0.15);
  const baseDiscount = params.baseDiscount != null ? params.baseDiscount : 0.10;
  const baseTerminal = params.baseTerminal != null ? params.baseTerminal : 0.025;
  const bullGrowth = Math.min(baseGrowth + 0.05, 0.20);
  const run = (growthRate, discountRate, terminalGrowth) => {
    const value = dcfPerShare({ fcf, shares, netDebt, years: 5, growthRate, discountRate, terminalGrowth });
    return value == null ? null : {
      value,
      growthRate, discountRate, terminalGrowth,
      marginOfSafety: price != null && price > 0 ? (value - price) / price : null,
    };
  };
  const peerMedianPe = medianValue(params.peerPes);
  const epsTtm = params.epsTtm;
  return {
    missing,
    base: missing.length ? null : run(baseGrowth, baseDiscount, baseTerminal),
    bear: missing.length ? null : run(0, 0.12, 0.02),
    bull: missing.length ? null : run(bullGrowth, 0.08, 0.03),
    impliedGrowth: missing.length ? null : impliedGrowthRate({ fcf, shares, netDebt, price, years: 5, discountRate: baseDiscount, terminalGrowth: baseTerminal }),
    peerMedianPe,
    peerCount: (params.peerPes || []).filter(v => v != null && Number.isFinite(v) && v > 0).length,
    peerImpliedPrice: (peerMedianPe != null && epsTtm != null && epsTtm > 0) ? peerMedianPe * epsTtm : null,
  };
}
