const companyProfiles = {
  VST: { name: 'Vistra Corp.', sector: 'Utilities' },
  AAPL: { name: 'Apple Inc.', sector: 'Information Technology' },
  MSFT: { name: 'Microsoft Corp.', sector: 'Information Technology' },
  NVDA: { name: 'NVIDIA Corp.', sector: 'Information Technology' },
  GOOGL: { name: 'Alphabet Inc.', sector: 'Communication Services' },
  LLY: { name: 'Eli Lilly & Co.', sector: 'Health Care' },
  JPM: { name: 'JPMorgan Chase', sector: 'Financials' },
  XOM: { name: 'Exxon Mobil Corp.', sector: 'Energy' },
};
const profileMain = document.querySelector('#profileView');
let profileSymbol = 'VST';
let profileRange = '1y';
let profileTimer = null;
// Profile navigation sequence (batch 3c): increments on every openProfile
// call. Every async profile load captures the token at entry and checks
// it after each await, so a slow fetch from an earlier navigation can
// never overwrite the newer ticker's content when it resolves late.
let profileNavSeq = 0;
function profileNavToken() { return profileNavSeq; }
function isCurrentProfileNav(token) { return token === profileNavSeq; }

// Profile navigation (audit workstream C): five top-level groups over
// the existing 23 subsections. No section, id, period switch or other
// control moves or is removed; a group tab only shows/hides whole
// sections and their sub-nav links. Every subsection belongs to
// exactly one group (pinned by tests/test_profile_groups_dcf_audit.js).
const PROFILE_GROUPS = {
  overview: ['overview', 'insights', 'research', 'documents'],
  financials: ['quarterly', 'earnings', 'profit', 'segments', 'balance', 'cashflow', 'earnings-quality', 'dividends', 'ratios', 'working-capital', 'risks'],
  valuation: ['comparison', 'valuation', 'histval', 'valmultiples'],
  ownership: ['shareholding', 'insiders'],
  performance: ['growth', 'technicals'],
};
let activeProfileGroup = 'overview';
function profileGroupForSection(sectionId) {
  for (const [group, sections] of Object.entries(PROFILE_GROUPS)) {
    if (sections.includes(sectionId)) return group;
  }
  return null;
}
function setProfileGroup(group) {
  if (!PROFILE_GROUPS[group]) group = 'overview';
  activeProfileGroup = group;
  document.querySelectorAll('#profileGroupNav [data-profile-group]').forEach(tab => {
    const selected = tab.dataset.profileGroup === group;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', selected ? 'true' : 'false');
    tab.tabIndex = selected ? 0 : -1;
  });
  document.querySelectorAll('.profile-section[data-profile-group]').forEach(section => {
    section.hidden = section.dataset.profileGroup !== group;
  });
  document.querySelectorAll('#companyNav a[data-profile-group]').forEach(link => {
    link.hidden = link.dataset.profileGroup !== group;
    if (link.hidden) link.classList.remove('active');
  });
  return group;
}

function profileFor(symbol) {
  const base = companyProfiles[symbol] || { name: symbol, sector: 'US Equity' };
  return { ...base, symbol };
}
// Phase 11: missing/non-finite figures render as a dash, never $0,
// $NaN or the strings 'null'/'undefined'. fin() is the one guard every
// formatter below shares; a real reported zero still shows as zero.
function fin(value) { return (typeof value === 'number' && Number.isFinite(value)) ? value : null; }
// Reporting currency of the open profile (Phase 11 audit): statement
// figures are built from USD EDGAR points only, so USD is the only
// honest label; a stored file without a currency field says so
// instead of claiming USD. Pure label helper + a module-level
// current value for fmtMillions' $ sign.
let profileCurrency = 'USD';
function currencyOf(data) {
  const c = data && (data.currency || (data.metrics && data.metrics.currency));
  return (typeof c === 'string' && c.trim()) ? c.trim().toUpperCase() : null;
}
function currencyUnitLabel(data) {
  const c = currencyOf(data);
  return c ? `in ${c} millions` : 'in millions (currency not stored in this build)';
}
function money(value) { const v = (typeof value === 'number' && Number.isFinite(value)) ? value : null; return v == null ? '—' : `$${v.toLocaleString('en-US')}`; }
// Escape text before interpolating it into innerHTML. Manager, insider and
// peer names come from SEC-sourced JSON, not direct user input, but escaping
// keeps a poisoned or odd name from breaking out of markup. Cells that are
// intentionally HTML (only the EDGAR link built in loadDocuments) are passed
// as { html: '...' } and are never built from untrusted text.
function escapeHtml(value) {
  if (value == null || (typeof value === 'number' && !Number.isFinite(value))) return '—';
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function table(id, headers, rows) { document.querySelector(`#${id}`).innerHTML = `<thead><tr>${headers.map(header => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map((cell, i) => `<td class="${i && String(cell).startsWith('-') ? 'negative-text' : ''}">${cell && typeof cell === 'object' ? cell.html : escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody>`; }
// P0 audit: one de-duplicated, time-bounded loader for the static
// profile data files (shareholding, top holders, CIK map,
// descriptions, insider transactions). The per-loader *Loaded flags
// were only set after the fetch resolved, so rapid navigation fired
// duplicate multi-MB downloads, and the CIK map fetch had no timeout
// at all (Documents stuck on its loading state). Failures reset so
// the next profile retries.
const profileJsonCache = new Map();
function loadProfileJson(url) {
  if (!profileJsonCache.has(url)) {
    const promise = (async () => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 15000) : null;
      try {
        const response = await fetch(url, controller
          ? { cache: 'no-store', signal: controller.signal } : { cache: 'no-store' });
        if (!response.ok) throw new Error(`${url} unavailable: ${response.status}`);
        const data = await response.json();
        if (!data || typeof data !== 'object') throw new Error(`${url} is malformed`);
        return data;
      } finally {
        if (timer) clearTimeout(timer);
      }
    })();
    profileJsonCache.set(url, promise);
    promise.catch(() => profileJsonCache.delete(url));
  }
  return profileJsonCache.get(url);
}
function emptyTable(id, headers, message) { document.querySelector(`#${id}`).innerHTML = `<thead><tr>${headers.map(header => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody><tr><td colspan="${headers.length}">${escapeHtml(message)}</td></tr></tbody>`; }
// Statement tables (P&L, balance sheet, cash flow, ratios, quarterly):
// the last rendered {headers, rows} per table, plus the user's search
// filter and column sort. Search and sort re-render from the stored
// rows, so a period switch (which rebuilds the table) is the only thing
// that resets the sort; the search text survives it.
const statementBuilt = {};
const statementSort = {};
const statementFilter = {};
function applyStatementView(tableId) {
  const built = statementBuilt[tableId];
  if (!built) return;
  let rows = filterStatementRows(built.rows, statementFilter[tableId] || '');
  const sort = statementSort[tableId];
  if (sort) rows = sortStatementRows(rows, sort.col, sort.dir);
  table(tableId, built.headers, rows);
  const el = document.querySelector(`#${tableId}`);
  const ths = el && el.querySelectorAll ? el.querySelectorAll('thead th') : [];
  ths.forEach((th, i) => {
    if (!th.classList || !th.classList.toggle) return;
    th.classList.toggle('sorted-asc', !!sort && sort.col === i && sort.dir === 1);
    th.classList.toggle('sorted-desc', !!sort && sort.col === i && sort.dir === -1);
  });
}
function storeStatementTable(tableId, built) {
  statementBuilt[tableId] = built;
  applyStatementView(tableId);
}
function fmtMillions(value) { const v = (typeof value === 'number' && Number.isFinite(value)) ? value : null; const sign = (typeof profileCurrency === 'undefined' || profileCurrency === 'USD') ? '$' : ''; return v == null ? '—' : `${sign}${Math.round(v / 1e6).toLocaleString('en-US')}`; }
function fmtCap(value) { const v = (typeof value === 'number' && Number.isFinite(value)) ? value : null; if (v == null) return '—'; if (Math.abs(v) >= 1e12) return `$${(v / 1e12).toFixed(2)}T`; if (Math.abs(v) >= 1e9) return `$${(v / 1e9).toFixed(1)}B`; return `$${(v / 1e6).toFixed(0)}M`; }
function fmtPct(ratio) { const v = (typeof ratio === 'number' && Number.isFinite(ratio)) ? ratio : null; return v == null ? '—' : `${(v * 100).toFixed(1)}%`; }
function fmtSignedPct(ratio) { const v = (typeof ratio === 'number' && Number.isFinite(ratio)) ? ratio : null; return v == null ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`; }
function fmtNum(value, digits = 2) { const v = (typeof value === 'number' && Number.isFinite(value)) ? value : null; return v == null ? '—' : v.toFixed(digits); }
function fmtDollars(value) { const v = (typeof value === 'number' && Number.isFinite(value)) ? value : null; return v == null ? '—' : `$${v.toFixed(2)}`; }
function fmtDays(value) { const v = (typeof value === 'number' && Number.isFinite(value)) ? value : null; return v == null ? '—' : v.toFixed(1); }
// A YYYY-MM-DD date as "Dec 30, 2023" (month names, no timezone shift).
// Profile freshness label (Phase 11): full build date (never time-only,
// which hid a weeks-old snapshot behind today's clock), source, and
// reporting period. A snapshot older than 45 days says so in words.
// Pure given nowSec, so tests can pin the stale wording.
let lastProfileFreshness = '';
function profileFreshnessLabel(data, nowSec) {
  const parts = [];
  const asOf = data ? fin(data.asOf) : null;
  if (asOf != null && asOf > 0) {
    const built = new Date(asOf * 1000);
    parts.push(`Financials built ${built.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`);
    const now = fin(nowSec) != null ? nowSec : Math.floor(Date.now() / 1000);
    const ageDays = Math.floor((now - asOf) / 86400);
    if (ageDays > 45) parts.push(`stale snapshot, ${ageDays} days old`);
  } else {
    parts.push('Financials build date unknown');
  }
  if (data && data.source) parts.push(`Source: ${data.source}`);
  const period = data && data.metrics && data.metrics.period_label;
  parts.push(period ? `Reporting period: ${period}` : 'Reporting period: not stored');
  const bsFy = data && data.metrics && data.metrics.balance_sheet_fy;
  if (bsFy != null) parts.push(`Balance sheet: FY${bsFy}`);
  const currency = currencyOf(data);
  parts.push(currency ? `Currency: ${currency}` : 'Currency: not stored');
  return parts.join(' · ');
}
function fmtDate(iso) {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  if (!m) return String(iso);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}
// A displayed cell value back to a number for sorting ("$12,345" -> 1234,
// "12.3%" -> 12.3, "-4.2%" -> -4.2, "—" -> null). Pure.
function cellNumber(text) {
  if (text == null) return null;
  const s = String(text).trim();
  if (s === '—' || s === '') return null;
  const n = Number(s.replace(/[$,%]/g, '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}
// Statement rows whose metric name contains the query (case-insensitive).
// Pure: the search box filters by metric name only.
function filterStatementRows(rows, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return rows;
  return rows.filter(row => String(row[0]).toLowerCase().includes(q));
}
// Statement rows sorted by one column: column 0 alphabetically by metric
// name, other columns numerically by the displayed value. Blanks ("—")
// always sort last, in either direction. The "Period ended" row is a
// header row, not a metric — it stays pinned at the top. Pure.
function sortStatementRows(rows, col, dir) {
  const pinned = rows.filter(row => String(row[0]) === 'Period ended');
  const rest = rows.filter(row => String(row[0]) !== 'Period ended');
  const copy = [...rest];
  const val = row => col === 0 ? String(row[0]).toLowerCase() : cellNumber(row[col]);
  copy.sort((a, b) => {
    const va = val(a), vb = val(b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'string') return va < vb ? -dir : (va > vb ? dir : 0);
    return (va - vb) * dir;
  });
  return [...pinned, ...copy];
}
// Historical valuation rows: one per fiscal year. The year-end close is
// the nearest chart close to Dec 31 of the fiscal year (within 14 days,
// else null — weekly chart points can leave a gap over the holidays).
// P/E uses reported EPS; P/S and P/B use year-end shares outstanding.
// EV/EBITDA (Phase 5) uses year-end enterprise value — close × shares
// plus net debt — over operating income plus depreciation; P/FCF uses
// year-end close over FCF per share. A multiple is null when its inputs
// are missing or when the denominator is not positive (negative earnings,
// cash-burning years and negative EBITDA carry no valuation signal).
// Pure.
function histValRows(annual, points) {
  const pts = (points || []).filter(p => Array.isArray(p) && p[1] != null);
  const yearEndClose = fy => {
    const target = Date.UTC(fy, 11, 31) / 1000;
    let best = null, bestDiff = Infinity;
    for (const p of pts) {
      const d = Math.abs(p[0] - target);
      if (d < bestDiff) { bestDiff = d; best = p; }
    }
    return bestDiff <= 14 * 86400 ? best[1] : null;
  };
  const rowsIn = annual || [];
  return rowsIn.map((r, i) => {
    const close = yearEndClose(r.fy);
    // Split/unit guard: chart closes are split-adjusted while EPS
    // and share counts are as reported that year. A >40% share jump
    // into or out of this year (split-shaped), or |EPS| over 1000,
    // makes every per-share multiple for the year incomparable --
    // dash, never a false P/E under 2. The close itself still shows.
    const jump = (a, b) => (a != null && b != null && a > 0 && b > 0
      && (b / a > 1.4 || b / a < 1 / 1.4));
    const splitSuspect = jump(rowsIn[i - 1] && rowsIn[i - 1].shares, r.shares)
      || jump(r.shares, rowsIn[i + 1] && rowsIn[i + 1].shares)
      || (r.eps != null && Math.abs(r.eps) > 1000);
    if (splitSuspect) {
      return { fy: r.fy, close, pe: null, ps: null, pb: null,
               evEbitda: null, pfcf: null, splitSuspect: true };
    }
    const revPerShare = (r.revenue != null && r.shares) ? r.revenue / r.shares : null;
    const bvPerShare = (r.equity != null && r.shares) ? r.equity / r.shares : null;
    const ebitda = (r.operating_income != null && r.depreciation != null) ? r.operating_income + r.depreciation : null;
    const ev = (close != null && r.shares && r.debt != null && r.cash != null) ? close * r.shares + r.debt - r.cash : null;
    const fcfPerShare = (r.fcf != null && r.shares) ? r.fcf / r.shares : null;
    return {
      fy: r.fy, close,
      pe: (close != null && r.eps > 0) ? close / r.eps : null,
      ps: (close != null && revPerShare > 0) ? close / revPerShare : null,
      pb: (close != null && bvPerShare > 0) ? close / bvPerShare : null,
      evEbitda: (ev != null && ebitda != null && ebitda > 0) ? ev / ebitda : null,
      pfcf: (close != null && fcfPerShare != null && fcfPerShare > 0) ? close / fcfPerShare : null,
    };
  });
}
// Valuation percentile (Phase 5): where today's multiple sits in its own
// history. Midrank percentile — 100 × (below + 0.5 × equal) / n — so a
// value equal to every past year-end scores 50, not 0. Needs at least
// three past year-ends; fewer is noise, not a signal. Returns
// {pct, n} or null (no current value, or too little history). Pure.
function valuationPercentile(current, history) {
  if (current == null || !Number.isFinite(current)) return null;
  const values = (history || []).filter(v => v != null && Number.isFinite(v));
  if (values.length < 3) return null;
  let below = 0, equal = 0;
  for (const v of values) {
    if (v < current) below++;
    else if (v === current) equal++;
  }
  return { pct: Math.round(100 * (below + 0.5 * equal) / values.length), n: values.length };
}
// One plain-language percentile line: what the rank means in words.
// Pure.
function valuationPercentileSentence(current, result) {
  if (current == null) return 'No current value to rank — this multiple is not available today.';
  if (!result) return 'Not enough history to rank — fewer than three past year-ends report this multiple.';
  if (result.pct < 40) return `Cheaper than ${100 - result.pct}% of the last ${result.n} year-ends — cheaper than this company usually trades.`;
  if (result.pct > 60) return `Pricier than ${result.pct}% of the last ${result.n} year-ends — pricier than this company usually trades.`;
  return `Around the middle of the last ${result.n} year-ends — about typical for this company.`;
}
// Median of the non-null values; null when there is nothing to take a
// median of. Pure.
function median(values) {
  const vals = (values || []).filter(v => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  if (!vals.length) return null;
  const mid = Math.floor(vals.length / 2);
  return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
}
// Peer valuation rows (Phase 5): the company first, then its closest
// peers, then the peer median (peers only, per multiple, over the
// non-null values). A peer missing a multiple shows a dash, never a
// fabricated value. The first and last rows are highlighted by CSS
// (#peerValTable first-child / last-child). Pure.
function peerValuationRows(data) {
  const m = data.metrics || {};
  const fmt = v => (v == null ? '—' : fmtNum(v, 1));
  const rows = [[data.name || data.symbol, fmt(m.pe), fmt(m.ev_ebitda), fmt(m.pfcf), fmt(m.ps)]];
  const peers = data.peers || [];
  for (const p of peers) {
    rows.push([p.name || p.symbol, fmt(p.pe), fmt(p.ev_ebitda), fmt(p.pfcf), fmt(p.ps)]);
  }
  const med = key => median(peers.map(p => p[key]));
  rows.push([`Peer median (n=${peers.length})`, fmt(med('pe')), fmt(med('ev_ebitda')), fmt(med('pfcf')), fmt(med('ps'))]);
  return rows;
}
// Earnings history: one row per reported quarter, newest first, with the
// period-end date and YoY EPS growth vs the same quarter a year ago
// (matched by label, so a missing quarter never pairs with the wrong
// one). Pure.
function earningsHistoryRows(quarterly) {
  const qs = quarterly || [];
  const byLabel = {};
  for (const q of qs) byLabel[q.label] = q;
  const yoyEps = q => {
    const m = /^Q([1-4]) FY(\d{4})$/.exec(q.label || '');
    if (!m) return null;
    const prev = byLabel[`Q${m[1]} FY${Number(m[2]) - 1}`];
    if (!prev || q.eps == null || prev.eps == null || prev.eps === 0) return null;
    return (q.eps - prev.eps) / prev.eps;
  };
  return [...qs].reverse().map(q => ({
    label: q.label, end: q.end || null,
    revenue: q.revenue != null ? q.revenue : null,
    netIncome: q.net_income != null ? q.net_income : null,
    eps: q.eps != null ? q.eps : null, yoyEps: yoyEps(q),
  }));
}
// Net-margin trend card: latest fiscal year vs five years earlier (or
// the earliest year on file when fewer than six are reported). Pure.
function marginTrendCard(annual) {
  const rows = (annual || []).filter(r => r.net_income != null && r.revenue);
  if (rows.length < 2) return null;
  const margin = r => r.net_income / r.revenue;
  const latest = rows[rows.length - 1];
  const earlier = rows.length >= 6 ? rows[rows.length - 6] : rows[0];
  const mNow = margin(latest), mThen = margin(earlier);
  if (mNow == null || mThen == null) return null;
  const text = mNow === mThen
    ? `Net margin is ${fmtPct(mNow)} in FY${latest.fy}, unchanged from FY${earlier.fy}.`
    : `Net margin moved from ${fmtPct(mThen)} in FY${earlier.fy} to ${fmtPct(mNow)} in FY${latest.fy}.`;
  return ['Margin trend', text, mNow > mThen ? 'trending-up' : (mNow < mThen ? 'trending-down' : 'minus')];
}
// Growth-consistency card: how often revenue grew year over year across
// the reported annual history. Pure.
function growthConsistencyCard(annual) {
  const rows = (annual || []).filter(r => r.revenue != null);
  if (rows.length < 3) return null;
  let up = 0, total = 0;
  for (let i = 1; i < rows.length; i++) {
    if (!rows[i - 1].revenue) continue;
    total++;
    if (rows[i].revenue > rows[i - 1].revenue) up++;
  }
  if (!total) return null;
  return ['Growth consistency', `Revenue grew in ${up} of the last ${total} year-over-year comparisons.`, 'activity'];
}

// Shareholding (13F institutional ownership) lives in one quarterly file,
// data/shareholding.json, and the top holders in data/top-holders.json,
// both read directly so the static Pages build and the live Vercel build
// use them. Institutions come from SEC Form 13F filings; insiders from
// each holder's most recent Form 4; public is the aggregate remainder —
// no named public holders exist in any filing.
function fmtShares(value) {
  if (!(typeof value === 'number' && Number.isFinite(value))) return '—';
  if (value >= 1e6) return `${Math.round(value / 1e6).toLocaleString('en-US')}M`;
  return Number(value).toLocaleString('en-US');
}
function shareholdingSummaryRows(instPct, insidersPct) {
  if (insidersPct == null) return [['Institutions', fmtPct(instPct)], ['Insiders', '—'], ['Public (includes insiders)', fmtPct(1 - instPct)]];
  return [['Institutions', fmtPct(instPct)], ['Insiders', fmtPct(insidersPct)], ['Public (aggregate)', fmtPct(1 - instPct - insidersPct)]];
}
function topInstitutionRows(top) {
  return (top || []).map((holder, i) => [i + 1, holder.name || '—', fmtShares(holder.shares), fmtPct(holder.pct), holder.filing_date ? fmtDate(holder.filing_date) : '—']);
}
function topInsiderRows(top) {
  return (top || []).map((holder, i) => [i + 1, holder.name || '—', fmtShares(holder.shares), fmtPct(holder.pct), holder.filing_date || '—']);
}

// Phase 6 batch 6a: institutional position changes and ownership trend.
// Stored data today holds ONE 13F quarter (data/shareholding.json +
// data/top-holders.json, top-level quarter/label/entries). A future
// build may store several quarters by adding a top-level "quarters"
// array to either file: [{quarter: "2026-06-30", label: "Q2 2026",
// entries: {TICKER: {...same entry shape as today...}}}], oldest
// first. When two or more quarters are stored, the change engine and
// the trend light up with no code change; with one quarter the UI
// says so plainly and never invents a prior quarter. Holder rows may
// carry filing_date (the 13F filing date) once a build stores it;
// until then the column is blank and the note says filing dates are
// not stored. A full holder list may be stored as
// institutions.holders; otherwise only institutions.top (top 5) is
// known, and new/closed are labelled as entering/leaving the stored
// top holders, because dropping out of the top 5 is not proof a
// position closed. See docs/phase6-ownership-notes.md.
function ownershipQuarterList(data) {
  if (!data) return [];
  if (Array.isArray(data.quarters) && data.quarters.length) {
    return data.quarters.filter(q => q && q.quarter && q.entries);
  }
  if (data.quarter && data.entries) return [{ quarter: data.quarter, label: data.label || data.quarter, entries: data.entries }];
  return [];
}
// Merged per-symbol history, oldest quarter first. Pure.
function ownershipHistory(symbol, shareholding, topHolders) {
  const byQuarter = new Map();
  const slot = (quarter, label) => {
    if (!byQuarter.has(quarter)) byQuarter.set(quarter, { quarter, label: label || quarter, shareEntry: null, topEntry: null });
    const row = byQuarter.get(quarter);
    if (label) row.label = label;
    return row;
  };
  ownershipQuarterList(shareholding).forEach(q => {
    const entry = q.entries[symbol];
    if (entry) slot(q.quarter, q.label).shareEntry = entry;
  });
  ownershipQuarterList(topHolders).forEach(q => {
    const entry = q.entries[symbol];
    if (entry) slot(q.quarter, q.label).topEntry = entry;
  });
  return [...byQuarter.values()].sort((a, b) => String(a.quarter).localeCompare(String(b.quarter)));
}
function ownershipHolders(topEntry) {
  const inst = topEntry && topEntry.institutions;
  if (!inst) return { holders: [], complete: false };
  if (Array.isArray(inst.holders) && inst.holders.length) return { holders: inst.holders, complete: true };
  return { holders: Array.isArray(inst.top) ? inst.top : [], complete: false };
}
function holderKey(holder) {
  const cik = String((holder && holder.cik) || '').replace(/^0+/, '');
  if (cik) return `cik:${cik}`;
  return `name:${String((holder && holder.name) || '').trim().toLowerCase()}`;
}
// Quarter-over-quarter position changes between two holder lists.
// Pure. Status: new / increased / reduced / closed / unchanged.
// pctChange is relative to the prior position (null for new).
function positionChanges(prevHolders, currHolders) {
  const aggregate = (holders) => {
    const map = new Map();
    (holders || []).forEach(holder => {
      if (!holder || holder.shares == null) return;
      const key = holderKey(holder);
      const row = map.get(key) || { name: holder.name || '—', cik: holder.cik || '', shares: 0, pct: null };
      row.shares += holder.shares;
      if (holder.pct != null) row.pct = (row.pct || 0) + holder.pct;
      map.set(key, row);
    });
    return map;
  };
  const prev = aggregate(prevHolders);
  const curr = aggregate(currHolders);
  const changes = [];
  new Set([...prev.keys(), ...curr.keys()]).forEach(key => {
    const before = prev.get(key);
    const after = curr.get(key);
    const prevShares = before ? before.shares : 0;
    const currShares = after ? after.shares : 0;
    const shareChange = currShares - prevShares;
    let status = 'unchanged';
    if (!before && after) status = 'new';
    else if (before && !after) status = 'closed';
    else if (shareChange > 0) status = 'increased';
    else if (shareChange < 0) status = 'reduced';
    changes.push({
      name: (after || before).name,
      cik: (after || before).cik,
      status,
      prevShares: before ? prevShares : null,
      currShares: after ? currShares : null,
      shareChange,
      pctChange: before && prevShares ? shareChange / prevShares : null,
      prevPct: before ? before.pct : null,
      currPct: after ? after.pct : null,
    });
  });
  const order = { new: 0, increased: 1, reduced: 2, closed: 3, unchanged: 4 };
  return changes.sort((a, b) => order[a.status] - order[b.status] || Math.abs(b.shareChange) - Math.abs(a.shareChange) || a.name.localeCompare(b.name));
}
function fmtSignedShares(value) {
  if (!(typeof value === 'number' && Number.isFinite(value))) return '—';
  if (!value) return '0';
  return `${value > 0 ? '+' : '-'}${fmtShares(Math.abs(value))}`;
}
const POSITION_CHANGE_HEADERS = ['Manager', 'Change', 'Prior shares', 'Current shares', 'Share change', '% change'];
function positionChangeRows(changes, complete) {
  const labels = {
    new: complete ? 'New position' : 'New to stored top holders',
    increased: 'Increased',
    reduced: 'Reduced',
    closed: complete ? 'Closed position' : 'Left stored top holders',
    unchanged: 'Unchanged',
  };
  return (changes || []).map(change => [
    change.name,
    labels[change.status] || change.status,
    change.prevShares == null ? '—' : fmtShares(change.prevShares),
    change.currShares == null ? '—' : fmtShares(change.currShares),
    fmtSignedShares(change.shareChange),
    change.pctChange == null ? '—' : fmtSignedPct(change.pctChange),
  ]);
}
const OWNERSHIP_TREND_HEADERS = ['Quarter', 'Reporting period ended', 'Institutions', 'Institutional shares', 'Managers reporting', 'Change vs prior quarter'];
// One row per stored quarter, oldest first. Pure.
function ownershipTrendRows(history) {
  return (history || []).map((row, i) => {
    const entry = row.shareEntry || {};
    const pct = entry.institutions_pct != null ? entry.institutions_pct : (row.topEntry && row.topEntry.institutions ? row.topEntry.institutions.pct : null);
    const shares = entry.institutions_shares != null ? entry.institutions_shares : (row.topEntry && row.topEntry.institutions ? row.topEntry.institutions.total_shares : null);
    const filers = entry.filers != null ? entry.filers : (row.topEntry && row.topEntry.institutions ? row.topEntry.institutions.managers : null);
    const prior = i > 0 ? (history[i - 1].shareEntry || {}) : null;
    const priorPct = prior && prior.institutions_pct != null ? prior.institutions_pct : null;
    const delta = pct != null && priorPct != null ? `${pct - priorPct >= 0 ? '+' : '-'}${Math.abs((pct - priorPct) * 100).toFixed(1)} pts` : '—';
    return [row.label, fmtDate(row.quarter), fmtPct(pct), fmtShares(shares), filers == null ? '—' : Number(filers).toLocaleString('en-US'), delta];
  });
}
// Date labelling for the ownership section. Reporting period end and
// filing date are different dates and are never merged; 13F data is
// delayed by design and is never called real-time. Pure.
function ownershipDateNote(history, holders) {
  const latest = history && history.length ? history[history.length - 1] : null;
  if (!latest) return '';
  const anyFilingDate = (holders || []).some(holder => holder && holder.filing_date);
  const filing = anyFilingDate
    ? 'Filing dates are shown where stored; a blank filing date means that holder\u2019s filing date is not stored.'
    : 'Filing dates for institutional holders are not stored in the current data, so only the reporting period is shown.';
  return `Reporting period ended ${fmtDate(latest.quarter)} (${latest.label}). Form 13F reports are filed after the quarter ends, so these holdings are delayed, not real-time. ${filing}`;
}
function positionChangesNote(history, complete) {
  if (!history || !history.length) return 'No 13F quarters are stored for this company, so position changes cannot be computed.';
  const latest = history[history.length - 1];
  if (history.length < 2) {
    return `Only one quarter of 13F holdings is stored (${latest.label}, reporting period ended ${fmtDate(latest.quarter)}), so quarter-over-quarter position changes cannot be computed yet. New, increased, reduced and closed positions will appear here once a second quarter is stored. Current holders are listed under Institutions above.`;
  }
  const prior = history[history.length - 2];
  const scope = complete
    ? 'among all stored institutional holders'
    : 'among the stored top holders only: a manager outside the stored top holders in either quarter cannot be classified, so entering or leaving that list is not proof a position opened or closed';
  return `Comparing ${latest.label} (reporting period ended ${fmtDate(latest.quarter)}) with ${prior.label} (reporting period ended ${fmtDate(prior.quarter)}), ${scope}. Form 13F reports are filed after the quarter ends, so these changes are delayed, not real-time.`;
}
function ownershipTrendNote(history) {
  if (!history || !history.length) return 'No 13F quarters are stored for this company.';
  if (history.length < 2) {
    const only = history[0];
    return `One quarter is stored (${only.label}, reporting period ended ${fmtDate(only.quarter)}), so the trend has a single point. It will extend as more quarters are stored.`;
  }
  return 'Institutional ownership by 13F reporting period, oldest first. Each point is the position at that quarter end, reported in filings made after the quarter ended; it is delayed data, not real-time.';
}
function renderOwnershipHistory(symbol) {
  const history = ownershipHistory(symbol, shareholdingData, topHoldersData);
  const changesNote = document.querySelector('#positionChangesNote');
  const trendNote = document.querySelector('#ownershipTrendNote');
  if (!history.length) {
    emptyTable('positionChangesTable', POSITION_CHANGE_HEADERS, 'No 13F holdings are stored for this company.');
    emptyTable('ownershipTrendTable', OWNERSHIP_TREND_HEADERS, 'No 13F holdings are stored for this company.');
    if (changesNote) changesNote.textContent = positionChangesNote(history, false);
    if (trendNote) trendNote.textContent = ownershipTrendNote(history);
    return history;
  }
  const latest = ownershipHolders(history[history.length - 1].topEntry);
  if (history.length < 2) {
    emptyTable('positionChangesTable', POSITION_CHANGE_HEADERS, 'Position changes need two stored quarters; only one is stored so far.');
  } else {
    const prior = ownershipHolders(history[history.length - 2].topEntry);
    const complete = latest.complete && prior.complete;
    const changes = positionChanges(prior.holders, latest.holders);
    if (changes.length) table('positionChangesTable', POSITION_CHANGE_HEADERS, positionChangeRows(changes, complete));
    else emptyTable('positionChangesTable', POSITION_CHANGE_HEADERS, 'No institutional holders are stored for the two most recent quarters.');
    if (changesNote) changesNote.textContent = positionChangesNote(history, complete);
  }
  if (history.length < 2 && changesNote) changesNote.textContent = positionChangesNote(history, latest.complete);
  table('ownershipTrendTable', OWNERSHIP_TREND_HEADERS, ownershipTrendRows(history));
  if (trendNote) trendNote.textContent = ownershipTrendNote(history);
  return history;
}
let shareholdingData = null;
let shareholdingLoaded = false;
let topHoldersData = null;
let topHoldersLoaded = false;
async function loadShareholding(symbol) {
  // Batch 3c: capture the navigation token — both JSON fetches below can
  // resolve after the user has moved to another ticker.
  const navSeq = profileNavToken();
  const note = document.querySelector('#shareholdingNote');
  // A hung fetch left the ownership tables empty with no error state
  // (batch 2j): each fetch gets a 15 s timeout so it reaches the
  // error path instead of hanging on "Loading…".
  const fetchWithTimeout = async (url) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      return await fetch(url, { cache: 'no-store', signal: controller.signal });
    } finally {
      clearTimeout(timeoutId);
    }
  };
  try {
    if (!shareholdingLoaded) {
      shareholdingData = await loadProfileJson('data/shareholding.json');
      shareholdingLoaded = true;
    }
    if (!isCurrentProfileNav(navSeq)) return;
    const entry = shareholdingData.entries && shareholdingData.entries[symbol];
    if (!entry || entry.institutions_pct == null) {
      emptyTable('shareholdingTable', ['Holder', 'Share'], 'No institutional holdings reported for this company in the latest 13F quarter.');
      emptyTable('topInstitutionsTable', ['#', 'Manager', 'Shares', '%', 'Filing date'], 'No institutional holders reported for this company in the latest 13F quarter.');
      emptyTable('topInsidersTable', ['#', 'Insider', 'Shares', '%', 'Latest Form 4 filing date'], 'No Form 4 insider holdings reported for this company.');
      renderOwnershipHistory(symbol);
      return;
    }
    // Top holders are best-effort: an older deploy may not have the file yet.
    let topEntry = null;
    try {
      if (!topHoldersLoaded) {
        topHoldersData = await loadProfileJson('data/top-holders.json');
        topHoldersLoaded = true;
      }
      if (!isCurrentProfileNav(navSeq)) return;
      topEntry = topHoldersData.entries && topHoldersData.entries[symbol];
    } catch (error) {
      if (!isCurrentProfileNav(navSeq)) return;
      topEntry = null;
    }
    const insiders = topEntry && topEntry.insiders;
    const insidersPct = insiders && insiders.total_pct;
    if (note && shareholdingData.label) {
      let text = topEntry
        ? `Who holds the shares — institutions from SEC Form 13F filings, ${shareholdingData.label}, and insiders from each holder's most recent Form 4. ${fin(entry.filers) == null ? 'An unknown number of' : entry.filers.toLocaleString('en-US')} managers reported ${fmtPct(entry.institutions_pct)} of shares outstanding. A shared-discretion block counts once, attributed to the manager who reported the largest amount; large investment complexes file through several separate entities, so one complex can appear on several rows. Public is the aggregate remainder — no named public holders exist in any filing.`
        : `Who holds the shares, from SEC Form 13F filings — ${shareholdingData.label}. ${fin(entry.filers) == null ? 'An unknown number of' : entry.filers.toLocaleString('en-US')} managers reported ${fmtPct(entry.institutions_pct)} of shares outstanding. Insiders are not in 13F filings, so the public figure includes them.`;
      if (topEntry && insiders && insiders.overlap) text += ` ${insiders.overlap_note || 'Insider holdings overlap across related holders, so no insider total is shown for this company.'}`;
      const dateNote = ownershipDateNote(ownershipHistory(symbol, shareholdingData, topHoldersData), topEntry && topEntry.institutions && topEntry.institutions.top);
      if (dateNote) text += ` ${dateNote}`;
      note.textContent = text;
    }
    table('shareholdingTable', ['Holder', 'Share'], shareholdingSummaryRows(entry.institutions_pct, insidersPct));
    // Dropdown headers carry the same split as the summary table.
    const pctEl = id => document.querySelector(id);
    const instPctEl = pctEl('#holderPctInstitutions');
    if (instPctEl) instPctEl.textContent = fmtPct(entry.institutions_pct);
    const insiderPctEl = pctEl('#holderPctInsiders');
    if (insiderPctEl) insiderPctEl.textContent = insidersPct == null ? '—' : fmtPct(insidersPct);
    const publicPctEl = pctEl('#holderPctPublic');
    if (publicPctEl) publicPctEl.textContent = fmtPct(insidersPct == null ? 1 - entry.institutions_pct : 1 - entry.institutions_pct - insidersPct);
    const instTop = topEntry && topEntry.institutions && topEntry.institutions.top;
    if (instTop && instTop.length) table('topInstitutionsTable', ['#', 'Manager', 'Shares', '%', 'Filing date'], topInstitutionRows(instTop));
    else emptyTable('topInstitutionsTable', ['#', 'Manager', 'Shares', '%', 'Filing date'], topHoldersData ? 'No institutional holders reported for this company in the latest 13F quarter.' : 'Top holder data is still being built — check back soon.');
    const insiderTop = insiders && insiders.top;
    if (insiderTop && insiderTop.length) table('topInsidersTable', ['#', 'Insider', 'Shares', '%', 'Latest Form 4 filing date'], topInsiderRows(insiderTop));
    else emptyTable('topInsidersTable', ['#', 'Insider', 'Shares', '%', 'Latest Form 4 filing date'], topHoldersData ? 'No Form 4 insider holdings reported for this company.' : 'Top holder data is still being built — check back soon.');
    renderOwnershipHistory(symbol);
  } catch (error) {
    if (!isCurrentProfileNav(navSeq)) return;
    emptyTable('shareholdingTable', ['Holder', 'Share'], 'Shareholding data is still being built — check back soon.');
    emptyTable('topInstitutionsTable', ['#', 'Manager', 'Shares', '%', 'Filing date'], 'Shareholding data is still being built — check back soon.');
    emptyTable('topInsidersTable', ['#', 'Insider', 'Shares', '%', 'Latest Form 4 filing date'], 'Shareholding data is still being built — check back soon.');
    renderOwnershipHistory(symbol);
  }
}
// SEC Documents: filing indexes on EDGAR, built from the company's CIK
// (data/cik-map.json, built from the SEC company_tickers list). The
// 10-digit zero-padded CIK is what the classic browse-edgar URLs take;
// the modern browse page takes the plain number.
let cikMapData = null;
let cikMapLoaded = false;
function edgarLinks(cik) {
  // CIK is digits only: strip anything else so it can never break out of
  // the href attribute in the documents table.
  const digits = String(cik).replace(/[^0-9]/g, '');
  const padded = digits.padStart(10, '0');
  const base = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany';
  return [
    ['10-K filings', `${base}&CIK=${padded}&type=10-K&dateb=&owner=include&count=10`],
    ['10-Q filings', `${base}&CIK=${padded}&type=10-Q&dateb=&owner=include&count=10`],
    ['All filings', `https://www.sec.gov/edgar/browse/?CIK=${digits}`],
  ];
}
async function loadDocuments(symbol) {
  // Batch 3c: capture the navigation token — the CIK map fetch can
  // resolve after the user has moved to another ticker.
  const navSeq = profileNavToken();
  try {
    if (!cikMapLoaded) {
      cikMapData = await loadProfileJson('data/cik-map.json');
      cikMapLoaded = true;
    }
    if (!isCurrentProfileNav(navSeq)) return;
    const entry = cikMapData && cikMapData[symbol];
    if (!entry || !entry.cik) {
      emptyTable('documentsTable', ['Document', 'EDGAR'], 'No SEC filing index is available for this ticker.');
      return;
    }
    table('documentsTable', ['Document', 'EDGAR'],
      edgarLinks(entry.cik).map(([label, url]) => [label, { html: `<a href="${url}" target="_blank" rel="noopener noreferrer">View on EDGAR</a>` }]));
  } catch (error) {
    if (!isCurrentProfileNav(navSeq)) return;
    emptyTable('documentsTable', ['Document', 'EDGAR'], 'SEC filing links are unavailable right now.');
  }
}
// Data notes: per-company exceptions in the SEC figures, shown directly
// below the tab bar. Only renders when something is actually off, so
// clean companies get no block at all.
function dataNotesFor(data, nowSec) {
  const notes = [];
  const m = data.metrics || {};
  const annual = data.annual || [];
  const quarterly = data.quarterly || [];
  // Build-time notes from metrics() (stale balance sheet, negative
  // dividends, non-USD) travel with the data.
  if (Array.isArray(m.data_notes)) notes.push(...m.data_notes);
  if (!currencyOf(data)) {
    notes.push('Reporting currency is not stored in this build, so statement tables are labelled in millions without a currency rather than assumed to be USD.');
  }
  // Stale/empty quarterly beside a current TTM period.
  const asOf = fin(data.asOf);
  const refMs = asOf != null && asOf > 0 ? asOf * 1000
    : (fin(nowSec) != null ? nowSec * 1000 : Date.now());
  if (!quarterly.length && m.period_label) {
    notes.push(`No quarterly rows are stored for this company, although trailing figures cover the twelve months to ${m.period_label}; the quarterly tables are empty.`);
  } else if (quarterly.length) {
    const ends = quarterly.map(q => q.end).filter(Boolean).sort();
    const latestEnd = ends[ends.length - 1];
    const latestLabel = quarterly[quarterly.length - 1].label;
    if (latestEnd) {
      const ageDays = Math.floor((refMs - Date.parse(`${latestEnd}T00:00:00Z`)) / 86400000);
      if (ageDays > 270) {
        notes.push(`The latest stored quarter is ${latestLabel} (ended ${fmtDate(latestEnd)}), ${ageDays} days before this build${m.period_label && m.period_label !== latestLabel ? `, while trailing figures cover the twelve months to ${m.period_label}` : ''}. Quarterly tables lag the trailing figures.`);
      }
    }
    const labels = quarterly.map(q => q.label);
    const labelKeys = labels.map(l => parseQuarterLabel(l))
      .filter(Boolean).map(p => p.fy * 4 + p.q);
    const scrambled = labelKeys.some((k, i) => i > 0 && k <= labelKeys[i - 1]);
    if (new Set(labels).size !== labels.length || scrambled) {
      notes.push('Stored quarterly rows contain duplicate or out-of-order quarter labels, so trailing-twelve-month figures are only shown when the last four labels are consecutive.');
    }
  }
  // Stored-file balance anchor (metrics.data_notes covers new builds).
  const periodParsed = parseQuarterLabel(m.period_label);
  const equityYears = annual.filter(r => r && r.equity != null && r.fy != null).map(r => r.fy);
  if (periodParsed && equityYears.length && !Array.isArray(m.data_notes)) {
    const anchor = Math.max(...equityYears);
    if (anchor < periodParsed.fy - 1) {
      notes.push(`The latest reported equity balance is from FY${anchor}, more than one fiscal year behind the trailing period (${m.period_label}); balance-sheet-derived metrics in this stored build may mix periods.`);
    }
  }
  if (data.peer_vintage_mixed || (data.peers || []).some(peer => peer && peer.vintage === 'static build')) {
    notes.push('Peer figures mix live values with build-time static values for peers beyond the live cap; each peer row is not from one snapshot.');
  }
  if (!annual.length) {
    notes.push('No 10-K annual history is available for this company, so the ten-year Profit & loss, Balance sheet, Cash flow and Ratios tables are empty.');
  }
  if (m.period_label) {
    notes.push(`Trailing figures cover the twelve months to ${m.period_label}.`);
  }
  notes.push('Share-price charts are split-adjusted; they exclude dividends and are not total return.');
  const opMissingAnnual = annual.length && annual.every(r => r.operating_income == null);
  const opMissingQuarterly = quarterly.length && quarterly.every(q => q.operating_income == null);
  if (opMissingAnnual || opMissingQuarterly) {
    notes.push('Operating income is not reported by this company in its SEC filings. The Operating income rows, and the operating-margin and return-on-capital ratios that depend on it, show —.');
  }
  const negRev = quarterly.filter(q => q.revenue != null && q.revenue < 0);
  if (negRev.length) {
    const shown = negRev.map(q => `${q.label}: ${fmtMillions(q.revenue)}M`).join(', ');
    notes.push(`Quarterly revenue shows a negative figure (${shown}). Revenue can't be negative — the fourth quarter is calculated as the full year minus the first three quarters, and the yearly and quarterly figures can come from different restated versions of this company's filings after a spin-off, merger or divestiture.`);
  }
  if (annual.length) {
    const missing = [];
    if (annual.every(r => r.cfo == null)) missing.push('operating cash flow');
    if (annual.every(r => r.capex == null)) missing.push('capital expenditure');
    if (annual.every(r => r.fcf == null)) missing.push('free cash flow');
    if (missing.length) {
      notes.push(`Cash flow: ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not reported under the labels this screener reads, so the row shows —.`);
    }
    if (negRev.length) {
      const negCfoYears = annual.filter(r => r.cfo != null && r.cfo < 0).map(r => `FY${r.fy}`);
      if (negCfoYears.length) {
        notes.push(`Operating cash flow is also negative in ${negCfoYears.join(', ')}. Those years come from the company's latest restated filings.`);
      }
    }
  }
  if (m.cap == null) {
    notes.push("Market cap is blank because the share count isn't reported in this company's filings.");
  }
  return notes;
}
function renderDataNotes(data) {
  const box = document.querySelector('#dataNotes');
  const list = document.querySelector('#dataNotesList');
  if (!box || !list) return;
  const notes = dataNotesFor(data);
  // Notes are built from filing data (quarter labels, figures), so render
  // them as text, never as HTML.
  list.textContent = '';
  notes.forEach(n => { const li = document.createElement('li'); li.textContent = n; list.appendChild(li); });
  box.hidden = !notes.length;
  if (notes.length) lucide.createIcons();
}
// Half-yearly derivation: flows sum the two quarters, balances take
// the later quarter's (half-end) value. Only halves with both quarters
// reported are shown; a half with a missing quarter is skipped, never
// estimated. EPS sums the quarters.
const HALF_FLOW_FIELDS = ['revenue', 'cogs', 'expenses', 'operating_income', 'other_income', 'interest', 'depreciation', 'pbt', 'tax', 'net_income', 'eps', 'cfo', 'capex', 'fcf', 'dividends'];
const HALF_STOCK_FIELDS = ['cash', 'assets', 'debt', 'equity', 'curr_assets', 'curr_liab', 'receivables', 'inventory', 'payables'];
function halfYearly(quarterly) {
  const byFy = {};
  for (const q of quarterly || []) {
    const m = /^Q([1-4]) FY(\d{4})$/.exec(q.label || '');
    if (!m) continue;
    (byFy[m[2]] = byFy[m[2]] || {})[Number(m[1])] = q;
  }
  const halves = [];
  for (const fy of Object.keys(byFy).sort()) {
    for (const [half, qs] of [['H1', [1, 2]], ['H2', [3, 4]]]) {
      const a = byFy[fy][qs[0]];
      const b = byFy[fy][qs[1]];
      if (!a || !b) continue;
      const sum = field => (a[field] != null && b[field] != null) ? a[field] + b[field] : null;
      const entry = { label: `${half} FY${fy}` };
      for (const field of HALF_FLOW_FIELDS) entry[field] = sum(field);
      for (const field of HALF_STOCK_FIELDS) entry[field] = b[field] != null ? b[field] : null;
      halves.push(entry);
    }
  }
  return halves;
}
function halfYearlyRatios(halves) {
  // Ratios for half-year periods, recomputed from the half-yearly
  // flows and half-end balances. Returns and turnover use trailing
  // flows (the current half plus the immediately preceding half);
  // a half whose preceding half is missing — a skipped half-year in
  // the quarters — gets no trailing figure, never an estimate.
  const byKey = {};
  for (const h of halves) {
    const m = /^H([12]) FY(\d{4})$/.exec(h.label || '');
    if (m) byKey[`${m[2]}-H${m[1]}`] = h;
  }
  const prevHalf = h => {
    const m = /^H([12]) FY(\d{4})$/.exec(h.label || '');
    if (!m) return null;
    return m[1] === '1' ? byKey[`${Number(m[2]) - 1}-H2`] || null : byKey[`${m[2]}-H1`] || null;
  };
  const trailing = (h, field) => {
    const p = prevHalf(h);
    if (!p || h[field] == null || p[field] == null) return null;
    return h[field] + p[field];
  };
  return halves.map(h => {
    const ttmRev = trailing(h, 'revenue');
    const ttmNi = trailing(h, 'net_income');
    const ttmEbit = trailing(h, 'operating_income');
    const ttmCogs = trailing(h, 'cogs');
    // Phase 4 trailing figures: NOPAT from trailing EBIT and the
    // trailing effective tax rate, EBITDA from trailing EBIT plus
    // trailing depreciation, FCF from trailing CFO minus capex.
    const ttmPbt = trailing(h, 'pbt');
    const ttmTax = trailing(h, 'tax');
    const ttmCfo = trailing(h, 'cfo');
    const ttmCapex = trailing(h, 'capex');
    const ttmDepr = trailing(h, 'depreciation');
    const ttmFcf = (ttmCfo != null && ttmCapex != null) ? ttmCfo - ttmCapex : null;
    const ttmEbitda = (ttmEbit != null && ttmDepr != null) ? ttmEbit + ttmDepr : null;
    const ttmNopat = (ttmEbit != null && ttmPbt != null && ttmTax != null && ttmPbt > 0) ? ttmEbit * (1 - ttmTax / ttmPbt) : null;
    // Day-count ratios use the same trailing basis as the returns above.
    const debtor_d = (h.receivables != null && ttmRev) ? h.receivables / ttmRev * 365 : null;
    const inventory_d = (h.inventory != null && ttmCogs) ? h.inventory / ttmCogs * 365 : null;
    const payable_d = (h.payables != null && ttmCogs) ? h.payables / ttmCogs * 365 : null;
    return {
      label: h.label,
      opm: (h.operating_income != null && h.revenue) ? h.operating_income / h.revenue : null,
      net_margin: (h.net_income != null && h.revenue) ? h.net_income / h.revenue : null,
      roe: (ttmNi != null && h.equity) ? ttmNi / h.equity : null,
      roce: (ttmEbit != null && h.equity && h.debt != null) ? ttmEbit / (h.equity + h.debt) : null,
      roic: (ttmNopat != null && h.equity && h.debt != null && (h.equity + h.debt) > 0) ? ttmNopat / (h.equity + h.debt) : null,
      fcf_margin: (ttmFcf != null && ttmRev) ? ttmFcf / ttmRev : null,
      cash_conversion: (ttmCfo != null && ttmNi != null && ttmNi > 0) ? ttmCfo / ttmNi : null,
      net_debt_ebitda: (h.debt != null && h.cash != null && ttmEbitda != null && ttmEbitda > 0) ? (h.debt - h.cash) / ttmEbitda : null,
      debt_equity: (h.debt != null && h.equity) ? h.debt / h.equity : null,
      current_ratio: (h.curr_assets && h.curr_liab) ? h.curr_assets / h.curr_liab : null,
      asset_turnover: (ttmRev != null && h.assets) ? ttmRev / h.assets : null,
      debtor_days: debtor_d,
      inventory_days: inventory_d,
      payable_days: payable_d,
      working_capital_days: (h.curr_assets != null && h.curr_liab != null && ttmRev) ? (h.curr_assets - h.curr_liab) / ttmRev * 365 : null,
      ccc: (debtor_d != null && inventory_d != null && payable_d != null) ? debtor_d + inventory_d - payable_d : null,
    };
  });
}
let profitData = null;
// Quarter-label arithmetic: TTM/growth windows must be label-
// consecutive. Stored quarterly arrays can be scrambled or carry
// duplicate labels (FDX/FDXF/FERG shape), so slice(-4) summed the
// wrong quarters. Dedupe by label (last occurrence wins), sort by
// label, and require the last n labels to be consecutive quarters.
function parseQuarterLabel(label) {
  const m = /^Q([1-4]) FY(\d{4})$/.exec(label || '');
  return m ? { fy: Number(m[2]), q: Number(m[1]) } : null;
}
function consecutiveQuarters(quarterly, n) {
  const byKey = {};
  for (const row of quarterly || []) {
    const parsed = parseQuarterLabel(row && row.label);
    if (parsed) byKey[parsed.fy * 4 + parsed.q] = row;
  }
  const keys = Object.keys(byKey).map(Number).sort((a, b) => a - b);
  if (keys.length < n) return null;
  const last = keys.slice(-n);
  for (let i = 1; i < last.length; i++) {
    if (last[i] !== last[i - 1] + 1) return null;
  }
  return last.map(k => byKey[k]);
}
// Trailing twelve months from the last four consecutive quarters. A
// figure is null unless all four quarters report it — never
// estimated from fewer or non-consecutive quarters.
function ttmFor(quarterly) {
  const last4 = consecutiveQuarters(quarterly, 4);
  if (!last4) return null;
  const sum = field => last4.every(q => q[field] != null) ? last4.reduce((a, q) => a + q[field], 0) : null;
  return { revenue: sum('revenue'), cogs: sum('cogs'), expenses: sum('expenses'), operating_income: sum('operating_income'), other_income: sum('other_income'), interest: sum('interest'), depreciation: sum('depreciation'), pbt: sum('pbt'), tax: sum('tax'), net_income: sum('net_income'), eps: sum('eps') };
}
// TTM cash flow: sum of the last four reported quarters. A figure is
// null unless all four quarters report it — never estimated.
function ttmCashflow(quarterly) {
  const last4 = consecutiveQuarters(quarterly, 4);
  if (!last4) return null;
  const sum = field => last4.every(q => q[field] != null) ? last4.reduce((a, q) => a + q[field], 0) : null;
  return { label: 'TTM', cfo: sum('cfo'), capex: sum('capex'), fcf: sum('fcf'), dividends: sum('dividends') };
}
// TTM ratios, recomputed from TTM flows over the latest quarter-end
// balances (the same trailing basis as the half-yearly ratios). Null
// when fewer than four quarters are reported.
function ttmRatios(quarterly) {
  const ttm = ttmFor(quarterly);
  const window4 = consecutiveQuarters(quarterly, 4);
  const latest = window4 ? window4[window4.length - 1] : null;
  if (!ttm || !latest) return null;
  const ttmRev = ttm.revenue, ttmNi = ttm.net_income, ttmEbit = ttm.operating_income, ttmCogs = ttm.cogs;
  // Phase 4 trailing figures, same basis as the half-yearly ratios.
  const cf = ttmCashflow(quarterly);
  const ttmCfo = cf ? cf.cfo : null;
  const ttmFcf = cf ? cf.fcf : null;
  const ttmEbitda = (ttmEbit != null && ttm.depreciation != null) ? ttmEbit + ttm.depreciation : null;
  const ttmNopat = (ttmEbit != null && ttm.pbt != null && ttm.tax != null && ttm.pbt > 0) ? ttmEbit * (1 - ttm.tax / ttm.pbt) : null;
  const debtor_d = (latest.receivables != null && ttmRev) ? latest.receivables / ttmRev * 365 : null;
  const inventory_d = (latest.inventory != null && ttmCogs) ? latest.inventory / ttmCogs * 365 : null;
  const payable_d = (latest.payables != null && ttmCogs) ? latest.payables / ttmCogs * 365 : null;
  return {
    label: 'TTM',
    opm: (ttmEbit != null && ttmRev) ? ttmEbit / ttmRev : null,
    net_margin: (ttmNi != null && ttmRev) ? ttmNi / ttmRev : null,
    roe: (ttmNi != null && latest.equity) ? ttmNi / latest.equity : null,
    roce: (ttmEbit != null && latest.equity && latest.debt != null) ? ttmEbit / (latest.equity + latest.debt) : null,
    roic: (ttmNopat != null && latest.equity && latest.debt != null && (latest.equity + latest.debt) > 0) ? ttmNopat / (latest.equity + latest.debt) : null,
    fcf_margin: (ttmFcf != null && ttmRev) ? ttmFcf / ttmRev : null,
    cash_conversion: (ttmCfo != null && ttmNi != null && ttmNi > 0) ? ttmCfo / ttmNi : null,
    net_debt_ebitda: (latest.debt != null && latest.cash != null && ttmEbitda != null && ttmEbitda > 0) ? (latest.debt - latest.cash) / ttmEbitda : null,
    debt_equity: (latest.debt != null && latest.equity) ? latest.debt / latest.equity : null,
    current_ratio: (latest.curr_assets && latest.curr_liab) ? latest.curr_assets / latest.curr_liab : null,
    asset_turnover: (ttmRev != null && latest.assets) ? ttmRev / latest.assets : null,
    debtor_days: debtor_d,
    inventory_days: inventory_d,
    payable_days: payable_d,
    working_capital_days: (latest.curr_assets != null && latest.curr_liab != null && ttmRev) ? (latest.curr_assets - latest.curr_liab) / ttmRev * 365 : null,
    ccc: (debtor_d != null && inventory_d != null && payable_d != null) ? debtor_d + inventory_d - payable_d : null,
  };
}
// Latest quarter vs the same quarter a year ago (YoY) and vs the prior
// quarter (QoQ), from reported figures only. A growth figure is null
// when either side is missing or the base is zero.
function growthFor(quarterly) {
  const qs = quarterly || [];
  if (!qs.length) return null;
  const sorted = consecutiveQuarters(qs, 1) ? [...qs].filter(q => parseQuarterLabel(q.label)).sort((a, b) => {
    const pa = parseQuarterLabel(a.label), pb = parseQuarterLabel(b.label);
    return (pa.fy * 4 + pa.q) - (pb.fy * 4 + pb.q);
  }) : qs;
  const latest = sorted[sorted.length - 1];
  const prevRow = sorted.length > 1 ? sorted[sorted.length - 2] : null;
  const lp = parseQuarterLabel(latest.label);
  const pp = prevRow && parseQuarterLabel(prevRow.label);
  const prev = (lp && pp && (lp.fy * 4 + lp.q) - (pp.fy * 4 + pp.q) === 1) ? prevRow : null;
  const m = /^Q([1-4]) FY(\d{4})$/.exec(latest.label || '');
  const yearAgo = m ? qs.find(q => q.label === `Q${m[1]} FY${Number(m[2]) - 1}`) : null;
  const growth = (cur, base) => (cur != null && base != null && base !== 0) ? (cur - base) / base : null;
  const one = field => ({
    yoy: yearAgo ? growth(latest[field], yearAgo[field]) : null,
    qoq: prev ? growth(latest[field], prev[field]) : null,
    yoyLabel: yearAgo ? `${latest.label} vs ${yearAgo.label}` : null,
    qoqLabel: prev ? `${latest.label} vs ${prev.label}` : null,
  });
  return { latest: latest.label, revenue: one('revenue'), net_income: one('net_income'), eps: one('eps') };
}
function profitRowsFor(period) {
  const { annual, quarterly } = profitData || { annual: [], quarterly: [] };
  // A fuller P&L row only appears when at least one period reports
  // the figure — companies that never report it get no empty row.
  // Tax % is the reported income-tax expense over profit before tax.
  const has = (list, field) => list.some(r => r[field] != null);
  const taxRow = list => ['Tax %', ...list.map(r => (r.tax != null && r.pbt) ? fmtPct(r.tax / r.pbt) : '—')];
  const fullerRows = list => [
    ...(has(list, 'expenses') ? [['Expenses', ...list.map(r => fmtMillions(r.expenses))]] : []),
    ['Operating income', ...list.map(r => fmtMillions(r.operating_income))],
    ...(has(list, 'other_income') ? [['Other income', ...list.map(r => fmtMillions(r.other_income))]] : []),
    ...(has(list, 'interest') ? [['Interest', ...list.map(r => fmtMillions(r.interest))]] : []),
    ...(has(list, 'depreciation') ? [['Depreciation', ...list.map(r => fmtMillions(r.depreciation))]] : []),
    ...(has(list, 'pbt') ? [['Profit before tax', ...list.map(r => fmtMillions(r.pbt))]] : []),
    ...(has(list, 'tax') ? [taxRow(list)] : []),
  ];
  if (period === 'quarter') {
    if (!quarterly.length) return null;
    return { headers: ['Metric', ...quarterly.map(q => q.label)], rows: [
      ['Revenue', ...quarterly.map(q => fmtMillions(q.revenue))],
      ...fullerRows(quarterly),
      ['Net income', ...quarterly.map(q => fmtMillions(q.net_income))],
      ['EPS (net income / shares)', ...quarterly.map(q => fmtDollars(q.eps))],
      ['Operating margin', ...quarterly.map(q => (q.operating_income != null && q.revenue) ? fmtPct(q.operating_income / q.revenue) : '—')]] };
  }
  if (period === 'half') {
    const halves = halfYearly(quarterly);
    if (!halves.length) return null;
    return { headers: ['Metric', ...halves.map(h => h.label)], rows: [
      ['Revenue', ...halves.map(h => fmtMillions(h.revenue))],
      ...fullerRows(halves),
      ['Net income', ...halves.map(h => fmtMillions(h.net_income))],
      ['EPS (net income / shares)', ...halves.map(h => fmtDollars(h.eps))],
      ['Operating margin', ...halves.map(h => (h.operating_income != null && h.revenue) ? fmtPct(h.operating_income / h.revenue) : '—')]] };
  }
  if (period === 'ttm') {
    const ttm = ttmFor(quarterly);
    if (!ttm) return null;
    const col = field => fmtMillions(ttm[field]);
    return { headers: ['Metric', 'TTM'], rows: [
      ['Revenue', col('revenue')],
      ...(has(quarterly, 'cogs') ? [['Cost of revenue', col('cogs')]] : []),
      ...(has(quarterly, 'expenses') ? [['Expenses', col('expenses')]] : []),
      ['Operating income', col('operating_income')],
      ...(has(quarterly, 'other_income') ? [['Other income', col('other_income')]] : []),
      ...(has(quarterly, 'interest') ? [['Interest', col('interest')]] : []),
      ...(has(quarterly, 'depreciation') ? [['Depreciation', col('depreciation')]] : []),
      ...(has(quarterly, 'pbt') ? [['Profit before tax', col('pbt')]] : []),
      ...(has(quarterly, 'tax') ? [['Tax %', (ttm.tax != null && ttm.pbt) ? fmtPct(ttm.tax / ttm.pbt) : '—']] : []),
      ['Net income', col('net_income')],
      ['EPS (net income / shares)', fmtDollars(ttm.eps)],
      ['Operating margin', (ttm.operating_income != null && ttm.revenue) ? fmtPct(ttm.operating_income / ttm.revenue) : '—'],
    ]};
  }
  if (!annual.length) return null;
  // The TTM column sits alongside the annual columns: the sum of the
  // last four reported quarters. Quarterly advertising is not reported,
  // so that cell is always blank.
  const ttm = ttmFor(quarterly);
  const ttmVal = field => (ttm ? ttm[field] : null);
  const hasTtm = field => has(annual, field) || ttmVal(field) != null;
  return { headers: ['Metric', ...annual.map(r => `FY${r.fy}`), 'TTM'], rows: [
    ['Revenue', ...annual.map(r => fmtMillions(r.revenue)), fmtMillions(ttmVal('revenue'))],
    ...(hasTtm('cogs') ? [['Cost of revenue', ...annual.map(r => fmtMillions(r.cogs)), fmtMillions(ttmVal('cogs'))]] : []),
    ...(hasTtm('expenses') ? [['Expenses', ...annual.map(r => fmtMillions(r.expenses)), fmtMillions(ttmVal('expenses'))]] : []),
    ['Operating income', ...annual.map(r => fmtMillions(r.operating_income)), fmtMillions(ttmVal('operating_income'))],
    ...(hasTtm('other_income') ? [['Other income', ...annual.map(r => fmtMillions(r.other_income)), fmtMillions(ttmVal('other_income'))]] : []),
    ...(hasTtm('interest') ? [['Interest', ...annual.map(r => fmtMillions(r.interest)), fmtMillions(ttmVal('interest'))]] : []),
    ...(hasTtm('depreciation') ? [['Depreciation', ...annual.map(r => fmtMillions(r.depreciation)), fmtMillions(ttmVal('depreciation'))]] : []),
    ...(hasTtm('pbt') ? [['Profit before tax', ...annual.map(r => fmtMillions(r.pbt)), fmtMillions(ttmVal('pbt'))]] : []),
    ...(hasTtm('tax') ? [['Tax %', ...annual.map(r => (r.tax != null && r.pbt) ? fmtPct(r.tax / r.pbt) : '—'), (ttmVal('tax') != null && ttmVal('pbt')) ? fmtPct(ttmVal('tax') / ttmVal('pbt')) : '—']] : []),
    ['Net income', ...annual.map(r => fmtMillions(r.net_income)), fmtMillions(ttmVal('net_income'))],
    ['EPS (net income / shares)', ...annual.map(r => fmtDollars(r.eps)), fmtDollars(ttmVal('eps'))],
    ...(annual.some(r => r.advertising != null) ? [['Advertising expense', ...annual.map(r => fmtMillions(r.advertising)), '—']] : []),
  ]};
}
function renderProfit(period) {
  const years = (profitData && profitData.annual.length) || 10;
  const copy = {
    yearly: ['ANNUAL HISTORY', `Last ${years} reported financial years, ${currencyUnitLabel(profitData)}. TTM is the sum of the last four reported quarters.`],
    half: ['HALF-YEARLY', `Half-year totals derived from reported quarters, ${currencyUnitLabel(profitData)}. Only halves with both quarters reported are shown.`],
    quarter: ['LAST 12 QUARTERS', `Quarter-by-quarter operating performance, ${currencyUnitLabel(profitData)}.`],
    ttm: ['TRAILING TWELVE MONTHS', `Sum of the last four reported quarters, ${currencyUnitLabel(profitData)}.`],
  }[period];
  const eyebrow = document.querySelector('#profitEyebrow');
  const subtitle = document.querySelector('#profitSubtitle');
  if (eyebrow) eyebrow.textContent = copy[0];
  if (subtitle) subtitle.textContent = copy[1];
  // A period switch rebuilds the columns, so any column sort is reset.
  statementSort['profitTable'] = null;
  const built = profitRowsFor(period);
  if (built) storeStatementTable('profitTable', built);
  else emptyTable('profitTable', ['Metric'], period === 'yearly' ? 'No 10-K annuals filed yet for this company, so the annual history is not available.' : 'No complete periods reported for this company yet.');
  document.querySelectorAll('#profitPeriodSwitch button').forEach(btn => btn.classList.toggle('selected', btn.dataset.period === period));
}
let periodData = null;
function balanceRowsFor(period) {
  const { annual, quarterly } = periodData || { annual: [], quarterly: [] };
  const rows = list => [
    ['Cash & equivalents', ...list.map(r => fmtMillions(r.cash))],
    ['Total assets', ...list.map(r => fmtMillions(r.assets))],
    ['Total debt', ...list.map(r => fmtMillions(r.debt))],
    ['Accounts payable', ...list.map(r => fmtMillions(r.payables))],
    ['Shareholders equity', ...list.map(r => fmtMillions(r.equity))],
  ];
  if (period === 'quarter') {
    if (!quarterly.length) return null;
    return { headers: ['Metric', ...quarterly.map(q => q.label)], rows: rows(quarterly) };
  }
  if (period === 'half') {
    const halves = halfYearly(quarterly);
    if (!halves.length) return null;
    return { headers: ['Metric', ...halves.map(h => h.label)], rows: rows(halves) };
  }
  if (period === 'ttm') {
    // Balance-sheet figures are point-in-time, so the TTM view is the
    // latest quarter-end balances.
    const latest = quarterly[quarterly.length - 1];
    if (!latest) return null;
    return { headers: ['Metric', latest.label], rows: rows([latest]) };
  }
  if (!annual.length) return null;
  // The Latest Q column sits alongside the annual columns: the most
  // recent reported quarter's balances. For a Q4 latest quarter it
  // matches the last annual column — both are the year-end balance.
  const latest = quarterly[quarterly.length - 1];
  if (!latest) return { headers: ['Metric', ...annual.map(r => `FY${r.fy}`)], rows: rows(annual) };
  return { headers: ['Metric', ...annual.map(r => `FY${r.fy}`), latest.label], rows: rows([...annual, latest]) };
}
function cashflowRowsFor(period) {
  const { annual, quarterly } = periodData || { annual: [], quarterly: [] };
  const rows = list => [
    ['Cash from operations', ...list.map(r => fmtMillions(r.cfo))],
    ['Capital expenditure', ...list.map(r => fmtMillions(r.capex))],
    ['Free cash flow', ...list.map(r => fmtMillions(r.fcf))],
    ['Dividends paid', ...list.map(r => fmtMillions(r.dividends))],
  ];
  if (period === 'quarter') {
    if (!quarterly.length) return null;
    return { headers: ['Metric', ...quarterly.map(q => q.label)], rows: rows(quarterly) };
  }
  if (period === 'half') {
    const halves = halfYearly(quarterly);
    if (!halves.length) return null;
    return { headers: ['Metric', ...halves.map(h => h.label)], rows: rows(halves) };
  }
  if (period === 'ttm') {
    const ttm = ttmCashflow(quarterly);
    if (!ttm) return null;
    return { headers: ['Metric', 'TTM'], rows: rows([ttm]) };
  }
  if (!annual.length) return null;
  // The Latest Q column sits alongside the annual columns: the most
  // recent reported quarter's cash flow.
  const latest = quarterly[quarterly.length - 1];
  if (!latest) return { headers: ['Metric', ...annual.map(r => `FY${r.fy}`)], rows: rows(annual) };
  return { headers: ['Metric', ...annual.map(r => `FY${r.fy}`), latest.label], rows: rows([...annual, latest]) };
}
function ratiosRowsFor(period) {
  const { annual, quarterly, ratios, quarterly_ratios } = periodData || { annual: [], quarterly: [], ratios: [], quarterly_ratios: [] };
  const rows = list => [
    ['Return on equity', ...list.map(r => fmtPct(r.roe))],
    ['Return on capital employed', ...list.map(r => fmtPct(r.roce))],
    ['Return on invested capital', ...list.map(r => fmtPct(r.roic))],
    ['FCF margin', ...list.map(r => fmtPct(r.fcf_margin))],
    ['Cash conversion', ...list.map(r => r.cash_conversion == null ? '—' : `${r.cash_conversion.toFixed(2)}x`)],
    ['Net debt / EBITDA', ...list.map(r => r.net_debt_ebitda == null ? '—' : `${r.net_debt_ebitda.toFixed(1)}x`)],
    ['Operating margin', ...list.map(r => fmtPct(r.opm))],
    ['Net margin', ...list.map(r => fmtPct(r.net_margin))],
    ['Debt / equity', ...list.map(r => fmtNum(r.debt_equity))],
    ['Current ratio', ...list.map(r => fmtNum(r.current_ratio))],
    ['Asset turnover', ...list.map(r => fmtNum(r.asset_turnover))],
    ['Debtor days', ...list.map(r => fmtDays(r.debtor_days))],
    ['Inventory days', ...list.map(r => fmtDays(r.inventory_days))],
    ['Days payable', ...list.map(r => fmtDays(r.payable_days))],
    ['Working capital days', ...list.map(r => fmtDays(r.working_capital_days))],
    ['Cash conversion cycle', ...list.map(r => fmtDays(r.ccc))],
  ];
  if (period === 'quarter') {
    if (!quarterly_ratios.length) return null;
    return { headers: ['Ratio', ...quarterly_ratios.map(r => r.label)], rows: rows(quarterly_ratios) };
  }
  if (period === 'half') {
    const halves = halfYearlyRatios(halfYearly(quarterly));
    if (!halves.length) return null;
    return { headers: ['Ratio', ...halves.map(h => h.label)], rows: rows(halves) };
  }
  if (period === 'ttm') {
    const ttm = ttmRatios(quarterly);
    if (!ttm) return null;
    return { headers: ['Ratio', 'TTM'], rows: rows([ttm]) };
  }
  if (!annual.length) return null;
  const built = rows(ratios);
  // Advertising expense only shows for filers that break it out in
  // their 10-K; the rest get no row, never a made-up number. Quarterly
  // advertising is not reported, so the row is yearly only.
  if (ratios.some(r => r.ad_pct != null)) built.push(['Ad spend / revenue', ...ratios.map(r => fmtPct(r.ad_pct))]);
  // SBC and the share-count change are annual disclosures too: SBC is
  // reported per fiscal year, and the share change needs last year's
  // count. Both rows appear only when at least one year reports them.
  if (ratios.some(r => r.sbc_pct != null)) built.push(['SBC / revenue', ...ratios.map(r => fmtPct(r.sbc_pct))]);
  if (ratios.some(r => r.shares_change != null)) built.push(['Share count change', ...ratios.map(r => fmtPct(r.shares_change))]);
  return { headers: ['Ratio', ...annual.map(r => `FY${r.fy}`)], rows: built };
}
function renderPeriodSection(period, tableId, switchId, eyebrowId, subtitleId, copy, rowsFor) {
  const [eyebrow, subtitle] = copy[period];
  const eyebrowEl = document.querySelector(`#${eyebrowId}`);
  const subtitleEl = document.querySelector(`#${subtitleId}`);
  if (eyebrowEl) eyebrowEl.textContent = eyebrow;
  if (subtitleEl) subtitleEl.textContent = subtitle;
  // A period switch rebuilds the columns, so any column sort is reset.
  statementSort[tableId] = null;
  const built = rowsFor(period);
  if (built) storeStatementTable(tableId, built);
  else emptyTable(tableId, [tableId === 'ratiosTable' ? 'Ratio' : 'Metric'], period === 'yearly' ? 'No 10-K annuals filed yet for this company, so the annual history is not available.' : 'No complete periods reported for this company yet.');
  document.querySelectorAll(`#${switchId} button`).forEach(btn => btn.classList.toggle('selected', btn.dataset.period === period));
}
function renderBalance(period) {
  const years = (periodData && periodData.annual.length) || 10;
  renderPeriodSection(period, 'balanceTable', 'balancePeriodSwitch', 'balanceEyebrow', 'balanceSubtitle', {
    yearly: ['ANNUAL HISTORY', `Last ${years} reported financial years, ${currencyUnitLabel(periodData)}. Latest Q is the most recent reported quarter.`],
    half: ['HALF-YEARLY', `Half-end balances from reported quarters, ${currencyUnitLabel(periodData)}. Only halves with both quarters reported are shown.`],
    quarter: ['LAST 12 QUARTERS', `Quarter-end balances, ${currencyUnitLabel(periodData)}.`],
    ttm: ['TRAILING TWELVE MONTHS', `Balance-sheet figures are point-in-time, so TTM shows the latest quarter-end balances, ${currencyUnitLabel(periodData)}.`],
  }, balanceRowsFor);
}
// --- Earnings quality (Phase 8): one row per fiscal year (last five
// with data) — net income, operating cash flow, free cash flow, cash
// conversion (CFO / net income) and the accruals ratio ((net income -
// CFO) / average assets). A year with a missing input leaves that cell
// unknown, never zero. Pure: no DOM, no network.
function earningsQualityRows(annual) {
  const all = (annual || []).filter(r => r && r.fy != null);
  const computed = all.map((r, i) => {
    const prev = i > 0 ? all[i - 1] : null;
    const avgAssets = (prev && prev.assets != null && r.assets != null) ? (prev.assets + r.assets) / 2 : null;
    return {
      fy: r.fy,
      netIncome: r.net_income,
      cfo: r.cfo,
      fcf: r.fcf,
      conversion: (r.cfo != null && r.net_income) ? r.cfo / r.net_income : null,
      accruals: (r.net_income != null && r.cfo != null && avgAssets) ? (r.net_income - r.cfo) / avgAssets : null,
    };
  });
  return computed.slice(-5);
}
function renderEarningsQuality(data) {
  const rows = earningsQualityRows(data.annual || []);
  // Batch 3c: this note used to share the earnings-history note's id, so
  // writing it wrote the history note instead. It has its own id now.
  const note = document.querySelector('#earningsQualityNote');
  if (!rows.length) {
    emptyTable('earningsTable', ['Metric'], 'No annual filings reported for this company yet.');
    if (note) note.textContent = '';
    return;
  }
  const labels = rows.map(r => `FY ${r.fy}`);
  table('earningsTable', ['Metric', ...labels],
    [['Net income', ...rows.map(r => fmtMillions(r.netIncome))],
     ['Operating cash flow', ...rows.map(r => fmtMillions(r.cfo))],
     ['Free cash flow', ...rows.map(r => fmtMillions(r.fcf))],
     ['Cash conversion', ...rows.map(r => r.conversion == null ? '—' : `${r.conversion.toFixed(2)}x`)],
     ['Accruals ratio', ...rows.map(r => fmtPct(r.accruals))]]);
  if (note) {
    const covered = rows.filter(r => r.conversion != null && r.conversion >= 1).length;
    const accruals = rows.map(r => r.accruals).filter(v => v != null);
    const avgAccruals = accruals.length ? accruals.reduce((a, b) => a + b, 0) / accruals.length : null;
    const ttmConversion = ((data && data.metrics) || {}).cash_conversion_ttm;
    note.textContent = `Operating cash flow covered net income in ${covered} of the last ${rows.length} years.`
      + (avgAccruals == null ? '' : ` Average accruals ratio ${fmtPct(avgAccruals)}.`)
      + (ttmConversion == null ? '' : ` Trailing twelve months: operating cash flow was ${ttmConversion.toFixed(2)}x net income.`);
  }
}
// --- Risk measures (Phase 8): leverage, interest cover and debt
// burden from the latest reported year, with the debt/equity of three
// years ago for the trend. A measure with a missing input is null,
// never zero. Pure: no DOM, no network.
function riskMeasures(annual) {
  const all = (annual || []).filter(r => r && r.fy != null);
  const latest = all[all.length - 1];
  if (!latest) return null;
  const threeAgo = all.length >= 4 ? all[all.length - 4] : null;
  const netDebt = (latest.debt != null && latest.cash != null) ? latest.debt - latest.cash : null;
  return {
    fy: latest.fy,
    debtEquity: (latest.debt != null && latest.equity) ? latest.debt / latest.equity : null,
    debtEquity3y: (threeAgo && threeAgo.debt != null && threeAgo.equity) ? threeAgo.debt / threeAgo.equity : null,
    interestCoverage: (latest.operating_income != null && latest.interest) ? latest.operating_income / latest.interest : null,
    netDebt,
    debtToFcf: (netDebt != null && latest.fcf != null && latest.fcf > 0) ? netDebt / latest.fcf : null,
    netDebtEbitda: (netDebt != null && latest.operating_income != null && latest.depreciation != null
      && (latest.operating_income + latest.depreciation) > 0)
      ? netDebt / (latest.operating_income + latest.depreciation) : null,
    cashToDebt: (latest.cash != null && latest.debt) ? latest.cash / latest.debt : null,
  };
}
// --- Dividends (Phase 8): one row per fiscal year (last five with
// data) — dividends paid, the payout ratio (dividends / net income)
// and the free-cash-flow payout (dividends / FCF). A year with a
// missing input leaves that cell unknown, never zero. Pure.
function dividendRows(annual) {
  const all = (annual || []).filter(r => r && r.fy != null);
  return all.slice(-5).map(r => ({
    fy: r.fy,
    dividends: r.dividends,
    payout: (r.dividends != null && r.net_income) ? r.dividends / r.net_income : null,
    fcfPayout: (r.dividends != null && r.fcf != null && r.fcf > 0) ? r.dividends / r.fcf : null,
  }));
}
function renderDividends(data) {
  const rows = dividendRows(data.annual || []);
  const note = document.querySelector('#dividendsNote');
  if (!rows.length) {
    emptyTable('dividendsTable', ['Metric'], 'No annual filings reported for this company yet.');
    if (note) note.textContent = '';
    return;
  }
  const labels = rows.map(r => `FY ${r.fy}`);
  table('dividendsTable', ['Metric', ...labels],
    [['Dividends paid', ...rows.map(r => fmtMillions(r.dividends))],
     ['Payout ratio', ...rows.map(r => fmtPct(r.payout))],
     ['Free-cash-flow payout', ...rows.map(r => fmtPct(r.fcfPayout))]]);
  if (note) {
    const paid = rows.filter(r => r.dividends != null && r.dividends > 0).length;
    const payouts = rows.map(r => r.payout).filter(v => v != null);
    const avgPayout = payouts.length ? payouts.reduce((a, b) => a + b, 0) / payouts.length : null;
    note.textContent = `Dividends paid in ${paid} of the last ${rows.length} years.`
      + (avgPayout == null ? '' : ` Average payout ratio ${fmtPct(avgPayout)}.`);
  }
}
function renderRisks(data) {
  const m = riskMeasures(data.annual || []);
  const note = document.querySelector('#risksNote');
  if (!m) {
    emptyTable('risksTable', ['Measure', 'Value'], 'No annual filings reported for this company yet.');
    if (note) note.textContent = '';
    return;
  }
  const row = (label, value, reading) => [label, value == null ? '—' : value, reading];
  table('risksTable', ['Measure', 'Value', 'What it means'],
    [row('Debt / equity', m.debtEquity == null ? null : `${m.debtEquity.toFixed(2)}x`, 'Debt for each dollar of equity.'),
     row('Debt / equity, 3 years ago', m.debtEquity3y == null ? null : `${m.debtEquity3y.toFixed(2)}x`, 'The trend behind the current leverage.'),
     row('Interest coverage', m.interestCoverage == null ? null : `${m.interestCoverage.toFixed(1)}x`, 'Operating income covers the interest bill this many times.'),
     row('Net debt / free cash flow', m.debtToFcf == null ? null : `${m.debtToFcf.toFixed(1)}x`, 'Years of free cash flow to repay net debt.'),
     row('Net debt / EBITDA', m.netDebtEbitda == null ? null : `${m.netDebtEbitda.toFixed(1)}x`, 'Years of EBITDA to repay net debt.'),
     row('Cash / debt', m.cashToDebt == null ? null : fmtPct(m.cashToDebt), 'Share of debt covered by cash on hand.')]);
  if (note) {
    note.textContent = `Latest reported year FY ${m.fy}.`
      + (m.netDebt == null ? '' : ` Net debt ${fmtMillions(m.netDebt)}.`)
      + (m.debtToFcf == null && m.netDebt != null ? ' Free cash flow is not positive, so no repayment time can be computed.' : '');
  }
}
// --- Working capital trends (Phase 4): the last five annual years
// of working-capital days, the cash conversion cycle and the current
// ratio — how much cash day-to-day operations tie up, and whether
// that is rising or falling. The ratios table already carries the
// full history; this is the compact five-year view. Pure: no DOM,
// no network.
function workingCapitalRows(ratios) {
  const all = (ratios || []).filter(r => r && r.fy != null);
  return all.slice(-5).map(r => ({
    fy: r.fy,
    workingCapitalDays: r.working_capital_days,
    ccc: r.ccc,
    currentRatio: r.current_ratio,
    debtorDays: r.debtor_days,
    inventoryDays: r.inventory_days,
    payableDays: r.payable_days,
  }));
}
function renderWorkingCapital(data) {
  const rows = workingCapitalRows(data.ratios || []);
  const note = document.querySelector('#workingCapitalNote');
  if (!rows.length) {
    emptyTable('workingCapitalTable', ['Metric'], 'No annual filings reported for this company yet.');
    if (note) note.textContent = '';
    return;
  }
  const labels = rows.map(r => `FY ${r.fy}`);
  table('workingCapitalTable', ['Metric', ...labels],
    [['Working capital days', ...rows.map(r => fmtDays(r.workingCapitalDays))],
     ['Cash conversion cycle', ...rows.map(r => fmtDays(r.ccc))],
     ['Current ratio', ...rows.map(r => fmtNum(r.currentRatio))],
     ['Debtor days', ...rows.map(r => fmtDays(r.debtorDays))],
     ['Inventory days', ...rows.map(r => fmtDays(r.inventoryDays))],
     ['Days payable', ...rows.map(r => fmtDays(r.payableDays))]]);
  if (note) {
    const first = rows[0], last = rows[rows.length - 1];
    note.textContent = (first.ccc != null && last.ccc != null)
      ? `Cash conversion cycle moved from ${fmtDays(first.ccc)} days in FY${first.fy} to ${fmtDays(last.ccc)} days in FY${last.fy}.`
      : 'The cash conversion cycle counts the days from paying suppliers to collecting cash from customers.';
  }
}
// --- Technical indicators (Phase 8): Wilder's RSI(14) and MACD
// (12/26/9), computed from daily closes. Pure: no DOM, no network.
function rsiValue(closes, period) {
  if (!closes || closes.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d; else loss -= d;
  }
  let avgGain = gain / period, avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}
function emaSeries(values, period) {
  if (!values || values.length < period) return [];
  const k = 2 / (period + 1);
  const out = [values.slice(0, period).reduce((a, b) => a + b, 0) / period];
  for (let i = period; i < values.length; i++) out.push(values[i] * k + out[out.length - 1] * (1 - k));
  return out;
}
function macdValues(closes) {
  if (!closes || closes.length < 34) return null;
  const fast = emaSeries(closes, 12);
  const slow = emaSeries(closes, 26);
  const line = slow.map((s, i) => fast[i + 14] - s);
  const signal = emaSeries(line, 9);
  const m = line[line.length - 1];
  const s = signal[signal.length - 1];
  return { macd: m, signal: s, histogram: m - s };
}
async function renderTechnicals(data) {
  // Batch 3c: capture the navigation token — the 1-year chart fetch
  // below can resolve after the user has moved to another ticker.
  const navSeq = profileNavToken();
  const note = document.querySelector('#technicalsNote');
  let points = null;
  try { const chart = await NorthstarAPI.chart(data.symbol, '1y'); points = chart.points || []; }
  catch (e) { points = null; }
  if (!isCurrentProfileNav(navSeq)) return;
  if (!points || !points.length) {
    emptyTable('technicalsTable', ['Indicator', 'Value', 'Reading'], 'No price history is available for this company.');
    if (note) note.textContent = '';
    return;
  }
  const closes = points.map(p => Array.isArray(p) ? p[1] : p.close).filter(v => v != null);
  const rsi = rsiValue(closes, 14);
  const macd = macdValues(closes);
  if (rsi == null && !macd) {
    emptyTable('technicalsTable', ['Indicator', 'Value', 'Reading'], 'Not enough daily closes to compute the indicators.');
    if (note) note.textContent = '';
    return;
  }
  const rows = [];
  if (rsi != null) rows.push(['RSI (14)', rsi.toFixed(1), rsi >= 70 ? 'Above 70, often read as overbought.' : rsi <= 30 ? 'Below 30, often read as oversold.' : 'Between 30 and 70.']);
  if (macd) {
    rows.push(['MACD (12, 26)', macd.macd.toFixed(2), macd.macd >= macd.signal ? 'Above its signal line.' : 'Below its signal line.']);
    rows.push(['Signal (9)', macd.signal.toFixed(2), 'The 9-day average of the MACD line.']);
    rows.push(['Histogram', macd.histogram.toFixed(2), macd.histogram >= 0 ? 'Positive: MACD above its signal line.' : 'Negative: MACD below its signal line.']);
  }
  table('technicalsTable', ['Indicator', 'Value', 'Reading'], rows);
  if (note) note.textContent = `Computed from the last year of daily closes (${closes.length} trading days, split-adjusted, dividends excluded). RSI above 70 is often read as overbought and below 30 as oversold; MACD above its signal line is often read as upward momentum. These are mechanical readings, not recommendations.`;
}
function renderCashflow(period) {
  const years = (periodData && periodData.annual.length) || 10;
  renderPeriodSection(period, 'cashflowTable', 'cashflowPeriodSwitch', 'cashflowEyebrow', 'cashflowSubtitle', {
    yearly: ['ANNUAL HISTORY', `Last ${years} reported financial years, ${currencyUnitLabel(periodData)}. Latest Q is the most recent reported quarter.`],
    half: ['HALF-YEARLY', `Half-year totals derived from reported quarters, ${currencyUnitLabel(periodData)}. Only halves with both quarters reported are shown.`],
    quarter: ['LAST 12 QUARTERS', `Quarter-by-quarter cash flow, ${currencyUnitLabel(periodData)}.`],
    ttm: ['TRAILING TWELVE MONTHS', `Cash flow over the last four reported quarters, ${currencyUnitLabel(periodData)}.`],
  }, cashflowRowsFor);
}
function renderRatios(period) {
  const years = (periodData && periodData.annual.length) || 10;
  renderPeriodSection(period, 'ratiosTable', 'ratiosPeriodSwitch', 'ratiosEyebrow', 'ratiosSubtitle', {
    yearly: ['ANNUAL HISTORY', `Efficiency, leverage, and returns across the last ${years} years.`],
    half: ['HALF-YEARLY', 'Half-year ratios from half-yearly flows and half-end balances. Returns and turnover use trailing flows (the current half plus the preceding half).'],
    quarter: ['LAST 12 QUARTERS', 'Quarterly ratios. Returns and turnover use trailing-twelve-month flows over the quarter-end balance.'],
    ttm: ['TRAILING TWELVE MONTHS', 'Ratios from trailing-twelve-month flows over the latest quarter-end balances.'],
  }, ratiosRowsFor);
}
// Compound annual growth over a window of yearly values, oldest to
// newest. A window needs all its years present and positive — a
// missing or non-positive year makes the rate undefined, never
// estimated. The window counts years, so a 10-year CAGR spans nine
// intervals between the first and the last year.
function cagrFor(values, window) {
  if (!values || values.length < window) return null;
  const base = values[values.length - window];
  const latest = values[values.length - 1];
  if (base == null || latest == null || base <= 0 || latest <= 0) return null;
  return Math.pow(latest / base, 1 / (window - 1)) - 1;
}
// Average return on equity over the last `window` annual ratios.
// Every year in the window must be present, or the average is blank.
function roeAvgFor(ratios, window) {
  const vals = (ratios || []).slice(-window).map(r => r.roe);
  if (vals.length < window || vals.some(v => v == null)) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}
// Trailing-twelve-month growth: the last four quarters vs the four
// before them. All eight quarters must report the figure, and the
// base period must be positive.
function ttmGrowthFor(quarterly, field) {
  const window8 = consecutiveQuarters(quarterly, 8);
  if (!window8) return null;
  const now = window8.slice(-4);
  const prior = window8.slice(-8, -4);
  if (![...now, ...prior].every(q => q[field] != null)) return null;
  const a = now.reduce((s, q) => s + q[field], 0);
  const b = prior.reduce((s, q) => s + q[field], 0);
  if (b <= 0) return null;
  return (a - b) / b;
}
// Price CAGR from a price history ([[timestamp, close], ...],
// ascending). The start is the close nearest to `years` before the
// latest close; blank unless a point sits within 60 days of that
// target — a series too short for the window gives no rate. The
// exponent uses the actual elapsed time, not the nominal window.
function priceCagrFor(points, years) {
  if (!points || points.length < 2) return null;
  const latest = points[points.length - 1];
  const target = latest[0] - years * 365.25 * 86400;
  let best = null;
  let bestDiff = Infinity;
  for (const p of points) {
    const d = Math.abs(p[0] - target);
    if (d < bestDiff) { bestDiff = d; best = p; }
  }
  if (!best || bestDiff > 60 * 86400 || best[1] <= 0 || latest[1] <= 0) return null;
  const elapsed = (latest[0] - best[0]) / (365.25 * 86400);
  if (elapsed <= 0) return null;
  return Math.pow(latest[1] / best[1], 1 / elapsed) - 1;
}
// Compound-growth values for the four CAGR cards. Sales and profit
// come from the annual series, ROE is the average annual ROE, and
// price comes from the 10-year chart history when it has loaded
// (null until then — the card renders with blanks, then refills).
function cagrValues(data, chartPoints) {
  const annual = (data && data.annual) || [];
  const ratios = (data && data.ratios) || [];
  const quarterly = (data && data.quarterly) || [];
  const series = field => annual.map(r => r[field]);
  const windows = [[10, 'y10'], [5, 'y5'], [3, 'y3']];
  const one = (values, isRoe) => {
    const out = {};
    for (const [w, key] of windows) out[key] = isRoe ? roeAvgFor(ratios, w) : cagrFor(values, w);
    return out;
  };
  const sales = one(series('revenue'), false);
  sales.ttm = (data.metrics && data.metrics.growth != null) ? data.metrics.growth : null;
  const profit = one(series('net_income'), false);
  profit.ttm = ttmGrowthFor(quarterly, 'net_income');
  const roe = one(null, true);
  roe.ttm = (data.metrics && data.metrics.roe != null) ? data.metrics.roe : null;
  const price = {};
  for (const [w, key] of windows) price[key] = chartPoints ? priceCagrFor(chartPoints, w) : null;
  price.ttm = chartPoints ? priceCagrFor(chartPoints, 1) : null;
  return { sales, profit, price, roe };
}
function growthCardsHtml(g, cagr) {
  const line = (label, item, key) => {
    const value = item[key];
    const vs = item[key === 'yoy' ? 'yoyLabel' : 'qoqLabel'];
    if (value == null) return `${label}: —${vs ? ` (${vs})` : ''}`;
    return `${label}: ${fmtSignedPct(value)} (${vs})`;
  };
  const card = (title, item) => `<article class="insight-card"><i data-lucide="trending-up"></i><h3>${title}</h3><p>${line('Year over year', item, 'yoy')}<br>${line('Prior quarter', item, 'qoq')}</p></article>`;
  const cagrLine = (label, value) => `${label}: ${value == null ? '—' : fmtSignedPct(value)}`;
  const cagrCard = (title, item) => `<article class="insight-card"><i data-lucide="trending-up"></i><h3>${title}</h3><p>${cagrLine('10Y', item.y10)}<br>${cagrLine('5Y', item.y5)}<br>${cagrLine('3Y', item.y3)}<br>${cagrLine('TTM', item.ttm)}</p></article>`;
  return card('Revenue', g.revenue) + card('Net income', g.net_income) + card('EPS (net income / shares)', g.eps)
    + cagrCard('Sales CAGR', cagr.sales) + cagrCard('Profit CAGR', cagr.profit)
    + cagrCard('Price CAGR', cagr.price) + cagrCard('ROE', cagr.roe);
}
async function renderGrowth(data) {
  const grid = document.querySelector('#growthGrid');
  if (!grid) return;
  const g = data ? growthFor(data.quarterly) : null;
  if (!g) {
    grid.innerHTML = '<article class="insight-card"><h3>Growth</h3><p>No quarterly filings reported for this company yet.</p></article>';
    return;
  }
  grid.innerHTML = growthCardsHtml(g, cagrValues(data, null));
  lucide.createIcons();
  // Price CAGR needs the 10-year chart history; it fills in once
  // that loads, and stays blank if the history is unavailable.
  try {
    const chart = await NorthstarAPI.chart(data.symbol, '10y');
    grid.innerHTML = growthCardsHtml(g, cagrValues(data, chart.points));
    lucide.createIcons();
  } catch (error) { /* price CAGR lines stay blank */ }
}
function renderFinancials(data) {
  const m = data.metrics || {};
  const annual = data.annual || [];
  const quarterly = data.quarterly || [];
  const ratios = data.ratios || [];
  const peers = data.peers || [];
  renderDataNotes(data);
  lastProfileData = data;
  renderComparisonTable(data, peers);
  initPeerCompare(data);
  renderValuation(data, true);
  renderDcfCalculator(data, true);

  if (quarterly.length) {
    const labels = quarterly.map(q => q.label);
    storeStatementTable('quarterlyTable', { headers: ['Metric', ...labels], rows: [
      ['Period ended', ...quarterly.map(q => fmtDate(q.end))],
      ['Revenue', ...quarterly.map(q => fmtMillions(q.revenue))],
      ['Operating income', ...quarterly.map(q => fmtMillions(q.operating_income))],
      ['Net income', ...quarterly.map(q => fmtMillions(q.net_income))],
      ['EPS (net income / shares)', ...quarterly.map(q => fmtDollars(q.eps))],
      ['Operating margin', ...quarterly.map(q => (q.operating_income != null && q.revenue) ? fmtPct(q.operating_income / q.revenue) : '—')],
    ]});
  } else {
    delete statementBuilt['quarterlyTable'];
    emptyTable('quarterlyTable', ['Metric'], 'No quarterly filings reported for this company yet.');
  }

  profileCurrency = currencyOf(data);
  profitData = { annual, quarterly, currency: currencyOf(data), metrics: m };
  renderProfit('yearly');
  renderEarningsQuality(data);
  renderDividends(data);
  renderRisks(data);
  renderTechnicals(data);
  periodData = { annual, quarterly, ratios, quarterly_ratios: data.quarterly_ratios || [], currency: currencyOf(data), metrics: m };
  renderBalance('yearly');
  renderCashflow('yearly');
  renderRatios('yearly');
  renderWorkingCapital(data);
  renderGrowth(data);
  renderEarningsHistory(data);
  renderHistVal(data);
  renderValMultiples(data);
  renderResearch(data);
  loadShareholding(data.symbol);
  loadInsiderTx(data.symbol);
  loadDescription(data.symbol);
  loadDocuments(data.symbol);
}

function renderSnapshot(profile, data) {
  // Pros & cons are computed from the filing data (see lib/edgar.py
  // pros_cons) — nothing here is editorial. Before the data loads, or when
  // the filings support no statement either way, say so plainly.
  const pros = data ? (data.pros || []) : null;
  const cons = data ? (data.cons || []) : null;
  document.querySelector('#prosList').innerHTML = pros === null
    ? '<li>Loading strengths from the company filings…</li>'
    : (pros.length ? pros.map(item => `<li>${escapeHtml(item)}</li>`).join('') : '<li>No strengths stand out from the filings.</li>');
  document.querySelector('#consList').innerHTML = cons === null
    ? '<li>Loading watchouts from the company filings…</li>'
    : (cons.length ? cons.map(item => `<li>${escapeHtml(item)}</li>`).join('') : '<li>No watchouts stand out from the filings.</li>');
  const m = data ? (data.metrics || {}) : {};
  const annual = data ? (data.annual || []) : [];
  const latest = annual.length ? annual[annual.length - 1] : null;
  document.querySelector('#keyMetrics').innerHTML = [['Market cap', fmtCap(m.cap)], ['P/E ratio', fmtNum(m.pe, 1)], ['ROE', fmtPct(m.roe)], ['ROIC', fmtPct(m.roic)], ['Debt / equity', fmtNum(m.debt_equity)], ['Net debt / EBITDA', m.net_debt_ebitda == null ? '—' : `${m.net_debt_ebitda.toFixed(1)}x`], ['EV / EBITDA', m.ev_ebitda == null ? '—' : `${m.ev_ebitda.toFixed(1)}x`], ['EPS (TTM)', fmtDollars(m.eps_ttm)], ['Book value / share', fmtDollars(m.book_value_per_share)], ['Dividend yield', fmtPct(m.dividend_yield)], ['FCF margin', fmtPct(m.fcf_margin)], ['Cash conversion', m.cash_conversion_ttm == null ? '—' : `${m.cash_conversion_ttm.toFixed(2)}x`], ['52W range', '<span id="metric52w">—</span>'], ['50-day avg', `<span id="metricMA50">${ma50Value != null ? fmtDollars(ma50Value) : '—'}</span>`], ['200-day avg', `<span id="metricMA200">${ma200Value != null ? fmtDollars(ma200Value) : '—'}</span>`]].map(([name, value]) => `<div><span>${name}</span><strong>${value}</strong></div>`).join('');
  const growthCard = m.growth == null
    ? ['Revenue trend', 'Trailing revenue growth is not available from the company filings.', 'trending-up']
    : ['Revenue trend', m.growth >= 0 ? `Revenue grew ${fmtPct(m.growth)} over the last twelve months.` : `Revenue was down ${fmtPct(Math.abs(m.growth))} over the last twelve months.`, 'trending-up'];
  const returnsCard = m.roe == null
    ? ['Returns', 'Return on equity is not available from the company filings.', 'landmark']
    : ['Returns', `Return on equity is ${fmtPct(m.roe)} on trailing earnings${m.roce != null ? `, with return on capital employed at ${fmtPct(m.roce)}` : ''}.`, 'landmark'];
  const cashCard = latest && latest.fcf != null
    ? ['Capital returns', `Free cash flow was ${fmtMillions(latest.fcf)} in FY${latest.fy}.`, 'shield-alert']
    : ['Capital returns', 'Free cash flow is not reported in the company filings.', 'shield-alert'];
  const extraCards = [marginTrendCard(annual), growthConsistencyCard(annual)].filter(Boolean);
  document.querySelector('#insightsGrid').innerHTML = [growthCard, returnsCard, cashCard, ...extraCards].map(([title, text, icon]) => `<article class="insight-card"><i data-lucide="${icon}"></i><h3>${title}</h3><p>${text}</p></article>`).join('');
  lucide.createIcons();
}
// Tables that show ticker-specific rows. Batch 3c: the earnings-quality,
// dividends, risks and technicals tables were missing from this list, so
// the previous ticker's rows stayed visible until the new filings
// rendered.
// Customizable DCF calculator fields (Phase 5 batch 5b): input id,
// assumption key in dcf.js, and the label used in messages. Declared
// here because clearProfileExtras blanks them on navigation.
const DCF_FIELDS = [
  ['dcfGrowth', 'revenueGrowth', 'revenue growth'],
  ['dcfMargin', 'operatingMargin', 'operating margin'],
  ['dcfTax', 'taxRate', 'tax rate'],
  ['dcfCapex', 'capexPct', 'capital expenditure'],
  ['dcfDep', 'depreciationPct', 'depreciation'],
  ['dcfWc', 'workingCapitalPct', 'working capital'],
  ['dcfWacc', 'wacc', 'WACC'],
  ['dcfTerminal', 'terminalGrowth', 'terminal growth'],
];
let dcfDefaults = null;
// Advanced peer comparison (Phase 7): the panel state for the open
// profile, reset on every navigation by clearProfileExtras. Declared
// here, next to the DCF state, for the same reason.
let peerCmpState = null;
let peerCmpSearchTimer = null;
const PEER_CMP_GROUP_KEY = 'northstar.v1.peerGroups';
// Chart line colours: the subject takes the accent colour, peers cycle
// through the rest in peer order (subject + PEER_MAX peers = 11 lines).
const PEER_CMP_COLORS = ['#5d56fa', '#087b59', '#be4a44', '#b7791f', '#5b7fa6', '#8e44ad', '#d35400', '#148f77', '#7d6608', '#935116', '#616a6b'];
const PROFILE_TABLE_IDS = ['comparisonTable', 'peerCompareTable', 'quarterlyTable', 'earningsHistoryTable', 'profitTable', 'balanceTable', 'cashflowTable', 'ratiosTable', 'workingCapitalTable', 'histValTable', 'valPctTable', 'peerValTable', 'shareholdingTable', 'topInstitutionsTable', 'topInsidersTable', 'positionChangesTable', 'ownershipTrendTable', 'insiderTxTable', 'documentsTable', 'earningsTable', 'dividendsTable', 'risksTable', 'technicalsTable'];
// Notes that carry ticker-specific text (batch 3c). The earnings-quality
// note used to share the earnings-history note's id, so writing one
// wrote the other; it now has its own id (see index.html).
const PROFILE_NOTE_IDS = ['peerCompareNote', 'earningsNote', 'earningsQualityNote', 'histValNote', 'valPctMethod', 'peerValNote', 'insiderTxNote', 'dividendsNote', 'risksNote', 'workingCapitalNote', 'technicalsNote', 'shareholdingNote', 'positionChangesNote', 'ownershipTrendNote', 'priceHistoryNote'];
function clearProfileTables(message) {
  PROFILE_TABLE_IDS.forEach(id => {
    const el = document.querySelector(`#${id}`);
    if (el) el.innerHTML = `<tbody><tr><td>${message}</td></tr></tbody>`;
  });
}
// Batch 3c: blank every ticker-specific note, valuation card and header
// timestamp. Called on navigation and on a failed load, so the previous
// ticker's text never survives into the next profile.
function clearProfileExtras() {
  const grid = document.querySelector('#valScenarios');
  if (grid) grid.innerHTML = '';
  ['valNote', 'valImplied', 'valComps', 'dcfNote', 'valTerminalWarning', 'dcfTerminalWarning', 'valGrowthSource'].forEach(id => { const el = document.querySelector(`#${id}`); if (el) el.textContent = ''; });
  ['dcfOutputs', 'dcfSensWacc', 'dcfSensGrowth', 'valSensitivity'].forEach(id => { const el = document.querySelector(`#${id}`); if (el) el.innerHTML = ''; });
  DCF_FIELDS.forEach(([id]) => {
    const input = document.querySelector(`#${id}`);
    if (input) input.value = '';
    const field = document.querySelector(`#field-${id}`);
    if (field) field.classList.remove('dcf-edited');
    const source = document.querySelector(`#src-${id}`);
    if (source) source.textContent = '';
  });
  dcfDefaults = null;
  resetPeerComparePanel();
  clearResearchPanel('Loading research answers…');
  PROFILE_NOTE_IDS.forEach(id => { const el = document.querySelector(`#${id}`); if (el) el.textContent = ''; });
  // Phase 6 batch 6a: ownership state clears with the rest — holder
  // groups collapse and their percentage spans blank, so the previous
  // ticker's split never shows on the next profile.
  document.querySelectorAll('.holder-group.open').forEach(group => {
    group.classList.remove('open');
    const head = group.querySelector('.holder-group-head');
    if (head) head.setAttribute('aria-expanded', 'false');
  });
  ['holderPctInstitutions', 'holderPctInsiders', 'holderPctPublic'].forEach(id => { const el = document.querySelector(`#${id}`); if (el) el.textContent = '—'; });
  lastProfileFreshness = '';
  const updated = document.querySelector('#profileUpdated');
  if (updated) updated.textContent = '';
  const legend = document.querySelector('#chartLegend');
  if (legend) legend.hidden = true;
}
// Batch 3c: the price-history section below the chart, set to a message
// (loading at navigation, the error on a failed load).
function setPriceHistoryMessage(message) {
  const body = document.querySelector('#priceHistoryBody');
  if (body) body.innerHTML = `<div><span>Recent prices</span><strong>—</strong><em>${message}</em></div>`;
  const phTable = document.querySelector('#priceHistoryTable');
  if (phTable) phTable.innerHTML = `<tbody><tr><td>${message}</td></tr></tbody>`;
}
// The chart summary line above the chart, set to a message (loading
// at navigation; the error on a failed load).
function setChartSummaryMessage(message) {
  const el = document.querySelector('#chartSummary');
  if (el) el.textContent = message;
}
// Batch 3c: the About-the-company block, set to a message (loading at
// navigation; the honest not-available line on a failed load, when the
// description fetch never runs).
function setDescriptionMessage(message) {
  const textEl = document.querySelector('#companyDescriptionText');
  const sourceEl = document.querySelector('#companyDescriptionSource');
  const block = document.querySelector('#companyDescription');
  if (textEl) textEl.textContent = message;
  if (sourceEl) sourceEl.innerHTML = '';
  if (block) block.hidden = false;
}
// Shared shell for the navigation clear and the error state: drop stored
// statement rows/sorts, hide the data-notes block, put the message in
// the growth card and in every profile table.
function clearProfileShell(message) {
  profitData = null;
  periodData = null;
  // Drop any stored statement rows/sorts so a search or sort on the
  // next profile cannot re-render stale rows into the emptied tables.
  Object.keys(statementBuilt).forEach(k => delete statementBuilt[k]);
  Object.keys(statementSort).forEach(k => delete statementSort[k]);
  const notesBox = document.querySelector('#dataNotes');
  if (notesBox) { notesBox.hidden = true; const notesList = document.querySelector('#dataNotesList'); if (notesList) notesList.innerHTML = ''; }
  const growthGrid = document.querySelector('#growthGrid');
  if (growthGrid) growthGrid.innerHTML = `<article class="insight-card"><h3>Growth</h3><p>${message}</p></article>`;
  clearProfileTables(message);
}
// Batch 3c: clear every profile section that shows ticker-specific data
// to a loading state, before any fetch starts. Called at the top of
// openProfile so no stale content from the previous ticker is visible,
// not even briefly, while the new ticker's filings load.
function clearProfileForNavigation() {
  clearProfileShell('Loading filings…');
  clearProfileExtras();
  setPriceHistoryMessage('Loading price history…');
  setChartSummaryMessage('Loading…');
  setDescriptionMessage('Loading business description…');
  const valNote = document.querySelector('#valNote');
  if (valNote) valNote.textContent = 'Loading valuation…';
  const updated = document.querySelector('#profileUpdated');
  if (updated) updated.textContent = 'Loading…';
}

// Research answers (Phase 8): deterministic answers computed by
// research.js from the stored reported financials. No AI model is
// involved and the section says so. The valuation answer needs the
// 10-year chart history, fetched async with the navigation token
// guard, like renderValMultiples; the other seven render at once.
function renderResearchPanel(answers) {
  const panel = document.querySelector('#researchPanel');
  if (!panel) return;
  panel.innerHTML = answers.map(a => `
    <details class="research-item" data-research="${escapeHtml(a.id)}">
      <summary><span>${escapeHtml(a.question)}</span><small>${a.available ? 'Computed from reported data' : 'Not answerable from stored data'}</small></summary>
      <div class="research-body">
        <p class="research-headline">${escapeHtml(a.headline)}</p>
        <ul>${a.lines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>
        <p class="research-source">${escapeHtml(a.source)}</p>
      </div>
    </details>`).join('');
}
async function renderResearch(data) {
  const navSeq = profileNavToken();
  renderResearchPanel(researchAnswers(data, null));
  let points = null;
  try {
    const chart = await NorthstarAPI.chart(data.symbol, '10y');
    points = chart.points || [];
  } catch (error) { points = []; }
  if (!isCurrentProfileNav(navSeq)) return;
  // Re-render either way: on failure the valuation answer must leave
  // its "Waiting on price history" state for the honest
  // cannot-rank answer, not wait forever.
  renderResearchPanel(researchAnswers(data,
    points && points.length && (data.annual || []).length
      ? histValRows(data.annual, points) : []));
}
function clearResearchPanel(message) {
  const panel = document.querySelector('#researchPanel');
  if (panel) panel.innerHTML = `<p class="research-empty">${escapeHtml(message)}</p>`;
}
function renderFinancialsUnavailable(message) {
  clearProfileShell(message);
  clearProfileExtras();
  setPriceHistoryMessage(message);
  setChartSummaryMessage(message);
  setDescriptionMessage('No business description is available for this company.');
}
// Earnings history (Phase 3): one row per reported quarter, newest
// first, with the period-end date and YoY EPS growth. No estimates or
// surprises are shown — no free estimates source exists.
function renderEarningsHistory(data) {
  const rows = earningsHistoryRows(data.quarterly || []);
  if (!rows.length) {
    emptyTable('earningsHistoryTable', ['Quarter', 'Period ended', 'Revenue', 'Net income', 'EPS (net income / shares)', 'YoY EPS'], 'No quarterly filings reported for this company yet.');
    return;
  }
  table('earningsHistoryTable', ['Quarter', 'Period ended', 'Revenue', 'Net income', 'EPS (net income / shares)', 'YoY EPS'], rows.map(r => [
    r.label, fmtDate(r.end), fmtMillions(r.revenue), fmtMillions(r.netIncome), fmtDollars(r.eps), r.yoyEps == null ? '—' : fmtSignedPct(r.yoyEps),
  ]));
  const note = document.querySelector('#earningsNote');
  if (note) note.textContent = 'EPS is net income divided by shares (annual: cover-page shares; quarterly: latest shares), not reported diluted EPS. Newest first. YoY compares with the same quarter a year ago. No analyst estimates are shown: no free estimates source is available.';
}
// Historical valuation (Phase 3): year-end P/E, P/S and P/B per fiscal
// year, from the 10-year chart history and the annual filings. The
// year-end close is the closest trading close to Dec 31; a blank
// multiple means the inputs were not reported.
async function renderHistVal(data) {
  // Batch 3c: capture the navigation token — the 10-year chart fetch
  // below can resolve after the user has moved to another ticker.
  const navSeq = profileNavToken();
  const note = document.querySelector('#histValNote');
  const annual = data.annual || [];
  if (!annual.length) {
    emptyTable('histValTable', ['Fiscal year', 'Year-end close', 'P/E', 'P/S', 'P/B'], 'No annual filings reported for this company yet.');
    if (note) note.textContent = '';
    return;
  }
  let points = null;
  try {
    const chart = await NorthstarAPI.chart(data.symbol, '10y');
    points = chart.points || [];
  } catch (error) { /* history stays blank */ }
  if (!isCurrentProfileNav(navSeq)) return;
  if (!points || !points.length) {
    emptyTable('histValTable', ['Fiscal year', 'Year-end close', 'P/E', 'P/S', 'P/B'], 'No 10-year price history is available, so historical valuation multiples cannot be computed.');
    if (note) note.textContent = '';
    return;
  }
  const rows = histValRows(annual, points);
  table('histValTable', ['Fiscal year', 'Year-end close', 'P/E', 'P/S', 'P/B'], rows.map(r => [
    `FY${r.fy}`, fmtDollars(r.close), r.pe == null ? '—' : fmtNum(r.pe, 1), r.ps == null ? '—' : fmtNum(r.ps, 1), r.pb == null ? '—' : fmtNum(r.pb, 1),
  ]));
  if (note) note.textContent = 'Year-end close is the closest trading close to Dec 31 of each fiscal year (split-adjusted). P/E uses EPS as net income / shares; P/S and P/B use year-end shares. Years around a >40% share-count jump (split-shaped) or with |EPS| over 1000 show a dash: split-adjusted closes do not belong with unadjusted per-share figures. A blank multiple means the inputs were not reported or not comparable.';
}
// Valuation multiples (Phase 5): today's P/E, EV/EBITDA, price/FCF and
// price/sales against the company's own year-end history, and against
// its closest peers. The percentile table needs the 10-year chart
// history — the same fetch as renderHistVal, served from the browser
// cache on the second call; the peer table renders from the stored peer
// multiples immediately. The navigation token guards the async path so
// a slow fetch never writes another ticker's percentiles.
async function renderValMultiples(data) {
  const navSeq = profileNavToken();
  const m = data.metrics || {};
  const peers = data.peers || [];
  if (peers.length) {
    table('peerValTable', ['Company', 'P/E', 'EV / EBITDA', 'Price / FCF', 'Price / sales'], peerValuationRows(data));
  } else {
    emptyTable('peerValTable', ['Company', 'P/E', 'EV / EBITDA', 'Price / FCF', 'Price / sales'], 'No closest peers are known for this company, so there is no peer valuation to compare against.');
  }
  const peerNote = document.querySelector('#peerValNote');
  if (peerNote) peerNote.textContent = peers.length
    ? `Closest peers from the peer map (same sub-industry, then same sector). The median is across the peers with a reported value for that multiple; a dash means that multiple is not available for that peer.${data.peer_vintage_mixed ? ' Peer figures mix live values with build-time static values beyond the live cap, so rows are not one snapshot.' : ' Peer multiples are build-time values, like the peer P/E in the comparison table.'}`
    : '';
  const annual = data.annual || [];
  if (!annual.length) {
    emptyTable('valPctTable', ['Multiple', 'Current', 'Against its own history'], 'No annual filings reported for this company yet.');
    return;
  }
  let points = null;
  try {
    const chart = await NorthstarAPI.chart(data.symbol, '10y');
    points = chart.points || [];
  } catch (error) { /* history stays blank */ }
  if (!isCurrentProfileNav(navSeq)) return;
  if (!points || !points.length) {
    emptyTable('valPctTable', ['Multiple', 'Current', 'Against its own history'], 'No 10-year price history is available, so the multiples cannot be ranked against their own history.');
    return;
  }
  const rows = histValRows(annual, points);
  const defs = [
    { label: 'P/E', current: m.pe, key: 'pe' },
    { label: 'EV / EBITDA', current: m.ev_ebitda, key: 'evEbitda' },
    { label: 'Price / FCF', current: m.pfcf, key: 'pfcf' },
    { label: 'Price / sales', current: m.ps, key: 'ps' },
  ];
  table('valPctTable', ['Multiple', 'Current', 'Against its own history'], defs.map(d => [
    d.label,
    d.current == null ? '—' : `${fmtNum(d.current, 1)}x`,
    valuationPercentileSentence(d.current, valuationPercentile(d.current, rows.map(r => r[d.key]))),
  ]));
  const method = document.querySelector('#valPctMethod');
  if (method) method.textContent = 'Each multiple is ranked against its own year-end values (closest trading close to Dec 31). The current multiple uses the live price and trailing-twelve-month figures; the history uses reported fiscal-year figures, so the two are close cousins, not twins. A rank needs at least three past year-ends.';
}
// Business description (Phase 3): the Wikipedia lead extract from
// data/company-descriptions.json, with CC BY-SA attribution linking to
// the article. Fetched lazily like the insider data. A ticker with no
// verified article shows an honest "not available" line, never a guess.
function descriptionState(entry) {
  if (!entry || !entry.extract) return { text: 'No business description is available for this company.', url: null };
  // Phase 11: the attribution link is only rendered for an https URL
  // on a wikipedia.org host; anything else in the data file
  // (javascript:, a lookalike host, credentials in the URL) yields
  // no link at all.
  let url = null;
  if (typeof entry.url === 'string' && entry.url) {
    try {
      const parsed = new URL(entry.url);
      const host = parsed.hostname.toLowerCase();
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password
        && (!parsed.port || parsed.port === '443')
        && (host === 'wikipedia.org' || host.endsWith('.wikipedia.org'))) {
        url = parsed.href;
      }
    } catch (error) { url = null; }
  }
  return { text: entry.extract, url };
}
let companyDescData = null;
let companyDescLoaded = false;
async function loadDescription(symbol) {
  // Batch 3c: capture the navigation token — the descriptions fetch can
  // resolve after the user has moved to another ticker.
  const navSeq = profileNavToken();
  const block = document.querySelector('#companyDescription');
  const textEl = document.querySelector('#companyDescriptionText');
  const sourceEl = document.querySelector('#companyDescriptionSource');
  if (!block || !textEl || !sourceEl) return;
  const fetchWithTimeout = async (url) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      return await fetch(url, { cache: 'no-store', signal: controller.signal });
    } finally {
      clearTimeout(timeoutId);
    }
  };
  try {
    if (!companyDescLoaded) {
      companyDescData = await loadProfileJson('data/company-descriptions.json');
      companyDescLoaded = true;
    }
    if (!isCurrentProfileNav(navSeq)) return;
    const entry = companyDescData.entries && companyDescData.entries[symbol];
    const state = descriptionState(entry);
    textEl.textContent = state.text;
    sourceEl.innerHTML = state.url
      ? `Source: <a href="${escapeHtml(state.url)}" target="_blank" rel="noopener">Wikipedia</a> (CC BY-SA)`
      : '';
    block.hidden = false;
  } catch (error) {
    if (!isCurrentProfileNav(navSeq)) return;
    textEl.textContent = 'Business description data is still being built — check back soon.';
    sourceEl.innerHTML = '';
    block.hidden = false;
  }
}
// Insider transactions (Phase 3): recent Form 4 transactions from
// data/insider-transactions.json (all cached Form 4 filings, latest 20
// per ticker). Fetched lazily like the shareholding data, with a 15 s timeout.
let insiderTxData = null;
let insiderTxLoaded = false;
// Phase 6 batch 6a: transaction date and Form 4 filing date are
// separate columns. Stored rows carry filing_date only once the build
// pipeline captures it (scripts/build_insider_transactions.py); until
// then the column is blank and the note says filing dates are not
// stored. Pure.
const INSIDER_TX_HEADERS = ['Transaction date', 'Filing date', 'Insider', 'Transaction', 'Shares', 'Price', 'Value', 'Shares after'];
function insiderTxRows(transactions) {
  return (transactions || []).map(t => [
    fmtDate(t.date), t.filing_date ? fmtDate(t.filing_date) : '—', t.owner, `${t.label} (${t.code})`, fmtShares(t.shares), fmtDollars(t.price), t.value == null ? '—' : fmtMillions(t.value), fmtShares(t.shares_after),
  ]);
}
function insiderTxNoteText(transactions) {
  const base = 'The most recent 20 insider transactions per company, from all Form 4 filings on file (2016–2026, SEC EDGAR), newest first. Gifts and grants often carry no price, so their value is blank.';
  const anyFilingDate = (transactions || []).some(t => t && t.filing_date);
  return anyFilingDate
    ? `${base} Transaction date is when the trade happened; filing date is when the Form 4 reached EDGAR. A blank filing date means it is not stored for that filing.`
    : `${base} Dates shown are transaction dates; Form 4 filing dates are not stored in the current data, so the filing-date column is blank.`;
}
async function loadInsiderTx(symbol) {
  // Batch 3c: capture the navigation token — the transactions fetch can
  // resolve after the user has moved to another ticker.
  const navSeq = profileNavToken();
  const note = document.querySelector('#insiderTxNote');
  const fetchWithTimeout = async (url) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      return await fetch(url, { cache: 'no-store', signal: controller.signal });
    } finally {
      clearTimeout(timeoutId);
    }
  };
  try {
    if (!insiderTxLoaded) {
      insiderTxData = await loadProfileJson('data/insider-transactions.json');
      insiderTxLoaded = true;
    }
    if (!isCurrentProfileNav(navSeq)) return;
    const entry = insiderTxData.entries && insiderTxData.entries[symbol];
    if (!entry || !Array.isArray(entry.transactions) || !entry.transactions.length) {
      emptyTable('insiderTxTable', INSIDER_TX_HEADERS, 'No insider transactions reported for this company in the Form 4 filings on file.');
      if (note) note.textContent = '';
      return;
    }
    table('insiderTxTable', INSIDER_TX_HEADERS, insiderTxRows(entry.transactions));
    if (note) note.textContent = insiderTxNoteText(entry.transactions);
  } catch (error) {
    if (!isCurrentProfileNav(navSeq)) return;
    emptyTable('insiderTxTable', INSIDER_TX_HEADERS, 'Insider transaction data is still being built — check back soon.');
    if (note) note.textContent = '';
  }
}
// Chart axes (Dec 7, 2026 — the user could not see any price or date
// scale on the profile chart; Dec 13, 2026 — he asked for the price
// scale on the RIGHT, the date/time scale below, and a 1D chart):
// the price line is drawn in a 1000x300 viewBox,
// y = 282 - ((value - min) / span * 242), so the top of the plot is
// y=40 and the bottom y=282. The right 120 viewBox units are
// reserved for Y-axis price labels (HTML overlays, not SVG text —
// preserveAspectRatio="none" would skew SVG text), so the plot runs
// from CHART_PLOT_LEFT across CHART_PLOT_WIDTH and stops before the
// labels. X-axis date/time labels live in the #chartAxisDates strip
// below the chart, positioned by the same plot fraction, so they
// never disturb the hover math.
const CHART_PLOT_LEFT = 0;
const CHART_PLOT_WIDTH = 880;
// ViewBox x of chart point i in a series of n points.
function chartPlotX(index, count) {
  return CHART_PLOT_LEFT + (index / Math.max(count - 1, 1)) * CHART_PLOT_WIDTH;
}
let chartLoadSeq = 0;
async function loadChart(range, opts = {}) {
  const chartSeq = ++chartLoadSeq;
  const loading = document.querySelector('#chartLoading'); const svg = document.querySelector('#priceChart');
  // A redraw replaces the chart under any visible hover tooltip, so hide
  // it first (batch 2k); it reappears on the next pointer move.
  hideChartHover();
  // Batch 3c: capture the navigation token, and on a fresh (non-silent)
  // load clear the drawn chart and hover state before the fetch, so the
  // previous ticker's line is never visible while the new one loads.
  // Silent background refetches keep the rendered chart.
  const navSeq = profileNavToken();
  if (!opts.silent) {
    svg.innerHTML = '';
    chartHoverPoints = null; chartHoverMin = null; chartHoverSpan = null;
    clearChartAxes();
  }
  // Silent background refetches (the 60 s interval in live mode) must
  // not show the loader over the already-rendered chart (batch 2j):
  // the old code showed it on every call and a slow fetch left
  // "Loading price history…" on top of the chart. A hung fetch is
  // also timed out (20 s) so the initial load cannot sit on the
  // loader forever.
  if (!opts.silent) { loading.hidden = false; loading.textContent = 'Loading price history...'; }
  try {
    const data = await Promise.race([
      NorthstarAPI.chart(profileSymbol, range),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Chart request timed out')), 20000)),
    ]);
    // Batch 3c: a navigation that started while this fetch was in flight
    // owns the view now; a late chart must not redraw the new ticker.
    if (!isCurrentProfileNav(navSeq) || chartSeq !== chartLoadSeq) return;
    const { points } = data;
    const cell = document.querySelector('#metric52w');
    if (cell && data.fiftyTwoWeekHigh != null && data.fiftyTwoWeekLow != null) {
      cell.textContent = `$${Number(data.fiftyTwoWeekLow).toLocaleString('en-US', { maximumFractionDigits: 2 })} – $${Number(data.fiftyTwoWeekHigh).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
    }
    const series = normalizeChartPoints(points);
    if (series.length < 2) {
      // Honest empty state, never a blank chart: an intraday feed can
      // legitimately have no points (halted name, static host with no
      // live API), and the old code drew an empty SVG with no labels.
      svg.innerHTML = '';
      chartHoverPoints = null; chartHoverMin = null; chartHoverSpan = null;
      clearChartAxes();
      const message = range === '1d'
        ? `Intraday (1D) price data is unavailable for ${profileSymbol} right now. Longer ranges may still work.`
        : `Price history is unavailable for ${profileSymbol} right now.`;
      if (!opts.silent) { loading.hidden = false; loading.textContent = message; }
      setChartSummaryMessage(message);
      renderPriceHistory([], range);
      const legendEl = document.querySelector('#chartLegend');
      if (legendEl) legendEl.hidden = true;
      return;
    }
    const values = series.map(point => point.close); const min = Math.min(...values); const max = Math.max(...values); const span = Math.max(max - min, 1);
    const coords = values.map((value, index) => `${chartPlotX(index, values.length).toFixed(2)},${(282 - ((value - min) / span * 242)).toFixed(2)}`);
    // Moving averages: only daily series support day-based averages, so
    // they are drawn and valued from daily closes (1mo/6mo/1y/3y). The
    // 5y/max files are weekly/monthly points and get no average lines.
    // The values in At a glance always come from the daily series, so
    // switching the chart range never changes what they mean.
    const daily = range !== '1d' && isDailySeries(series);
    const ma50 = daily ? movingAverageSeries(values, 50) : [];
    const ma200 = daily ? movingAverageSeries(values, 200) : [];
    if (daily) {
      const last50 = movingAverage(values, 50);
      const last200 = movingAverage(values, 200);
      if (last50 != null) ma50Value = last50;
      if (last200 != null) ma200Value = last200;
      fillMovingAverages();
    }
    const maPath = (series, cls) => {
      const pts = [];
      series.forEach((v, i) => {
        if (v == null) return;
        pts.push(`${chartPlotX(i, values.length).toFixed(2)},${(282 - ((v - min) / span * 242)).toFixed(2)}`);
      });
      return pts.length ? `<path class="${cls}" d="M${pts.join(' L')}"></path>` : '';
    };
    const axes = chartAxisTicks(series, min, max, range);
    const plotRight = CHART_PLOT_LEFT + CHART_PLOT_WIDTH;
    const grid = axes.yTicks.map(t => `<line class="grid" x1="${CHART_PLOT_LEFT}" x2="${plotRight}" y1="${t.y.toFixed(2)}" y2="${t.y.toFixed(2)}"/>`).join('');
    svg.innerHTML = `${grid}<path class="area" d="M${CHART_PLOT_LEFT},300 L${coords.join(' L')} L${plotRight},300 Z"></path><path class="line" d="M${coords.join(' L')}"></path>${maPath(ma50, 'ma50')}${maPath(ma200, 'ma200')}`;
    // Price history (batch 2k): the hover scrub and the section below
    // the chart both read the series that was just drawn.
    chartHoverPoints = series;
    chartHoverMin = min;
    chartHoverSpan = span;
    renderPriceHistory(series, range);
    renderChartSummary(series, range);
    renderChartAxes(axes);
    const legend = document.querySelector('#chartLegend');
    if (legend) {
      const show50 = ma50.some(v => v != null);
      const show200 = ma200.some(v => v != null);
      legend.hidden = !(show50 || show200);
      const l50 = legend.querySelector('.legend-ma50');
      const l200 = legend.querySelector('.legend-ma200');
      if (l50) l50.hidden = !show50;
      if (l200) l200.hidden = !show200;
    }
    loading.hidden = true;
  } catch (error) {
    // Batch 3c: a stale load must not write its error over the new
    // ticker's chart either; same for a superseded range switch.
    if (!isCurrentProfileNav(navSeq) || chartSeq !== chartLoadSeq) return;
    // In silent mode the loader was never shown, so a failed background
    // refetch must not surface an error over the good chart — the old
    // chart stays and the next interval retries.
    const message = range === '1d'
      ? `Intraday (1D) price data is unavailable for ${profileSymbol} right now. Longer ranges may still work.`
      : 'Price history unavailable right now.';
    if (!opts.silent) loading.textContent = message;
    if (!opts.silent) setChartSummaryMessage(message);
  }
}
// --- Price history (batch 2k): the section below the chart and the
// hover/scrub tooltip. Both read the series the chart just drew —
// [timestamp, close] pairs, ascending, split-adjusted, dividends
// excluded — so no extra fetch and no invented values. Pure helpers
// (no DOM, no network) so the Node suites can test them directly.
// Format a chart timestamp (seconds) as the trading date in the
// market timezone: Yahoo daily stamps sit at 09:30 ET, so formatting
// in America/New_York always lands on the trading day, never the
// day before in the viewer's timezone.
function fmtChartDate(ts) {
  if (ts == null) return '—';
  return new Date(Number(ts) * 1000).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
}
// Intraday (1D) stamps need the session time, in market time, or every
// axis/hover label reads as the same date.
function fmtChartTime(ts) {
  if (ts == null) return '—';
  return new Date(Number(ts) * 1000).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
}
function fmtChartDateTime(ts) {
  if (ts == null) return '—';
  return `${fmtChartDate(ts)}, ${fmtChartTime(ts)} ET`;
}
// Normalize a chart series to [{ts, close}], ascending, with null or
// non-finite closes dropped. Accepts the API's [ts, close] arrays and
// {timestamp|ts|date, close} objects (renderTechnicals handles both).
function normalizeChartPoints(points) {
  const out = [];
  for (const p of points || []) {
    let ts = null, close = null;
    if (Array.isArray(p)) { ts = p[0]; close = p[1]; }
    else if (p && typeof p === 'object') { ts = p.timestamp != null ? p.timestamp : (p.ts != null ? p.ts : p.date); close = p.close; }
    if (ts == null || close == null) continue;
    ts = Number(ts); close = Number(close);
    if (!Number.isFinite(ts) || !Number.isFinite(close)) continue;
    out.push({ ts, close });
  }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}
// The price-history summary for a chart series. latest is the most
// recent close; oneDayAgo is the previous trading day's close (only
// when the series is daily — weekly 5y/10y ranges have no daily
// close, so that row is null there); oneWeekAgo is the last close on
// or before 7 calendar days before the latest close; nearMatches are
// the past closes within bandPct of the latest close (default 0.5%),
// most recent first, capped at 10, with nearTotal the full count.
// Exact closes at a price are rare, so the band is what makes the
// list useful — and the UI labels it. A series under two points
// gives nulls and zero matches, never a guess.
function priceHistorySummary(points, bandPct) {
  const band = bandPct == null ? 0.005 : bandPct;
  const series = normalizeChartPoints(points);
  const empty = { latest: null, oneDayAgo: null, oneWeekAgo: null, nearMatches: [], nearTotal: 0, bandPct: band };
  if (series.length < 2) return empty;
  const latest = series[series.length - 1];
  // Daily closes are ~1 day apart; intraday points are minutes apart
  // and weekly/monthly series are ~7/30 days. The median gap decides,
  // so a holiday gap or two cannot flip it (same rule as
  // isDailySeries, on the normalized series). Without the lower bound
  // an intraday series read as "daily" and the previous 5-minute point
  // was labelled "1 trading day ago".
  const gaps = [];
  for (let i = 1; i < series.length; i++) gaps.push(series[i].ts - series[i - 1].ts);
  gaps.sort((a, b) => a - b);
  const medianGap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : 0;
  const daily = medianGap >= 12 * 3600 && medianGap < 2.5 * 86400;
  const oneDayAgo = daily ? series[series.length - 2] : null;
  const weekAgoTs = latest.ts - 7 * 86400;
  let oneWeekAgo = null;
  for (let i = series.length - 2; i >= 0; i--) {
    if (series[i].ts <= weekAgoTs) { oneWeekAgo = series[i]; break; }
  }
  const near = [];
  if (latest.close > 0) {
    for (let i = series.length - 2; i >= 0; i--) {
      const p = series[i];
      if (Math.abs(p.close - latest.close) / latest.close <= band) near.push(p);
    }
  }
  return { latest, oneDayAgo, oneWeekAgo, nearMatches: near.slice(0, 10), nearTotal: near.length, bandPct: band };
}
// Index of the chart point nearest a plot x (0..1000 in plot
// coordinates, i.e. after the CHART_PLOT_LEFT offset is removed).
// The chart plots point i at plot x = i / (n - 1) * 1000, so this
// inverts it.
function nearestChartIndex(count, xView) {
  if (!count || count < 1) return -1;
  if (count === 1) return 0;
  return Math.max(0, Math.min(count - 1, Math.round(xView / 1000 * (count - 1))));
}
// The hover tooltip text for one chart point: the trading date and
// the close, both formatted.
function chartHoverLabel(point, range) {
  if (!point) return null;
  return { date: range === '1d' ? fmtChartDateTime(point.ts) : fmtChartDate(point.ts), price: fmtDollars(point.close) };
}
function chartRangeLabel(range) {
  return { '1d': '1 day', '1mo': '1 month', '6mo': '6 months', '1y': '1 year', '3y': '3 years', '5y': '5 years', '10y': '10 years', max: 'full history' }[range] || range;
}
// Chart summary line: the latest close with its date and the date
// range of the selected range, from the series the chart just drew —
// no extra fetch, no invented values. first is the earliest point in
// the loaded series; latest is the most recent close. A series under
// two points gives null, never a guess.
function chartSummaryLine(points, range) {
  const series = normalizeChartPoints(points);
  if (series.length < 2) return null;
  const first = series[0];
  const latest = series[series.length - 1];
  const stamp = range === '1d' ? fmtChartDateTime : fmtChartDate;
  return {
    latestPrice: fmtDollars(latest.close),
    latestDate: stamp(latest.ts),
    rangeLabel: chartRangeLabel(range),
    startDate: stamp(first.ts),
    endDate: stamp(latest.ts),
    intraday: range === '1d',
  };
}
// Render the price-history section below the chart from the series
// that was just drawn. The 1-day and 1-week rows show the date, the
// close and the move vs the latest close; the matches table lists the
// past closes within 0.5% of the latest close, most recent first.
function renderPriceHistory(points, range) {
  const section = document.querySelector('#priceHistory');
  if (!section) return;
  const summary = priceHistorySummary(points);
  const label = chartRangeLabel(range);
  const body = document.querySelector('#priceHistoryBody');
  const note = document.querySelector('#priceHistoryNote');
  section.hidden = false;
  if (!summary.latest) {
    if (body) body.innerHTML = '<div><span>Recent prices</span><strong>—</strong><em>Not enough price history to show recent prices.</em></div>';
    if (note) note.textContent = '';
    emptyTable('priceHistoryTable', ['Date', 'Close'], 'No price history is available for this company.');
    return;
  }
  const latest = summary.latest;
  if (range === '1d') {
    // Intraday points are not daily closes: show the session itself
    // (open, high, low, latest) instead of day/week-ago comparisons
    // that would mislabel 5-minute points as trading days.
    const series = normalizeChartPoints(points);
    const open = series[0];
    const closes = series.map(point => point.close);
    const high = Math.max(...closes);
    const low = Math.min(...closes);
    if (body) {
      body.innerHTML = `<div><span>Session open</span><strong>${fmtChartTime(open.ts)} ET · ${fmtDollars(open.close)}</strong><em>${fmtSignedPct((open.close - latest.close) / latest.close)} vs latest price</em></div>`
        + `<div><span>Session range</span><strong>${fmtDollars(low)} – ${fmtDollars(high)}</strong><em>Latest ${fmtDollars(latest.close)} at ${fmtChartTime(latest.ts)} ET</em></div>`;
    }
    emptyTable('priceHistoryTable', ['Date', 'Close'], 'Daily-close comparisons (1 day ago, 1 week ago, near matches) return on the 1M and longer ranges.');
    if (note) note.textContent = `From the loaded 1 day intraday chart (${fmtChartDate(latest.ts)}, 5-minute points, market time).`;
    return;
  }
  const row = (when, point, weeklyNote) => {
    if (!point) return `<div><span>${when}</span><strong>—</strong><em>${weeklyNote || 'No close in the loaded history.'}</em></div>`;
    const change = (point.close - latest.close) / latest.close;
    return `<div><span>${when}</span><strong>${fmtChartDate(point.ts)} · ${fmtDollars(point.close)}</strong><em>${fmtSignedPct(change)} vs latest close</em></div>`;
  };
  if (body) {
    body.innerHTML = row('1 trading day ago', summary.oneDayAgo, 'Weekly ranges have no daily closes, so there is no 1-day-ago price for this range.')
      + row('1 week ago', summary.oneWeekAgo);
  }
  const bandPct = (summary.bandPct * 100).toFixed(1).replace(/\.0$/, '');
  if (summary.nearTotal > 0) {
    table('priceHistoryTable', ['Date', 'Close', 'vs latest close'], summary.nearMatches.map(p => [fmtChartDate(p.ts), fmtDollars(p.close), fmtSignedPct((p.close - latest.close) / latest.close)]));
  } else {
    emptyTable('priceHistoryTable', ['Date', 'Close', 'vs latest close'], `No past closes within ${bandPct}% of the latest close in the loaded ${label} history.`);
  }
  if (note) {
    note.textContent = `From the loaded ${label} chart. "Within ${bandPct}%" means a past close within ${bandPct}% of the latest close (${fmtDollars(latest.close)}).`
      + (summary.nearTotal > 10 ? ` Showing the 10 most recent of ${summary.nearTotal} matching closes.` : '');
  }
}
// Render the chart summary line above the chart from the series that
// was just drawn: the latest close with its date, and the date range
// of the selected range. Two spans that wrap on narrow screens, so
// the line fits a phone without overflow. A short series shows an
// honest unavailable line instead of a guess.
function renderChartSummary(points, range) {
  const el = document.querySelector('#chartSummary');
  if (!el) return;
  const line = chartSummaryLine(points, range);
  if (!line) {
    el.textContent = 'Price history unavailable right now.';
    return;
  }
  el.innerHTML = `<span>${line.intraday ? 'Latest price' : 'Latest close'}: <strong>${line.latestPrice} on ${line.latestDate}</strong></span><span>${line.rangeLabel}: ${line.startDate} – ${line.endDate}</span>`;
}
// Chart axis labels (Dec 7, 2026): the chart drew a price line with
// no scale at all — no price ticks on the Y axis, no date ticks on
// the X axis. These pure helpers compute the ticks from the series
// the chart just drew, so the Node suites can test them directly;
// renderChartAxes writes them into the DOM. Y labels are HTML
// overlays inside .price-chart (SVG text would be skewed by
// preserveAspectRatio="none"); X labels live in the #chartAxisDates
// strip below the chart, positioned by the same plot fraction, and
// the Y tick positions double as light SVG gridlines.
// Format an axis price like prices elsewhere ($348): whole dollars
// when the tick step is coarse, one decimal when the step is under
// $10, two when it is under $1.
function fmtAxisPrice(value, step) {
  const decimals = step >= 10 ? 0 : step >= 1 ? 1 : 2;
  return '$' + Number(value).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
// Format an axis date short enough for five ticks on a ~390px phone:
// month + day for short ranges, month + year for long ones. The full
// date is already on the summary line above the chart and in the
// hover tooltip, so the axis can stay compact.
function fmtAxisDate(ts, range) {
  if (ts == null) return '—';
  if (range === '1d') return fmtChartTime(ts);
  const longRange = ['3y', '5y', '10y', 'max'].includes(range);
  const d = new Date(Number(ts) * 1000);
  return d.toLocaleDateString('en-US', longRange
    ? { timeZone: 'America/New_York', month: 'short', year: 'numeric' }
    : { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
}
// A "nice" round step near span / (targetCount - 1): 1, 2, 2.5, 5 or
// 10 times a power of ten, so tick labels read $300, $325, $350
// instead of $317.33.
function niceAxisStep(span, targetCount) {
  const raw = span / Math.max(targetCount - 1, 1);
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return step * mag;
}
// Axis ticks for a chart series. yTicks are nice round prices
// covering the visible range, each with its viewBox y and its top
// position as a percentage of the 300-high chart; xTicks are five
// evenly spaced points across the series, each with its left
// position as a percentage of the chart width (the plot stops at
// 88%, before the right-hand price labels) and an edge flag so the first label starts at the plot
// edge and the last ends at it instead of overflowing. A series
// under two points gives empty ticks, never a guess.
function chartAxisTicks(points, min, max, range) {
  const series = normalizeChartPoints(points);
  const empty = { yTicks: [], xTicks: [] };
  if (series.length < 2) return empty;
  const span = Math.max(max - min, 1);
  const step = niceAxisStep(span, 5);
  const yTicks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) {
    const y = 282 - ((v - min) / span * 242);
    yTicks.push({ value: Number(v.toFixed(10)), label: fmtAxisPrice(v, step), y, topPct: y / 300 * 100 });
  }
  if (yTicks.length < 2) {
    // Too few nice ticks (e.g. a nearly flat series): fall back to
    // the endpoints, but only when they are far enough apart for
    // two labels not to overlap — otherwise keep the top one only.
    const ends = [min, max].map(v => {
      const y = 282 - ((v - min) / span * 242);
      return { value: v, label: fmtAxisPrice(v, step), y, topPct: y / 300 * 100 };
    });
    yTicks.length = 0;
    if (max > min && ends[0].topPct - ends[1].topPct >= 6) yTicks.push(ends[0]);
    yTicks.push(ends[1]);
  }
  const fractions = [0, 0.25, 0.5, 0.75, 1];
  const seen = new Set();
  const xTicks = [];
  fractions.forEach((f, fi) => {
    const i = Math.round(f * (series.length - 1));
    if (seen.has(i)) return;
    seen.add(i);
    xTicks.push({
      ts: series[i].ts,
      label: fmtAxisDate(series[i].ts, range),
      leftPct: chartPlotX(i, series.length) / 10,
      edge: fi === 0 ? 'first' : fi === fractions.length - 1 ? 'last' : '',
    });
  });
  return { yTicks, xTicks };
}
// Write the axis ticks into the DOM. Y labels are absolutely
// positioned divs inside .price-chart at their tick's top position;
// X labels are spans in the #chartAxisDates strip below the chart.
// Called from loadChart after every draw, so labels update on range
// switches and ticker changes; clearChartAxes removes them when a
// fresh load clears the chart.
function renderChartAxes(axes) {
  const box = document.querySelector('.price-chart');
  if (box) {
    box.querySelectorAll('.chart-axis-label').forEach(el => el.remove());
    (axes.yTicks || []).forEach(t => {
      const el = document.createElement('div');
      el.className = 'chart-axis-label';
      el.style.top = `${t.topPct}%`;
      el.textContent = t.label;
      box.appendChild(el);
    });
  }
  const strip = document.querySelector('#chartAxisDates');
  if (strip) {
    strip.innerHTML = '';
    (axes.xTicks || []).forEach(t => {
      const el = document.createElement('span');
      el.style.left = `${t.leftPct}%`;
      if (t.edge === 'first') el.style.transform = 'none';
      else if (t.edge === 'last') el.style.transform = 'translateX(-100%)';
      el.textContent = t.label;
      strip.appendChild(el);
    });
  }
}
function clearChartAxes() {
  const box = document.querySelector('.price-chart');
  if (box) box.querySelectorAll('.chart-axis-label').forEach(el => el.remove());
  const strip = document.querySelector('#chartAxisDates');
  if (strip) strip.innerHTML = '';
}
// Chart hover/scrub (batch 2k): a crosshair line + dot on the price
// line and a tooltip with the date and price at that point. The
// overlays are siblings of the SVG inside .price-chart (positioned
// by percentage, so preserveAspectRatio="none" scaling cannot skew
// them), and they survive chart redraws — loadChart hides them on
// redraw so a stale tooltip never sits on a new chart.
let chartHoverPoints = null;
let chartHoverMin = null;
let chartHoverSpan = null;
function hideChartHover() {
  ['#chartCrosshair', '#chartCrosshairDot', '#chartTooltip'].forEach(id => { const el = document.querySelector(id); if (el) el.hidden = true; });
}
function showChartHover(event) {
  const box = document.querySelector('.price-chart');
  if (!box || !chartHoverPoints || chartHoverPoints.length < 2 || chartHoverMin == null || !chartHoverSpan) return;
  const rect = box.getBoundingClientRect();
  if (!rect.width) return;
  const xView = (event.clientX - rect.left) / rect.width * 1000;
  // The plot runs CHART_PLOT_LEFT..CHART_PLOT_LEFT+CHART_PLOT_WIDTH in
  // viewBox units (the right gutter holds the price labels), so map
  // the pointer x into plot coordinates before finding the point.
  const plotX = (xView - CHART_PLOT_LEFT) * 1000 / CHART_PLOT_WIDTH;
  const idx = nearestChartIndex(chartHoverPoints.length, plotX);
  if (idx < 0) return;
  const point = chartHoverPoints[idx];
  const label = chartHoverLabel(point, profileRange);
  if (!label) return;
  const leftPct = chartPlotX(idx, chartHoverPoints.length) / 10;
  // The chart plots y = 282 - ((value - min) / span * 242) in a
  // 300-high viewBox, so the dot's top is that y as a percentage.
  const topPct = (282 - ((point.close - chartHoverMin) / chartHoverSpan * 242)) / 300 * 100;
  const line = document.querySelector('#chartCrosshair');
  const dot = document.querySelector('#chartCrosshairDot');
  const tip = document.querySelector('#chartTooltip');
  if (line) { line.style.left = `${leftPct}%`; line.hidden = false; }
  if (dot) { dot.style.left = `${leftPct}%`; dot.style.top = `${topPct}%`; dot.hidden = false; }
  if (tip) {
    document.querySelector('#chartTooltipDate').textContent = label.date;
    document.querySelector('#chartTooltipPrice').textContent = label.price;
    // Keep the tooltip inside the chart: it is ~120px wide, so clamp
    // its centre to 10–90% of the width.
    tip.style.left = `${Math.max(10, Math.min(90, leftPct))}%`;
    tip.hidden = false;
  }
}
// 50/200-day moving averages of the share price. A value is the mean of
// the last `window` closes, and null when the series is shorter than
// the window — never a partial average over fewer days.
let ma50Value = null;
let ma200Value = null;
function movingAverage(values, window) {
  if (!values || values.length < window) return null;
  let sum = 0;
  for (let i = values.length - window; i < values.length; i++) sum += values[i];
  return sum / window;
}
function movingAverageSeries(values, window) {
  if (!values) return [];
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    if (i >= window - 1) out[i] = sum / window;
  }
  return out;
}
function isDailySeries(points) {
  // Daily closes are ~1 day apart; intraday points are minutes apart
  // and weekly/monthly series are ~7/30 days. The median gap decides,
  // so a holiday gap or two cannot flip it. Accepts [ts, close] pairs
  // and normalized {ts, close} objects.
  const stamps = (points || []).map(point => Number(Array.isArray(point) ? point[0] : (point && (point.ts != null ? point.ts : point.timestamp)))).filter(Number.isFinite).sort((x, y) => x - y);
  if (stamps.length < 2) return false;
  const gaps = [];
  for (let i = 1; i < stamps.length; i++) gaps.push(stamps[i] - stamps[i - 1]);
  gaps.sort((a, b) => a - b);
  const medianGap = gaps[Math.floor(gaps.length / 2)];
  return medianGap >= 12 * 3600 && medianGap < 2.5 * 86400;
}
function fillMovingAverages() {
  const ma50 = document.querySelector('#metricMA50');
  if (ma50) ma50.textContent = fmtDollars(ma50Value);
  const ma200 = document.querySelector('#metricMA200');
  if (ma200) ma200.textContent = fmtDollars(ma200Value);
}
async function refreshProfileQuote() {
  // Batch 3c: capture the symbol and navigation token — the quote fetch
  // can resolve after the user has moved to another ticker.
  const symbol = profileSymbol;
  const navSeq = profileNavToken();
  try {
    const quote = (await NorthstarAPI.quotes([symbol])).quotes[0];
    if (!isCurrentProfileNav(navSeq) || symbol !== profileSymbol) return;
    if (!quote) return;
    profilePrice.textContent = fin(quote.price) == null ? '—' : `$${quote.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    profileChange.textContent = fin(quote.changePercent) == null ? '—' : `${quote.changePercent >= 0 ? '+' : ''}${quote.changePercent.toFixed(2)}%`;
    profileChange.className = fin(quote.changePercent) != null && quote.changePercent < 0 ? 'negative' : 'positive';
    const quoteAt = fin(quote.generatedAt);
    const quoteLabel = quoteAt != null && quoteAt > 0
      ? `Quote as of ${new Date(quoteAt * 1000).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`
      : 'Quote time unknown';
    document.querySelector('#profileUpdated').textContent =
      lastProfileFreshness ? `${lastProfileFreshness} · ${quoteLabel}` : quoteLabel;
  } catch (error) {
    /* keep the last price when the quote feed is down */
  }
}
function startProfileRefresh() {
  if (profileTimer) clearInterval(profileTimer);
  // Refresh the price every minute while a profile is open, and the chart
  // too in live mode. In static mode the chart is a snapshot rebuilt by
  // the hourly/daily workflow, so re-fetching it would only return the
  // same file — the quote still refreshes from the rebuilt data.
  profileTimer = setInterval(() => {
    refreshProfileQuote();
    if (!NorthstarAPI.staticMode) loadChart(profileRange, { silent: true });
  }, 60000);
}
function stopProfileRefresh() {
  if (profileTimer) { clearInterval(profileTimer); profileTimer = null; }
}
window.openProfile = async function(symbol, section) {
  // Batch 3c: every async load below captures this token; a second
  // navigation bumps the sequence, so the first navigation's late
  // resolves are discarded instead of overwriting the new ticker.
  const navSeq = ++profileNavSeq;
  profileSymbol = symbol; ma50Value = null; ma200Value = null; const profile = profileFor(symbol); const stock = stocks.find(item => item.ticker === symbol);
  document.querySelector('#detailDrawer')?.classList.remove('open'); document.querySelector('#scrim').classList.remove('open'); showView('profile');
  // Persist the profile in the URL (batch 2j): showView wrote
  // #profile, the ticker makes a reload restore this profile.
  history.replaceState(null, '', `${location.pathname}${location.search}#profile-${symbol}`);
  profileInitial.textContent = symbol[0]; profileName.textContent = profile.name; profileTicker.textContent = `${symbol} · ${profile.sector}`; chartTitle.textContent = `${symbol} share price`;
  syncFollowButton(symbol);
  renderThesisNotes(symbol);
  if (stock) { profilePrice.textContent = stock.price; profileChange.textContent = stock.change; profileChange.className = stock.change.startsWith('-') ? 'negative' : 'positive'; }
  // Batch 3c: clear every ticker-specific section to a loading state
  // before any fetch starts — the previous ticker's content must not
  // stay visible, not even briefly, while the new one loads.
  setProfileGroup(section ? (profileGroupForSection(section) || 'overview') : 'overview');
  clearProfileForNavigation();
  renderSnapshot(profile, null);
  profileRange = '1y';
  document.querySelectorAll('#rangeSwitch button').forEach(button => button.classList.toggle('selected', button.dataset.range === '1y'));
  loadChart('1y');
  startProfileRefresh();
  try {
    const data = await NorthstarAPI.financials(symbol);
    // Batch 3c: a second navigation may have started while the filings
    // were loading; its render owns the view now.
    if (!isCurrentProfileNav(navSeq)) return;
    profileName.textContent = data.name || profile.name;
    if (data.sector) profileTicker.textContent = `${symbol} · ${data.sector}`;
    profilePrice.textContent = fin(data.price) == null ? '—' : `$${data.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const change = fin(data.changePercent);
    profileChange.textContent = change == null ? '—' : `${change >= 0 ? '+' : ''}${change.toFixed(2)}%`;
    profileChange.className = change != null && change < 0 ? 'negative' : 'positive';
    lastProfileFreshness = profileFreshnessLabel(data);
    document.querySelector('#profileUpdated').textContent = lastProfileFreshness;
    renderFinancials(data);
    renderSnapshot(profile, data);
  } catch (error) {
    // Batch 3c: a stale load must not paint its error state over the
    // new ticker either.
    if (!isCurrentProfileNav(navSeq)) return;
    if (error.status === 404) {
      renderFinancialsUnavailable('No SEC filings found for this ticker. Financial statements are only available for US-listed companies that file with the SEC.');
    } else {
      renderFinancialsUnavailable('Financials temporarily unavailable. Try again shortly.');
    }
  }
  window.scrollTo(0, 0);
  // L9: a caller may ask for a section (e.g. the home "Valuation & risk"
  // card opens the profile's valuation section). Scroll after the
  // financials render, so the section's position is final.
  if (section) { setProfileGroup(profileGroupForSection(section) || activeProfileGroup); document.getElementById(section)?.scrollIntoView(); }
};
// --- Peer set toggle (Phase 2): Closest peers (from the peer map via the
// API) or Sector peers (same sector, largest by market cap, from the
// screener universe). Sector peers have no debt/equity in the summary, so
// that column shows a dash for them rather than a guessed number.
let peerMode = 'closest';
let lastProfileData = null;
function renderComparisonTable(data, peers) {
  const m = data.metrics || {};
  let rows = [[data.name || data.symbol, fmtCap(m.cap), fmtNum(m.pe, 1), fmtPct(m.roe), fmtSignedPct(m.growth), fmtNum(m.debt_equity)]];
  if (peerMode === 'sector' && typeof stocks !== 'undefined' && stocks.length) {
    const self = stocks.find(s => s.ticker === data.symbol);
    const sector = self ? self.sector : null;
    const sectorPeers = stocks.filter(s => s.ticker !== data.symbol && (!sector || s.sector === sector)).sort((a, b) => (b.capNum ?? -1) - (a.capNum ?? -1)).slice(0, 7);
    rows = rows.concat(sectorPeers.map(s => [s.name, fmtCap(s.capNum), fmtNum(s.peNum, 1), fmtPct(s.roeNum), fmtSignedPct(s.growthNum), '—']));
  } else {
    rows = rows.concat((peers || []).map(p => [p.name || p.symbol, fmtCap(p.cap), fmtNum(p.pe, 1), fmtPct(p.roe), fmtSignedPct(p.growth), fmtNum(p.debt_equity)]));
  }
  table('comparisonTable', ['Company', 'Market cap', 'P/E', 'ROE', 'Revenue growth', 'Debt / equity'], rows);
}
// --- Advanced peer comparison (Phase 7): a user-built peer set (up to
// PEER_MAX peers) compared on the metrics in peer-compare.js, with a
// rebased price chart, CSV/Excel export and saved peer groups. The
// pure math and formatting rules live in peer-compare.js; this is the
// wiring. The subject's figures come from the already-loaded profile
// data; each peer's financials and 5-year chart are fetched once and
// cached by symbol. A peer with no stored financials shows an honest
// unavailable row, never invented figures.
function peerCmpModuleReady() {
  return typeof PEER_METRICS !== 'undefined' && typeof peerMetricsFromFinancials === 'function';
}
function peerCmpEl(id) { return document.querySelector(`#${id}`); }
function peerCmpSetMessage(text) {
  const el = peerCmpEl('peerCmpMessage');
  if (el) el.textContent = text || '';
}
// Blank the whole panel and drop its state. Called from
// clearProfileExtras on every navigation, so one ticker's peers never
// show on the next profile.
function resetPeerComparePanel() {
  peerCmpState = null;
  if (peerCmpSearchTimer) { clearTimeout(peerCmpSearchTimer); peerCmpSearchTimer = null; }
  ['peerCmpChips', 'peerCmpColumns', 'peerCmpChart', 'peerCmpLegend', 'peerCmpSavedGroups'].forEach(id => {
    const el = peerCmpEl(id);
    if (el) el.innerHTML = '';
  });
  ['peerCmpStatus', 'peerCmpChartNote'].forEach(id => {
    const el = peerCmpEl(id);
    if (el) el.textContent = '';
  });
  const search = peerCmpEl('peerCmpSearch');
  if (search) search.value = '';
  const results = peerCmpEl('peerCmpSearchResults');
  if (results) { results.innerHTML = ''; results.hidden = true; }
  const groupName = peerCmpEl('peerCmpGroupName');
  if (groupName) groupName.value = '';
  peerCmpSetMessage('');
}
function peerCmpMetric(key) { return PEER_METRICS.find(metric => metric.key === key); }
function peerCmpFormat(metric, value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  if (metric.format === 'signedPct') return fmtSignedPct(value);
  if (metric.format === 'pct') return fmtPct(value);
  if (metric.format === 'num1') return fmtNum(value, 1);
  if (metric.format === 'num2') return fmtNum(value, 2);
  if (metric.format === 'cap') return value < 0 ? `-${fmtCap(-value)}` : fmtCap(value);
  return fmtNum(value, 2);
}
// Chart points as clean [ts, close] pairs, ascending.
function peerCmpCleanPoints(points) {
  const out = [];
  (points || []).forEach(point => {
    if (!Array.isArray(point)) return;
    const ts = Number(point[0]);
    const close = Number(point[1]);
    if (Number.isFinite(ts) && Number.isFinite(close) && close > 0) out.push([ts, close]);
  });
  out.sort((a, b) => a[0] - b[0]);
  return out;
}
function peerCmpFillPerformance(entry) {
  if (!entry || !entry.row) return;
  entry.row.values.perf1y = peerPerformance(entry.points, 1);
  entry.row.values.perf3y = peerPerformance(entry.points, 3);
  entry.row.values.perf5y = peerPerformance(entry.points, 5);
}
// Fetch one peer's financials and 5-year chart in parallel, once, and
// cache the result by symbol. `prefetched` carries financials already
// loaded by the add-peer search, so that ticker is not fetched twice.
// The navigation token plus the state identity guard every resolve: a
// slow fetch from an earlier ticker can never render into this one.
function peerCmpLoadPeer(symbol, token, prefetched) {
  const state = peerCmpState;
  if (!state) return Promise.resolve();
  const cached = state.cache[symbol];
  if (cached && (cached.status === 'ok' || cached.status === 'loading')) return cached.promise || Promise.resolve();
  const entry = { status: 'loading', row: null, points: [], promise: null };
  state.cache[symbol] = entry;
  const financialsPromise = prefetched
    ? Promise.resolve(prefetched)
    : NorthstarAPI.financials(symbol);
  entry.promise = Promise.allSettled([financialsPromise, NorthstarAPI.chart(symbol, '5y')])
    .then(([financials, chart]) => {
      if (!isCurrentProfileNav(token) || peerCmpState !== state) return;
      entry.points = chart.status === 'fulfilled' ? peerCmpCleanPoints(chart.value && chart.value.points) : [];
      if (financials.status === 'fulfilled' && financials.value) {
        entry.row = peerMetricsFromFinancials(financials.value);
        if (!entry.row.symbol) entry.row.symbol = symbol;
        if (!entry.row.name) entry.row.name = financials.value.name || symbol;
        entry.status = 'ok';
        peerCmpFillPerformance(entry);
      } else {
        entry.status = 'error';
      }
      renderPeerCompare();
    });
  return entry.promise;
}
function peerCmpLoadSubjectChart(token) {
  const state = peerCmpState;
  if (!state) return;
  const entry = state.cache[state.subject];
  NorthstarAPI.chart(state.subject, '5y')
    .then(chart => {
      if (!isCurrentProfileNav(token) || peerCmpState !== state) return;
      entry.points = peerCmpCleanPoints(chart && chart.points);
      peerCmpFillPerformance(entry);
      renderPeerCompare();
    })
    .catch(() => {
      if (!isCurrentProfileNav(token) || peerCmpState !== state) return;
      entry.points = [];
      renderPeerCompare();
    });
}
function peerCmpLoadPeers(token) {
  if (!peerCmpState) return;
  peerCmpState.peers.forEach(symbol => peerCmpLoadPeer(symbol, token));
}
function initPeerCompare(data) {
  const panel = peerCmpEl('peerCmpPanel');
  if (!panel) return;
  if (!peerCmpModuleReady()) {
    peerCmpState = null;
    peerCmpSetMessage('Advanced peer comparison is unavailable right now.');
    return;
  }
  const subject = data.symbol;
  const closest = [];
  (data.peers || []).forEach(peer => {
    if (!peer || !peer.symbol) return;
    const result = addPeer(closest, peer.symbol, subject);
    if (!result.error) closest.splice(0, closest.length, ...result.list);
  });
  const subjectRow = peerMetricsFromFinancials(data);
  if (!subjectRow.symbol) subjectRow.symbol = subject;
  if (!subjectRow.name) subjectRow.name = data.name || subject;
  peerCmpState = {
    subject,
    subjectName: subjectRow.name,
    closestPeers: closest,
    peers: [...closest],
    columns: [...PEER_DEFAULT_COLUMNS],
    rangeYears: 5,
    cache: { [subject]: { status: 'ok', row: subjectRow, points: [], promise: null } },
  };
  const search = peerCmpEl('peerCmpSearch');
  if (search) search.value = '';
  const results = peerCmpEl('peerCmpSearchResults');
  if (results) { results.innerHTML = ''; results.hidden = true; }
  const groupName = peerCmpEl('peerCmpGroupName');
  if (groupName) groupName.value = '';
  peerCmpSetMessage('');
  renderPeerCmpColumns();
  renderPeerCmpSavedGroups();
  renderPeerCompare();
  const token = profileNavToken();
  peerCmpLoadSubjectChart(token);
  peerCmpLoadPeers(token);
  renderPeerCompare();
}
function renderPeerCmpChips() {
  const el = peerCmpEl('peerCmpChips');
  if (!el || !peerCmpState) return;
  const subjectChip = `<span class="peer-cmp-chip peer-cmp-chip-subject">${escapeHtml(peerCmpState.subject)}<small>subject</small></span>`;
  const peerChips = peerCmpState.peers.map(symbol =>
    `<span class="peer-cmp-chip">${escapeHtml(symbol)}<button type="button" data-peer-remove="${escapeHtml(symbol)}" aria-label="Remove ${escapeHtml(symbol)}">×</button></span>`).join('');
  el.innerHTML = subjectChip + peerChips
    + (peerCmpState.peers.length ? '' : '<span class="peer-cmp-no-peers">No peers selected. Add one below, or reset to the closest peers.</span>');
}
function renderPeerCmpColumns() {
  const el = peerCmpEl('peerCmpColumns');
  if (!el || !peerCmpState) return;
  el.innerHTML = PEER_METRICS.map(metric => {
    const title = `${metric.label} (${metric.period})${metric.definition ? ` — ${metric.definition}` : ''}`;
    const checked = peerCmpState.columns.includes(metric.key) ? ' checked' : '';
    return `<label title="${escapeHtml(title)}"><input type="checkbox" data-peer-column="${escapeHtml(metric.key)}"${checked}> ${escapeHtml(metric.label)}</label>`;
  }).join('');
}
function peerCmpVisibleRows() {
  // Subject first, then peers, each with its cache entry.
  const symbols = [peerCmpState.subject, ...peerCmpState.peers];
  return symbols.map((symbol, index) => ({ symbol, index, entry: peerCmpState.cache[symbol] || null }));
}
function renderPeerCmpTable() {
  const el = peerCmpEl('peerCompareTable');
  const note = peerCmpEl('peerCompareNote');
  if (!el || !peerCmpState) return;
  const keys = peerCmpState.columns;
  const metrics = keys.map(peerCmpMetric).filter(Boolean);
  const rows = peerCmpVisibleRows();
  const available = rows.filter(row => row.entry && row.entry.status === 'ok' && row.entry.row);
  const bestWorst = peerBestWorst(available.map(row => row.entry.row.values), keys);
  const shadeClass = (key, symbol) => {
    const marks = bestWorst[key];
    if (!marks || marks.best == null || marks.worst == null || marks.best === marks.worst) return '';
    const bestRow = available[marks.best];
    const worstRow = available[marks.worst];
    if (!bestRow || !worstRow) return '';
    if (bestRow.entry.row.values[key] === worstRow.entry.row.values[key]) return '';
    if (bestRow.symbol === symbol) return ' peer-cmp-best';
    if (worstRow.symbol === symbol) return ' peer-cmp-worst';
    return '';
  };
  const head = `<thead><tr><th>Company</th>${metrics.map(metric =>
    `<th title="${escapeHtml(`${metric.label} (${metric.period})${metric.definition ? ` — ${metric.definition}` : ''}`)}">${escapeHtml(metric.label)}<small>${escapeHtml(metric.period)}</small></th>`).join('')}<th></th></tr></thead>`;
  const body = rows.map(row => {
    const isSubject = row.index === 0;
    const removeCell = isSubject ? '<td></td>'
      : `<td><button type="button" class="peer-cmp-remove" data-peer-remove="${escapeHtml(row.symbol)}" aria-label="Remove ${escapeHtml(row.symbol)}">×</button></td>`;
    if (!row.entry || row.entry.status === 'loading') {
      return `<tr${isSubject ? ' class="peer-cmp-subject-row"' : ''}><td>${escapeHtml(row.symbol)}<small>Loading…</small></td><td colspan="${metrics.length}">Loading stored financials…</td>${removeCell}</tr>`;
    }
    if (row.entry.status !== 'ok' || !row.entry.row) {
      return `<tr><td>${escapeHtml(row.symbol)}<small>No stored financials</small></td><td colspan="${metrics.length}">No stored financials exist for ${escapeHtml(row.symbol)}, so no figures are shown for it.</td>${removeCell}</tr>`;
    }
    const data = row.entry.row;
    const company = `${escapeHtml(data.name || row.symbol)}<small>${escapeHtml(row.symbol)}${data.periodLabel ? ` · ${escapeHtml(data.periodLabel)}` : ''}</small>`;
    const cells = metrics.map(metric =>
      `<td class="${shadeClass(metric.key, row.symbol).trim()}">${escapeHtml(peerCmpFormat(metric, data.values[metric.key]))}</td>`).join('');
    return `<tr${isSubject ? ' class="peer-cmp-subject-row"' : ''}><td>${company}</td>${cells}${removeCell}</tr>`;
  }).join('');
  el.innerHTML = `${head}<tbody>${body}</tbody>`;
  if (note) {
    const lines = ['Shading marks the best and worst value among the companies shown, where higher or lower is unambiguously better; for valuation multiples and debt, lower is shaded best. A dash means the figure is not reported for that company.'];
    available.forEach(row => {
      if (row.entry.row.epsGrowthNote) lines.push(`${row.symbol}: ${row.entry.row.epsGrowthNote}`);
    });
    note.innerHTML = lines.map(line => escapeHtml(line)).join('<br>');
  }
}
function renderPeerCmpStatus() {
  const el = peerCmpEl('peerCmpStatus');
  if (!el || !peerCmpState) return;
  const loading = peerCmpState.peers.filter(symbol => {
    const entry = peerCmpState.cache[symbol];
    return !entry || entry.status === 'loading';
  }).length;
  el.textContent = loading
    ? `Loading peer financials… (${peerCmpState.peers.length - loading} of ${peerCmpState.peers.length} peers loaded)`
    : '';
}
function renderPeerCmpChart() {
  const chartEl = peerCmpEl('peerCmpChart');
  const legendEl = peerCmpEl('peerCmpLegend');
  const noteEl = peerCmpEl('peerCmpChartNote');
  if (!chartEl || !peerCmpState) return;
  document.querySelectorAll('#peerCmpRangeSwitch button').forEach(button => {
    button.classList.toggle('selected', Number(button.dataset.peerRange) === peerCmpState.rangeYears);
  });
  const symbols = [peerCmpState.subject, ...peerCmpState.peers];
  // Only companies with stored financials are drawn, matching the
  // table; an unavailable peer's row already explains its absence.
  const withPoints = symbols
    .map((symbol, index) => ({ symbol, index, entry: peerCmpState.cache[symbol] || null }))
    .filter(series => series.entry && series.entry.status === 'ok')
    .map(series => ({ ...series, points: series.entry.points || [] }))
    .filter(series => series.points.length >= 2);
  if (!withPoints.length) {
    chartEl.innerHTML = '<p class="peer-cmp-empty">Price history is unavailable for the companies shown right now, so no performance chart can be drawn.</p>';
    if (legendEl) legendEl.innerHTML = '';
    if (noteEl) noteEl.textContent = '';
    return;
  }
  const endTs = Math.max(...withPoints.map(series => series.points[series.points.length - 1][0]));
  const startTs = endTs - peerCmpState.rangeYears * 365.25 * 86400;
  const drawn = [];
  let shorterHistory = false;
  withPoints.forEach(series => {
    const rebased = rebaseSeries(series.points, startTs);
    if (rebased.length < 2) return;
    if (rebased[0].ts > startTs + 60 * 86400) shorterHistory = true;
    drawn.push({ ...series, rebased });
  });
  if (!drawn.length) {
    chartEl.innerHTML = '<p class="peer-cmp-empty">Price history is unavailable for the companies shown right now, so no performance chart can be drawn.</p>';
    if (legendEl) legendEl.innerHTML = '';
    if (noteEl) noteEl.textContent = '';
    return;
  }
  const values = drawn.flatMap(series => series.rebased.map(point => point.value));
  let min = Math.min(100, ...values);
  let max = Math.max(100, ...values);
  const pad = Math.max((max - min) * 0.05, 2);
  min -= pad;
  max += pad;
  const width = 760;
  const height = 280;
  const left = 8;
  const right = 692;
  const top = 12;
  const bottom = 246;
  const x = ts => left + ((ts - startTs) / (endTs - startTs)) * (right - left);
  const y = value => bottom - ((value - min) / (max - min)) * (bottom - top);
  const gridValues = [...new Set([Math.round(min + pad), 100, Math.round(max - pad)])].sort((a, b) => a - b);
  const grid = gridValues.map(value =>
    `<line class="peer-cmp-grid" x1="${left}" x2="${right}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}"/><text class="peer-cmp-axis" x="${right + 8}" y="${(y(value) + 3).toFixed(1)}">${value}</text>`).join('');
  const lines = drawn.map(series => {
    // Thin long daily series so the SVG stays light; the shape is kept.
    const stride = Math.max(1, Math.ceil(series.rebased.length / 400));
    const sampled = series.rebased.filter((point, i) => i % stride === 0 || i === series.rebased.length - 1);
    const coords = sampled.map(point => `${x(point.ts).toFixed(1)},${y(point.value).toFixed(1)}`).join(' L');
    const color = PEER_CMP_COLORS[series.index % PEER_CMP_COLORS.length];
    const strokeWidth = series.index === 0 ? 3 : 1.8;
    return `<path d="M${coords}" fill="none" stroke="${color}" stroke-width="${strokeWidth}" vector-effect="non-scaling-stroke"/>`;
  }).join('');
  const midTs = startTs + (endTs - startTs) / 2;
  const dates = `<text class="peer-cmp-axis" x="${left}" y="${height - 8}">${escapeHtml(fmtChartDate(startTs))}</text>`
    + `<text class="peer-cmp-axis" x="${((left + right) / 2).toFixed(0)}" y="${height - 8}" text-anchor="middle">${escapeHtml(fmtChartDate(midTs))}</text>`
    + `<text class="peer-cmp-axis" x="${right}" y="${height - 8}" text-anchor="end">${escapeHtml(fmtChartDate(endTs))}</text>`;
  chartEl.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Rebased price performance chart">${grid}${lines}${dates}</svg>`;
  if (legendEl) {
    legendEl.innerHTML = drawn.map(series =>
      `<span><i class="peer-cmp-swatch"></i>${escapeHtml(series.symbol)}</span>`).join('');
    // Swatch colours via CSSOM, not generated inline style attributes
    // (Phase 11): the CSP needs no 'unsafe-inline' for styles.
    legendEl.querySelectorAll('.peer-cmp-swatch').forEach((swatch, i) => {
      swatch.style.background = PEER_CMP_COLORS[drawn[i].index % PEER_CMP_COLORS.length];
    });
  }
  if (noteEl) {
    const missing = symbols.filter(symbol => {
      const entry = peerCmpState.cache[symbol];
      return entry && entry.status === 'ok' && !drawn.some(series => series.symbol === symbol);
    });
    const notes = [`Each line is rebased to 100 at the start of the ${peerCmpState.rangeYears}-year window, from stored closing prices.`];
    if (shorterHistory) notes.push('Companies with a shorter trading history start later in the window; their line begins at 100 on their first stored close.');
    if (missing.length) notes.push(`No stored price history for ${missing.join(', ')}, so ${missing.length === 1 ? 'it is' : 'they are'} not drawn.`);
    noteEl.textContent = notes.join(' ');
  }
}
function renderPeerCompare() {
  if (!peerCmpState) return;
  renderPeerCmpChips();
  renderPeerCmpTable();
  renderPeerCmpStatus();
  renderPeerCmpChart();
}
function peerCmpExportableRows() {
  return peerCmpVisibleRows()
    .filter(row => row.entry && row.entry.status === 'ok' && row.entry.row)
    .map(row => row.entry.row);
}
function peerCmpDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
function peerCmpExport(kind) {
  if (!peerCmpState || !peerCmpModuleReady()) return;
  const rows = peerCmpExportableRows();
  if (!rows.length) {
    peerCmpSetMessage('Nothing to export yet. Wait for the peer financials to load.');
    return;
  }
  const date = new Date().toISOString().slice(0, 10);
  const filename = `northstar-peers-${peerCmpState.subject}-${date}.${kind === 'csv' ? 'csv' : 'xlsx'}`;
  if (kind === 'csv') {
    const csv = peerCompareCsv({
      subject: peerCmpState.subject,
      subjectName: peerCmpState.subjectName,
      generatedDate: date,
      peerSymbols: rows.slice(1).map(row => row.symbol),
    }, rows, peerCmpState.columns);
    peerCmpDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
  } else {
    if (typeof rowsToXlsx !== 'function') {
      peerCmpSetMessage('Excel export is unavailable right now.');
      return;
    }
    const exported = peerCompareExportRows(rows, peerCmpState.columns);
    const bytes = rowsToXlsx(exported.rows, exported.columns);
    peerCmpDownload(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
  }
  if (typeof showToast === 'function') {
    showToast(`Exported ${rows.length} ${rows.length === 1 ? 'company' : 'companies'} to ${kind === 'csv' ? 'CSV' : 'Excel'}.`);
  }
}
function peerCmpSavedGroups() {
  const raw = typeof lsGet === 'function' ? lsGet(PEER_CMP_GROUP_KEY, []) : [];
  if (!Array.isArray(raw)) return [];
  return raw.map(group => normalizePeerGroup(group)).filter(Boolean);
}
function renderPeerCmpSavedGroups() {
  const el = peerCmpEl('peerCmpSavedGroups');
  if (!el) return;
  const groups = peerCmpSavedGroups();
  if (!groups.length) {
    el.innerHTML = '<p class="peer-cmp-saved-empty">No saved peer groups yet. Saved groups stay in this browser.</p>';
    return;
  }
  el.innerHTML = groups.map((group, index) =>
    `<div class="peer-cmp-saved-item"><span><b>${escapeHtml(group.name)}</b><small>${escapeHtml(group.subject)} · ${group.peers.length} ${group.peers.length === 1 ? 'peer' : 'peers'}</small></span>`
    + `<button type="button" class="button button-quiet" data-peer-group-load="${index}">Load</button>`
    + `<button type="button" class="button button-quiet" data-peer-group-delete="${index}">Delete</button></div>`).join('');
}
function peerCmpSaveGroup() {
  if (!peerCmpState) return;
  const input = peerCmpEl('peerCmpGroupName');
  const name = input ? input.value.trim() : '';
  if (!name) {
    peerCmpSetMessage('Give the peer group a name before saving it.');
    return;
  }
  if (!peerCmpState.peers.length) {
    peerCmpSetMessage('Add at least one peer before saving a group.');
    return;
  }
  const group = normalizePeerGroup({
    name,
    subject: peerCmpState.subject,
    peers: [...peerCmpState.peers],
    columns: [...peerCmpState.columns],
    savedAt: Date.now(),
  });
  if (!group) {
    peerCmpSetMessage('That peer group could not be saved.');
    return;
  }
  const groups = peerCmpSavedGroups()
    .filter(saved => !(saved.subject === group.subject && saved.name.toLowerCase() === group.name.toLowerCase()));
  groups.push(group);
  if (typeof lsSet === 'function') lsSet(PEER_CMP_GROUP_KEY, groups);
  if (input) input.value = '';
  renderPeerCmpSavedGroups();
  peerCmpSetMessage(`Saved peer group "${group.name}" for ${group.subject}.`);
  if (typeof showToast === 'function') showToast(`Peer group "${group.name}" saved.`);
}
function peerCmpLoadGroup(index) {
  if (!peerCmpState) return;
  const group = peerCmpSavedGroups()[index];
  if (!group) return;
  const peers = group.peers.filter(symbol => symbol !== peerCmpState.subject).slice(0, PEER_MAX);
  const validKeys = PEER_METRICS.map(metric => metric.key);
  const columns = group.columns.filter(key => validKeys.includes(key));
  peerCmpState.peers = peers;
  peerCmpState.columns = columns.length ? columns : [...PEER_DEFAULT_COLUMNS];
  renderPeerCmpColumns();
  renderPeerCompare();
  peerCmpLoadPeers(profileNavToken());
  renderPeerCompare();
  const notes = [`Loaded peer group "${group.name}".`];
  if (group.subject !== peerCmpState.subject) {
    notes.push(`It was saved for ${group.subject}; its peers and columns are now applied to ${peerCmpState.subject}.`);
  }
  if (peers.length !== group.peers.length) {
    notes.push('The current subject was dropped from the peer list.');
  }
  peerCmpSetMessage(notes.join(' '));
}
function peerCmpDeleteGroup(index) {
  const groups = peerCmpSavedGroups();
  const group = groups[index];
  if (!group) return;
  groups.splice(index, 1);
  if (typeof lsSet === 'function') lsSet(PEER_CMP_GROUP_KEY, groups);
  renderPeerCmpSavedGroups();
  peerCmpSetMessage(`Deleted peer group "${group.name}".`);
}
async function peerCmpAddFromSearch(symbol) {
  if (!peerCmpState || !peerCmpModuleReady()) return;
  const state = peerCmpState;
  const token = profileNavToken();
  const result = addPeer(state.peers, symbol, state.subject);
  if (result.error) {
    peerCmpSetMessage(result.error);
    return;
  }
  peerCmpSetMessage(`Checking stored financials for ${symbol}…`);
  let data;
  try {
    data = await NorthstarAPI.financials(symbol);
  } catch (error) {
    if (!isCurrentProfileNav(token) || peerCmpState !== state) return;
    peerCmpSetMessage(`No stored financials exist for ${symbol}, so it cannot be added as a peer.`);
    return;
  }
  if (!isCurrentProfileNav(token) || peerCmpState !== state) return;
  if (!data) {
    peerCmpSetMessage(`No stored financials exist for ${symbol}, so it cannot be added as a peer.`);
    return;
  }
  state.peers = result.list;
  const search = peerCmpEl('peerCmpSearch');
  if (search) search.value = '';
  const results = peerCmpEl('peerCmpSearchResults');
  if (results) { results.innerHTML = ''; results.hidden = true; }
  peerCmpSetMessage(`Added ${symbol} as a peer.`);
  renderPeerCompare();
  peerCmpLoadPeer(symbol, token, data);
  renderPeerCompare();
}
function peerCmpSearch(query) {
  const resultsEl = peerCmpEl('peerCmpSearchResults');
  if (!resultsEl || !peerCmpState) return;
  const state = peerCmpState;
  const token = profileNavToken();
  NorthstarAPI.search(query)
    .then(results => {
      if (!isCurrentProfileNav(token) || peerCmpState !== state) return;
      if (!results || !results.length) {
        resultsEl.innerHTML = '<p class="peer-cmp-results-empty">No match. Try a ticker instead.</p>';
        resultsEl.hidden = false;
        return;
      }
      resultsEl.innerHTML = results.map(result =>
        `<button type="button" data-peer-result="${escapeHtml(result.symbol)}"><b>${escapeHtml(result.symbol)}</b><span>${escapeHtml(result.name || '')}</span><em>${escapeHtml(result.sector || '')}</em></button>`).join('');
      resultsEl.hidden = false;
    })
    .catch(() => {
      if (!isCurrentProfileNav(token) || peerCmpState !== state) return;
      resultsEl.innerHTML = '';
      resultsEl.hidden = true;
      peerCmpSetMessage('Peer search is unavailable right now.');
    });
}
// --- Valuation (Phase 7): bear / base / bull DCF from the reported
// trailing-twelve-month free cash flow, plus the reverse-DCF implied
// growth rate and a peer P/E comparison. The base assumptions are
// editable; changing them recomputes from the same reported figures.
// When a figure is missing (the static files carry the new fields only
// after the next data rebuild), the section says what is missing
// instead of showing a value built on a guess.
function renderValuation(data, resetInputs) {
  const grid = document.querySelector('#valScenarios');
  const note = document.querySelector('#valNote');
  const impliedEl = document.querySelector('#valImplied');
  const compsEl = document.querySelector('#valComps');
  const warningEl = document.querySelector('#valTerminalWarning');
  const sensEl = document.querySelector('#valSensitivity');
  if (!grid || !note || !impliedEl || !compsEl) return;
  const m = data.metrics || {};
  if (resetInputs) {
    const growthInput = document.querySelector('#valGrowth');
    // Missing growth starts blank (never a fabricated 0%); the user
    // supplies their own assumption or the valuation stays unavailable.
    growthInput.value = fin(m.growth) == null ? '' : (Math.min(Math.max(m.growth, 0), 0.15) * 100).toFixed(1);
    growthInput.placeholder = fin(m.growth) == null ? 'not reported' : '';
    document.querySelector('#valDiscount').value = '10';
    document.querySelector('#valTerminal').value = '2.5';
  }
  const readNumber = id => {
    const v = parseFloat(document.querySelector(id).value);
    return Number.isFinite(v) ? v / 100 : undefined;
  };
  // Assumptions vs reported, per input (audit C): only the base-growth
  // default starts from a reported figure (revenue growth, capped
  // 0-15%, cap stated); discount and terminal growth are pure
  // assumptions, and any edit makes the value the user's assumption.
  const growthSource = document.querySelector('#valGrowthSource');
  if (growthSource) {
    const entered = readNumber('#valGrowth');
    const reported = fin(m.growth);
    const capped = reported == null ? null : Math.min(Math.max(reported, 0), 0.15);
    growthSource.textContent = reported == null
      ? 'Revenue growth is not reported. Enter your own assumption.'
      : (entered != null && Math.abs(entered - capped) > 0.00051
        ? `Edited: your assumption. It started at reported revenue growth of ${fmtPct(reported)}${capped !== reported ? `, capped at ${fmtPct(capped)}` : ''}.`
        : `Starts at reported revenue growth of ${fmtPct(reported)}${capped !== reported ? `, capped at ${fmtPct(capped)} so one strong year does not drive the whole model` : ''}.`);
  }
  const result = dcfScenarios({
    fcf: m.fcf_ttm, shares: m.shares_outstanding, netDebt: m.net_debt,
    price: data.price, growth: m.growth, epsTtm: m.eps_ttm,
    peerPes: (data.peers || []).map(p => p.pe),
    baseGrowth: readNumber('#valGrowth'),
    baseDiscount: readNumber('#valDiscount'),
    baseTerminal: readNumber('#valTerminal'),
  });
  if (result.missing.length) {
    grid.innerHTML = '';
    if (warningEl) warningEl.textContent = '';
    if (sensEl) sensEl.innerHTML = '';
    note.textContent = `Valuation unavailable: ${result.missing.join(', ')} not reported yet. Free cash flow, shares and net debt arrive with the next data rebuild.`;
    impliedEl.textContent = '';
    compsEl.textContent = '';
    return;
  }
  // A null case (edited base discount at/below terminal growth) is
  // shown as undefined, never dereferenced and never clamped.
  const card = (title, s) => s == null
    ? `<article class="insight-card"><h3>${title}</h3><p>Undefined under these assumptions${result.invalid.length ? `: ${escapeHtml(result.invalid.join('; '))}` : ''}. No value is shown rather than a clamped one.</p></article>`
    : `<article class="insight-card"><h3>${title}</h3><p>Intrinsic value: ${fmtDollars(s.value)}<br>Vs current price: ${s.upsideVsPrice == null ? '—' : fmtSignedPct(s.upsideVsPrice)}<br>Growth ${fmtPct(s.growthRate)} · discount ${fmtPct(s.discountRate)} · terminal ${fmtPct(s.terminalGrowth)}<br>Terminal value: ${s.terminalShare == null ? '—' : fmtPct(s.terminalShare)} of enterprise value</p></article>`;
  grid.innerHTML = card('Bear', result.bear) + card('Base', result.base) + card('Bull', result.bull);
  if (warningEl) {
    warningEl.textContent = result.base == null
      ? 'Terminal share cannot be computed while the base case is undefined.'
      : `Base case: terminal value is ${result.base.terminalShare == null ? 'not a meaningful share' : fmtPct(result.base.terminalShare)} of enterprise value (present value of terminal value over enterprise value). ${result.base.terminalWarning.message}`;
    warningEl.classList.toggle('dcf-warning-high',
      !!result.base && ['high', 'dominant', 'negative'].includes(result.base.terminalWarning.level));
  }
  // Sensitivity: base-case value per share by discount rate (rows,
  // the FCF model's WACC analogue) and terminal growth (columns).
  if (sensEl) {
    if (result.base == null) {
      sensEl.innerHTML = '<h4>Sensitivity: value per share by discount rate and terminal growth</h4><p class="dcf-sens-empty">Unavailable while the base case is undefined.</p>';
    } else {
      const discountValues = [-0.02, -0.01, 0, 0.01, 0.02].map(o => result.base.discountRate + o);
      const terminalValues = [-0.01, -0.005, 0, 0.005, 0.01].map(o => result.base.terminalGrowth + o);
      const gridValues = dcfFcfSensitivity(
        { fcf: m.fcf_ttm, shares: m.shares_outstanding, netDebt: m.net_debt, years: 5, growthRate: result.base.growthRate },
        discountValues, terminalValues);
      const head = `<tr><th>discount \\ terminal growth</th>${terminalValues.map(v => `<th>${fmtPct(v)}</th>`).join('')}</tr>`;
      const body = gridValues.map((row, r) => `<tr><th>${fmtPct(discountValues[r])}</th>${row.map((v, c) => {
        const classes = [r === 2 && c === 2 ? 'dcf-base-cell' : '',
          v != null && data.price > 0 ? (v >= data.price ? 'positive-text' : 'negative-text') : ''].join(' ').trim();
        return `<td${classes ? ` class="${classes}"` : ''}>${v == null ? '—' : fmtDollars(v)}</td>`;
      }).join('')}</tr>`).join('');
      sensEl.innerHTML = `<h4>Sensitivity: value per share by discount rate and terminal growth</h4><div class="data-table-wrap"><table class="dcf-sens-table"><thead>${head}</thead><tbody>${body}</tbody></table></div><p class="dcf-sens-empty">Centre cell is the base case. A dash means that discount/terminal-growth pair is undefined (discount at or below terminal growth).</p>`;
    }
  }
  note.textContent = `Based on reported trailing-twelve-month free cash flow ${fmtMillions(m.fcf_ttm)} (${m.period_label || 'latest reported period'}), ${fmtShares(m.shares_outstanding)} shares and net debt ${fmtMillions(m.net_debt)}. Five-year projection. The reported figures are the starting point; every growth, discount and terminal figure above is an assumption.`;
  impliedEl.textContent = result.impliedGrowth == null
    ? 'Implied growth: no implied rate exists at the base discount/terminal assumptions (the current price sits outside the -50% to +50% growth range, or the base case is undefined).'
    : `Implied growth: the current price implies ${fmtPct(result.impliedGrowth)} annual free cash flow growth over five years at the base discount rate.`;
  compsEl.textContent = result.peerMedianPe == null
    ? 'Peer comparison: no peer P/E available.'
    : `Peer comparison: the closest peers' median P/E is ${fmtNum(result.peerMedianPe, 1)}x (n=${result.peerCount}); at that multiple, this company's earnings imply ${fmtDollars(result.peerImpliedPrice)}.`;
}
['#valGrowth', '#valDiscount', '#valTerminal'].forEach(id => {
  document.querySelector(id).addEventListener('input', () => { if (lastProfileData) renderValuation(lastProfileData, false); });
});
document.querySelector('#valReset').addEventListener('click', () => { if (lastProfileData) renderValuation(lastProfileData, true); });
// --- Customizable DCF calculator (Phase 5 batch 5b): a revenue-driven
// model whose every input is a labelled assumption. Defaults start
// from reported figures where they exist (dcfCalculatorDefaults in
// dcf.js); an input with no reported figure starts empty and the model
// waits for the user's own assumption. Edited inputs are marked, so
// an assumption is never mistaken for reported data. The bear/base/
// bull FCF DCF above is untouched.
function renderDcfCalculator(data, resetInputs) {
  const outputs = document.querySelector('#dcfOutputs');
  const note = document.querySelector('#dcfNote');
  const sensWacc = document.querySelector('#dcfSensWacc');
  const sensGrowth = document.querySelector('#dcfSensGrowth');
  if (!outputs || !note || !sensWacc || !sensGrowth) return;
  const m = data.metrics || {};
  if (resetInputs || !dcfDefaults) {
    dcfDefaults = dcfCalculatorDefaults({
      revenueTtm: m.revenue_ttm, growth: m.growth, opMargin: m.op_margin,
      shares: m.shares_outstanding, netDebt: m.net_debt,
      annual: data.annual || [], quarterly: data.quarterly || [],
    });
    DCF_FIELDS.forEach(([id, key]) => {
      const input = document.querySelector(`#${id}`);
      const value = dcfDefaults.values[key];
      input.value = value == null ? '' : (value * 100).toFixed(2);
      input.placeholder = value == null ? 'not reported' : '';
    });
  }
  const values = {};
  const needed = [];
  DCF_FIELDS.forEach(([id, key, label]) => {
    const input = document.querySelector(`#${id}`);
    const parsed = parseFloat(input.value);
    values[key] = Number.isFinite(parsed) ? parsed / 100 : null;
    if (values[key] == null) needed.push(label);
    const fallback = dcfDefaults.values[key];
    const edited = values[key] != null
      && (fallback == null || Math.abs(values[key] - fallback) > 0.00051);
    const field = document.querySelector(`#field-${id}`);
    if (field) field.classList.toggle('dcf-edited', edited);
    const source = document.querySelector(`#src-${id}`);
    if (source) {
      source.textContent = dcfDefaults.sources[key].detail
        + (edited ? ' Edited: this is now your assumption.' : '');
      source.className = `dcf-source dcf-source-${dcfDefaults.sources[key].kind}`;
    }
  });
  const base = dcfDefaults.base;
  const warningEl = document.querySelector('#dcfTerminalWarning');
  const clear = message => {
    outputs.innerHTML = '';
    sensWacc.innerHTML = '';
    sensGrowth.innerHTML = '';
    if (warningEl) { warningEl.textContent = ''; warningEl.classList.remove('dcf-warning-high'); }
    note.textContent = message;
  };
  if (base.revenue == null) {
    clear('Calculator unavailable: revenue is not reported for this company, so there is no reported base to project from.');
    return;
  }
  if (needed.length) {
    clear(`The model needs your own assumption for: ${needed.join(', ')}. Nothing is filled in for you where a figure is not reported.`);
    return;
  }
  if (values.wacc <= values.terminalGrowth) {
    clear(`WACC (${fmtPct(values.wacc)}) must be above terminal growth (${fmtPct(values.terminalGrowth)}). At or below it the terminal value is undefined, so no value is shown.`);
    return;
  }
  const params = Object.assign({}, values, {
    revenue: base.revenue, netDebt: base.netDebt, shares: base.shares,
  });
  const cases = dcfCalculatorScenarios(params);
  if (!cases.base) {
    clear('These assumptions cannot produce a value (check for a tax rate at or above 100%, or a negative capital expenditure or depreciation figure).');
    return;
  }
  const price = data.price;
  const money = v => v == null ? '—' : (v < 0 ? `-${fmtCap(-v)}` : fmtCap(v));
  const vsPrice = v => (v == null || price == null || !(price > 0)) ? '—' : fmtSignedPct((v - price) / price);
  const card = (title, value, sub) => `<article class="insight-card"><h3>${title}</h3><p><strong>${value}</strong><br>${sub}</p></article>`;
  const caseRow = (title, shifts, result) => result == null
    ? `<tr><td>${title}<small>${shifts}</small></td><td colspan="4">Undefined under these shifts (WACC at or below terminal growth).</td></tr>`
    : `<tr><td>${title}<small>${shifts}</small></td><td>${money(result.enterpriseValue)}</td><td>${money(result.equityValue)}</td><td>${fmtDollars(result.perShare)}</td><td>${vsPrice(result.perShare)}</td></tr>`;
  outputs.innerHTML = `<div class="insights-grid dcf-cards">`
    + card('Enterprise value', money(cases.base.enterpriseValue), 'Present value of projected free cash flow plus terminal value, under your assumptions.')
    + card('Equity value', money(cases.base.equityValue), base.netDebt == null ? 'Net debt is not reported, so equity value cannot be derived.' : `Enterprise value minus reported ${base.netDebtLabel} of ${money(base.netDebt)}.`)
    + card('Estimated value per share', fmtDollars(cases.base.perShare), base.shares == null ? 'Shares outstanding are not reported, so a per-share value cannot be derived.' : `Equity value over ${fmtShares(base.shares)} ${base.sharesLabel}. Against the current price: ${vsPrice(cases.base.perShare)}.`)
    + `</div><div class="data-table-wrap"><table class="dcf-case-table"><thead><tr><th>Case</th><th>Enterprise value</th><th>Equity value</th><th>Per share</th><th>Vs current price</th></tr></thead><tbody>`
    + caseRow('Bear', 'growth and margin 5 points lower, WACC 2 points higher, terminal growth 0.5 points lower', cases.bear)
    + caseRow('Base', 'your assumptions as entered', cases.base)
    + caseRow('Bull', 'growth and margin 5 points higher, WACC 2 points lower, terminal growth 0.5 points higher', cases.bull)
    + `</tbody></table></div>`;
  // Terminal share = PV(terminal value) / enterprise value, from the
  // model's own breakdown so it always matches the headline EV. The
  // warning escalates at 75% / 90% (dcfTerminalWarning); below that
  // the share is stated without claiming it "leans heavily".
  const terminalShare = cases.base.terminalShare == null
    ? ' Under these assumptions the enterprise value is not positive, so a terminal share is not meaningful and the projected cash flows do not cover the discount rate.'
    : ` The terminal value is ${fmtPct(cases.base.terminalShare)} of the enterprise value.`;
  if (warningEl) {
    warningEl.textContent = cases.base.terminalShare == null
      ? cases.base.terminalWarning.message
      : `Terminal value: ${fmtPct(cases.base.terminalShare)} of enterprise value (present value of terminal value over enterprise value). ${cases.base.terminalWarning.message}`;
    warningEl.classList.toggle('dcf-warning-high',
      ['high', 'dominant', 'negative'].includes(cases.base.terminalWarning.level));
  }
  note.textContent = `Projected five years from reported ${base.revenueLabel} of ${money(base.revenue)}. Free cash flow each year is operating profit after tax, plus depreciation, minus capital expenditure, minus the working-capital build. A model is not investment advice.${terminalShare}`;
  const sensTable = (title, rowLabel, rowKey, rowOffsets, colLabel, colKey, colOffsets) => {
    const rowValues = rowOffsets.map(o => values[rowKey] + o);
    const colValues = colOffsets.map(o => values[colKey] + o);
    const grid = dcfSensitivity(params, rowKey, rowValues, colKey, colValues);
    const head = `<tr><th>${rowLabel} \\ ${colLabel}</th>${colValues.map(v => `<th>${fmtPct(v)}</th>`).join('')}</tr>`;
    const body = grid.map((row, r) => `<tr><th>${fmtPct(rowValues[r])}</th>${row.map((v, c) => {
      const classes = [r === 2 && c === 2 ? 'dcf-base-cell' : '',
        v != null && price > 0 ? (v >= price ? 'positive-text' : 'negative-text') : ''].join(' ').trim();
      return `<td${classes ? ` class="${classes}"` : ''}>${v == null ? '—' : fmtDollars(v)}</td>`;
    }).join('')}</tr>`).join('');
    return `<h4>${title}</h4><div class="data-table-wrap"><table class="dcf-sens-table"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  };
  if (cases.base.perShare == null) {
    sensWacc.innerHTML = '<h4>Sensitivity analysis</h4><p class="dcf-sens-empty">Sensitivity is shown per share, and a per-share value needs reported net debt and shares outstanding.</p>';
    sensGrowth.innerHTML = '';
  } else {
    sensWacc.innerHTML = sensTable('Sensitivity: value per share by WACC and terminal growth',
      'WACC', 'wacc', [-0.02, -0.01, 0, 0.01, 0.02],
      'terminal growth', 'terminalGrowth', [-0.01, -0.005, 0, 0.005, 0.01]);
    sensGrowth.innerHTML = sensTable('Sensitivity: value per share by revenue growth and operating margin',
      'Revenue growth', 'revenueGrowth', [-0.05, -0.025, 0, 0.025, 0.05],
      'operating margin', 'operatingMargin', [-0.05, -0.025, 0, 0.025, 0.05]);
  }
}
DCF_FIELDS.forEach(([id]) => {
  document.querySelector(`#${id}`).addEventListener('input', () => { if (lastProfileData) renderDcfCalculator(lastProfileData, false); });
});
document.querySelector('#dcfReset').addEventListener('click', () => { if (lastProfileData) renderDcfCalculator(lastProfileData, true); });
document.querySelector('#peerSetBtn').addEventListener('click', () => {
  if (!lastProfileData) return;
  peerMode = peerMode === 'closest' ? 'sector' : 'closest';
  document.querySelector('#peerSetBtn').firstChild.textContent = peerMode === 'closest' ? 'Closest peers ' : 'Sector peers ';
  renderComparisonTable(lastProfileData, lastProfileData.peers || []);
  lucide.createIcons();
});
// Advanced peer comparison wiring (Phase 7): one delegated click
// handler for the panel's dynamic buttons (chips, table remove,
// search results, saved groups, range switch), plus the static
// controls. Every handler no-ops until initPeerCompare has run.
const peerCmpPanelEl = document.querySelector('#peerCmpPanel');
if (peerCmpPanelEl) {
  peerCmpPanelEl.addEventListener('click', event => {
    if (!peerCmpState) return;
    const remove = event.target.closest('[data-peer-remove]');
    if (remove) {
      peerCmpState.peers = removePeer(peerCmpState.peers, remove.dataset.peerRemove);
      peerCmpSetMessage(`Removed ${remove.dataset.peerRemove} from the peer set.`);
      renderPeerCompare();
      return;
    }
    const result = event.target.closest('[data-peer-result]');
    if (result) { peerCmpAddFromSearch(result.dataset.peerResult); return; }
    const range = event.target.closest('[data-peer-range]');
    if (range) {
      peerCmpState.rangeYears = Number(range.dataset.peerRange);
      renderPeerCmpChart();
      return;
    }
    const load = event.target.closest('[data-peer-group-load]');
    if (load) { peerCmpLoadGroup(Number(load.dataset.peerGroupLoad)); return; }
    const del = event.target.closest('[data-peer-group-delete]');
    if (del) { peerCmpDeleteGroup(Number(del.dataset.peerGroupDelete)); }
  });
}
const peerCmpSearchEl = document.querySelector('#peerCmpSearch');
if (peerCmpSearchEl) {
  peerCmpSearchEl.addEventListener('input', () => {
    if (peerCmpSearchTimer) clearTimeout(peerCmpSearchTimer);
    const query = peerCmpSearchEl.value.trim();
    const resultsEl = document.querySelector('#peerCmpSearchResults');
    if (query.length < 2) {
      if (resultsEl) { resultsEl.innerHTML = ''; resultsEl.hidden = true; }
      return;
    }
    peerCmpSearchTimer = setTimeout(() => peerCmpSearch(query), 250);
  });
}
const peerCmpColumnsEl = document.querySelector('#peerCmpColumns');
if (peerCmpColumnsEl) {
  peerCmpColumnsEl.addEventListener('change', event => {
    const box = event.target.closest('[data-peer-column]');
    if (!box || !peerCmpState) return;
    const checked = new Set(peerCmpState.columns);
    if (box.checked) checked.add(box.dataset.peerColumn);
    else checked.delete(box.dataset.peerColumn);
    if (!checked.size) {
      // At least one column must stay visible.
      box.checked = true;
      peerCmpSetMessage('At least one column must stay visible.');
      return;
    }
    peerCmpState.columns = PEER_METRICS.map(metric => metric.key).filter(key => checked.has(key));
    renderPeerCmpTable();
  });
}
const peerCmpResetEl = document.querySelector('#peerCmpReset');
if (peerCmpResetEl) {
  peerCmpResetEl.addEventListener('click', () => {
    if (!peerCmpState) return;
    peerCmpState.peers = [...peerCmpState.closestPeers];
    peerCmpSetMessage(peerCmpState.peers.length
      ? 'Peer set reset to the closest peers.'
      : 'No closest peers are stored for this company.');
    renderPeerCompare();
    peerCmpLoadPeers(profileNavToken());
    renderPeerCompare();
  });
}
const peerCmpExportCsvEl = document.querySelector('#peerCmpExportCsv');
if (peerCmpExportCsvEl) peerCmpExportCsvEl.addEventListener('click', () => peerCmpExport('csv'));
const peerCmpExportXlsxEl = document.querySelector('#peerCmpExportXlsx');
if (peerCmpExportXlsxEl) peerCmpExportXlsxEl.addEventListener('click', () => peerCmpExport('xlsx'));
const peerCmpSaveGroupEl = document.querySelector('#peerCmpSaveGroup');
if (peerCmpSaveGroupEl) peerCmpSaveGroupEl.addEventListener('click', peerCmpSaveGroup);
const peerCmpGroupNameEl = document.querySelector('#peerCmpGroupName');
if (peerCmpGroupNameEl) {
  peerCmpGroupNameEl.addEventListener('keydown', event => {
    if (event.key === 'Enter') peerCmpSaveGroup();
  });
}
// Figma header card (Phase 11): Follow toggles the same watchlist star
// the screener uses, stored only in this browser.
// Phase 9: thesis notes the user wrote for this ticker in any
// watchlist, read straight from local storage (app.js owns the
// state; the profile only displays). Hidden when there are none.
function renderThesisNotes(symbol) {
  const wrap = document.querySelector('#thesisNotes');
  const body = document.querySelector('#thesisNotesBody');
  if (!wrap || !body) return;
  let notes = [];
  try {
    const raw = localStorage.getItem('northstar.v2.watchlists');
    const state = raw ? JSON.parse(raw) : null;
    if (state && Array.isArray(state.lists)) {
      for (const list of state.lists.slice(0, 100)) {
        const note = list && list.notes && typeof list.notes === 'object'
          ? list.notes[symbol] : null;
        if (typeof note === 'string' && note.trim()) {
          notes.push({ list: String(list.name || list.id || '').slice(0, 60),
            note: note.slice(0, 2000) });
        }
      }
    }
  } catch (error) { notes = []; }
  wrap.hidden = !notes.length;
  body.innerHTML = notes.map(n => `<div class="thesis-note"><b>${escapeHtml(n.list)}</b><p>${escapeHtml(n.note)}</p></div>`).join('');
}
function syncFollowButton(symbol) {
  const btn = document.querySelector('#profileFollow');
  if (!btn) return;
  const following = typeof favorites !== 'undefined' && favorites.has(symbol);
  btn.textContent = following ? 'Following' : 'Follow';
  btn.classList.toggle('button-following', following);
}
document.querySelector('#profileFollow').addEventListener('click', () => {
  if (typeof favorites === 'undefined' || !profileSymbol) return;
  if (favorites.has(profileSymbol)) favorites.delete(profileSymbol);
  else favorites.add(profileSymbol);
  saveFavorites();
  // Phase 9: the starred watchlist mirrors the stars (app.js).
  if (typeof syncStarredFromFavorites === 'function') syncStarredFromFavorites();
  syncFollowButton(profileSymbol);
});
// Profile groups (audit C): five tabs filter the existing subsections;
// sub-nav links keep their #section hrefs for identification but the
// click is handled here so the URL stays #profile-TICKER (a bare
// #profit hash would lose the ticker on reload) and the containing
// group is shown before scrolling. Arrow keys move between tabs.
document.querySelector('#profileGroupNav').addEventListener('click', event => {
  const tab = event.target.closest('[data-profile-group]');
  if (!tab) return;
  setProfileGroup(tab.dataset.profileGroup);
  document.querySelector('#profileView')?.scrollIntoView({ block: 'start' });
});
document.querySelector('#profileGroupNav').addEventListener('keydown', event => {
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
  const tabs = [...document.querySelectorAll('#profileGroupNav [data-profile-group]')];
  const current = tabs.indexOf(document.activeElement);
  if (current < 0) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? tabs.length - 1
    : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  setProfileGroup(tabs[next].dataset.profileGroup);
  tabs[next].focus();
});
document.querySelector('#companyNav').addEventListener('click', event => {
  const link = event.target.closest('a');
  if (!link) return;
  event.preventDefault();
  const sectionId = link.dataset.profileSection || link.getAttribute('href')?.slice(1);
  setProfileGroup(link.dataset.profileGroup || profileGroupForSection(sectionId) || activeProfileGroup);
  document.querySelectorAll('#companyNav a').forEach(a => a.classList.remove('active'));
  link.classList.add('active');
  if (sectionId) document.getElementById(sectionId)?.scrollIntoView();
});
setProfileGroup('overview');
document.querySelector('#backToScreener').addEventListener('click', () => { stopProfileRefresh(); showView('screener'); });
document.querySelector('#rangeSwitch').addEventListener('click', event => { const button = event.target.closest('[data-range]'); if (!button) return; profileRange = button.dataset.range; document.querySelectorAll('#rangeSwitch button').forEach(item => item.classList.toggle('selected', item === button)); loadChart(button.dataset.range); });
// Chart hover/scrub (batch 2k): moving along the chart shows the date
// and price at that point — mouse hover on desktop, touch/drag on
// mobile (the .price-chart touch-action: pan-y rule in profile.css
// lets horizontal drags reach these handlers while vertical scrolling
// still works). pointerup hides it only for touch: a mouse user keeps
// the tooltip while hovering after the click.
const chartBox = document.querySelector('.price-chart');
if (chartBox) {
  chartBox.addEventListener('pointermove', showChartHover);
  chartBox.addEventListener('pointerdown', showChartHover);
  chartBox.addEventListener('pointerleave', hideChartHover);
  chartBox.addEventListener('pointercancel', hideChartHover);
  chartBox.addEventListener('pointerup', event => { if (event.pointerType === 'touch') hideChartHover(); });
}
document.querySelector('#profitPeriodSwitch').addEventListener('click', event => { const button = event.target.closest('[data-period]'); if (!button || !profitData) return; renderProfit(button.dataset.period); });
document.querySelector('#balancePeriodSwitch').addEventListener('click', event => { const button = event.target.closest('[data-period]'); if (!button || !periodData) return; renderBalance(button.dataset.period); });
document.querySelector('#cashflowPeriodSwitch').addEventListener('click', event => { const button = event.target.closest('[data-period]'); if (!button || !periodData) return; renderCashflow(button.dataset.period); });
document.querySelector('#ratiosPeriodSwitch').addEventListener('click', event => { const button = event.target.closest('[data-period]'); if (!button || !periodData) return; renderRatios(button.dataset.period); });
// Statement search, sort and collapse (Phase 3). The search inputs and
// collapse buttons live in the section toolbars, outside the tables, so
// they survive re-renders; the sort listener is delegated on the document
// because each render rebuilds the table headers.
// Search: filters statement rows by metric name. Sort: clicking a period
// column header sorts by that period's displayed value (click again to
// reverse, click the Metric column for alphabetical order). Collapse:
// hides the statement panel.
document.addEventListener('input', event => {
  const input = event.target.closest ? event.target.closest('.stmt-search') : null;
  if (!input || !input.dataset.table) return;
  statementFilter[input.dataset.table] = input.value;
  applyStatementView(input.dataset.table);
});
document.addEventListener('click', event => {
  const th = event.target.closest ? event.target.closest('th') : null;
  if (th) {
    const tableEl = th.closest('table');
    const tableId = tableEl && tableEl.id;
    if (tableId && statementBuilt[tableId]) {
      const col = [...th.parentNode.children].indexOf(th);
      const current = statementSort[tableId];
      statementSort[tableId] = (current && current.col === col)
        ? { col, dir: -current.dir }
        : { col, dir: col === 0 ? 1 : -1 };
      applyStatementView(tableId);
      return;
    }
  }
  const collapse = event.target.closest ? event.target.closest('.stmt-collapse') : null;
  if (collapse && collapse.dataset.table) {
    const tableEl = document.querySelector(`#${collapse.dataset.table}`);
    const wrap = tableEl ? tableEl.closest('.data-table-wrap') : null;
    if (wrap) {
      wrap.hidden = !wrap.hidden;
      collapse.textContent = wrap.hidden ? 'Expand' : 'Collapse';
    }
  }
});
// Shareholding dropdowns: Institutions, Insiders and Public each open
// their top-5 list like a dropdown; opening one closes the others.
document.querySelectorAll('.holder-group-head').forEach(button => button.addEventListener('click', () => {
  const group = button.closest('.holder-group');
  const willOpen = !group.classList.contains('open');
  document.querySelectorAll('.holder-group.open').forEach(other => { other.classList.remove('open'); other.querySelector('.holder-group-head').setAttribute('aria-expanded', 'false'); });
  if (willOpen) { group.classList.add('open'); button.setAttribute('aria-expanded', 'true'); }
}));
// Restore the view from the URL on load (batch 2j): a reload on
// #screener, #watchlists, #portfolio, #discover or #profile-TICKER
// returns to that view instead of always landing on Home. Since
// Phase 12 this file loads lazily on the first profile open and
// app.js runs the restore itself; the guard stops a second restore
// (and a second profile open) when the loader triggered this load.
if (!window.__northstarProfileOpened) restoreViewFromHash();
