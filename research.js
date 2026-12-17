// Phase 8 research answers: deterministic, computed from stored
// reported financials. There is no AI/LLM API behind this panel —
// every answer is arithmetic on the stored filings, cites the figures
// and periods it used, and says plainly when the stored data cannot
// answer. No recommendations, no invented figures. Pure: no DOM.
'use strict';

const RESEARCH_QUESTIONS = [
  ['growth', 'Why has revenue growth slowed?'],
  ['cash', 'Is the company generating real cash?'],
  ['sbc', 'Is stock-based compensation excessive?'],
  ['dilution', 'Is management diluting shareholders?'],
  ['debt', 'Is debt increasing?'],
  ['peers', 'How does this company compare with competitors?'],
  ['valuation', 'Is the current valuation historically expensive?'],
  ['risks', 'What are the biggest financial risks?'],
];

function rNum(v) { return (v != null && Number.isFinite(v)) ? v : null; }
function rDiv(a, b) { return (rNum(a) != null && rNum(b) != null && b !== 0) ? a / b : null; }
function rMoney(v) {
  if (rNum(v) == null) return 'not reported';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1e12) return `${sign}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(0)}M`;
  return `${sign}$${Math.round(a).toLocaleString('en-US')}`;
}
function rPct(v, digits = 1) { return rNum(v) == null ? 'not reported' : `${(v * 100).toFixed(digits)}%`; }
function rSignedPct(v) { return rNum(v) == null ? 'not reported' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`; }
function rX(v) { return rNum(v) == null ? 'not reported' : `${v.toFixed(1)}x`; }
function rShares(v) {
  if (rNum(v) == null) return 'not reported';
  if (Math.abs(v) >= 1e9) return `${(v / 1e9).toFixed(2)}B shares`;
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(0)}M shares`;
  return `${Math.round(v).toLocaleString('en-US')} shares`;
}
function rMedian(values) {
  const vals = (values || []).filter(v => rNum(v) != null).sort((a, b) => a - b);
  if (!vals.length) return null;
  const mid = Math.floor(vals.length / 2);
  return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
}
function rAnswer(id, question, available, headline, lines, source) {
  return { id, question, available, headline, lines, source };
}
const R_SOURCE = 'Computed from stored reported financials (SEC EDGAR company facts).';
function rNoAnnual(id, question, what) {
  return rAnswer(id, question, false, 'Cannot answer from stored data.',
    [`No annual filings are stored for this company, so ${what} cannot be computed. Nothing is estimated.`], R_SOURCE);
}
function rLatest(annual) { return annual.length ? annual[annual.length - 1] : null; }
function rYearsAgo(annual, n) { return annual.length > n ? annual[annual.length - 1 - n] : null; }

// --- Revenue growth -------------------------------------------------
function researchGrowth(data) {
  const [id, q] = RESEARCH_QUESTIONS[0];
  const annual = (data.annual || []).filter(a => rNum(a.revenue) != null);
  if (annual.length < 3) return rNoAnnual(id, q, 'revenue growth by period');
  const growth = [];
  for (let i = 1; i < annual.length; i++) {
    const g = rDiv(annual[i].revenue - annual[i - 1].revenue, Math.abs(annual[i - 1].revenue));
    if (g != null) growth.push({ fy: annual[i].fy, g, revenue: annual[i].revenue });
  }
  const recent = growth.slice(-5);
  const latest = recent[recent.length - 1];
  const prior = recent.slice(0, -1);
  const priorAvg = prior.length ? prior.reduce((s, r) => s + r.g, 0) / prior.length : null;
  const slowed = priorAvg != null && latest.g < priorAvg - 0.02;
  const lines = recent.map(r => `FY${r.fy}: revenue ${rMoney(r.revenue)}, growth ${rSignedPct(r.g)} year on year.`);
  // Quarterly YoY for the last four stored quarters, matched by label.
  const qs = data.quarterly || [];
  const byLabel = {};
  qs.forEach(x => { byLabel[x.label] = x; });
  const qLines = [];
  qs.slice(-4).forEach(x => {
    const m = /^Q([1-4]) FY(\d{4})$/.exec(x.label || '');
    const prev = m ? byLabel[`Q${m[1]} FY${Number(m[2]) - 1}`] : null;
    if (prev && rNum(x.revenue) != null && rNum(prev.revenue)) {
      qLines.push(`${x.label} (ended ${x.end || 'date not stored'}): revenue ${rMoney(x.revenue)}, ${rSignedPct((x.revenue - prev.revenue) / Math.abs(prev.revenue))} vs ${prev.label}.`);
    }
  });
  if (qLines.length) lines.push(...qLines);
  // Drivers the stored data can show: margin and cost ratios.
  const last = rLatest(annual), before = rYearsAgo(annual, 3);
  const gmNow = rDiv(last.revenue - (last.cogs ?? NaN), last.revenue);
  const gmBefore = before ? rDiv(before.revenue - (before.cogs ?? NaN), before.revenue) : null;
  if (gmNow != null && gmBefore != null) {
    lines.push(`Gross margin was ${rPct(gmBefore)} in FY${before.fy} and ${rPct(gmNow)} in FY${last.fy}; the stored filings show the margin path, not its cause.`);
  }
  lines.push('Revenue by segment is not in the stored data (SEC company facts publish no segment breakdown here), so no segment or product cause can be named from this data. See the 10-K in Documents for segment disclosure.');
  const headline = slowed
    ? `Yes, on the stored figures: FY${latest.fy} growth of ${rSignedPct(latest.g)} is below the ${rPct(priorAvg)} average of the prior ${prior.length} fiscal years shown.`
    : `Not on the stored figures: FY${latest.fy} growth of ${rSignedPct(latest.g)} is not below the ${rPct(priorAvg)} average of the prior ${prior.length} fiscal years shown (a slowdown here means more than 2 points below that average).`;
  return rAnswer(id, q, true, headline, lines, R_SOURCE);
}

// --- Real cash --------------------------------------------------------
function researchCash(data) {
  const [id, q] = RESEARCH_QUESTIONS[1];
  const annual = (data.annual || []).filter(a => rNum(a.cfo) != null || rNum(a.fcf) != null);
  if (!annual.length) return rNoAnnual(id, q, 'operating and free cash flow');
  const last = rLatest(annual);
  const lines = annual.slice(-5).map(a => {
    const conv = (rNum(a.net_income) != null && a.net_income !== 0) ? rDiv(a.cfo, a.net_income) : null;
    return `FY${a.fy}: operating cash flow ${rMoney(a.cfo)}, free cash flow ${rMoney(a.fcf)}, net income ${rMoney(a.net_income)}${conv != null ? `, cash conversion (CFO / net income) ${rX(conv)}` : ''}, capex ${rMoney(a.capex)}${rDiv(a.capex, a.cfo) != null ? ` (${rPct(rDiv(a.capex, a.cfo))} of operating cash flow)` : ''}.`;
  });
  const prev = rYearsAgo(annual, 1);
  if (prev && rNum(last.net_income) != null && rNum(last.cfo) != null && rNum(last.assets) != null && rNum(prev.assets) != null) {
    const accruals = (last.net_income - last.cfo) / ((last.assets + prev.assets) / 2);
    lines.push(`FY${last.fy} accruals ratio (net income minus operating cash flow, over average assets): ${rPct(accruals)}. Negative means cash flow ran ahead of reported profit.`);
  }
  const real = rNum(last.cfo) != null && last.cfo > 0 && rNum(last.fcf) != null && last.fcf > 0;
  const headline = real
    ? `Yes in FY${last.fy}: operating cash flow ${rMoney(last.cfo)} and free cash flow ${rMoney(last.fcf)} after capex of ${rMoney(last.capex)}.`
    : `Not in FY${last.fy} on the stored figures: operating cash flow ${rMoney(last.cfo)}, free cash flow ${rMoney(last.fcf)}.`;
  return rAnswer(id, q, true, headline, lines, R_SOURCE);
}

// --- SBC --------------------------------------------------------------
function researchSbc(data) {
  const [id, q] = RESEARCH_QUESTIONS[2];
  const annual = (data.annual || []).filter(a => rNum(a.sbc) != null);
  if (!annual.length) {
    return rAnswer(id, q, false, 'Cannot answer from stored data.',
      ['Stock-based compensation is not reported in the stored annual filings for this company, so no SBC ratio can be computed. Nothing is estimated.'], R_SOURCE);
  }
  const last = rLatest(annual);
  const lines = annual.slice(-5).map(a =>
    `FY${a.fy}: SBC ${rMoney(a.sbc)}, ${rPct(rDiv(a.sbc, a.revenue))} of revenue, ${rPct(rDiv(a.sbc, a.cfo))} of operating cash flow.`);
  const pctRev = rDiv(last.sbc, last.revenue);
  const pctCfo = rDiv(last.sbc, last.cfo);
  const high = (pctRev != null && pctRev > 0.10) || (pctCfo != null && pctCfo > 0.25);
  lines.push('Rule used here: SBC is flagged high when it exceeds 10% of revenue or 25% of operating cash flow in the latest fiscal year. The rule is stated so the judgement can be checked; it is not a market standard.');
  const headline = high
    ? `High by the rule below in FY${last.fy}: SBC ${rMoney(last.sbc)} is ${rPct(pctRev)} of revenue and ${rPct(pctCfo)} of operating cash flow.`
    : `Not high by the rule below in FY${last.fy}: SBC ${rMoney(last.sbc)} is ${rPct(pctRev)} of revenue and ${rPct(pctCfo)} of operating cash flow.`;
  return rAnswer(id, q, true, headline, lines, R_SOURCE);
}

// --- Dilution ---------------------------------------------------------
function researchDilution(data) {
  const [id, q] = RESEARCH_QUESTIONS[3];
  const annual = (data.annual || []).filter(a => rNum(a.shares) != null && a.shares > 0);
  if (annual.length < 2) return rNoAnnual(id, q, 'the share-count trend');
  const last = rLatest(annual);
  const lines = [];
  [1, 3, 5].forEach(n => {
    const before = rYearsAgo(annual, n);
    if (before) lines.push(`Shares outstanding: ${rShares(before.shares)} in FY${before.fy} to ${rShares(last.shares)} in FY${last.fy}, ${rSignedPct((last.shares - before.shares) / before.shares)} over ${n} year${n > 1 ? 's' : ''}.`);
  });
  const sbcYears = (data.annual || []).filter(a => rNum(a.sbc) != null).slice(-3);
  if (sbcYears.length) lines.push(`Stock-based compensation (a source of new shares) was ${sbcYears.map(a => `${rMoney(a.sbc)} in FY${a.fy}`).join(', ')}.`);
  lines.push('Buyback spending is not a stored field, so buybacks cannot be netted against issuance here; the net share-count change above is the figure that already includes both.');
  const oneYear = rYearsAgo(annual, 1);
  const change = oneYear ? (last.shares - oneYear.shares) / oneYear.shares : null;
  const headline = change == null
    ? `Share count in FY${last.fy}: ${rShares(last.shares)}.`
    : change > 0.005
      ? `Net dilution in FY${last.fy}: share count rose ${rSignedPct(change)} year on year to ${rShares(last.shares)}.`
      : change < -0.005
        ? `Net shrinkage in FY${last.fy}: share count fell ${rSignedPct(change)} year on year to ${rShares(last.shares)}, so buybacks outweighed issuance on a net basis.`
        : `Broadly flat in FY${last.fy}: share count moved ${rSignedPct(change)} year on year to ${rShares(last.shares)} (within half a percent either way counts as flat here).`;
  return rAnswer(id, q, true, headline, lines, R_SOURCE);
}

// --- Debt -------------------------------------------------------------
function researchDebt(data) {
  const [id, q] = RESEARCH_QUESTIONS[4];
  const annual = (data.annual || []).filter(a => rNum(a.debt) != null);
  if (!annual.length) return rNoAnnual(id, q, 'total and net debt');
  const last = rLatest(annual);
  const lines = annual.slice(-5).map(a => {
    const net = (rNum(a.cash) != null) ? a.debt - a.cash : null;
    const cover = (rNum(a.interest) != null && a.interest > 0) ? rDiv(a.operating_income, a.interest) : null;
    return `FY${a.fy}: total debt ${rMoney(a.debt)}, cash ${rMoney(a.cash)}, net debt ${net == null ? 'not reported' : rMoney(net)}, debt/equity ${rX(rDiv(a.debt, a.equity))}${cover != null ? `, interest cover (operating income / interest) ${rX(cover)}` : ''}.`;
  });
  const before = rYearsAgo(annual, 3) || rYearsAgo(annual, 1);
  const netNow = rNum(last.cash) != null ? last.debt - last.cash : null;
  const netBefore = before && rNum(before.cash) != null ? before.debt - before.cash : null;
  let headline;
  if (before && netNow != null && netBefore != null) {
    headline = netNow > netBefore
      ? `Net debt is higher than in FY${before.fy}: ${rMoney(netBefore)} then, ${rMoney(netNow)} in FY${last.fy} (total debt ${rMoney(last.debt)} minus cash ${rMoney(last.cash)}).`
      : `Net debt is not higher than in FY${before.fy}: ${rMoney(netBefore)} then, ${rMoney(netNow)} in FY${last.fy} (total debt ${rMoney(last.debt)} minus cash ${rMoney(last.cash)}).`;
  } else {
    headline = `Total debt in FY${last.fy}: ${rMoney(last.debt)}, cash ${rMoney(last.cash)}.`;
  }
  return rAnswer(id, q, true, headline, lines, R_SOURCE);
}

// --- Peers --------------------------------------------------------------
function researchPeers(data) {
  const [id, q] = RESEARCH_QUESTIONS[5];
  const peers = data.peers || [];
  const m = data.metrics || {};
  if (!peers.length) {
    return rAnswer(id, q, false, 'Cannot answer from stored data.',
      ['No closest peers are stored for this company, so there is no competitor set to compare against.'], R_SOURCE);
  }
  const defs = [
    ['growth', 'Revenue growth (TTM)', v => rSignedPct(v)],
    ['roe', 'Return on equity', v => rPct(v)],
    ['roce', 'Return on capital employed', v => rPct(v)],
    ['debt_equity', 'Debt / equity', v => rX(v)],
    ['pe', 'P/E', v => rX(v)],
    ['ev_ebitda', 'EV / EBITDA', v => rX(v)],
    ['ps', 'Price / sales', v => rX(v)],
    ['pfcf', 'Price / FCF', v => rX(v)],
  ];
  const lines = [`Peer set (${peers.length}): ${peers.map(p => p.symbol).join(', ')}. Medians are across peers with a reported value for that metric.`];
  let compared = 0;
  defs.forEach(([key, label, fmt]) => {
    const med = rMedian(peers.map(p => p[key]));
    if (rNum(m[key]) != null && med != null) {
      compared++;
      lines.push(`${label}: this company ${fmt(m[key])}, peer median ${fmt(med)}.`);
    }
  });
  if (!compared) {
    return rAnswer(id, q, false, 'Cannot answer from stored data.',
      [...lines, 'No metric is reported for both this company and its peers, so no comparison can be computed.'], R_SOURCE);
  }
  lines.push(`Subject figures are as of the stored period label ${m.period_label || 'not stored'}; peer multiples are build-time values from their stored filings.`);
  return rAnswer(id, q, true, `Compared with ${peers.length} stored peers on ${compared} metrics; figures below, no ranking verdict.`, lines, R_SOURCE);
}

// --- Valuation vs own history ------------------------------------------
// histRows: histValRows output ({fy, pe, ps, pb, evEbitda, pfcf}) or
// null while the 10-year chart history loads / when unavailable.
function researchPercentile(current, history) {
  if (rNum(current) == null) return null;
  const values = (history || []).filter(v => rNum(v) != null);
  if (values.length < 3) return null;
  let below = 0, equal = 0;
  values.forEach(v => { if (v < current) below++; else if (v === current) equal++; });
  return { pct: Math.round(100 * (below + 0.5 * equal) / values.length), n: values.length };
}
function researchValuation(data, histRows) {
  const [id, q] = RESEARCH_QUESTIONS[6];
  const m = data.metrics || {};
  if (histRows == null) {
    return rAnswer(id, q, false, 'Waiting on price history.',
      ['Ranking today\'s multiples against year-end history needs the 10-year chart history, which has not loaded or is unavailable for this ticker. Current multiples are in the Valuation multiples section.'], R_SOURCE);
  }
  const defs = [
    ['pe', 'P/E', m.pe], ['ps', 'Price / sales', m.ps],
    ['pfcf', 'Price / FCF', m.pfcf], ['evEbitda', 'EV / EBITDA', m.ev_ebitda],
  ];
  const lines = [];
  let ranked = 0, pricey = 0;
  defs.forEach(([key, label, current]) => {
    const history = histRows.map(r => r[key]);
    const years = histRows.filter(r => rNum(r[key]) != null).map(r => r.fy);
    const res = researchPercentile(current, history);
    if (rNum(current) == null) {
      lines.push(`${label}: no current value to rank — this multiple is not available today.`);
    } else if (!res) {
      lines.push(`${label}: current ${rX(current)}, but fewer than three past year-ends report it, so it cannot be ranked.`);
    } else {
      ranked++;
      if (res.pct > 60) pricey++;
      const words = res.pct > 60 ? `pricier than ${res.pct}% of those year-ends`
        : res.pct < 40 ? `cheaper than ${100 - res.pct}% of those year-ends`
        : `around the middle of those year-ends (${res.pct}th percentile)`;
      lines.push(`${label}: current ${rX(current)}, ${words} (FY${Math.min(...years)}–FY${Math.max(...years)}, ${res.n} year-ends, midrank percentile).`);
    }
  });
  if (!ranked) {
    return rAnswer(id, q, false, 'Cannot rank from stored data.', lines, R_SOURCE);
  }
  const headline = pricey > ranked / 2
    ? `On most ranked multiples, yes against its own history: ${pricey} of ${ranked} sit above the 60th percentile of past year-ends. That is a statement about its own past, not about value.`
    : `Not on most ranked multiples against its own history: ${pricey} of ${ranked} sit above the 60th percentile of past year-ends. That is a statement about its own past, not about value.`;
  return rAnswer(id, q, true, headline, lines, `${R_SOURCE} Year-end multiples use the closest trading close to Dec 31 of each fiscal year.`);
}

// --- Risks --------------------------------------------------------------
function researchRisks(data) {
  const [id, q] = RESEARCH_QUESTIONS[7];
  const annual = data.annual || [];
  const m = data.metrics || {};
  if (!annual.length) return rNoAnnual(id, q, 'leverage, liquidity and margin flags');
  const last = rLatest(annual);
  const flags = [];
  const ebitda = (rNum(last.operating_income) != null && rNum(last.depreciation) != null)
    ? last.operating_income + last.depreciation : null;
  const netDebt = (rNum(last.debt) != null && rNum(last.cash) != null) ? last.debt - last.cash : null;
  const ndEbitda = (netDebt != null && ebitda != null && ebitda > 0) ? netDebt / ebitda : null;
  if (ndEbitda != null && ndEbitda > 3) flags.push(`Leverage: net debt ${rMoney(netDebt)} is ${rX(ndEbitda)} FY${last.fy} EBITDA (${rMoney(ebitda)}); the flag threshold here is above 3x.`);
  const de = rDiv(last.debt, last.equity);
  if (de != null && de > 2) flags.push(`Leverage: debt/equity ${rX(de)} in FY${last.fy} (debt ${rMoney(last.debt)}, equity ${rMoney(last.equity)}); flag threshold above 2x.`);
  if (rNum(last.equity) != null && last.equity < 0) flags.push(`Negative equity: ${rMoney(last.equity)} in FY${last.fy}.`);
  if (rNum(m.current_ratio) != null && m.current_ratio < 1) flags.push(`Liquidity: current ratio ${rX(m.current_ratio)} as of ${m.period_label || 'the stored period'}, below 1x, so current liabilities exceed current assets.`);
  const cover = (rNum(last.interest) != null && last.interest > 0) ? rDiv(last.operating_income, last.interest) : null;
  if (cover != null && cover < 3) flags.push(`Interest cover: operating income ${rMoney(last.operating_income)} covers FY${last.fy} interest ${rMoney(last.interest)} ${rX(cover)}; flag threshold below 3x.`);
  const before = rYearsAgo(annual, 3);
  const omNow = rDiv(last.operating_income, last.revenue);
  const omBefore = before ? rDiv(before.operating_income, before.revenue) : null;
  if (omNow != null && omBefore != null && omBefore - omNow > 0.05) {
    flags.push(`Margin compression: operating margin fell from ${rPct(omBefore)} in FY${before.fy} to ${rPct(omNow)} in FY${last.fy}, more than 5 points.`);
  }
  if (omNow != null && omNow < 0) flags.push(`Operating loss: operating margin ${rPct(omNow)} in FY${last.fy} (operating income ${rMoney(last.operating_income)}).`);
  if (rNum(last.fcf) != null && last.fcf < 0) flags.push(`Cash burn: free cash flow ${rMoney(last.fcf)} in FY${last.fy} (operating cash flow ${rMoney(last.cfo)}, capex ${rMoney(last.capex)}).`);
  const prev = rYearsAgo(annual, 1);
  if (prev && rNum(last.revenue) != null && rNum(prev.revenue) != null && last.revenue < prev.revenue) {
    flags.push(`Revenue decline: ${rMoney(prev.revenue)} in FY${prev.fy} to ${rMoney(last.revenue)} in FY${last.fy}, ${rSignedPct((last.revenue - prev.revenue) / Math.abs(prev.revenue))}.`);
  }
  const lines = flags.length ? flags
    : [`No computed flag fires on the latest stored year (FY${last.fy}) under the thresholds stated in each check: net debt/EBITDA at or below 3x, debt/equity at or below 2x, current ratio at or above 1x, interest cover at or above 3x, no margin fall over 5 points in three years, positive free cash flow, no revenue decline.`];
  lines.push('Only computed financial flags are listed. Customer concentration, litigation, regulation and other non-financial risks are not in the stored data and are not assessed here; the 10-K risk factors in Documents cover those.');
  return rAnswer(id, q, true,
    flags.length ? `${flags.length} computed flag${flags.length > 1 ? 's' : ''} on the stored figures, each tied to a figure and period below.` : 'No computed financial flag fires on the stored figures under the stated thresholds.',
    lines, R_SOURCE);
}

function researchAnswers(data, histRows) {
  const d = data || {};
  return [
    researchGrowth(d), researchCash(d), researchSbc(d), researchDilution(d),
    researchDebt(d), researchPeers(d), researchValuation(d, histRows == null ? null : histRows),
    researchRisks(d),
  ];
}
