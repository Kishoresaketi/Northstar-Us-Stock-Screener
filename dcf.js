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

function impliedGrowthRate(params) {
  // Reverse DCF: the constant FCF growth rate that makes the DCF value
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
