// The screener list is the full listed US common-stock universe (5,515
// companies in the Dec 18, 2026 snapshot), loaded from the pre-built
// search index — the same file the
// search box uses. It is a static snapshot (names/sectors change rarely);
// prices and fundamentals are fetched live per page, below.
let stocks = [];
let stocksLoaded = false;
const PAGE_SIZE = 15;
// The count in user-facing strings comes from the loaded universe, so it
// can never go stale when the universe grows. Before the list loads, the
// current full-universe size is the honest fallback.
const UNIVERSE_FALLBACK_COUNT = 5515;
function universeCountLabel() {
  return (stocks.length || UNIVERSE_FALLBACK_COUNT).toLocaleString('en-US');
}
let currentPage = 1;
const tbody = document.querySelector('#stockRows');
let activeSector = 'all';
let companyQuery = '';
// --- Local persistence (Phase 2): everything saved here stays on this
// device only; nothing is sent anywhere. Favorites, screens, alerts and
// column choices all use these helpers.
const LS_KEYS = { favorites: 'northstar.v1.favorites', screens: 'northstar.v1.screens', alerts: 'northstar.v1.alerts', notifications: 'northstar.v1.notifications', columns: 'northstar.v1.columns', scoreWeights: 'northstar.v1.scoreWeights', columnsSeen: 'northstar.v1.columnsSeen', portfolio: 'northstar.v1.portfolio', watchlists: 'northstar.v2.watchlists', fundAlerts: 'northstar.v1.fundAlerts', formulas: 'northstar.v1.formulas', columnOrder: 'northstar.v1.columnOrder', peerGroups: 'northstar.v1.peerGroups' };
function lsGet(key, fallback) { try { const raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); } catch (error) { return fallback; } }
let lsSetWarned = false;
function lsSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (error) {
    // Storage full/blocked (private mode, quota): features keep working
    // in memory, but never claim a save that will not survive reload.
    if (!lsSetWarned) {
      lsSetWarned = true;
      try { showToast('This browser could not save your data (storage full or blocked), so changes will not survive a reload. Export a backup.'); } catch (e) { /* toast not ready during early init */ }
    }
    return false;
  }
}// P0 audit: one time-bounded fetch for the static data files app.js
// loads directly (api-client.js bounds its own). A hung fetch must
// reach an error/empty state, never sit on "Loading…"/"Connecting…".
async function fetchWithTimeout(url, timeoutMs = 20000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, controller
      ? { cache: 'default', signal: controller.signal } : { cache: 'default' });
  } finally {
    if (timer) clearTimeout(timer);
  }
}
let favorites = new Set(wlCleanTickers(lsGet(LS_KEYS.favorites, [])));
function saveFavorites() { lsSet(LS_KEYS.favorites, [...favorites]); }
// Phase 9: named watchlists (watchlist.js holds the pure logic).
// Stored state is validated/repaired on load; with no stored state
// the old starred favorites migrate into the 'starred' list, which
// always exists and mirrors the screener stars both ways.
let watchlistState = normalizeWatchlists(lsGet(LS_KEYS.watchlists, null), [...favorites]);
function loadWatchlists() {
  watchlistState = normalizeWatchlists(lsGet(LS_KEYS.watchlists, null), [...favorites]);
  return watchlistState;
}
function saveWatchlists() { lsSet(LS_KEYS.watchlists, watchlistState); }
// Star toggled in the screener or on a profile: mirror it into the
// starred list, keeping list order and dropping notes of unstarred
// tickers.
function syncStarredFromFavorites() {
  const starred = watchlistState.lists.find(list => list.id === WL_STARRED_ID);
  if (!starred) return;
  starred.tickers = [
    ...starred.tickers.filter(t => favorites.has(t)),
    ...[...favorites].filter(t => !starred.tickers.includes(t)),
  ];
  for (const ticker of Object.keys(starred.notes)) {
    if (!favorites.has(ticker)) delete starred.notes[ticker];
  }
  saveWatchlists();
}
// Starred list changed in the watchlists view (or by import): the
// favorites set follows it exactly.
function syncFavoritesFromStarred() {
  const starred = watchlistState.lists.find(list => list.id === WL_STARRED_ID);
  favorites = new Set(starred ? starred.tickers : []);
  saveFavorites();
}

// Escape text before interpolating it into innerHTML. Company names,
// tickers and sectors come from SEC-sourced JSON, not direct user input,
// but escaping keeps a poisoned or odd name from breaking out of markup
// or out of an attribute.
function escapeHtml(value) {
  // Missing/non-finite renders as a dash, never 'null'/'undefined'/'NaN'.
  if (value == null || (typeof value === 'number' && !Number.isFinite(value))) return '—';
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Phase 11: the one finite-number guard for financial display paths.
function fin(value) { return (typeof value === 'number' && Number.isFinite(value)) ? value : null; }

function sectorSlug(gics) {
  const map = {
    'Information Technology': 'technology', 'Health Care': 'healthcare',
    'Financials': 'financials', 'Energy': 'energy', 'Industrials': 'industrials',
    'Consumer Discretionary': 'consumer-discretionary',
    'Consumer Staples': 'consumer-staples', 'Materials': 'materials',
    'Utilities': 'utilities', 'Real Estate': 'real-estate',
    'Communication Services': 'communication-services',
  };
  // Unknown sector stays unknown (null), never the 'all' filter sentinel:
  // sector tags exist only for the 517 S&P 500 + Nasdaq-100 members, and
  // bucketing the other ~5,000 companies as one pseudo-sector made the
  // score rank them against each other while claiming sector-relative.
  if (!gics) return null;
  return map[gics] || gics.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

// Numeric fundamentals for the whole universe, from the pre-built summary
// (data/fundamentals-summary.json, rebuilt with the static data). Filtering
// and sorting need numbers for all 5,515 rows, and the per-page live fetch
// only covers 15 — so the summary is the source for filter/sort AND for the
// displayed fundamentals. One snapshot, no mixing: live refresh updates
// only price and daily change (market data), never the fundamental numbers.
let summaryLoaded = false;
// The summary file's Last-Modified date. It is a FILE date, not a
// filing date or a data-build timestamp, and every label says so.
let summaryFileDate = '';
// Newest per-entry generatedAt in the summary (the fundamentals
// build stamp). Preferred over the file date: it is the data
// vintage. Stored summaries without stamps fall back to the file
// date, labelled as such.
let summaryDataDate = '';
function summaryVintageLabel() {
  if (summaryDataDate) return `Summary data built ${summaryDataDate}`;
  if (summaryFileDate) return `Summary file dated ${summaryFileDate} (file date, not a filing date)`;
  return 'Summary date unknown';
}
// Yield to the browser between chunks of universe-wide work so parsing
// 5,515 summary rows is not one long task (TBT). scheduler.yield where
// available, a macrotask otherwise.
function yieldToMain() {
  if (typeof scheduler !== 'undefined' && scheduler.yield) return scheduler.yield();
  return new Promise(resolve => setTimeout(resolve, 0));
}
let summaryPromise = null;
function loadSummary() {
  if (summaryLoaded) return Promise.resolve(true);
  if (!summaryPromise) {
    summaryPromise = loadSummaryOnce().then(ok => {
      if (!ok) summaryPromise = null; // a later visit retries
      return ok;
    });
  }
  return summaryPromise;
}
async function loadSummaryOnce() {
  try {
    const response = await fetchWithTimeout('data/fundamentals-summary.json', 30000);
    if (!response.ok) throw new Error(`Summary unavailable: ${response.status}`);
    const lastModified = response.headers.get('last-modified');
    if (lastModified) summaryFileDate = new Date(lastModified).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Summary data is malformed');
    }
    const stamps = Object.values(data)
      .map(v => v && (v.generatedAt || v.asOf))
      .filter(v => typeof v === 'number' && Number.isFinite(v) && v > 0);
    if (stamps.length) {
      summaryDataDate = new Date(Math.max(...stamps) * 1000)
        .toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    }
    let divYieldCount = 0;
    for (let chunkStart = 0; chunkStart < stocks.length; chunkStart += 700) {
     for (const stock of stocks.slice(chunkStart, chunkStart + 700)) {
      const raw = data[stock.ticker];
      if (!raw || typeof raw !== 'object') continue;
      // Non-finite / non-numeric stored values become unknown
      // (null -> dash), never NaN arithmetic or a toFixed crash
      // downstream (a string pe used to throw mid-load and leave the
      // summary half-applied with filters silently off).
      const v = {};
      for (const [key, value] of Object.entries(raw)) {
        v[key] = (typeof value === 'number' && Number.isFinite(value)) ? value : null;
      }
      stock.capNum = v.cap ?? null; stock.peNum = v.pe ?? null;
      stock.roeNum = v.roe ?? null; stock.growthNum = v.growth ?? null;
      stock.priceNum = v.price ?? null; stock.changeNum = v.change ?? null;
      stock.divYieldNum = v.divYield ?? null;
      stock.roceNum = v.roce ?? null; stock.debtNum = v.debtEquity ?? null;
      stock.epsNum = v.epsTtm ?? null; stock.bvNum = v.bookValue ?? null;
      // Phase 2 batch 2a metrics: valuation, margins, health, CAGRs.
      stock.evNum = v.ev ?? null; stock.psNum = v.ps ?? null;
      stock.pfcfNum = v.pfcf ?? null; stock.fcfYieldNum = v.fcfYield ?? null;
      stock.pegNum = v.peg ?? null; stock.roaNum = v.roa ?? null;
      stock.grossMarginNum = v.grossMargin ?? null; stock.opMarginNum = v.opMargin ?? null;
      stock.netMarginNum = v.netMargin ?? null; stock.quickRatioNum = v.quickRatio ?? null;
      stock.currentRatioNum = v.currentRatio ?? null; stock.interestCoverageNum = v.interestCoverage ?? null;
      stock.revCagr3yNum = v.revCagr3y ?? null; stock.revCagr5yNum = v.revCagr5y ?? null;
      stock.epsCagr3yNum = v.epsCagr3y ?? null; stock.epsCagr5yNum = v.epsCagr5y ?? null;
      stock.fcfGrowthNum = v.fcfGrowth ?? null; stock.fcfTtmNum = v.fcfTtm ?? null; stock.netDebtNum = v.netDebt ?? null;
      // Phase 4 financial-intelligence columns (Dec 2026).
      stock.fcfMarginNum = v.fcfMargin ?? null; stock.roicNum = v.roic ?? null;
      stock.cashConversionNum = v.cashConversion ?? null; stock.netDebtEbitdaNum = v.netDebtEbitda ?? null;
      stock.evEbitdaNum = v.evEbitda ?? null; stock.sharesCagr3yNum = v.sharesCagr3y ?? null;
      stock.sbcPctNum = v.sbcPctRevenue ?? null;
      // Formula-only fields (batch 2j): trailing revenue and the share
      // count, so "Revenue / Shares" works. Not filter columns.
      stock.revenueTtmNum = v.revenueTtm ?? null; stock.sharesNum = v.shares ?? null;
      if (stock.divYieldNum != null) divYieldCount += 1;
      // Show the summary values at once; the live refresh corrects price/change.
      if (stock.cap === '—') stock.cap = fmtCap(v.cap);
      if (stock.pe === '—') stock.pe = v.pe != null ? v.pe.toFixed(1) : '—';
      if (stock.roe === '—') stock.roe = v.roe != null ? `${(v.roe * 100).toFixed(1)}%` : '—';
      if (stock.growth === '—') stock.growth = v.growth != null ? `${v.growth >= 0 ? '+' : ''}${(v.growth * 100).toFixed(1)}%` : '—';
      if (stock.roce === '—') stock.roce = v.roce != null ? `${(v.roce * 100).toFixed(1)}%` : '—';
      if (stock.debt === '—') stock.debt = v.debtEquity != null ? v.debtEquity.toFixed(2) : '—';
      if (stock.ev === '—') stock.ev = fmtCap(v.ev);
      if (stock.ps === '—') stock.ps = v.ps != null ? v.ps.toFixed(1) : '—';
      if (stock.pfcf === '—') stock.pfcf = v.pfcf != null ? v.pfcf.toFixed(1) : '—';
      if (stock.fcfYield === '—') stock.fcfYield = v.fcfYield != null ? `${(v.fcfYield * 100).toFixed(1)}%` : '—';
      if (stock.peg === '—') stock.peg = v.peg != null ? v.peg.toFixed(2) : '—';
      if (stock.roa === '—') stock.roa = v.roa != null ? `${(v.roa * 100).toFixed(1)}%` : '—';
      if (stock.grossMargin === '—') stock.grossMargin = v.grossMargin != null ? `${(v.grossMargin * 100).toFixed(1)}%` : '—';
      if (stock.opMargin === '—') stock.opMargin = v.opMargin != null ? `${(v.opMargin * 100).toFixed(1)}%` : '—';
      if (stock.netMargin === '—') stock.netMargin = v.netMargin != null ? `${(v.netMargin * 100).toFixed(1)}%` : '—';
      if (stock.quickRatio === '—') stock.quickRatio = v.quickRatio != null ? v.quickRatio.toFixed(2) : '—';
      if (stock.currentRatio === '—') stock.currentRatio = v.currentRatio != null ? v.currentRatio.toFixed(2) : '—';
      if (stock.interestCoverage === '—') stock.interestCoverage = v.interestCoverage != null ? v.interestCoverage.toFixed(1) : '—';
      const pctSigned = x => x != null ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%` : '—';
      if (stock.revCagr3y === '—') stock.revCagr3y = pctSigned(v.revCagr3y);
      if (stock.revCagr5y === '—') stock.revCagr5y = pctSigned(v.revCagr5y);
      if (stock.epsCagr3y === '—') stock.epsCagr3y = pctSigned(v.epsCagr3y);
      if (stock.epsCagr5y === '—') stock.epsCagr5y = pctSigned(v.epsCagr5y);
      if (stock.fcfGrowth === '—') stock.fcfGrowth = pctSigned(v.fcfGrowth);
      if (stock.fcfTtm === '—') stock.fcfTtm = fmtCap(v.fcfTtm);
      if (stock.netDebt === '—') stock.netDebt = fmtCap(v.netDebt);
      if (stock.fcfMargin === '—') stock.fcfMargin = v.fcfMargin != null ? `${(v.fcfMargin * 100).toFixed(1)}%` : '—';
      if (stock.roic === '—') stock.roic = v.roic != null ? `${(v.roic * 100).toFixed(1)}%` : '—';
      if (stock.cashConversion === '—') stock.cashConversion = v.cashConversion != null ? `${v.cashConversion.toFixed(2)}x` : '—';
      if (stock.netDebtEbitda === '—') stock.netDebtEbitda = v.netDebtEbitda != null ? `${v.netDebtEbitda.toFixed(1)}x` : '—';
      if (stock.evEbitda === '—') stock.evEbitda = v.evEbitda != null ? `${v.evEbitda.toFixed(1)}x` : '—';
      if (stock.sharesCagr3y === '—') stock.sharesCagr3y = pctSigned(v.sharesCagr3y);
      if (stock.sbcPct === '—') stock.sbcPct = v.sbcPctRevenue != null ? `${(v.sbcPctRevenue * 100).toFixed(1)}%` : '—';
      if (stock.price === '—' && v.price != null) stock.price = `$${Number(v.price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      if (stock.change === '—' && v.change != null) stock.change = `${v.change >= 0 ? '+' : ''}${v.change.toFixed(2)}%`;
     }
     await yieldToMain();
    }
    summaryLoaded = true;
    computeFormulaValues();
    renderFormulaList();
    // Five-factor scores (Phase 6): computed from this summary snapshot,
    // sector-relative, with confidence shown in the Score column.
    computeScores(stocks, scoreWeights);
    const scoreSelect = document.querySelector('#score');
    if (scoreSelect && stocks.some(s => s.scoreNum != null)) scoreSelect.disabled = false;
    // Coverage (Phase 5): show, per field, how many of the 5,515 have a
    // value, so a filter's reach is visible before it is used.
    const coverage = computeCoverage(stocks);
    const total = stocks.length;
    const cov = (field) => `${coverage[field] ?? 0} of ${total}`;
    const fundCov = document.querySelector('#fundamentalsCoverage');
    if (fundCov) fundCov.textContent = `Coverage: market cap ${cov('capNum')} · P/E ${cov('peNum')} · PEG ${cov('pegNum')} · P/S ${cov('psNum')} · P/FCF ${cov('pfcfNum')} · FCF yield ${cov('fcfYieldNum')} · ROE ${cov('roeNum')} · ROA ${cov('roaNum')} · revenue growth ${cov('growthNum')} · revenue CAGR 3Y ${cov('revCagr3yNum')} · EPS CAGR 3Y ${cov('epsCagr3yNum')} · ROCE ${cov('roceNum')} · debt/equity ${cov('debtNum')} · gross margin ${cov('grossMarginNum')} · operating margin ${cov('opMarginNum')} · net margin ${cov('netMarginNum')} · quick ratio ${cov('quickRatioNum')} · current ratio ${cov('currentRatioNum')} · interest coverage ${cov('interestCoverageNum')} · FCF margin ${cov('fcfMarginNum')} · ROIC ${cov('roicNum')} · cash conversion ${cov('cashConversionNum')} · net debt/EBITDA ${cov('netDebtEbitdaNum')} · EV/EBITDA ${cov('evEbitdaNum')} · share dilution 3Y ${cov('sharesCagr3yNum')} · SBC / revenue ${cov('sbcPctNum')}. Companies missing a value are excluded by that filter, never guessed.`;
    const coverageNote = document.querySelector('#coverageNote');
    if (coverageNote) coverageNote.textContent = `What this screener can filter on today: market cap ${cov('capNum')}, P/E ${cov('peNum')}, PEG ${cov('pegNum')}, P/S ${cov('psNum')}, P/FCF ${cov('pfcfNum')}, FCF yield ${cov('fcfYieldNum')}, ROE ${cov('roeNum')}, ROA ${cov('roaNum')}, revenue growth ${cov('growthNum')}, revenue and EPS CAGRs ${cov('revCagr3yNum')}, ROCE ${cov('roceNum')}, debt/equity ${cov('debtNum')}, gross, operating and net margins ${cov('grossMarginNum')}, quick and current ratios ${cov('quickRatioNum')}, interest coverage ${cov('interestCoverageNum')}, dividend yield ${cov('divYieldNum')}, today's price move ${cov('changeNum')}, FCF margin ${cov('fcfMarginNum')}, ROIC ${cov('roicNum')}, cash conversion ${cov('cashConversionNum')}, net debt/EBITDA ${cov('netDebtEbitdaNum')}, EV/EBITDA ${cov('evEbitdaNum')}, share dilution 3Y ${cov('sharesCagr3yNum')}, SBC / revenue ${cov('sbcPctNum')}, institutional and insider ownership from 13F filings (Q2 2026). Not available yet, so there is no filter for them: forward P/E (no analyst estimates), short interest, dividend growth (needs multi-year payout history) and ownership change (needs a second 13F quarter; Q3 2026 arrives with the next rebuild).`;
    // ROCE / debt filters: only usable once the summary carries the data.
    // Same rule for every batch-2b filter: disabled until its field has coverage.
    for (const [id, field] of [['#roce', 'roceNum'], ['#debt', 'debtNum'], ['#peg', 'pegNum'], ['#ps', 'psNum'], ['#pfcf', 'pfcfNum'], ['#fcfYield', 'fcfYieldNum'], ['#roa', 'roaNum'], ['#grossMargin', 'grossMarginNum'], ['#opMargin', 'opMarginNum'], ['#netMargin', 'netMarginNum'], ['#quickRatio', 'quickRatioNum'], ['#currentRatio', 'currentRatioNum'], ['#interestCoverage', 'interestCoverageNum'], ['#revCagr3y', 'revCagr3yNum'], ['#revCagr5y', 'revCagr5yNum'], ['#epsCagr3y', 'epsCagr3yNum'], ['#epsCagr5y', 'epsCagr5yNum'], ['#fcfGrowth', 'fcfGrowthNum']]) {
      const select = document.querySelector(id);
      if (select && coverage[field] > 0) select.disabled = false;
    }
    // Dividend filter: only usable once the summary carries yield data.
    const divSelect = document.querySelector('#divYield');
    const divNote = document.querySelector('#divYieldNote');
    if (divYieldCount > 0) {
      divSelect.disabled = false;
      if (divNote) divNote.textContent = `Dividend yield available for ${divYieldCount} of ${stocks.length} companies. Missing values are excluded, never guessed.`;
    } else if (divNote) {
      divNote.textContent = 'Dividend yield is not in this data build yet. The screener data builder now records it, so the filter turns on automatically once a rebuild includes it.';
    }
    const state = document.querySelector('#dataState');
    if (state) state.textContent = `Fundamentals from SEC filings (TTM, per-company reporting periods vary) · ${summaryVintageLabel()} · Prices delayed · Yahoo Finance · N/A means missing data, never 0`;
    renderBreadth();
    renderRows();
    document.dispatchEvent(new CustomEvent('northstar:summary-loaded'));
    // Phase 9: fundamental alerts check the stored summary snapshot
    // as soon as it lands; a visible watchlist/portfolio re-renders
    // so its numbers stop being dashes.
    evaluateFundamentalAlertsNow();
    if (!document.querySelector('#watchlistsView').hidden) renderWatchlist(false);
    if (!document.querySelector('#portfolioView').hidden) renderPortfolio();
    if (!document.querySelector('#discoverView').hidden) renderDiscover();
    // Ownership (top-holders.json, ~197KB) loads only when an ownership
    // filter or a saved screen using one is applied (Dec 17 perf): the
    // note now says so instead of promising a load that may not happen.
    return true;
  } catch (error) {
    // Honest error state instead of silently disabled filters: the
    // table still shows the company list, and the next visit to a
    // data view retries (summaryPromise resets above).
    const state = document.querySelector('#dataState');
    if (state) state.textContent = 'Fundamentals summary could not be loaded, so fundamental filters are off. Reopen the screener to retry. Prices delayed · Yahoo Finance';
    const fundCov = document.querySelector('#fundamentalsCoverage');
    if (fundCov) fundCov.textContent = 'Coverage unavailable: the fundamentals summary did not load.';
    return false;
  }
}

// --- Filters & sort (operate on the full universe, numerically) ---
const DEFAULT_SORT = 'cap-desc';
let sortKey = 'cap';
let sortDir = 'desc';
const BASE_SORT_NUM = { cap: 'capNum', pe: 'peNum', roe: 'roeNum', growth: 'growthNum', price: 'priceNum', change: 'changeNum', roce: 'roceNum', debt: 'debtNum', score: 'scoreNum', ev: 'evNum', ps: 'psNum', pfcf: 'pfcfNum', fcfYield: 'fcfYieldNum', peg: 'pegNum', roa: 'roaNum', grossMargin: 'grossMarginNum', opMargin: 'opMarginNum', netMargin: 'netMarginNum', quickRatio: 'quickRatioNum', currentRatio: 'currentRatioNum', interestCoverage: 'interestCoverageNum', revCagr3y: 'revCagr3yNum', revCagr5y: 'revCagr5yNum', epsCagr3y: 'epsCagr3yNum', epsCagr5y: 'epsCagr5yNum', fcfGrowth: 'fcfGrowthNum', fcfTtm: 'fcfTtmNum', netDebt: 'netDebtNum', fcfMargin: 'fcfMarginNum', roic: 'roicNum', cashConversion: 'cashConversionNum', netDebtEbitda: 'netDebtEbitdaNum', evEbitda: 'evEbitdaNum', sharesCagr3y: 'sharesCagr3yNum', sbcPct: 'sbcPctNum' };
// Custom formulas add sort keys of the form 'formula:<id>'; SORT_NUM is
// rebuilt with them by refreshFormulas() (batch 2d).
let SORT_NUM = { ...BASE_SORT_NUM };

// Market-cap buckets (Dec 18 2026): one definition used by the filter,
// chips, home counts, table Size column and profile badge.
const CAP_BUCKETS = [
  { key: 'mega', label: 'Mega cap', range: '$200B+', min: 200e9, max: Infinity },
  { key: 'large', label: 'Large cap', range: '$10B-$200B', min: 10e9, max: 200e9 },
  { key: 'mid', label: 'Mid cap', range: '$2B-$10B', min: 2e9, max: 10e9 },
  { key: 'small', label: 'Small cap', range: '$300M-$2B', min: 300e6, max: 2e9 },
  { key: 'micro', label: 'Micro cap', range: 'under $300M', min: 0, max: 300e6 },
  { key: 'na', label: 'Size N/A', range: 'no market cap in data', min: null, max: null },
];
function capBucketOf(capNum) {
  if (capNum == null || !Number.isFinite(capNum)) return CAP_BUCKETS[5];
  return CAP_BUCKETS.find(b => b.min != null && capNum >= b.min && capNum < b.max) || CAP_BUCKETS[5];
}
function capBucketCounts() {
  const counts = Object.fromEntries(CAP_BUCKETS.map(b => [b.key, 0]));
  if (!summaryLoaded) return { loaded: false, total: stocks.length, counts };
  for (const s of stocks) counts[capBucketOf(s.capNum).key]++;
  return { loaded: true, total: stocks.length, counts };
}
window.__northstarCapBuckets = { buckets: CAP_BUCKETS, of: capBucketOf, counts: capBucketCounts,
  capOf: ticker => { const s = stockByTicker(ticker); return s ? s.capNum : null; },
  ensureUniverse: () => ensureUniverse() };

// Russell index membership (Dec 18 2026): data/russell.json, built by
// scripts/fetch_russell.py from iShares IWB/IWM holdings (ETF holdings as
// a membership proxy, labelled in the UI). Russell 3000 is the union.
const RUSSELL_INDICES = [
  { key: 'russell1000', label: 'Russell 1000', note: 'large and mid cap' },
  { key: 'russell2000', label: 'Russell 2000', note: 'small cap' },
  { key: 'russell3000', label: 'Russell 3000', note: '1000 + 2000' },
];
let russellData = null, russellPromise = null;
function loadRussell() {
  if (!russellPromise) {
    russellPromise = fetchWithTimeout('data/russell.json')
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(d => {
        if (!d || typeof d !== 'object' || !d.indices || typeof d.indices !== 'object') {
          throw new Error('Russell data is malformed');
        }
        russellData = { asOf: d.asOf, source: d.source,
          sets: Object.fromEntries(Object.entries(d.indices).map(([k, v]) =>
            [k, new Set(Array.isArray(v) ? v.filter(t => typeof t === 'string') : [])])) };
        document.dispatchEvent(new CustomEvent('northstar:russell-loaded'));
        const sel = document.querySelector('#russellIndex');
        if (sel && sel.value !== 'all') refilter();
        return russellData;
      })
      .catch(() => { russellPromise = null; return null; });
  }
  return russellPromise;
}
window.__northstarRussell = { indices: RUSSELL_INDICES, load: loadRussell,
  data: () => russellData,
  of: ticker => russellData ? RUSSELL_INDICES.filter(i => russellData.sets[i.key].has(ticker)).map(i => i.key) : null,
  countsInUniverse: () => {
    if (!russellData || !stocksLoaded) return { loaded: false, counts: {} };
    const counts = {};
    for (const i of RUSSELL_INDICES) counts[i.key] = stocks.filter(s => russellData.sets[i.key].has(s.ticker)).length;
    return { loaded: true, counts };
  },
  ensureUniverse: () => ensureUniverse() };

function activeFilters() {
  const peMin = parseFloat(document.querySelector('#peMin').value);
  const peMax = parseFloat(document.querySelector('#peMax').value);
  return {
    cap: document.querySelector('#marketCap').value,
    russell: document.querySelector('#russellIndex') ? document.querySelector('#russellIndex').value : 'all',
    roe: document.querySelector('#roe').value,
    growth: document.querySelector('#growth').value,
    peMin: Number.isFinite(peMin) ? peMin : null,
    peMax: Number.isFinite(peMax) ? peMax : null,
    tech: document.querySelector('#techMove').value,
    divYield: document.querySelector('#divYield').value,
    instOwn: document.querySelector('#instOwn').value,
    insiderOwn: document.querySelector('#insiderOwn').value,
    roce: document.querySelector('#roce').value,
    debt: document.querySelector('#debt').value,
    score: document.querySelector('#score').value,
    peg: document.querySelector('#peg').value,
    ps: document.querySelector('#ps').value,
    pfcf: document.querySelector('#pfcf').value,
    fcfYield: document.querySelector('#fcfYield').value,
    roa: document.querySelector('#roa').value,
    grossMargin: document.querySelector('#grossMargin').value,
    opMargin: document.querySelector('#opMargin').value,
    netMargin: document.querySelector('#netMargin').value,
    quickRatio: document.querySelector('#quickRatio').value,
    currentRatio: document.querySelector('#currentRatio').value,
    interestCoverage: document.querySelector('#interestCoverage').value,
    revCagr3y: document.querySelector('#revCagr3y').value,
    revCagr5y: document.querySelector('#revCagr5y').value,
    epsCagr3y: document.querySelector('#epsCagr3y').value,
    epsCagr5y: document.querySelector('#epsCagr5y').value,
    fcfGrowth: document.querySelector('#fcfGrowth').value,
    advanced: advancedRoot,
  };
}

// --- Data coverage and missing-data indicators (Phase 5) ---
// Coverage is honest: a field with no value in the summary is counted,
// never estimated, and its filter stays off until a rebuild carries it.
// Phase 9: market breadth — how many of the 5,515 moved up, down or flat
// today, from the summary snapshot's daily change. Pure: no DOM.
function marketBreadth(stocks) {
  let up = 0, down = 0, flat = 0, missing = 0;
  for (const s of stocks || []) {
    if (s.changeNum == null) { missing++; continue; }
    if (s.changeNum > 0) up++;
    else if (s.changeNum < 0) down++;
    else flat++;
  }
  return { up, down, flat, missing, total: (stocks || []).length };
}
// The breadth strip stays on the summary snapshot: the live refresh
// only corrects the 15 visible rows, so it must never rewrite breadth.
function renderBreadth() {
  const el = document.querySelector('#breadthStrip');
  if (!el) return;
  if (!summaryLoaded) return;
  const b = marketBreadth(stocks);
  const counted = b.up + b.down + b.flat;
  const pct = n => counted ? (n / counted * 100).toFixed(1) : 0;
  el.innerHTML = `<span class="breadth-label">Breadth today</span>`
    + `<span class="breadth-bar" aria-hidden="true"><i class="breadth-up"></i><i class="breadth-flat"></i><i class="breadth-down"></i></span>`
    + `<span><b class="positive">${b.up} advancing</b> · <b class="negative">${b.down} declining</b> · ${b.flat} unchanged</span>`
    + `<span class="breadth-asof">${b.missing ? `${b.missing} without a price · ` : ''}${escapeHtml(summaryVintageLabel())} · ${b.total} companies</span>`;
  // Widths via CSSOM, not generated inline style attributes (Phase 11):
  // the CSP needs no 'unsafe-inline' for styles.
  const bar = el.querySelector('.breadth-bar');
  if (bar) {
    bar.children[0].style.width = `${pct(b.up)}%`;
    bar.children[1].style.width = `${pct(b.flat)}%`;
    bar.children[2].style.width = `${pct(b.down)}%`;
  }
}
function computeCoverage(stocks) {
  const fields = ['capNum', 'peNum', 'roeNum', 'growthNum', 'priceNum', 'changeNum', 'divYieldNum', 'instPct', 'insiderPct', 'roceNum', 'debtNum', 'evNum', 'psNum', 'pfcfNum', 'fcfYieldNum', 'pegNum', 'roaNum', 'grossMarginNum', 'opMarginNum', 'netMarginNum', 'quickRatioNum', 'currentRatioNum', 'interestCoverageNum', 'revCagr3yNum', 'revCagr5yNum', 'epsCagr3yNum', 'epsCagr5yNum', 'fcfGrowthNum', 'fcfTtmNum', 'netDebtNum', 'fcfMarginNum', 'roicNum', 'cashConversionNum', 'netDebtEbitdaNum', 'evEbitdaNum', 'sharesCagr3yNum', 'sbcPctNum'];
  const out = {};
  for (const field of fields) out[field] = stocks.reduce((n, s) => n + (s[field] != null ? 1 : 0), 0);
  return out;
}

const MISSING_GROUPS = [
  { key: 'cap', field: 'capNum', active: f => f.cap !== 'all', reset: { cap: 'all' } },
  { key: 'roe', field: 'roeNum', active: f => f.roe !== 'all', reset: { roe: 'all' } },
  { key: 'growth', field: 'growthNum', active: f => f.growth !== 'any', reset: { growth: 'any' } },
  { key: 'pe', field: 'peNum', active: f => f.peMin != null || f.peMax != null, reset: { peMin: null, peMax: null } },
  { key: 'tech', field: 'changeNum', active: f => f.tech !== 'any', reset: { tech: 'any' } },
  { key: 'divYield', field: 'divYieldNum', active: f => f.divYield !== 'any', reset: { divYield: 'any' } },
  { key: 'instOwn', field: 'instPct', active: f => f.instOwn !== 'any', reset: { instOwn: 'any' }, needsOwnership: true },
  { key: 'insiderOwn', field: 'insiderPct', active: f => f.insiderOwn !== 'any', reset: { insiderOwn: 'any' }, needsOwnership: true },
  { key: 'roce', field: 'roceNum', active: f => f.roce !== 'any', reset: { roce: 'any' } },
  { key: 'debt', field: 'debtNum', active: f => f.debt !== 'any', reset: { debt: 'any' } },
  { key: 'peg', field: 'pegNum', active: f => f.peg !== 'any', reset: { peg: 'any' } },
  { key: 'ps', field: 'psNum', active: f => f.ps !== 'any', reset: { ps: 'any' } },
  { key: 'pfcf', field: 'pfcfNum', active: f => f.pfcf !== 'any', reset: { pfcf: 'any' } },
  { key: 'fcfYield', field: 'fcfYieldNum', active: f => f.fcfYield !== 'any', reset: { fcfYield: 'any' } },
  { key: 'roa', field: 'roaNum', active: f => f.roa !== 'any', reset: { roa: 'any' } },
  { key: 'grossMargin', field: 'grossMarginNum', active: f => f.grossMargin !== 'any', reset: { grossMargin: 'any' } },
  { key: 'opMargin', field: 'opMarginNum', active: f => f.opMargin !== 'any', reset: { opMargin: 'any' } },
  { key: 'netMargin', field: 'netMarginNum', active: f => f.netMargin !== 'any', reset: { netMargin: 'any' } },
  { key: 'quickRatio', field: 'quickRatioNum', active: f => f.quickRatio !== 'any', reset: { quickRatio: 'any' } },
  { key: 'currentRatio', field: 'currentRatioNum', active: f => f.currentRatio !== 'any', reset: { currentRatio: 'any' } },
  { key: 'interestCoverage', field: 'interestCoverageNum', active: f => f.interestCoverage !== 'any', reset: { interestCoverage: 'any' } },
  { key: 'revCagr3y', field: 'revCagr3yNum', active: f => f.revCagr3y !== 'any', reset: { revCagr3y: 'any' } },
  { key: 'revCagr5y', field: 'revCagr5yNum', active: f => f.revCagr5y !== 'any', reset: { revCagr5y: 'any' } },
  { key: 'epsCagr3y', field: 'epsCagr3yNum', active: f => f.epsCagr3y !== 'any', reset: { epsCagr3y: 'any' } },
  { key: 'epsCagr5y', field: 'epsCagr5yNum', active: f => f.epsCagr5y !== 'any', reset: { epsCagr5y: 'any' } },
  { key: 'fcfGrowth', field: 'fcfGrowthNum', active: f => f.fcfGrowth !== 'any', reset: { fcfGrowth: 'any' } },
];

function missingFilterCounts(stocks, filters) {
  // For each active filter, how many companies are excluded only because
  // the value it needs is missing: they pass every other active filter.
  const counts = {};
  for (const group of MISSING_GROUPS) {
    if (!group.active(filters)) continue;
    if (group.needsOwnership && !ownershipLoaded) continue;
    const rest = { ...filters, ...group.reset };
    let n = 0;
    for (const stock of stocks) {
      if (stock[group.field] == null && passesFilters(stock, rest)) n++;
    }
    if (n > 0) counts[group.key] = n;
  }
  return counts;
}

// --- Five-factor scoring engine (Phase 6) ---
// Each factor is the average of its inputs' percentile ranks WITHIN the
// company's sector when a sector tag exists and at least 5 companies in
// that sector have the input; otherwise the rank is against the whole
// listed universe. Sector tags cover only the 517 S&P 500 + Nasdaq-100
// members, so most companies rank universe-wide — scoreBreakdown says
// which basis each score used. Lower-is-better inputs (P/E, P/B,
// debt/equity) are inverted. A factor with no inputs is unknown, never
// zero; the composite renormalizes over the known factors, and
// confidence is the share of the total weight it rests on. The score is
// a ranking aid, not a buy recommendation.
const DEFAULT_WEIGHTS = { quality: 25, growth: 20, valuation: 25, momentum: 15, risk: 15 };
const SCORE_INPUTS = {
  quality: [
    { key: 'roe', label: 'ROE (TTM)', get: s => s.roeNum, dir: 'high' },
    { key: 'roce', label: 'ROCE (TTM)', get: s => s.roceNum, dir: 'high' },
  ],
  growth: [
    { key: 'growth', label: 'Revenue growth (TTM vs prior TTM)', get: s => s.growthNum, dir: 'high' },
  ],
  valuation: [
    { key: 'pe', label: 'P/E (TTM)', get: s => s.peNum, dir: 'low' },
    { key: 'pb', label: 'Price / book', get: s => (s.priceNum != null && s.bvNum != null && s.bvNum > 0) ? s.priceNum / s.bvNum : null, dir: 'low' },
  ],
  momentum: [
    { key: 'change', label: "Price change today (snapshot)", get: s => s.changeNum, dir: 'high' },
  ],
  risk: [
    { key: 'debt', label: 'Debt / equity', get: s => s.debtNum, dir: 'low' },
  ],
};
const SCORE_FACTOR_LABELS = { quality: 'Quality', growth: 'Growth', valuation: 'Valuation', momentum: 'Momentum', risk: 'Risk' };

function percentileRank(values, value) {
  if (!values.length || value == null || !Number.isFinite(value)) return null;
  let below = 0;
  let equal = 0;
  for (const v of values) {
    if (v < value) below++;
    else if (v === value) equal++;
  }
  return ((below + equal / 2) / values.length) * 100;
}
// Same rank as percentileRank, for a list sorted ascending (Phase 12):
// binary search for the below/equal bounds instead of a full scan.
// computeScores ranks every stock against its sector list, so the scan
// was quadratic — 248 ms at 5,530 rows. Ties keep the exact
// (below + equal / 2) / length semantics.
function percentileRankSorted(sortedValues, value) {
  if (!sortedValues.length || value == null || !Number.isFinite(value)) return null;
  let lo = 0;
  let hi = sortedValues.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sortedValues[mid] < value) lo = mid + 1; else hi = mid; }
  const below = lo;
  hi = sortedValues.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sortedValues[mid] <= value) lo = mid + 1; else hi = mid; }
  const equal = lo - below;
  return ((below + equal / 2) / sortedValues.length) * 100;
}

function normalizeWeights(raw) {
  const out = {};
  for (const [factor, fallback] of Object.entries(DEFAULT_WEIGHTS)) {
    const v = raw && raw[factor];
    out[factor] = (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100) ? v : fallback;
  }
  return out;
}
let scoreWeights = normalizeWeights(lsGet(LS_KEYS.scoreWeights, null));

function computeScores(stocks, weights) {
  const w = normalizeWeights(weights);
  const totalWeight = Object.values(w).reduce((a, b) => a + b, 0);
  // Value lists per input, per sector, built once and sorted once so
  // each rank below is a binary search (Phase 12: the old full scan
  // per stock was quadratic). Companies with no sector tag never join a
  // sector list; they rank against the universe list, which is built
  // whenever any company needs it (unknown sector, or a sector with
  // fewer than 5 values for the input). The plan is flattened once so
  // the per-stock loop does no Object.entries or key lookups.
  let totalInputs = 0;
  const plan = Object.entries(SCORE_INPUTS).map(([factor, inputs]) => ({
    factor,
    weight: w[factor] || 0,
    inputs: inputs.map(input => {
      totalInputs++;
      const sectors = {};
      const allValues = [];
      let needsUniverse = false;
      for (const stock of stocks) {
        const v = input.get(stock);
        if (v == null || !Number.isFinite(v)) continue;
        allValues.push(v);
        if (stock.sector) (sectors[stock.sector] = sectors[stock.sector] || []).push(v);
        else needsUniverse = true;
      }
      for (const list of Object.values(sectors)) {
        list.sort((a, b) => a - b);
        if (list.length < 5) needsUniverse = true;
      }
      const universe = needsUniverse ? allValues.sort((a, b) => a - b) : null;
      return { get: input.get, label: input.label || input.key, dir: input.dir, sectors, universe };
    }),
  }));
  for (const stock of stocks) {
    const factorScores = {};
    let presentInputs = 0;
    let weighted = 0;
    let weightSum = 0;
    const presentLabels = [];
    const missingLabels = [];
    const basisCounts = { sector: 0, universe: 0 };
    for (const { factor, weight, inputs } of plan) {
      let sum = 0;
      let n = 0;
      for (const input of inputs) {
        const value = input.get(stock);
        if (value == null || !Number.isFinite(value)) { missingLabels.push(input.label); continue; }
        const sectorList = stock.sector ? (input.sectors[stock.sector] || []) : [];
        const useSector = sectorList.length >= 5;
        const list = useSector ? sectorList : input.universe;
        const rank = percentileRankSorted(list, value);
        if (rank == null) { missingLabels.push(input.label); continue; }
        sum += input.dir === 'low' ? 100 - rank : rank;
        n++;
        presentInputs++;
        presentLabels.push(input.label);
        basisCounts[useSector ? 'sector' : 'universe']++;
      }
      const score = n ? sum / n : null;
      factorScores[factor] = score;
      if (score != null) {
        weighted += score * weight;
        weightSum += weight;
      }
    }
    stock.factorScores = factorScores;
    stock.scoreNum = weightSum > 0 ? weighted / weightSum : null;
    stock.scoreConfidence = totalWeight > 0 ? weightSum / totalWeight : 0;
    stock.scoreInputs = `${presentInputs} of ${totalInputs} inputs`;
    stock.scoreInputsPresent = presentLabels;
    stock.scoreInputsMissing = missingLabels;
    stock.scoreBasisCounts = basisCounts;
    stock.score = stock.scoreNum != null ? String(Math.round(stock.scoreNum)) : 'N/A';
  }
  return stocks;
}
function scoreBreakdown(stock, weights, vintageLabel) {
  if (!stock.factorScores) return 'Score N/A: not computed yet (summary data has not loaded). N/A is not a score of 0.';
  const w = normalizeWeights(weights || DEFAULT_WEIGHTS);
  const parts = Object.entries(SCORE_FACTOR_LABELS).map(([factor, label]) => {
    const v = stock.factorScores[factor];
    return `${label} ${v == null ? 'N/A' : Math.round(v)} (weight ${w[factor]})`;
  });
  const basis = stock.scoreBasisCounts || { sector: 0, universe: 0 };
  const basisText = basis.sector && basis.universe
    ? `Ranked within sector for ${basis.sector} input(s), against the whole listed universe for ${basis.universe} (sector tag missing or fewer than 5 sector peers with that input)`
    : basis.sector
      ? 'Ranked within its sector on every input'
      : 'Ranked against the whole listed universe (no sector tag for this company, or fewer than 5 sector peers with the input)';
  const missing = (stock.scoreInputsMissing || []).length
    ? ` Missing inputs, left out and never counted as 0: ${stock.scoreInputsMissing.join(', ')}.`
    : '';
  const present = (stock.scoreInputsPresent || []).length
    ? ` Inputs used: ${stock.scoreInputsPresent.join(', ')}.`
    : '';
  const vintage = vintageLabel ? ` ${vintageLabel}; fundamentals are TTM SEC figures with per-company periods, price inputs are from that snapshot, not live.` : '';
  return `${parts.join(' · ')} · Based on ${stock.scoreInputs || 'no inputs'} · Confidence ${Math.round((stock.scoreConfidence || 0) * 100)}% (share of total factor weight with data). ${basisText}.${present}${missing}${vintage} Ranking aid only, not a buy recommendation.`;
}

function passesFilters(stock, filters) {
  // A row missing the value a filter needs is excluded, never guessed.
  if (filters.cap !== 'all' && capBucketOf(stock.capNum).key !== filters.cap) return false;
  if (filters.russell && filters.russell !== 'all' && russellData && !russellData.sets[filters.russell].has(stock.ticker)) return false;
  if (filters.roe === '15' && !(stock.roeNum != null && stock.roeNum > 0.15)) return false;
  if (filters.roe === '25' && !(stock.roeNum != null && stock.roeNum > 0.25)) return false;
  if (filters.growth === '10' && !(stock.growthNum != null && stock.growthNum > 0.10)) return false;
  if (filters.growth === '20' && !(stock.growthNum != null && stock.growthNum > 0.20)) return false;
  if (filters.peMin != null && !(stock.peNum != null && stock.peNum >= filters.peMin)) return false;
  if (filters.peMax != null && !(stock.peNum != null && stock.peNum <= filters.peMax)) return false;
  if (filters.tech === 'gainers' && !(stock.changeNum != null && stock.changeNum > 0)) return false;
  if (filters.tech === 'losers' && !(stock.changeNum != null && stock.changeNum < 0)) return false;
  if (filters.tech === 'big' && !(stock.changeNum != null && Math.abs(stock.changeNum) >= 3)) return false;
  if (filters.divYield === '2' && !(stock.divYieldNum != null && stock.divYieldNum >= 0.02)) return false;
  if (filters.divYield === '4' && !(stock.divYieldNum != null && stock.divYieldNum >= 0.04)) return false;
  if (filters.roce === '10' && !(stock.roceNum != null && stock.roceNum > 0.10)) return false;
  if (filters.roce === '15' && !(stock.roceNum != null && stock.roceNum > 0.15)) return false;
  if (filters.roce === '20' && !(stock.roceNum != null && stock.roceNum > 0.20)) return false;
  if (filters.debt === '0.5' && !(stock.debtNum != null && stock.debtNum < 0.5)) return false;
  if (filters.debt === '1' && !(stock.debtNum != null && stock.debtNum < 1)) return false;
  if (filters.debt === '2' && !(stock.debtNum != null && stock.debtNum < 2)) return false;
  if (filters.score === '70' && !(stock.scoreNum != null && stock.scoreNum >= 70)) return false;
  if (filters.score === '80' && !(stock.scoreNum != null && stock.scoreNum >= 80)) return false;
  if (filters.score === '90' && !(stock.scoreNum != null && stock.scoreNum >= 90)) return false;
  // Phase 2 batch 2b: valuation, profitability, health and growth filters.
  // Same rule as every other filter: a missing value excludes, never guesses.
  if (filters.peg === '1' && !(stock.pegNum != null && stock.pegNum < 1)) return false;
  if (filters.peg === '2' && !(stock.pegNum != null && stock.pegNum < 2)) return false;
  if (filters.peg === '5' && !(stock.pegNum != null && stock.pegNum < 5)) return false;
  if (filters.peg === '10' && !(stock.pegNum != null && stock.pegNum < 10)) return false;
  if (filters.peg === '20' && !(stock.pegNum != null && stock.pegNum < 20)) return false;
  if (filters.ps === '2' && !(stock.psNum != null && stock.psNum < 2)) return false;
  if (filters.ps === '5' && !(stock.psNum != null && stock.psNum < 5)) return false;
  if (filters.pfcf === '15' && !(stock.pfcfNum != null && stock.pfcfNum < 15)) return false;
  if (filters.pfcf === '25' && !(stock.pfcfNum != null && stock.pfcfNum < 25)) return false;
  if (filters.fcfYield === '3' && !(stock.fcfYieldNum != null && stock.fcfYieldNum > 0.03)) return false;
  if (filters.fcfYield === '5' && !(stock.fcfYieldNum != null && stock.fcfYieldNum > 0.05)) return false;
  if (filters.roa === '10' && !(stock.roaNum != null && stock.roaNum > 0.10)) return false;
  if (filters.roa === '15' && !(stock.roaNum != null && stock.roaNum > 0.15)) return false;
  if (filters.grossMargin === '40' && !(stock.grossMarginNum != null && stock.grossMarginNum > 0.40)) return false;
  if (filters.grossMargin === '60' && !(stock.grossMarginNum != null && stock.grossMarginNum > 0.60)) return false;
  if (filters.opMargin === '15' && !(stock.opMarginNum != null && stock.opMarginNum > 0.15)) return false;
  if (filters.opMargin === '25' && !(stock.opMarginNum != null && stock.opMarginNum > 0.25)) return false;
  if (filters.netMargin === '10' && !(stock.netMarginNum != null && stock.netMarginNum > 0.10)) return false;
  if (filters.netMargin === '20' && !(stock.netMarginNum != null && stock.netMarginNum > 0.20)) return false;
  if (filters.quickRatio === '1' && !(stock.quickRatioNum != null && stock.quickRatioNum > 1)) return false;
  if (filters.quickRatio === '1.5' && !(stock.quickRatioNum != null && stock.quickRatioNum > 1.5)) return false;
  if (filters.currentRatio === '1.5' && !(stock.currentRatioNum != null && stock.currentRatioNum > 1.5)) return false;
  if (filters.currentRatio === '2' && !(stock.currentRatioNum != null && stock.currentRatioNum > 2)) return false;
  if (filters.interestCoverage === '3' && !(stock.interestCoverageNum != null && stock.interestCoverageNum > 3)) return false;
  if (filters.interestCoverage === '5' && !(stock.interestCoverageNum != null && stock.interestCoverageNum > 5)) return false;
  if (filters.revCagr3y === '10' && !(stock.revCagr3yNum != null && stock.revCagr3yNum > 0.10)) return false;
  if (filters.revCagr3y === '20' && !(stock.revCagr3yNum != null && stock.revCagr3yNum > 0.20)) return false;
  if (filters.revCagr5y === '10' && !(stock.revCagr5yNum != null && stock.revCagr5yNum > 0.10)) return false;
  if (filters.revCagr5y === '15' && !(stock.revCagr5yNum != null && stock.revCagr5yNum > 0.15)) return false;
  if (filters.epsCagr3y === '10' && !(stock.epsCagr3yNum != null && stock.epsCagr3yNum > 0.10)) return false;
  if (filters.epsCagr3y === '20' && !(stock.epsCagr3yNum != null && stock.epsCagr3yNum > 0.20)) return false;
  if (filters.epsCagr5y === '10' && !(stock.epsCagr5yNum != null && stock.epsCagr5yNum > 0.10)) return false;
  if (filters.epsCagr5y === '15' && !(stock.epsCagr5yNum != null && stock.epsCagr5yNum > 0.15)) return false;
  if (filters.fcfGrowth === '10' && !(stock.fcfGrowthNum != null && stock.fcfGrowthNum > 0.10)) return false;
  if (filters.fcfGrowth === '20' && !(stock.fcfGrowthNum != null && stock.fcfGrowthNum > 0.20)) return false;
  // Advanced rules AND with the dropdown filters above.
  if (filters.advanced && !evalFilterGroup(stock, filters.advanced)) return false;
  if (ownershipLoaded) {
    if (filters.instOwn === '50' && !(stock.instPct != null && stock.instPct >= 0.5)) return false;
    if (filters.instOwn === '70' && !(stock.instPct != null && stock.instPct >= 0.7)) return false;
    if (filters.instOwn === 'under30' && !(stock.instPct != null && stock.instPct < 0.3)) return false;
    if (filters.insiderOwn === '1' && !(stock.insiderPct != null && stock.insiderPct >= 0.01)) return false;
    if (filters.insiderOwn === '5' && !(stock.insiderPct != null && stock.insiderPct >= 0.05)) return false;
  }
  return true;
}

function sortRows(rows) {
  const field = SORT_NUM[sortKey];
  const dir = sortDir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const av = a[field], bv = b[field];
    if (av == null && bv == null) return a.ticker.localeCompare(b.ticker);
    if (av == null) return 1; // missing values always sort last
    if (bv == null) return -1;
    return (av - bv) * dir || a.ticker.localeCompare(b.ticker);
  });
}

function setSort(key, dir) {
  sortKey = key;
  sortDir = dir || 'desc';
  const select = document.querySelector('#sortSelect');
  if (select) select.value = `${sortKey}-${sortDir}`;
  document.querySelectorAll('th[data-sort]').forEach(th => {
    const ind = th.querySelector('.sort-ind');
    const active = th.dataset.sort === sortKey;
    if (ind) ind.textContent = active ? (sortDir === 'desc' ? ' ↓' : ' ↑') : '';
    th.setAttribute('aria-sort', active ? (sortDir === 'desc' ? 'descending' : 'ascending') : 'none');
  });
}

function renderPills(filters) {
  const list = document.querySelector('#activeFilterList');
  if (!list) return;
  const pills = [];
  const capBucket = CAP_BUCKETS.find(b => b.key === filters.cap);
  if (capBucket) pills.push(['cap', `Market cap: ${capBucket.label} (${capBucket.range})`]);
  const russellIdx = RUSSELL_INDICES.find(i => i.key === filters.russell);
  if (russellIdx) pills.push(['russell', `Index: ${russellIdx.label}`]);
  if (filters.roe === '15') pills.push(['roe', 'ROE: > 15%']);
  if (filters.roe === '25') pills.push(['roe', 'ROE: > 25%']);
  if (filters.growth === '10') pills.push(['growth', 'Revenue growth: > 10%']);
  if (filters.growth === '20') pills.push(['growth', 'Revenue growth: > 20%']);
  if (filters.peMin != null) pills.push(['peMin', `P/E: ≥ ${filters.peMin}`]);
  if (filters.peMax != null) pills.push(['peMax', `P/E: ≤ ${filters.peMax}`]);
  if (filters.tech === 'gainers') pills.push(['tech', 'Today: gainers']);
  if (filters.tech === 'losers') pills.push(['tech', 'Today: losers']);
  if (filters.tech === 'big') pills.push(['tech', 'Today: big movers']);
  if (filters.divYield === '2') pills.push(['divYield', 'Dividend yield: > 2%']);
  if (filters.divYield === '4') pills.push(['divYield', 'Dividend yield: > 4%']);
  if (filters.instOwn === '50') pills.push(['instOwn', 'Institutional: > 50%']);
  if (filters.instOwn === '70') pills.push(['instOwn', 'Institutional: > 70%']);
  if (filters.instOwn === 'under30') pills.push(['instOwn', 'Institutional: < 30%']);
  if (filters.insiderOwn === '1') pills.push(['insiderOwn', 'Insider: > 1%']);
  if (filters.insiderOwn === '5') pills.push(['insiderOwn', 'Insider: > 5%']);
  if (filters.roce === '10') pills.push(['roce', 'ROCE: > 10%']);
  if (filters.roce === '15') pills.push(['roce', 'ROCE: > 15%']);
  if (filters.roce === '20') pills.push(['roce', 'ROCE: > 20%']);
  if (filters.debt === '0.5') pills.push(['debt', 'Debt / equity: < 0.5']);
  if (filters.debt === '1') pills.push(['debt', 'Debt / equity: < 1.0']);
  if (filters.debt === '2') pills.push(['debt', 'Debt / equity: < 2.0']);
  if (filters.score === '70') pills.push(['score', 'Score: 70+']);
  if (filters.score === '80') pills.push(['score', 'Score: 80+']);
  if (filters.score === '90') pills.push(['score', 'Score: 90+']);
  if (filters.peg === '1') pills.push(['peg', 'PEG: < 1']);
  if (filters.peg === '2') pills.push(['peg', 'PEG: < 2']);
  if (filters.peg === '5') pills.push(['peg', 'PEG: < 5']);
  if (filters.peg === '10') pills.push(['peg', 'PEG: < 10']);
  if (filters.peg === '20') pills.push(['peg', 'PEG: < 20']);
  if (filters.ps === '2') pills.push(['ps', 'P/S: < 2']);
  if (filters.ps === '5') pills.push(['ps', 'P/S: < 5']);
  if (filters.pfcf === '15') pills.push(['pfcf', 'P/FCF: < 15']);
  if (filters.pfcf === '25') pills.push(['pfcf', 'P/FCF: < 25']);
  if (filters.fcfYield === '3') pills.push(['fcfYield', 'FCF yield: > 3%']);
  if (filters.fcfYield === '5') pills.push(['fcfYield', 'FCF yield: > 5%']);
  if (filters.roa === '10') pills.push(['roa', 'ROA: > 10%']);
  if (filters.roa === '15') pills.push(['roa', 'ROA: > 15%']);
  if (filters.grossMargin === '40') pills.push(['grossMargin', 'Gross margin: > 40%']);
  if (filters.grossMargin === '60') pills.push(['grossMargin', 'Gross margin: > 60%']);
  if (filters.opMargin === '15') pills.push(['opMargin', 'Operating margin: > 15%']);
  if (filters.opMargin === '25') pills.push(['opMargin', 'Operating margin: > 25%']);
  if (filters.netMargin === '10') pills.push(['netMargin', 'Net margin: > 10%']);
  if (filters.netMargin === '20') pills.push(['netMargin', 'Net margin: > 20%']);
  if (filters.quickRatio === '1') pills.push(['quickRatio', 'Quick ratio: > 1']);
  if (filters.quickRatio === '1.5') pills.push(['quickRatio', 'Quick ratio: > 1.5']);
  if (filters.currentRatio === '1.5') pills.push(['currentRatio', 'Current ratio: > 1.5']);
  if (filters.currentRatio === '2') pills.push(['currentRatio', 'Current ratio: > 2']);
  if (filters.interestCoverage === '3') pills.push(['interestCoverage', 'Interest coverage: > 3x']);
  if (filters.interestCoverage === '5') pills.push(['interestCoverage', 'Interest coverage: > 5x']);
  if (filters.revCagr3y === '10') pills.push(['revCagr3y', 'Revenue CAGR 3Y: > 10%']);
  if (filters.revCagr3y === '20') pills.push(['revCagr3y', 'Revenue CAGR 3Y: > 20%']);
  if (filters.revCagr5y === '10') pills.push(['revCagr5y', 'Revenue CAGR 5Y: > 10%']);
  if (filters.revCagr5y === '15') pills.push(['revCagr5y', 'Revenue CAGR 5Y: > 15%']);
  if (filters.epsCagr3y === '10') pills.push(['epsCagr3y', 'EPS CAGR 3Y: > 10%']);
  if (filters.epsCagr3y === '20') pills.push(['epsCagr3y', 'EPS CAGR 3Y: > 20%']);
  if (filters.epsCagr5y === '10') pills.push(['epsCagr5y', 'EPS CAGR 5Y: > 10%']);
  if (filters.epsCagr5y === '15') pills.push(['epsCagr5y', 'EPS CAGR 5Y: > 15%']);
  if (filters.fcfGrowth === '10') pills.push(['fcfGrowth', 'FCF growth: > 10%']);
  if (filters.fcfGrowth === '20') pills.push(['fcfGrowth', 'FCF growth: > 20%']);
  const advCount = countAdvancedRules(filters.advanced);
  if (advCount > 0) pills.push(['advanced', `Advanced: ${advCount} ${advCount === 1 ? 'rule' : 'rules'}`]);
  list.innerHTML = pills.map(([key, label]) =>
    `<button class="active-filter" data-clear-filter="${key}">${label} <i data-lucide="x"></i></button>`).join('');
  lucide.createIcons();
}

let universePromise = null;
// Ticker -> stock row index, rebuilt only when the universe size
// changes. Rows are mutated in place by quote/summary refresh, so the
// indexed references always carry current values.
let stockIndex = null;
let stockIndexSize = -1;
function stockByTicker(ticker) {
  if (!stockIndex || stockIndexSize !== stocks.length) {
    stockIndex = new Map(stocks.map(stock => [stock.ticker, stock]));
    stockIndexSize = stocks.length;
  }
  return stockIndex.get(ticker) || null;
}
// Fetch the universe (search-index + 1.35MiB summary) only for a view
// that needs it. Home and profile render without it; search uses the
// API/search-index on demand in api-client.js.
let universeFailed = false;
function ensureUniverse() {
  if (!universePromise) {
    universePromise = loadUniverse().then(ok => {
      // loadUniverse handles its own errors, so the promise resolves
      // even on failure; without this reset a failed first load could
      // never be retried and the table sat on "Loading…" for good.
      if (!ok) universePromise = null;
      return ok;
    });
  }
  return universePromise;
}
async function loadUniverse() {
  try {
    const response = await fetchWithTimeout('data/search-index.json', 30000);
    if (!response.ok) throw new Error(`Universe list unavailable: ${response.status}`);
    const index = await response.json();
    if (!Array.isArray(index)) throw new Error('Universe list is malformed');
    stocks = index
      .filter(entry => entry && typeof entry.symbol === 'string' && entry.symbol
        && typeof entry.name === 'string')
      .map(entry => ({
      ticker: entry.symbol, name: entry.name, sector: sectorSlug(entry.sector),
      sectorLabel: entry.sector || 'N/A',
      icon: entry.symbol[0], price: '—', change: '—', cap: '—', pe: '—', roe: '—', growth: '—', roce: '—', debt: '—', score: '—',
      capNum: null, peNum: null, roeNum: null, growthNum: null, priceNum: null, changeNum: null,
      divYieldNum: null, roceNum: null, debtNum: null, epsNum: null, bvNum: null, instPct: null, insiderPct: null,
      scoreNum: null, scoreConfidence: null, factorScores: null, scoreInputs: '',
      scoreInputsPresent: [], scoreInputsMissing: [], scoreBasisCounts: null,
      evNum: null, psNum: null, pfcfNum: null, fcfYieldNum: null, pegNum: null, roaNum: null,
      grossMarginNum: null, opMarginNum: null, netMarginNum: null, quickRatioNum: null, currentRatioNum: null,
      interestCoverageNum: null, revCagr3yNum: null, revCagr5yNum: null, epsCagr3yNum: null, epsCagr5yNum: null,
      fcfGrowthNum: null, fcfTtmNum: null, netDebtNum: null, revenueTtmNum: null, sharesNum: null,
      fcfMarginNum: null, roicNum: null, cashConversionNum: null, netDebtEbitdaNum: null,
      evEbitdaNum: null, sharesCagr3yNum: null, sbcPctNum: null,
      ev: '—', ps: '—', pfcf: '—', fcfYield: '—', peg: '—', roa: '—', grossMargin: '—', opMargin: '—',
      netMargin: '—', quickRatio: '—', currentRatio: '—', interestCoverage: '—', revCagr3y: '—', revCagr5y: '—',
      epsCagr3y: '—', epsCagr5y: '—', fcfGrowth: '—', fcfTtm: '—', netDebt: '—',
      fcfMargin: '—', roic: '—', cashConversion: '—', netDebtEbitda: '—', evEbitda: '—',
      sharesCagr3y: '—', sbcPct: '—',
      }));
    if (!stocks.length) throw new Error('Universe list is empty');
    universeFailed = false;
    stocksLoaded = true;
    currentPage = 1;
    // Counts in user-facing strings come from the loaded universe, so
    // they can never go stale when the universe grows.
    const techNote = document.querySelector('#techMoveNote');
    if (techNote) techNote.textContent = `Uses today's price change for all ${universeCountLabel()} companies. RSI and moving averages are not computed in this build, so there is no filter for them.`;
    const discoverSubtitle = document.querySelector('#discoverSubtitle');
    if (discoverSubtitle) discoverSubtitle.textContent = `Biggest movers, strongest profitability and fastest growth across the ${universeCountLabel()}-company universe.`;
    renderRows();
    loadSummary();
    loadPageData();
    return true;
  } catch (error) {
    universeFailed = true;
    const range = document.querySelector('#resultRange');
    if (range) range.textContent = 'Could not load the company list. Search still works. Reopen the screener to retry.';
    if (!document.querySelector('#discoverView').hidden) renderDiscover();
    return false;
  }
}

function filteredSortedStocks() {
  const filters = activeFilters();
  const q = companyQuery.trim().toLowerCase();
  return sortRows(stocks.filter(s => (activeSector === 'all' || s.sector === activeSector) && passesFilters(s, filters) && (!q || s.ticker.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))));
}

function visibleStocks() {
  return filteredSortedStocks();
}

// --- Advanced filters (Phase 2 batch 2c): AND/OR rules with nested
// groups. The tree is plain JSON, so saved screens can store it.
// A rule is { type: 'rule', field, op, value, value2 }; a group is
// { type: 'group', op: 'and'|'or', children: [...] }. A rule with no
// value entered is inert (no constraint yet); a company missing the
// value a rule needs is excluded by that rule, same as every filter.
function emptyAdvancedGroup() { return { type: 'group', op: 'and', children: [] }; }
let advancedRoot = emptyAdvancedGroup();
function evalRule(stock, rule) {
  if (!rule || rule.type !== 'rule') return false;
  // A rule with no value entered is inert (no constraint yet). This
  // check comes first: the old order tested the stock's value first,
  // so an empty P/E rule excluded every company missing P/E and the
  // count dropped to the P/E coverage (batch 2j).
  if (rule.value == null) return true;
  if (rule.op === 'between' && rule.value2 == null) return true;
  const v = stock[rule.field];
  if (v == null) return false;
  switch (rule.op) {
    case '>': return v > rule.value;
    case '>=': return v >= rule.value;
    case '<': return v < rule.value;
    case '<=': return v <= rule.value;
    case '=': return Math.abs(v - rule.value) <= 1e-9;
    case 'between': return v >= Math.min(rule.value, rule.value2) && v <= Math.max(rule.value, rule.value2);
    default: return false;
  }
}
function evalFilterGroup(stock, group) {
  if (!group || group.type !== 'group' || !Array.isArray(group.children)) return false;
  if (group.children.length === 0) return true;
  if (group.op === 'and') return group.children.every(child => child.type === 'group' ? evalFilterGroup(stock, child) : evalRule(stock, child));
  if (group.op === 'or') return group.children.some(child => child.type === 'group' ? evalFilterGroup(stock, child) : evalRule(stock, child));
  return false;
}
function countAdvancedRules(node) {
  if (!node) return 0;
  if (node.type === 'rule') return 1;
  if (node.type === 'group') return node.children.reduce((n, c) => n + countAdvancedRules(c), 0);
  return 0;
}
// --- Advanced-rule missing counts + rule reordering (Phase 2 batch 2h) ---
// Paths are dotted child indexes from the root ('' = root, '0' = first
// child). All three helpers are pure, so the Node tests can cover them.
function advancedRulePaths(node, prefix) {
  const out = [];
  if (!node) return out;
  if (node.type === 'rule') { out.push([prefix, node]); return out; }
  if (node.type === 'group' && Array.isArray(node.children)) {
    node.children.forEach((child, i) => {
      out.push(...advancedRulePaths(child, prefix ? `${prefix}.${i}` : `${i}`));
    });
  }
  return out;
}
function replaceFieldRules(node, field) {
  if (!node) return node;
  if (node.type === 'rule') return node.field === field ? emptyAdvancedGroup() : node;
  if (node.type === 'group') return { ...node, children: node.children.map(child => replaceFieldRules(child, field)) };
  return node;
}
function missingAdvancedCounts(stocks, filters, root) {
  // For each field an active advanced rule needs, how many companies are
  // excluded only because that value is missing: they pass with every
  // rule on the field replaced by an always-true group, and fail the
  // full filter set. The dropdown filter on the same field is reset too,
  // so a stock lacking a value needed by both is attributed to the
  // advanced bucket, not hidden from both counts. Replacing all rules
  // on the field at once also covers two rules on one field, and the
  // fail-the-full-set check keeps OR branches honest (a stock passing
  // via another branch is never blamed on the missing value).
  const fields = [...new Set(advancedRulePaths(root, '').filter(([, rule]) => rule.value != null).map(([, rule]) => rule.field))];
  const counts = {};
  for (const field of fields) {
    const rest = { ...filters, advanced: replaceFieldRules(root, field) };
    for (const group of MISSING_GROUPS) {
      if (group.field === field) Object.assign(rest, group.reset);
    }
    let n = 0;
    for (const stock of stocks) {
      if (stock[field] == null && passesFilters(stock, rest) && !passesFilters(stock, filters)) n++;
    }
    if (n > 0) counts[field] = n;
  }
  return counts;
}
// Move one child within a group, before the child at toIdx (an unknown
// target moves it to the end; dropping on itself changes nothing).
function moveChildInGroup(children, fromIdx, toIdx) {
  const next = [...children];
  if (fromIdx < 0 || fromIdx >= next.length) return next;
  const [item] = next.splice(fromIdx, 1);
  let at = toIdx;
  if (fromIdx < toIdx) at = toIdx - 1;
  if (at < 0 || at >= next.length) next.push(item);
  else next.splice(at, 0, item);
  return next;
}

// --- Custom formulas (Phase 2 batch 2d): arithmetic over the numeric
// fields, e.g. pegNum / growthNum. Pure: tokenizer + recursive descent
// parser, then an evaluator. A missing value or division by zero gives
// null, never a guess and never Infinity. Unknown fields are rejected
// at parse time, so a formula can only name a real summary field.
// Friendly field names for formulas (batch 2j): the parser accepts
// the display names as well as the internal keys, so "Revenue /
// Shares" works. Longest first — "Revenue CAGR 3Y" must win over
// "Revenue", "FCF yield" over "FCF". Matched case-insensitively on
// word boundaries, so an internal key like pegNum is never rewritten
// (there is no word boundary inside it).
const FORMULA_FIELD_ALIASES = [
  ['Institutional ownership', 'instPct'], ['Insider ownership', 'insiderPct'],
  ['Interest coverage', 'interestCoverageNum'], ['Revenue CAGR 3Y', 'revCagr3yNum'],
  ['Revenue CAGR 5Y', 'revCagr5yNum'], ['Revenue growth', 'growthNum'],
  ['EPS CAGR 3Y', 'epsCagr3yNum'], ['EPS CAGR 5Y', 'epsCagr5yNum'],
  ['Gross margin', 'grossMarginNum'], ['Operating margin', 'opMarginNum'],
  ['Net margin', 'netMarginNum'], ['Quick ratio', 'quickRatioNum'],
  ['Current ratio', 'currentRatioNum'], ['Dividend yield', 'divYieldNum'],
  ['Debt / equity', 'debtNum'], ['Enterprise value', 'evNum'],
  ['FCF yield', 'fcfYieldNum'], ['FCF growth', 'fcfGrowthNum'],
  ['Market cap', 'capNum'], ['1D change', 'changeNum'],
  ['Revenue', 'revenueTtmNum'], ['Shares', 'sharesNum'],
  ['Price', 'priceNum'], ['P/E', 'peNum'], ['P/S', 'psNum'],
  ['P/FCF', 'pfcfNum'], ['FCF', 'fcfTtmNum'], ['PEG', 'pegNum'],
  ['ROE', 'roeNum'], ['ROA', 'roaNum'], ['ROCE', 'roceNum'],
  ['FCF margin', 'fcfMarginNum'], ['ROIC', 'roicNum'],
  ['Cash conversion', 'cashConversionNum'], ['Net debt / EBITDA', 'netDebtEbitdaNum'],
  ['EV / EBITDA', 'evEbitdaNum'], ['Share dilution 3Y', 'sharesCagr3yNum'],
  ['SBC / revenue', 'sbcPctNum'],
  ['Score', 'scoreNum'], ['EPS', 'epsNum'], ['Book value', 'bvNum'],
];
function normalizeFormulaExpr(expr) {
  let out = String(expr || '');
  const byLength = [...FORMULA_FIELD_ALIASES].sort((a, b) => b[0].length - a[0].length);
  for (const [alias, internal] of byLength) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), internal);
  }
  return out;
}
function parseFormula(expr, validFields) {
  // Stored formulas are untrusted: an unbounded expression builds a
  // left-deep AST whose evaluation recurses once per term and can
  // stack-overflow the whole app on load. Real formulas are short.
  if (typeof expr !== 'string' || expr.length > 500) {
    return { ok: false, error: 'Formula is too long (500 characters max)' };
  }
  const tokens = [];
  const re = /\s*([A-Za-z][A-Za-z0-9]*|\d+(?:\.\d+)?|\.\d+|[+\-*/()])/y;
  let pos = 0;
  const text = normalizeFormulaExpr(expr);
  while (pos < text.length) {
    re.lastIndex = pos;
    const m = re.exec(text);
    if (!m) return { ok: false, error: `Unexpected character "${text[pos]}"` };
    pos = re.lastIndex;
    const raw = m[1];
    if (/^\d/.test(raw) || raw.startsWith('.')) tokens.push({ t: 'num', v: parseFloat(raw) });
    else if (/^[+\-*/()]$/.test(raw)) tokens.push({ t: 'op', v: raw });
    else tokens.push({ t: 'field', name: raw });
  }
  if (!tokens.length) return { ok: false, error: 'Formula is empty' };
  if (tokens.length > 200) return { ok: false, error: 'Formula has too many terms (200 max)' };
  let i = 0;
  const peek = () => tokens[i] && tokens[i].t === 'op' ? tokens[i].v : null;
  const next = () => tokens[i++];
  function parseExpr() {
    let node = parseTerm();
    while (peek() === '+' || peek() === '-') { const op = next().v; node = { t: 'bin', op, l: node, r: parseTerm() }; }
    return node;
  }
  function parseTerm() {
    let node = parseFactor();
    while (peek() === '*' || peek() === '/') { const op = next().v; node = { t: 'bin', op, l: node, r: parseFactor() }; }
    return node;
  }
  function parseFactor() {
    const tok = next();
    if (!tok) throw new Error('Unexpected end of formula');
    if (tok.t === 'num') return { t: 'num', v: tok.v };
    if (tok.t === 'field') {
      if (!validFields.has(tok.name)) throw new Error(`Unknown field "${tok.name}"`);
      return { t: 'field', name: tok.name };
    }
    if (tok.t === 'op' && tok.v === '(') {
      const node = parseExpr();
      const close = next();
      if (!close || close.t !== 'op' || close.v !== ')') throw new Error('Missing closing parenthesis');
      return node;
    }
    if (tok.t === 'op' && tok.v === '-') return { t: 'neg', x: parseFactor() };
    throw new Error(`Unexpected "${tok.v}"`);
  }
  try {
    const ast = parseExpr();
    if (i < tokens.length) return { ok: false, error: `Unexpected "${tokens[i].v || tokens[i].name}"` };
    return { ok: true, ast };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
function evalFormulaAst(ast, stock) {
  if (!ast) return null;
  switch (ast.t) {
    case 'num': return ast.v;
    case 'field': { const v = stock[ast.name]; return typeof v === 'number' && Number.isFinite(v) ? v : null; }
    case 'neg': { const v = evalFormulaAst(ast.x, stock); return v == null ? null : -v; }
    case 'bin': {
      const l = evalFormulaAst(ast.l, stock);
      const r = evalFormulaAst(ast.r, stock);
      if (l == null || r == null) return null;
      if (ast.op === '+') return l + r;
      if (ast.op === '-') return l - r;
      if (ast.op === '*') return l * r;
      if (ast.op === '/') return r === 0 ? null : l / r;
      return null;
    }
    default: return null;
  }
}

// --- CSV export (Phase 2): the full filtered result set, not just the
// visible page, as raw numbers (empty where a value is missing). Pure.
const CSV_COLUMNS = [
  ['ticker', 'Ticker'], ['name', 'Name'], ['sectorLabel', 'Sector'],
  ['priceNum', 'Price'], ['changeNum', '1D change %'], ['capNum', 'Market cap'],
  ['evNum', 'Enterprise value'], ['peNum', 'P/E'], ['psNum', 'P/S'], ['pfcfNum', 'P/FCF'],
  ['fcfYieldNum', 'FCF yield'], ['pegNum', 'PEG'], ['roeNum', 'ROE'], ['roaNum', 'ROA'],
  ['growthNum', 'Revenue growth'], ['revCagr3yNum', 'Revenue CAGR 3Y'], ['revCagr5yNum', 'Revenue CAGR 5Y'],
  ['epsCagr3yNum', 'EPS CAGR 3Y'], ['epsCagr5yNum', 'EPS CAGR 5Y'], ['fcfGrowthNum', 'FCF growth'],
  ['fcfTtmNum', 'FCF (TTM)'], ['netDebtNum', 'Net debt'], ['roceNum', 'ROCE'], ['debtNum', 'Debt / equity'],
  ['grossMarginNum', 'Gross margin'], ['opMarginNum', 'Operating margin'], ['netMarginNum', 'Net margin'],
  ['quickRatioNum', 'Quick ratio'], ['currentRatioNum', 'Current ratio'],
  ['interestCoverageNum', 'Interest coverage'], ['divYieldNum', 'Dividend yield'],
  ['fcfMarginNum', 'FCF margin'], ['roicNum', 'ROIC'], ['cashConversionNum', 'Cash conversion'],
  ['netDebtEbitdaNum', 'Net debt / EBITDA'], ['evEbitdaNum', 'EV / EBITDA'],
  ['sharesCagr3yNum', 'Share dilution 3Y'], ['sbcPctNum', 'SBC / revenue'],
  ['instPct', 'Institutional ownership'], ['insiderPct', 'Insider ownership'], ['scoreNum', 'Score'],
];
// Advanced-filter field picker: every numeric CSV column (all of them are
// real summary fields), in CSV order.
const ADVANCED_FIELDS = CSV_COLUMNS.filter(([key]) => key !== 'ticker' && key !== 'name' && key !== 'sectorLabel');
// Advanced-filter field picker (batch 2g): the 38 numeric summary fields
// plus one entry per valid custom formula, so a formula can be filtered
// on like any other field. Pure: the caller passes formulaColumns().
function advancedFieldOptions(formulaCols) {
  return [...ADVANCED_FIELDS, ...(formulaCols || [])];
}
function csvCell(value) {
  if (value == null) return '';
  // Numeric cells stay numeric (a negative number is not a formula).
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = String(value);
  // Phase 11: neutralize spreadsheet formula injection -- a text cell
  // starting with =, +, -, @ (or tab/CR before one) would execute as a
  // formula when the CSV is opened; a leading apostrophe forces text.
  if (/^[\s\uFEFF\u0000-\u001F]*[=+\-@|]/.test(text) || /^[\t\r\uFEFF]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
// Export columns: the CSV set plus one column per valid custom formula
// (batch 2g). Pure: the caller passes formulaColumns(); the default is
// the CSV set alone, so a screen with no formulas exports exactly the
// CSV columns.
function exportColumns(formulaCols) {
  return [...CSV_COLUMNS, ...(formulaCols || [])];
}
function rowsToCsv(rows, columns) {
  const cols = columns || CSV_COLUMNS;
  const header = cols.map(([, label]) => csvCell(label)).join(',');
  const lines = rows.map(row => cols.map(([key]) => csvCell(row[key])).join(','));
  return [header, ...lines].join('\n');
}
function exportResultsCsv() {
  const rows = filteredSortedStocks();
  const blob = new Blob(['\uFEFF' + rowsToCsv(rows, exportColumns(formulaColumns()))], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `northstar-screen-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast(`Exported ${rows.length} ${rows.length === 1 ? 'company' : 'companies'} to CSV.`);
}

// --- Excel export (Phase 2 batch 2f): a real .xlsx of the full filtered
// result set, built by a dependency-free writer (ZIP with stored entries
// plus the minimal SpreadsheetML parts). Same columns and values as the
// CSV export; numbers are real Excel numbers, a missing value is a blank
// cell, and the header row is bold. Pure: rowsToXlsx returns a
// Uint8Array, so the Node tests can check the ZIP structure.
function xlsxEscapeXml(text) {
  // Strip characters XML 1.0 forbids (control chars from a crafted
  // company/formula name made Excel refuse the whole workbook).
  return String(text).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function xlsxCrc32(bytes) {
  let table = xlsxCrc32.table;
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    xlsxCrc32.table = table;
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function xlsxColumnLetter(n) {
  let letters = '';
  while (n > 0) { const r = (n - 1) % 26; letters = String.fromCharCode(65 + r) + letters; n = Math.floor((n - 1) / 26); }
  return letters;
}
function xlsxZip(entries) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const data = entry.data;
    const crc = xlsxCrc32(data);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x0800, true);
    header.setUint16(8, 0, true);
    header.setUint16(10, 0, true);
    header.setUint16(12, 0x21, true);
    header.setUint32(14, crc, true);
    header.setUint32(18, data.length, true);
    header.setUint32(22, data.length, true);
    header.setUint16(26, nameBytes.length, true);
    header.setUint16(28, 0, true);
    parts.push(new Uint8Array(header.buffer), nameBytes, data);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, 0, true);
    dir.setUint16(14, 0x21, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, data.length, true);
    dir.setUint32(24, data.length, true);
    dir.setUint16(28, nameBytes.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralStart = offset;
  let centralSize = 0;
  for (const chunk of central) centralSize += chunk.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let pos = 0;
  for (const chunk of [...parts, ...central, new Uint8Array(end.buffer)]) { out.set(chunk, pos); pos += chunk.length; }
  return out;
}
function rowsToXlsx(rows, columns) {
  const cols = columns || CSV_COLUMNS;
  const enc = new TextEncoder();
  const strings = new Map();
  const shared = (text) => {
    const key = String(text);
    if (!strings.has(key)) strings.set(key, strings.size);
    return strings.get(key);
  };
  const headerCells = cols.map(([, label], i) => `<c r="${xlsxColumnLetter(i + 1)}1" s="1" t="s"><v>${shared(label)}</v></c>`).join('');
  const bodyRows = rows.map((row, ri) => {
    const cells = [];
    cols.forEach(([key], i) => {
      const v = row[key];
      const ref = xlsxColumnLetter(i + 1) + (ri + 2);
      if (typeof v === 'number' && Number.isFinite(v)) cells.push(`<c r="${ref}"><v>${v}</v></c>`);
      else if (typeof v === 'string' && v !== '') cells.push(`<c r="${ref}" t="s"><v>${shared(v)}</v></c>`);
    });
    return `<row r="${ri + 2}">${cells.join('')}</row>`;
  }).join('');
  const lastCol = xlsxColumnLetter(cols.length);
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastCol}${rows.length + 1}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetData><row r="1">${headerCells}</row>${bodyRows}</sheetData></worksheet>`;
  const sharedXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.size}" uniqueCount="${strings.size}">${[...strings.keys()].map(s => `<si><t xml:space="preserve">${xlsxEscapeXml(s)}</t></si>`).join('')}</sst>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Screen" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  return xlsxZip([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: 'xl/workbook.xml', data: enc.encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(workbookRels) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheet) },
    { name: 'xl/sharedStrings.xml', data: enc.encode(sharedXml) },
    { name: 'xl/styles.xml', data: enc.encode(styles) },
  ]);
}
function exportResultsXlsx() {
  const rows = filteredSortedStocks();
  const bytes = rowsToXlsx(rows, exportColumns(formulaColumns()));
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `northstar-screen-${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast(`Exported ${rows.length} ${rows.length === 1 ? 'company' : 'companies'} to Excel.`);
}

// --- Predefined screens (Phase 2): only combinations the summary data
// supports honestly. Three more were considered and left out on purpose:
// improving margins (no prior-period margins in the summary), insider
// buying (holdings only, no transaction feed) and institutional
// accumulation (needs a second 13F quarter; Q3 2026 is still pending).
// A preset resets every other filter to its neutral value, so applying
// one always means exactly what its description says.
const PRESET_SCREENS = [
  { id: 'high-growth', name: 'High growth', description: 'Revenue growth over 20%, revenue CAGR 3Y over 20%, EPS CAGR 3Y over 10%.', filters: { growth: '20', revCagr3y: '20', epsCagr3y: '10' } },
  { id: 'undervalued-growth', name: 'Undervalued growth', description: 'PEG under 1, revenue growth over 10%, ROE over 15%.', filters: { peg: '1', growth: '10', roe: '15' } },
  { id: 'quality-compounders', name: 'Quality compounders', description: 'ROE over 25%, ROCE over 20%, revenue CAGR 5Y over 10%, debt/equity under 1.', filters: { roe: '25', roce: '20', revCagr5y: '10', debt: '1' } },
  { id: 'cheap-profitable', name: 'Cheap and profitable', description: 'P/E at or under 20, ROE over 15%, net margin over 10%.', filters: { peMax: 20, roe: '15', netMargin: '10' } },
  { id: 'dividend-growers', name: 'Dividend growers', description: 'Dividend yield over 2%, revenue CAGR 5Y over 10%, ROE over 15%. Dividend growth history is not in the data yet, so growth is proxied by revenue.', filters: { divYield: '2', revCagr5y: '10', roe: '15' } },
  { id: 'profitable-small-caps', name: 'Profitable small caps', description: 'Small cap ($300M-$2B), net margin over 10%, ROE over 15%.', filters: { cap: 'small', netMargin: '10', roe: '15' } },
  { id: 'high-fcf', name: 'High free cash flow', description: 'FCF yield over 5%, P/FCF under 15.', filters: { fcfYield: '5', pfcf: '15' } },
  { id: 'low-debt', name: 'Low debt', description: 'Debt/equity under 0.5, interest coverage over 5x.', filters: { debt: '0.5', interestCoverage: '5' } },
];
const PRESET_FILTER_DEFAULTS = { cap: 'all', roe: 'all', growth: 'any', peMin: null, peMax: null, tech: 'any', divYield: 'any', instOwn: 'any', insiderOwn: 'any', roce: 'any', debt: 'any', score: 'any', peg: 'any', ps: 'any', pfcf: 'any', fcfYield: 'any', roa: 'any', grossMargin: 'any', opMargin: 'any', netMargin: 'any', quickRatio: 'any', currentRatio: 'any', interestCoverage: 'any', revCagr3y: 'any', revCagr5y: 'any', epsCagr3y: 'any', epsCagr5y: 'any', fcfGrowth: 'any', advanced: { type: 'group', op: 'and', children: [] } };
function syncPresetUI(id) {
  document.querySelectorAll('[data-preset]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.preset === id)));
  const desc = document.querySelector('#presetDescription');
  const preset = PRESET_SCREENS.find(p => p.id === id);
  if (desc) desc.textContent = preset ? `${preset.name}: ${preset.description} Active chips show every condition; Reset all clears them.` : 'Pick a preset or build a custom screen. Active chips show every condition; Reset all clears them.';
}
function applyPreset(preset) {
  if (preset.id === 'dividend-growers' && document.querySelector('#divYield')?.disabled) {
    showToast('Dividend yield is not in this data build yet, so Dividend growers cannot run honestly.');
    syncPresetUI('custom'); if (presetSelect) presetSelect.value = 'custom'; return false;
  }
  // Preserve the current sort (batch 2j): a preset changes the
  // filters, not the sort. The old code took sort from the preset and
  // reset the table to Market cap down on every apply.
  applyScreenState({ ...PRESET_FILTER_DEFAULTS, ...preset.filters, sort: `${sortKey}-${sortDir}`, sector: 'all', query: '' });
  syncPresetUI(preset.id); return true;
}

function currentPageStocks() {
  const visible = filteredSortedStocks();
  const start = (currentPage - 1) * PAGE_SIZE;
  return visible.slice(start, start + PAGE_SIZE);
}

function pageLabels(totalPages) {
  // Compact pager: first pages, current neighbourhood, last page.
  const pages = new Set([1, 2, 3, totalPages, currentPage - 1, currentPage, currentPage + 1]);
  const sorted = [...pages].filter(p => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  const labels = [];
  sorted.forEach((p, i) => {
    if (i && p - sorted[i - 1] > 1) labels.push('…');
    labels.push(p);
  });
  return labels;
}

function renderPager(totalPages) {
  const pager = document.querySelector('.pager');
  if (!pager) return;
  pager.style.display = totalPages > 1 ? '' : 'none';
  if (totalPages <= 1) { pager.innerHTML = ''; return; }
  const buttons = pageLabels(totalPages).map(label =>
    label === '…'
      ? '<span>…</span>'
      : `<button data-page="${label}"${label === currentPage ? ' class="page-current"' : ''}>${label}</button>`).join('');
  pager.innerHTML = `<button data-page="prev" ${currentPage <= 1 ? 'disabled' : ''} aria-label="Previous page"><i data-lucide="chevron-left"></i></button>${buttons}<button data-page="next" ${currentPage >= totalPages ? 'disabled' : ''} aria-label="Next page"><i data-lucide="chevron-right"></i></button>`;
}

function fmtFormulaValue(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (abs >= 100) return v.toFixed(1);
  return v.toFixed(2);
}
// Recompute every custom formula for every stock (5,515 x a few formulas
// is trivial). Called after the summary loads, after live quotes refresh
// (price/change feed formula inputs), and whenever formulas change.
function computeFormulaValues() {
  const formulas = validCustomFormulas();
  for (const stock of stocks) {
    for (const formula of formulas) stock[`formula:${formula.id}`] = evalFormulaAst(formula.ast, stock);
  }
}

// --- Column ordering (Phase 2 batch 2e): drag-and-drop in Configure
// columns. Pure: applyColumnOrder sorts a [key, label] list by a stored
// order (unknown keys last, in their original order; stale keys dropped),
// and moveColumn moves one key to another key's position.
function applyColumnOrder(cols, order) {
  const rank = new Map(order.map((k, i) => [k, i]));
  return [...cols].sort((a, b) => {
    const ra = rank.has(a[0]) ? rank.get(a[0]) : Infinity;
    const rb = rank.has(b[0]) ? rank.get(b[0]) : Infinity;
    return ra - rb;
  });
}
function moveColumn(order, draggedKey, targetKey) {
  if (draggedKey === targetKey) return [...order];
  const next = order.filter(k => k !== draggedKey);
  const idx = next.indexOf(targetKey);
  if (idx < 0) next.push(draggedKey);
  else next.splice(idx, 0, draggedKey);
  return next;
}
let columnOrder = lsGet(LS_KEYS.columnOrder, null);
function currentColumnOrder() {
  const keys = COLS.map(([k]) => k);
  const stored = Array.isArray(columnOrder) ? columnOrder.filter(k => keys.includes(k)) : [];
  return [...stored, ...keys.filter(k => !stored.includes(k))];
}
function orderedColumns() { return applyColumnOrder(COLS, currentColumnOrder()); }
let lastHeadOrder = '';
function applyColumnOrderToHead() {
  const headRow = document.querySelector('thead tr');
  if (!headRow) return;
  const orderKey = orderedColumns().map(([k]) => k).join(',');
  if (orderKey === lastHeadOrder) return;
  lastHeadOrder = orderKey;
  const lastTh = headRow.querySelector('th:last-child');
  const byKey = new Map([...headRow.querySelectorAll('th[data-col]')].map(th => [th.dataset.col, th]));
  for (const [key] of orderedColumns()) {
    const th = byKey.get(key);
    if (th) headRow.insertBefore(th, lastTh);
  }
}
const NA_CELL = '<span class="na-cell" title="Not available in the loaded data. N/A is missing data, never a value of 0.">N/A</span>';
function columnCell(key, s) {
  if (key === 'sector') return s.sectorLabel && s.sectorLabel !== 'N/A'
    ? escapeHtml(s.sectorLabel)
    : '<span class="na-cell" title="No sector tag in the universe snapshot (tags cover the 517 S&P 500 + Nasdaq-100 members). Score ranks this company against the whole listed universe.">N/A</span>';
  if (key === 'change') return s.change === '—' ? NA_CELL : `<span class="${s.change.startsWith('-') ? 'negative' : 'positive'}">${escapeHtml(s.change)}</span>`;
  if (key === 'growth') return s.growth === '—' ? NA_CELL : `<span class="${s.growth.startsWith('-') ? 'negative' : 'growth'}">${escapeHtml(s.growth)}</span>`;
  if (key === 'capBucket') { const b = capBucketOf(s.capNum); return `<span class="cap-badge cap-${b.key}" title="${b.label}: ${b.range}">${b.label.replace(' cap', '')}</span>`; }
  if (key === 'score') {
    const tip = escapeHtml(scoreBreakdown(s, scoreWeights, summaryVintageLabel()));
    return s.scoreNum != null
      ? `<span class="score-cell" tabindex="0" title="${tip}" aria-label="Score ${escapeHtml(s.score)}. ${tip}"><b>${escapeHtml(s.score)}</b><small>${escapeHtml((s.scoreInputs || '').replace(' inputs', ''))} inputs · ${Math.round((s.scoreConfidence || 0) * 100)}% conf.</small></span>`
      : `<span class="na-cell" tabindex="0" title="${tip}" aria-label="Score not available. ${tip}">N/A</span>`;
  }
  if (key.startsWith('formula:')) { const v = fmtFormulaValue(s[key]); return v === '—' ? NA_CELL : v; }
  return s[key] === '—' || s[key] == null ? NA_CELL : escapeHtml(s[key]);
}

function renderRows() {
  const filters = activeFilters();
  const visible = filteredSortedStocks();
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  const start = (currentPage - 1) * PAGE_SIZE;
  const page = visible.slice(start, start + PAGE_SIZE);
  document.querySelectorAll('th[data-col]').forEach(th => {
    const shown = visibleCols.has(th.dataset.col);
    th.style.display = shown ? '' : 'none';
    if (shown) th.removeAttribute('aria-hidden'); else th.setAttribute('aria-hidden', 'true');
  });
  applyColumnOrderToHead();
  const cols = orderedColumns();
  tbody.innerHTML = page.map((s, index) => {
    const cell = (col, html) => visibleCols.has(col) ? `<td>${html}</td>` : '';
    return `<tr><td><button class="star ${favorites.has(s.ticker) ? 'active' : ''}" data-star="${escapeHtml(s.ticker)}" aria-pressed="${favorites.has(s.ticker)}" aria-label="${favorites.has(s.ticker) ? 'Remove' : 'Save'} ${escapeHtml(s.ticker)} ${favorites.has(s.ticker) ? 'from' : 'to'} watchlist"><span class="star-glyph" aria-hidden="true">${favorites.has(s.ticker) ? '★' : '☆'}</span></button></td><td><button class="company-cell row-button" data-stock="${escapeHtml(s.ticker)}"><span class="company-icon">${escapeHtml(s.icon)}</span><span><span class="company-name">${escapeHtml(s.name)}</span><span class="company-ticker">${escapeHtml(s.ticker)}</span></span></button></td>${cols.map(([key]) => cell(key, columnCell(key, s))).join('')}<td><button class="row-button" data-stock="${escapeHtml(s.ticker)}" aria-label="View ${escapeHtml(s.name)}"><span aria-hidden="true">›</span></button></td></tr>`;
  }).join('');
  document.querySelector('#resultCount').textContent = stocksLoaded ? String(visible.length) : '—';
  const rcLabel = document.querySelector('#resultCountLabel');
  if (rcLabel) rcLabel.textContent = visible.length === 1 ? 'company' : 'companies';
  const missingNote = document.querySelector('#missingDataNote');
  if (missingNote) {
    if (summaryLoaded) {
      const counts = missingFilterCounts(stocks, filters);
      const labels = { cap: 'market cap', roe: 'ROE', growth: 'revenue growth', pe: 'P/E', tech: 'today\u2019s price move', divYield: 'dividend yield', instOwn: 'institutional ownership', insiderOwn: 'insider ownership', roce: 'ROCE', debt: 'debt/equity', peg: 'PEG', ps: 'P/S', pfcf: 'P/FCF', fcfYield: 'FCF yield', roa: 'ROA', grossMargin: 'gross margin', opMargin: 'operating margin', netMargin: 'net margin', quickRatio: 'quick ratio', currentRatio: 'current ratio', interestCoverage: 'interest coverage', revCagr3y: 'revenue CAGR 3Y', revCagr5y: 'revenue CAGR 5Y', epsCagr3y: 'EPS CAGR 3Y', epsCagr5y: 'EPS CAGR 5Y', fcfGrowth: 'FCF growth' };
      const parts = Object.entries(counts).map(([key, n]) => `${n} lack ${labels[key]}`);
      const advCounts = missingAdvancedCounts(stocks, filters, advancedRoot);
      const advLabels = {};
      for (const [key, label] of advancedFieldOptions(formulaColumns())) advLabels[key] = label;
      for (const [field, n] of Object.entries(advCounts)) parts.push(`${n} lack ${advLabels[field] || (field.startsWith('formula:') ? 'a deleted formula' : field)} (advanced filter)`);
      if (parts.length) {
        missingNote.hidden = false;
        missingNote.textContent = `Hidden because a needed value is missing, not because they failed the filter: ${parts.join(', ')}.`;
      } else missingNote.hidden = true;
    } else missingNote.hidden = true;
  }
  const range = document.querySelector('#resultRange');
  if (range) range.textContent = !stocksLoaded ? 'Loading companies…' : visible.length ? `Showing ${start + 1}–${Math.min(start + PAGE_SIZE, visible.length)} of ${visible.length} results` : (companyQuery ? 'No companies match that search' : 'No companies match these filters');
  renderPager(totalPages);
  renderPills(filters);
  lucide.createIcons();
}
// Market data is delayed quotes from Yahoo Finance (via the Vercel API in
// live mode, or the hourly rebuild on Pages). It is never labelled live:
// the strip and the table show DELAYED once a fetch succeeds, CACHED with
// the last good time when the feed is down, and UNAVAILABLE when no values
// have ever arrived. Times are US market time (America/New_York).
const MARKET_TZ = 'America/New_York';
// --- US market calendar (Phase 3): NYSE holidays and early closes.
// Source: the NYSE trading calendar. Dates beyond 2027 are treated as
// regular trading days — extend this list each year.
const NYSE_HOLIDAYS = {
  '2026-01-01': "New Year's Day", '2026-01-19': 'Martin Luther King Jr. Day',
  '2026-02-16': "Presidents' Day", '2026-04-03': 'Good Friday',
  '2026-05-25': 'Memorial Day', '2026-06-19': 'Juneteenth',
  '2026-07-03': 'Independence Day (observed)', '2026-09-07': 'Labor Day',
  '2026-11-26': 'Thanksgiving Day', '2026-12-25': 'Christmas Day',
  '2027-01-01': "New Year's Day", '2027-01-18': 'Martin Luther King Jr. Day',
  '2027-02-15': "Presidents' Day", '2027-03-26': 'Good Friday',
  '2027-05-31': 'Memorial Day', '2027-06-18': 'Juneteenth (observed)',
  '2027-07-05': 'Independence Day (observed)', '2027-09-06': 'Labor Day',
  '2027-11-25': 'Thanksgiving Day', '2027-12-24': 'Christmas Day (observed)',
};
const NYSE_EARLY_CLOSE = new Set(['2026-07-02', '2026-11-25', '2026-12-24', '2026-12-31', '2027-11-24', '2027-12-23', '2027-12-31']);
function etParts(date) {
  const parts = {};
  new Intl.DateTimeFormat('en-US', { timeZone: MARKET_TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit', hour12: false }).formatToParts(date).forEach(p => { parts[p.type] = p.value; });
  return { weekday: parts.weekday, date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}
function nextTradingDay(date) {
  const d = new Date(date);
  for (let i = 0; i < 10; i++) {
    d.setDate(d.getDate() + 1);
    const p = etParts(d);
    if (p.weekday !== 'Sat' && p.weekday !== 'Sun' && !NYSE_HOLIDAYS[p.date]) return p.weekday;
  }
  return 'the next trading day';
}
function marketStatusAt(date) {
  const { weekday, date: d, minutes } = etParts(date);
  if (weekday === 'Sat' || weekday === 'Sun') return { state: 'closed', label: 'Market closed · Weekend' };
  const holiday = NYSE_HOLIDAYS[d];
  if (holiday) return { state: 'closed', label: `Market closed · ${holiday}` };
  const early = NYSE_EARLY_CLOSE.has(d);
  const closeMin = early ? 13 * 60 : 16 * 60;
  if (minutes < 9 * 60 + 30) return { state: 'pre', label: `Market opens 9:30 AM ET${early ? ' · Early close 1:00 PM ET' : ''}` };
  if (minutes < closeMin) return { state: 'open', label: `Market open · Closes ${early ? '1:00' : '4:00'} PM ET` };
  return { state: 'post', label: `Market closed · Opens ${nextTradingDay(date)} 9:30 AM ET` };
}
let lastQuotesAt = null;
let lastStripAt = null;
function marketTime(date) { return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: MARKET_TZ }); }
function setMarketStatus(status, timeText) {
  const marketStatus = document.querySelector('#marketStatus');
  const refreshTime = document.querySelector('#refreshTime');
  const market = marketStatusAt(new Date());
  if (marketStatus) marketStatus.textContent = `${status} · ${market.label}`;
  if (refreshTime) refreshTime.textContent = timeText;
  const homeStatus = document.querySelector('#homeMarketStatus');
  if (homeStatus) homeStatus.textContent = `${status} · ${market.label}`;
  const homeTime = document.querySelector('#homeQuoteTime');
  if (homeTime) homeTime.textContent = timeText || 'Delayed quotes · Yahoo Finance';
}
let refreshQuotesSeq = 0;
async function refreshQuotes() {
  const page = currentPageStocks();
  if (!page.length) return;
  const seq = ++refreshQuotesSeq;
  try {
    const { quotes, updatedAt } = await NorthstarAPI.quotes(page.map(stock => stock.ticker));
    quotes.forEach(quote => {
      const stock = stockByTicker(quote.symbol);
      if (!stock) return;
      stock.price = fin(quote.price) == null ? '—' : `$${quote.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      stock.change = fin(quote.changePercent) == null ? '—' : `${quote.changePercent >= 0 ? '+' : ''}${quote.changePercent.toFixed(2)}%`;
      stock.priceNum = fin(quote.price);
      stock.changeNum = fin(quote.changePercent);
    });
    if (seq !== refreshQuotesSeq) return; // superseded by a newer page/refresh
    lastQuotesAt = fin(updatedAt) != null && updatedAt > 0 ? new Date(updatedAt * 1000) : null;
    computeFormulaValues();
    renderRows();
    setMarketStatus('Delayed · Yahoo Finance', lastQuotesAt ? `Quotes as of ${lastQuotesAt.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${marketTime(lastQuotesAt)} ET` : 'Quote time unknown');
    evaluateAlerts(quotes);
    evaluateFundamentalAlertsNow();
  } catch (error) {
    if (seq !== refreshQuotesSeq) return;
    setMarketStatus('Quote feed unavailable', lastQuotesAt ? `Showing last values from ${marketTime(lastQuotesAt)} ET` : 'No quotes yet');
  }
}
document.querySelector('#quickFilters').addEventListener('click', e => { const button = e.target.closest('[data-filter]'); if (!button) return; activeSector = button.dataset.filter; currentPage = 1; document.querySelectorAll('.chip').forEach(c => c.classList.toggle('selected', c === button)); renderRows(); loadPageData(); });
document.querySelector('.pager').addEventListener('click', e => {
  const button = e.target.closest('[data-page]');
  if (!button || button.disabled) return;
  const target = button.dataset.page;
  const totalPages = Math.max(1, Math.ceil(visibleStocks().length / PAGE_SIZE));
  if (target === 'prev') currentPage = Math.max(1, currentPage - 1);
  else if (target === 'next') currentPage = Math.min(totalPages, currentPage + 1);
  else currentPage = Math.min(totalPages, Math.max(1, parseInt(target, 10) || 1));
  renderRows();
  loadPageData();
});

// --- Filters, sort, reset (all act on the full universe) ---
function refilter() {
  currentPage = 1;
  renderRows();
  loadPageData();
}
['#marketCap', '#russellIndex', '#roe', '#growth', '#roce', '#debt', '#score'].forEach(selector => {
  document.querySelector(selector).addEventListener('change', refilter);
});
document.querySelector('#sortSelect').addEventListener('change', event => {
  const [key, dir] = event.target.value.split('-');
  setSort(key, dir);
  refilter();
});
document.querySelector('thead').addEventListener('click', event => {
  const th = event.target.closest('th[data-sort]');
  if (!th) return;
  const key = th.dataset.sort;
  // Clicking a column sorts by it; clicking again flips the direction.
  setSort(key, sortKey === key && sortDir === 'desc' ? 'asc' : 'desc');
  refilter();
});
// Every dropdown filter's control and neutral value, in one place, so a
// pill clear and Reset all can never drift out of sync with the filters.
// (Batch 2b added pills for the new filters without these branches, so
// clicking one did nothing; this table fixes that.)
const FILTER_RESETS = {
  cap: ['#marketCap', 'all'], russell: ['#russellIndex', 'all'], roe: ['#roe', 'all'], growth: ['#growth', 'any'],
  peMin: ['#peMin', ''], peMax: ['#peMax', ''], tech: ['#techMove', 'any'],
  divYield: ['#divYield', 'any'], instOwn: ['#instOwn', 'any'], insiderOwn: ['#insiderOwn', 'any'],
  roce: ['#roce', 'any'], debt: ['#debt', 'any'], score: ['#score', 'any'],
  peg: ['#peg', 'any'], ps: ['#ps', 'any'], pfcf: ['#pfcf', 'any'], fcfYield: ['#fcfYield', 'any'],
  roa: ['#roa', 'any'], grossMargin: ['#grossMargin', 'any'], opMargin: ['#opMargin', 'any'],
  netMargin: ['#netMargin', 'any'], quickRatio: ['#quickRatio', 'any'], currentRatio: ['#currentRatio', 'any'],
  interestCoverage: ['#interestCoverage', 'any'], revCagr3y: ['#revCagr3y', 'any'],
  revCagr5y: ['#revCagr5y', 'any'], epsCagr3y: ['#epsCagr3y', 'any'], epsCagr5y: ['#epsCagr5y', 'any'],
  fcfGrowth: ['#fcfGrowth', 'any'],
};
document.querySelector('#activeFilterList').addEventListener('click', event => {
  const pill = event.target.closest('[data-clear-filter]');
  if (!pill) return;
  const key = pill.dataset.clearFilter;
  const reset = FILTER_RESETS[key];
  if (reset) { const el = document.querySelector(reset[0]); if (el) el.value = reset[1]; }
  if (key === 'advanced') { advancedRoot = emptyAdvancedGroup(); renderAdvancedFilters();

}
  resetPresetSelect();
  refilter();
});
document.querySelector('#resetFilters').addEventListener('click', () => {
  for (const [selector, value] of Object.values(FILTER_RESETS)) { const el = document.querySelector(selector); if (el) el.value = value; }
  advancedRoot = emptyAdvancedGroup();
  renderAdvancedFilters();
  resetPresetSelect();
  activeSector = 'all';
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('selected', c.dataset.filter === 'all'));
  setSort('cap', 'desc');
  refilter();
});
tbody.addEventListener('click', e => { const star = e.target.closest('[data-star]'); if (star) { const t = star.dataset.star; favorites.has(t) ? favorites.delete(t) : favorites.add(t); saveFavorites(); syncStarredFromFavorites(); renderRows(); return; } const row = e.target.closest('[data-stock]'); if (row) window.openProfile?.(row.dataset.stock); });
// --- Mobile filters drawer: on a phone the filters panel is an
// off-canvas drawer (see styles.css). The scrim closes it, as does
// Escape, applying the filters, or switching views.
const filtersPanel = document.querySelector('#filtersPanel');
const mobileFiltersBtn = document.querySelector('#mobileFiltersBtn');
const scrim = document.querySelector('#scrim');
function closeMobileFilters() {
  if (!filtersPanel) return;
  filtersPanel.classList.remove('open');
  if (scrim) scrim.classList.remove('open');
  if (mobileFiltersBtn) mobileFiltersBtn.setAttribute('aria-expanded', 'false');
}
if (mobileFiltersBtn && filtersPanel) {
  mobileFiltersBtn.addEventListener('click', () => {
    const open = !filtersPanel.classList.contains('open');
    filtersPanel.classList.toggle('open', open);
    if (scrim) scrim.classList.toggle('open', open);
    mobileFiltersBtn.setAttribute('aria-expanded', String(open));
  });
}
if (scrim) scrim.addEventListener('click', closeMobileFilters);
window.addEventListener('resize', () => { if (window.innerWidth > 800) closeMobileFilters(); });
document.querySelectorAll('.filter-toggle').forEach(button => button.addEventListener('click', () => { const content = button.nextElementSibling; if (!content || !content.classList.contains('filter-content')) return; const open = button.getAttribute('aria-expanded') === 'true'; button.setAttribute('aria-expanded', !open); content.hidden = open; button.querySelector('svg')?.setAttribute('data-lucide', open ? 'chevron-down' : 'chevron-up'); lucide.createIcons(); }));
const stockSearch = document.querySelector('#stockSearch');
const searchInput = document.querySelector('#stockSearchInput');
const searchMessage = document.querySelector('#searchMessage');
const searchResults = document.querySelector('#searchResults');
document.querySelector('#openSearch').addEventListener('click', () => { stockSearch.hidden = false; searchInput.focus(); });
document.querySelector('#closeSearch').addEventListener('click', () => { stockSearch.hidden = true; searchResults.hidden = true; });
// Visible company finder above the results table: filters the 5,515 by
// ticker or name as you type, so nobody has to page through the list.
const companySearchInput = document.querySelector('#companySearch');
const clearCompanySearch = document.querySelector('#clearCompanySearch');
if (companySearchInput) {
  companySearchInput.addEventListener('input', () => {
    companyQuery = companySearchInput.value;
    currentPage = 1;
    clearCompanySearch.hidden = !companySearchInput.value;
    renderRows();
  });
  clearCompanySearch.addEventListener('click', () => {
    companySearchInput.value = '';
    companyQuery = '';
    currentPage = 1;
    clearCompanySearch.hidden = true;
    renderRows();
    companySearchInput.focus();
  });
}
let searchTimer = null;
let searchSeq = 0;
let lastSuggestions = [];
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const query = searchInput.value.trim();
  if (query.length < 2) { searchSeq++; searchResults.hidden = true; searchResults.innerHTML = ''; lastSuggestions = []; return; }
  const seq = ++searchSeq;
  searchTimer = setTimeout(async () => {
    try {
      const results = await NorthstarAPI.search(query);
      if (seq !== searchSeq) return; // a newer keystroke owns the list
      lastSuggestions = results;
      if (!results.length) {
        searchResults.innerHTML = '';
        searchResults.hidden = true;
        searchMessage.textContent = NorthstarAPI.staticMode
          ? 'No match in the listed-company universe. Try a ticker instead.'
          : 'No match. Try a ticker instead.';
        return;
      }
      searchResults.innerHTML = results.map(result =>
        `<button type="button" data-symbol="${escapeHtml(result.symbol)}"><b>${escapeHtml(result.symbol)}</b><span>${escapeHtml(result.name)}</span><em>${escapeHtml(result.sector || '')}</em></button>`).join('');
      searchResults.hidden = false;
    } catch (error) {
      if (seq !== searchSeq) return;
      searchResults.hidden = true;
      searchMessage.textContent = 'Search is unavailable right now. Try a ticker instead.';
    }
  }, 250);
});
searchResults.addEventListener('click', event => {
  const button = event.target.closest('[data-symbol]');
  if (!button) return;
  openSearchedTicker(button.dataset.symbol);
});
async function openSearchedTicker(ticker, fallbackName) {
  searchMessage.textContent = `Looking up ${ticker}...`;
  try {
    const quote = (await NorthstarAPI.quotes([ticker])).quotes[0];
    const index = stocks.findIndex(stock => stock.ticker === ticker);
    if (index >= 0) {
      // In the universe: jump the table to the page holding this ticker.
      activeSector = 'all';
      document.querySelectorAll('.chip').forEach(chip => chip.classList.toggle('selected', chip.dataset.filter === 'all'));
      currentPage = Math.floor(index / PAGE_SIZE) + 1;
      const entry = stocks[index];
      entry.price = fin(quote.price) == null ? '—' : `$${quote.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      entry.change = fin(quote.changePercent) == null ? '—' : `${quote.changePercent >= 0 ? '+' : ''}${quote.changePercent.toFixed(2)}%`;
    }
    // Outside the universe (live mode only): the profile still opens from
    // the API; the ticker is not added to the universe table.
    renderRows(); window.openProfile?.(ticker); stockSearch.hidden = true; searchResults.hidden = true; searchInput.value = '';
    searchMessage.textContent = 'Search any listed US company, or enter a US ticker.';
    if (typeof homeSearchInput !== 'undefined' && homeSearchInput) { homeSearchInput.value = ''; homeSearchResults.hidden = true; homeSearchResults.innerHTML = ''; if (homeSearchMessage) homeSearchMessage.textContent = ''; }
    return true;
  } catch (error) {
    searchMessage.textContent = NorthstarAPI.staticMode
      ? `No data for ${ticker} on this site — it is outside the listed-company universe on this site. The live version covers any US ticker.`
      : `Could not find a current quote for ${ticker}. Try a listed US ticker.`;
    if (typeof homeSearchMessage !== 'undefined' && homeSearchMessage) homeSearchMessage.textContent = searchMessage.textContent;
    return false;
  }
}
document.querySelector('#stockSearchForm').addEventListener('submit', async event => {
  event.preventDefault();
  const query = searchInput.value.trim().toUpperCase();
  const first = lastSuggestions.find(result => result.symbol === query) || lastSuggestions[0];
  if (first && (first.symbol === query || first.name.toUpperCase().includes(query))) {
    openSearchedTicker(first.symbol, first.name);
    return;
  }
  if (!/^[A-Z0-9.\-]{1,10}$/.test(query)) { searchMessage.textContent = 'Enter a valid US ticker, such as VST or MSFT.'; return; }
  openSearchedTicker(query);
});
// --- Home landing page: the first page is a company search. A company
// opens its profile only when picked from the search or a chip below.
const homeSearchInput = document.querySelector('#homeSearchInput');
const homeSearchResults = document.querySelector('#homeSearchResults');
const homeSearchMessage = document.querySelector('#homeSearchMessage');
let homeSearchTimer = null;
let homeSearchSeq = 0;
let homeSuggestions = [];
homeSearchInput.addEventListener('input', () => {
  clearTimeout(homeSearchTimer);
  const query = homeSearchInput.value.trim();
  if (query.length < 2) { homeSearchSeq++; homeSearchResults.hidden = true; homeSearchResults.innerHTML = ''; homeSuggestions = []; homeSearchMessage.textContent = ''; return; }
  const seq = ++homeSearchSeq;
  homeSearchTimer = setTimeout(async () => {
    try {
      const results = await NorthstarAPI.search(query);
      if (seq !== homeSearchSeq) return;
      homeSuggestions = results;
      if (!results.length) {
        homeSearchResults.innerHTML = '';
        homeSearchResults.hidden = true;
        homeSearchMessage.textContent = 'No match in the listed-company universe. Try a ticker instead.';
        return;
      }
      homeSearchMessage.textContent = '';
      homeSearchResults.innerHTML = results.map(result =>
        `<button type="button" data-symbol="${escapeHtml(result.symbol)}"><b>${escapeHtml(result.symbol)}</b><span>${escapeHtml(result.name)}</span><em>${escapeHtml(result.sector || '')}</em></button>`).join('');
      homeSearchResults.hidden = false;
    } catch (error) {
      if (seq !== homeSearchSeq) return;
      homeSearchResults.hidden = true;
      homeSearchMessage.textContent = 'Search is unavailable right now. Try a ticker instead.';
    }
  }, 250);
});
homeSearchResults.addEventListener('click', event => {
  const button = event.target.closest('[data-symbol]');
  if (!button) return;
  openSearchedTicker(button.dataset.symbol);
});
document.querySelector('#homeSearchForm').addEventListener('submit', async event => {
  event.preventDefault();
  const query = homeSearchInput.value.trim().toUpperCase();
  const first = homeSuggestions.find(result => result.symbol === query) || homeSuggestions[0];
  if (first && (first.symbol === query || first.name.toUpperCase().includes(query))) {
    openSearchedTicker(first.symbol, first.name);
    return;
  }
  if (!/^[A-Z0-9.\-]{1,10}$/.test(query)) { homeSearchMessage.textContent = 'Enter a valid US ticker, such as VST or MSFT.'; return; }
  openSearchedTicker(query);
});
document.querySelector('#homeChips').addEventListener('click', event => {
  const chip = event.target.closest('[data-symbol]');
  if (!chip) return;
  openSearchedTicker(chip.dataset.symbol);
});
const stripMap = [['#mkt-sp', '^GSPC'], ['#mkt-nq', '^IXIC'], ['#mkt-dj', '^DJI'], ['#mkt-vix', '^VIX']];
let refreshStripInFlight = false;
let stripRetrying = false;
async function refreshStrip(attempt = 0) {
  if (refreshStripInFlight && attempt === 0) return; // timers must not stack
  refreshStripInFlight = true;
  try {
    const { quotes, updatedAt } = await NorthstarAPI.quotes(stripMap.map(([, symbol]) => symbol));
    stripMap.forEach(([selector, symbol]) => {
      const quote = quotes.find(q => q.symbol === symbol);
      if (!quote) return;
      document.querySelectorAll(`${selector}, [data-home-market="${symbol}"]`).forEach(item => {
        const value = item.querySelector('strong');
        const change = item.querySelector('em');
        if (value) value.textContent = fin(quote.price) == null ? '—' : quote.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (change) {
          change.textContent = fin(quote.changePercent) == null ? '—' : `${quote.changePercent >= 0 ? '+' : ''}${quote.changePercent.toFixed(2)}%`;
          change.className = fin(quote.changePercent) != null && quote.changePercent < 0 ? 'negative' : 'positive';
        }
      });
    });
    lastStripAt = fin(updatedAt) != null && updatedAt > 0 ? new Date(updatedAt * 1000) : null;
    setMarketStatus('Delayed · Yahoo Finance', lastStripAt ? `Quotes as of ${lastStripAt.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${marketTime(lastStripAt)} ET` : 'Quote time unknown');
  } catch (error) {
    // Bounded exponential backoff: 3 tries (1s, 2s, 4s), then stop until
    // the next scheduled refresh. A failed endpoint is not hammered, and
    // the strip keeps showing dashes — never stale numbers as if live.
    if (attempt < 3) {
      // Keep the in-flight flag through the backoff so the minute
      // timer cannot start a parallel strip refresh.
      setTimeout(() => refreshStrip(attempt + 1), 1000 * Math.pow(2, attempt));
      stripRetrying = true;
      return;
    }
    setMarketStatus('Data unavailable', lastStripAt ? `Last good values from ${marketTime(lastStripAt)} ET` : 'Index values not loaded yet');
  } finally {
    if (!stripRetrying) refreshStripInFlight = false;
    stripRetrying = false;
  }
}
function fmtCap(value) { const v = (typeof value === 'number' && Number.isFinite(value)) ? value : null; if (v == null) return '—'; if (Math.abs(v) >= 1e12) return `$${(v / 1e12).toFixed(2)}T`; if (Math.abs(v) >= 1e9) return `$${(v / 1e9).toFixed(1)}B`; return `$${(v / 1e6).toFixed(0)}M`; }
function loadPageData() {
  // Quotes for the visible page only — never all 5,515 at once. Fundamentals
  // stay on the daily summary snapshot (see loadSummary); refreshing them
  // per page would mix two snapshots in one table.
  refreshQuotes();
}
// --- Phase 2: popovers, saved screens, alerts, columns, views ---------
const popoverEl = document.querySelector('#popover');
const toastEl = document.querySelector('#toast');
let toastTimer = null;
function showToast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3000);
}
let popoverOpener = null;
function closePopover() {
  popoverEl.hidden = true; popoverEl.innerHTML = '';
  if (popoverOpener && document.contains(popoverOpener)) popoverOpener.focus();
  popoverOpener = null;
}
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !popoverEl.hidden) closePopover();
});
// The click that opens a popover is still bubbling when the document
// handler below runs. lucide.createIcons() replaces the icon inside
// the opener button, detaching the click target, so the handler would
// see no opener and close the popover in the same click (batch 2j:
// Configure columns never opened). Skip exactly that one click; the
// timer clears the flag right after, so a later click still closes.
let popoverSuppressClose = false;
function openPopover(html) {
  popoverOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  popoverEl.innerHTML = html;
  popoverEl.hidden = false;
  popoverSuppressClose = true;
  setTimeout(() => { popoverSuppressClose = false; }, 0);
  lucide.createIcons();
}
document.addEventListener('click', event => {
  if (popoverSuppressClose) { popoverSuppressClose = false; return; }
  if (!popoverEl.hidden && !popoverEl.contains(event.target) && !event.target.closest('[data-popover-opener]')) closePopover();
});
document.addEventListener('keydown', event => { if (event.key === 'Escape') { closePopover(); closeMobileFilters(); } });

// --- Columns: choose which data columns the table shows (persisted) ---
// Default table (plus the fixed Company column): Price, Market cap, P/E,
// Revenue growth, ROE, ROCE, Debt / equity, FCF yield, Score, Sector.
// Every other column stays available in Configure columns.
const BASE_COLS = [['price', 'Price'], ['cap', 'Market cap'], ['pe', 'P/E'], ['growth', 'Revenue growth'], ['roe', 'ROE'], ['roce', 'ROCE'], ['debt', 'Debt / equity'], ['fcfYield', 'FCF yield'], ['score', 'Score'], ['sector', 'Sector'], ['change', '1D change'], ['capBucket', 'Size'], ['ev', 'Enterprise value'], ['ps', 'P/S'], ['pfcf', 'P/FCF'], ['peg', 'PEG'], ['roa', 'ROA'], ['grossMargin', 'Gross margin'], ['opMargin', 'Operating margin'], ['netMargin', 'Net margin'], ['quickRatio', 'Quick ratio'], ['currentRatio', 'Current ratio'], ['interestCoverage', 'Interest coverage'], ['revCagr3y', 'Revenue CAGR 3Y'], ['revCagr5y', 'Revenue CAGR 5Y'], ['epsCagr3y', 'EPS CAGR 3Y'], ['epsCagr5y', 'EPS CAGR 5Y'], ['fcfGrowth', 'FCF growth'], ['fcfTtm', 'FCF (TTM)'], ['netDebt', 'Net debt'], ['fcfMargin', 'FCF margin'], ['roic', 'ROIC'], ['cashConversion', 'Cash conversion'], ['netDebtEbitda', 'Net debt / EBITDA'], ['evEbitda', 'EV / EBITDA'], ['sharesCagr3y', 'Share dilution 3Y'], ['sbcPct', 'SBC / revenue']];
// Custom formulas (batch 2d): stored on this device, each a [key, name]
// column pair. A formula whose expression no longer parses is kept in
// the list with its error but gets no column, so bad data never breaks
// the table. Columns are rebuilt by refreshFormulas().
let customFormulas = (Array.isArray(lsGet(LS_KEYS.formulas, []))
  ? lsGet(LS_KEYS.formulas, []) : [])
  .filter(f => f && typeof f === 'object' && /^[A-Za-z0-9_-]{1,64}$/.test(f.id || '')
    && typeof f.name === 'string' && f.name.length <= 120
    && typeof f.expr === 'string' && f.expr.length <= 500)
  .slice(0, 50);
function validFormulaFields() {
  // The 38 advanced fields plus the formula-only fields (batch 2j):
  // trailing revenue, the share count, EPS (TTM) and book value per
  // share. epsNum/bvNum are real stock fields (populated from the
  // summary, used by the P/B predefined screen) but not columns.
  // The formula-only fields stay out of CSV_COLUMNS on purpose —
  // adding them there would grow the sort menu and the column list,
  // which the sort/column contract in
  // docs/phase2-screener-notes.md forbids.
  return new Set([...ADVANCED_FIELDS.map(([key]) => key), 'revenueTtmNum', 'sharesNum', 'epsNum', 'bvNum']);
}
function parseCustomFormula(formula) {
  const parsed = parseFormula(formula.expr, validFormulaFields());
  return parsed.ok ? { ...formula, ast: parsed.ast, error: null } : { ...formula, ast: null, error: parsed.error };
}
function validCustomFormulas() { return customFormulas.map(parseCustomFormula).filter(f => f.ast); }
function formulaColumns() { return validCustomFormulas().map(f => [`formula:${f.id}`, f.name]); }
let COLS = [...BASE_COLS, ...formulaColumns()];
// Batch-2b metric columns are opt-in: they stay hidden until the user
// turns them on in Configure columns, so the table does not widen for
// everyone the day the metrics land.
const OPT_IN_COLS = new Set(['change', 'capBucket', 'ev', 'ps', 'pfcf', 'peg', 'roa', 'grossMargin', 'opMargin', 'netMargin', 'quickRatio', 'currentRatio', 'interestCoverage', 'revCagr3y', 'revCagr5y', 'epsCagr3y', 'epsCagr5y', 'fcfGrowth', 'fcfTtm', 'netDebt', 'fcfMargin', 'roic', 'cashConversion', 'netDebtEbitda', 'evEbitda', 'sharesCagr3y', 'sbcPct']);
const storedCols = lsGet(LS_KEYS.columns, null);
let visibleCols = new Set(Array.isArray(storedCols)
  ? storedCols.filter(k => typeof k === 'string')
  : COLS.filter(([key]) => !OPT_IN_COLS.has(key) && !key.startsWith('formula:')).map(([key]) => key));
// A new column shows by default; a column the user hides stays hidden.
// The seen set tells the two apart, so a hidden column is never re-added.
const storedSeenCols = lsGet(LS_KEYS.columnsSeen, []);
const seenCols = new Set(Array.isArray(storedSeenCols)
  ? storedSeenCols.filter(k => typeof k === 'string') : []);
let seenUpdated = false;
for (const [key] of COLS) {
  if (!seenCols.has(key)) { seenCols.add(key); seenUpdated = true; if (!OPT_IN_COLS.has(key) && !key.startsWith('formula:')) visibleCols.add(key); }
}
if (seenUpdated) { lsSet(LS_KEYS.columnsSeen, [...seenCols]); lsSet(LS_KEYS.columns, [...visibleCols]); }
function saveColumns() { lsSet(LS_KEYS.columns, [...visibleCols]); }
// Column hook for the V2 screener layer: All/Default columns must change
// which cells render (hidden columns are not in the DOM), not just CSS.
// Session sets (save=false) never overwrite the user's saved Classic set.
window.__northstarColumns = {
  all: () => COLS.map(([key]) => key),
  get: () => [...visibleCols],
  set: (keys, save) => { visibleCols = new Set(keys); if (save) saveColumns(); renderRows(); },
};
function openConfigureColumns() {
  openPopover(`<h3>Configure columns</h3><p class="popover-note">Choose which columns the results table shows. Drag a row to reorder the columns. Saved on this device.</p>${orderedColumns().map(([key, label]) => `<label class="popover-check" draggable="true" data-col-order="${key}"><input type="checkbox" data-col-toggle="${key}" ${visibleCols.has(key) ? 'checked' : ''} /> ${label}</label>`).join('')}<button class="button button-dark full" data-close-popover>Done</button>`);
}
document.querySelector('#configureColumnsBtn').addEventListener('click', event => {
  event.currentTarget.setAttribute('data-popover-opener', '');
  openConfigureColumns();
});
let draggedColKey = null;
popoverEl.addEventListener('dragstart', event => {
  const row = event.target.closest('[data-col-order]');
  if (!row) return;
  draggedColKey = row.dataset.colOrder;
  event.dataTransfer.effectAllowed = 'move';
  try { event.dataTransfer.setData('text/plain', draggedColKey); } catch (error) { /* drag still works without payload */ }
});
popoverEl.addEventListener('dragover', event => {
  const row = event.target.closest('[data-col-order]');
  if (!row || !draggedColKey) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  popoverEl.querySelectorAll('.drop-target').forEach(el => el.classList.remove('drop-target'));
  row.classList.add('drop-target');
});
popoverEl.addEventListener('drop', event => {
  const row = event.target.closest('[data-col-order]');
  if (!row || !draggedColKey) return;
  event.preventDefault();
  columnOrder = moveColumn(currentColumnOrder(), draggedColKey, row.dataset.colOrder);
  lsSet(LS_KEYS.columnOrder, columnOrder);
  draggedColKey = null;
  openConfigureColumns();
  renderRows();
});
popoverEl.addEventListener('dragend', () => {
  draggedColKey = null;
  popoverEl.querySelectorAll('.drop-target').forEach(el => el.classList.remove('drop-target'));
});
popoverEl.addEventListener('change', event => {
  const toggle = event.target.closest('[data-col-toggle]');
  if (!toggle) return;
  if (toggle.checked) visibleCols.add(toggle.dataset.colToggle); else visibleCols.delete(toggle.dataset.colToggle);
  if (!visibleCols.size) { visibleCols.add(toggle.dataset.colToggle); toggle.checked = true; showToast('At least one column must stay visible.'); return; }
  saveColumns();
  renderRows();
});

// --- Scoring weights + methodology (Phase 6) ---
function openScoreWeights() {
  openPopover(`<h3>Scoring weights</h3><p class="popover-note">Weights add up to 100 by default. Change any of them and the scores update. Saved on this device.</p>${Object.entries(SCORE_FACTOR_LABELS).map(([factor, label]) => `<label class="score-weight-row">${label}<input type="number" min="0" max="100" step="1" value="${scoreWeights[factor]}" data-weight="${factor}" /></label>`).join('')}<button class="button button-dark full" data-reset-weights>Reset to defaults</button>`);
}
function openScoreMethod() {
  openPopover(`<h3>How scoring works</h3><p class="popover-note">Five factors, each 0–100, for every company in the ${universeCountLabel()}-company listed universe. Inputs rank within the company's sector when a sector tag exists (tags cover the 517 S&P 500 + Nasdaq-100 members) and at least 5 sector peers have the input; otherwise they rank against the whole universe, and each score's tooltip says which basis was used. Quality (ROE, ROCE) weight 25 · Growth (revenue growth TTM) 20 · Valuation (P/E, price/book) 25 · Momentum (price change today, snapshot) 15 · Risk (debt/equity) 15. A factor with no data is left out and the composite is rescaled over the factors that have data, so a missing value never counts as zero; a score with no usable inputs shows N/A, not 0. Confidence is the share of the total weight the score rests on, shown under each score with its input count. Scores use the daily summary snapshot (${escapeHtml(summaryVintageLabel())}; TTM SEC fundamentals, per-company periods), not live prices. A ranking aid, not a buy recommendation.</p><p class="popover-note"><a href="https://github.com/Kishoresaketi/Northstar-Us-Stock-Screener/blob/main/docs/scoring-methodology.md" target="_blank" rel="noopener">Full methodology</a></p><button class="button button-dark full" data-close-popover>Done</button>`);
}
document.querySelector('#scoreWeightsBtn').addEventListener('click', () => openScoreWeights());
document.querySelector('#scoreMethodBtn').addEventListener('click', () => openScoreMethod());
popoverEl.addEventListener('input', event => {
  const input = event.target.closest('[data-weight]');
  if (!input) return;
  const value = parseFloat(input.value);
  scoreWeights = { ...scoreWeights, [input.dataset.weight]: Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : DEFAULT_WEIGHTS[input.dataset.weight] };
  lsSet(LS_KEYS.scoreWeights, scoreWeights);
  computeScores(stocks, scoreWeights);
  renderRows();
});
popoverEl.addEventListener('click', event => {
  if (!event.target.closest('[data-reset-weights]')) return;
  scoreWeights = { ...DEFAULT_WEIGHTS };
  lsSet(LS_KEYS.scoreWeights, scoreWeights);
  computeScores(stocks, scoreWeights);
  renderRows();
  openScoreWeights();
});

// --- P/E inputs + Apply filters + filter search ---
let peTimer = null;
['#peMin', '#peMax'].forEach(selector => {
  document.querySelector(selector).addEventListener('input', () => { clearTimeout(peTimer); peTimer = setTimeout(refilter, 300); });
  // No immediate refilter on change: it fires on blur, and a click on
  // a filter pill lands between mousedown and click — an immediate
  // refilter re-renders the pills in that gap and swallows the click
  // (batch 2j, same race as the advanced value inputs). The input
  // debounce above still refilters 300 ms after the last keystroke.
  document.querySelector(selector).addEventListener('change', () => { resetPresetSelect(); });
});
['#marketCap', '#russellIndex', '#roe', '#growth', '#techMove', '#divYield', '#instOwn', '#insiderOwn', '#roce', '#debt', '#score', '#peg', '#ps', '#pfcf', '#fcfYield', '#roa', '#grossMargin', '#opMargin', '#netMargin', '#quickRatio', '#currentRatio', '#interestCoverage', '#revCagr3y', '#revCagr5y', '#epsCagr3y', '#epsCagr5y', '#fcfGrowth'].forEach(selector => {
  document.querySelector(selector).addEventListener('change', () => {
    if ((selector === '#instOwn' || selector === '#insiderOwn') && document.querySelector(selector).value !== 'any') loadOwnership();
    resetPresetSelect();
    refilter();
  });
});

// --- CSV export + predefined screens (Phase 2 batch 2b) ---
document.querySelector('#exportCsvBtn').addEventListener('click', exportResultsCsv);
document.querySelector('#exportXlsxBtn').addEventListener('click', exportResultsXlsx);
const presetSelect = document.querySelector('#presetScreen');
function resetPresetSelect() { if (presetSelect) presetSelect.value = 'custom'; syncPresetUI('custom'); }
if (presetSelect) {
  presetSelect.addEventListener('change', () => {
    const preset = PRESET_SCREENS.find(p => p.id === presetSelect.value);
    if (!preset) return;
    if (applyPreset(preset)) showToast(`Applied screen "${preset.name}".`);
  });
}

// --- Advanced filter builder UI (Phase 2 batch 2c) ---
// Renders the filter tree into #advancedFilters; paths are dotted child
// indexes from the root ('' = root, '0' = first child, '1.2' = third child
// of the second child). Groups nest at most two deep below the root.
function advancedNodeAtPath(path) {
  if (!path) return advancedRoot;
  let node = advancedRoot;
  for (const part of path.split('.')) {
    node = node && node.children ? node.children[Number(part)] : null;
    if (!node) return null;
  }
  return node;
}
function renderAdvancedGroup(group, path, depth) {
  const opOptions = ['and', 'or'].map(op => `<option value="${op}" ${group.op === op ? 'selected' : ''}>${op === 'and' ? 'ALL of these (AND)' : 'ANY of these (OR)'}</option>`).join('');
  const children = group.children.map((child, i) => {
    const childPath = path ? `${path}.${i}` : `${i}`;
    return child.type === 'group' ? renderAdvancedGroup(child, childPath, depth + 1) : renderAdvancedRule(child, childPath);
  }).join('');
  const removeBtn = path ? `<button class="button button-quiet" type="button" data-adv-remove-group="${path}">Remove group</button>` : '';
  const addGroupBtn = depth < 2 ? `<button class="button button-quiet" type="button" data-adv-add-group="${path}">+ Group</button>` : '';
  return `<div class="adv-group"><div class="adv-group-head"><label>Match <select data-adv-group-op="${path}" aria-label="Match all or any">${opOptions}</select></label>${removeBtn}</div>${children}<div class="adv-actions"><button class="button button-quiet" type="button" data-adv-add-rule="${path}">+ Rule</button>${addGroupBtn}</div></div>`;
}
// Percentage fields in the Advanced builder (batch 2j): the stored
// value is a fraction (0.5 = 50%) but the user types a percentage
// (50). These helpers are the only place the conversion happens, so
// the stored tree, saved screens and evaluation all stay in fractions
// while the input and the display show percent. A field that is not
// listed here takes the number as typed.
const PERCENT_FIELD_KEYS = ['changeNum', 'roeNum', 'roaNum', 'roceNum', 'growthNum', 'fcfYieldNum', 'divYieldNum', 'grossMarginNum', 'opMarginNum', 'netMarginNum', 'revCagr3yNum', 'revCagr5yNum', 'epsCagr3yNum', 'epsCagr5yNum', 'fcfGrowthNum', 'fcfMarginNum', 'roicNum', 'sharesCagr3yNum', 'sbcPctNum', 'instPct', 'insiderPct'];
function isPercentField(field) { return PERCENT_FIELD_KEYS.includes(field); }
function ruleValueForDisplay(field, value) {
  if (value == null) return '';
  if (!isPercentField(field)) return String(value);
  return String(Math.round(value * 100 * 10000) / 10000);
}
function ruleValueFromInput(field, raw) {
  const parsed = parseFloat(raw);
  if (!Number.isFinite(parsed)) return null;
  return isPercentField(field) ? parsed / 100 : parsed;
}
function convertRuleValueForField(value, fromField, toField) {
  if (value == null) return null;
  if (isPercentField(fromField) && !isPercentField(toField)) return value * 100;
  if (!isPercentField(fromField) && isPercentField(toField)) return value / 100;
  return value;
}
function renderAdvancedRule(rule, path) {
  const options = advancedFieldOptions(formulaColumns());
  const known = options.some(([key]) => key === rule.field);
  const fieldOptions = options.map(([key, label]) => `<option value="${key}" ${rule.field === key ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')
    + (known ? '' : `<option value="${escapeHtml(rule.field)}" selected disabled>${rule.field.startsWith('formula:') ? 'Deleted formula' : escapeHtml(rule.field)}</option>`);
  const ops = [['>', 'is more than'], ['>=', 'is at least'], ['<', 'is less than'], ['<=', 'is at most'], ['=', 'equals'], ['between', 'is between']];
  const opOptions = ops.map(([op, label]) => `<option value="${op}" ${rule.op === op ? 'selected' : ''}>${label}</option>`).join('');
  const pct = isPercentField(rule.field);
  const value2 = rule.op === 'between' ? `<span>and</span><input data-adv-value2="${path}" inputmode="decimal" placeholder="${pct ? 'Max %' : 'Max'}" value="${escapeHtml(ruleValueForDisplay(rule.field, rule.value2))}" aria-label="${pct ? 'Maximum value, in percent' : 'Maximum value'}" /><span class="adv-pct-suffix" data-adv-pct="value2"${pct ? '' : ' hidden'}>%</span>` : '';
  return `<div class="adv-rule" data-adv-rule="${path}"><span class="adv-drag-handle" draggable="true" data-adv-drag="${path}" title="Drag to reorder"><i data-lucide="grip-vertical"></i></span><select data-adv-field="${path}" aria-label="Field">${fieldOptions}</select><select data-adv-op-rule="${path}" aria-label="Operator">${opOptions}</select><input data-adv-value="${path}" inputmode="decimal" placeholder="${pct ? 'e.g. 50%' : 'Value'}" value="${escapeHtml(ruleValueForDisplay(rule.field, rule.value))}" aria-label="${pct ? 'Value, in percent' : 'Value'}" /><span class="adv-pct-suffix" data-adv-pct="value"${pct ? '' : ' hidden'}>%</span>${value2}<button class="icon-button" type="button" data-adv-remove-rule="${path}" aria-label="Remove rule">×</button></div>`;
}
// Batch 2l: keep the % indicator in sync when a rule's field changes.
// renderAdvancedRule sets the placeholder, aria-label and % suffix for
// the field the rule starts on, but a field switch only patched the
// input values, so the % vanished (live check, Dec 6). A placeholder
// alone is not enough — it disappears once the user types — so the
// suffix span stays visible next to the input for percent fields.
function syncAdvancedRulePctUI(row, rule) {
  const pct = isPercentField(rule.field);
  const vInput = row.querySelector('[data-adv-value]');
  if (vInput) {
    vInput.placeholder = pct ? 'e.g. 50%' : 'Value';
    vInput.setAttribute('aria-label', pct ? 'Value, in percent' : 'Value');
  }
  const v2Input = row.querySelector('[data-adv-value2]');
  if (v2Input) {
    v2Input.placeholder = pct ? 'Max %' : 'Max';
    v2Input.setAttribute('aria-label', pct ? 'Maximum value, in percent' : 'Maximum value');
  }
  row.querySelectorAll('[data-adv-pct]').forEach(el => { el.hidden = !pct; });
}
function renderAdvancedFilters() {
  const container = document.querySelector('#advancedFilters');
  if (!container) return;
  container.innerHTML = renderAdvancedGroup(advancedRoot, '', 0);
  lucide.createIcons();
}
function removeAdvancedNode(path) {
  const parts = path.split('.');
  const index = Number(parts.pop());
  const parent = advancedNodeAtPath(parts.join('.'));
  if (parent && parent.children) { parent.children.splice(index, 1); renderAdvancedFilters(); resetPresetSelect(); refilter(); }
}
let advTimer = null;
function setAdvancedValue(path, key, raw, debounce) {
  const rule = advancedNodeAtPath(path);
  if (!rule) return;
  rule[key] = ruleValueFromInput(rule.field, raw);
  resetPresetSelect();
  if (debounce) { clearTimeout(advTimer); advTimer = setTimeout(refilter, 300); }
  else refilter();
}
const advContainer = document.querySelector('#advancedFilters');
if (advContainer) {
  advContainer.addEventListener('click', event => {
    const addRule = event.target.closest('[data-adv-add-rule]');
    if (addRule) { const group = advancedNodeAtPath(addRule.dataset.advAddRule); if (group) { group.children.push({ type: 'rule', field: 'peNum', op: '>', value: null, value2: null }); renderAdvancedFilters(); resetPresetSelect(); refilter(); } return; }
    const addGroup = event.target.closest('[data-adv-add-group]');
    if (addGroup) { const group = advancedNodeAtPath(addGroup.dataset.advAddGroup); if (group) { group.children.push(emptyAdvancedGroup()); renderAdvancedFilters(); resetPresetSelect(); refilter(); } return; }
    const removeRule = event.target.closest('[data-adv-remove-rule]');
    if (removeRule) { removeAdvancedNode(removeRule.dataset.advRemoveRule); return; }
    const removeGroup = event.target.closest('[data-adv-remove-group]');
    if (removeGroup) { removeAdvancedNode(removeGroup.dataset.advRemoveGroup); }
  });
  advContainer.addEventListener('change', event => {
    const groupOp = event.target.closest('[data-adv-group-op]');
    if (groupOp) { const group = advancedNodeAtPath(groupOp.dataset.advGroupOp); if (group) { group.op = groupOp.value; resetPresetSelect(); refilter(); } return; }
    const field = event.target.closest('[data-adv-field]');
    if (field) { const rule = advancedNodeAtPath(field.dataset.advField); if (rule) { const fromField = rule.field; rule.field = field.value; rule.value = convertRuleValueForField(rule.value, fromField, rule.field); rule.value2 = convertRuleValueForField(rule.value2, fromField, rule.field); const row = field.closest('[data-adv-rule]'); if (row) { const vInput = row.querySelector('[data-adv-value]'); if (vInput) vInput.value = ruleValueForDisplay(rule.field, rule.value); const v2Input = row.querySelector('[data-adv-value2]'); if (v2Input) v2Input.value = ruleValueForDisplay(rule.field, rule.value2); syncAdvancedRulePctUI(row, rule); } resetPresetSelect(); refilter(); } return; }
    const opRule = event.target.closest('[data-adv-op-rule]');
    if (opRule) { const rule = advancedNodeAtPath(opRule.dataset.advOpRule); if (rule) { rule.op = opRule.value; renderAdvancedFilters(); resetPresetSelect(); refilter(); } return; }
    const value = event.target.closest('[data-adv-value]');
    // Debounced, not immediate: the change fires on blur, and a click
    // on a filter pill lands between mousedown and click. An immediate
    // refilter here re-renders the pills in that gap, detaching the
    // button under the mouse, so the first click on the pill did
    // nothing (batch 2j). The input handler already debounces, so the
    // refilter still lands 300 ms after the last keystroke.
    if (value) { setAdvancedValue(value.dataset.advValue, 'value', value.value, true); return; }
    const value2 = event.target.closest('[data-adv-value2]');
    if (value2) { setAdvancedValue(value2.dataset.advValue2, 'value2', value2.value, true); }
  });
  advContainer.addEventListener('input', event => {
    const value = event.target.closest('[data-adv-value]');
    if (value) { setAdvancedValue(value.dataset.advValue, 'value', value.value, true); return; }
    const value2 = event.target.closest('[data-adv-value2]');
    if (value2) { setAdvancedValue(value2.dataset.advValue2, 'value2', value2.value, true); }
  });
  // Drag-and-drop rule reordering (batch 2h): within one group only.
  // A drop on a rule in another group is ignored; the tree, the preset
  // select and the results all refresh after a move.
  let draggedRulePath = null;
  advContainer.addEventListener('dragstart', event => {
    const grip = event.target.closest('[data-adv-drag]');
    if (!grip) return;
    draggedRulePath = grip.dataset.advDrag;
    event.dataTransfer.effectAllowed = 'move';
    try { event.dataTransfer.setData('text/plain', draggedRulePath); } catch (error) { /* drag still works without payload */ }
  });
  advContainer.addEventListener('dragover', event => {
    const row = event.target.closest('[data-adv-rule]');
    if (!row || !draggedRulePath) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    advContainer.querySelectorAll('.drop-target').forEach(el => el.classList.remove('drop-target'));
    row.classList.add('drop-target');
  });
  advContainer.addEventListener('drop', event => {
    const row = event.target.closest('[data-adv-rule]');
    if (!row || !draggedRulePath) return;
    event.preventDefault();
    const fromParts = draggedRulePath.split('.');
    const toParts = row.dataset.advRule.split('.');
    if (fromParts.slice(0, -1).join('.') !== toParts.slice(0, -1).join('.')) { draggedRulePath = null; return; }
    const parent = advancedNodeAtPath(fromParts.slice(0, -1).join('.'));
    if (parent && parent.children) {
      parent.children = moveChildInGroup(parent.children, Number(fromParts[fromParts.length - 1]), Number(toParts[toParts.length - 1]));
      renderAdvancedFilters();
      resetPresetSelect();
      refilter();
    }
    draggedRulePath = null;
  });
  advContainer.addEventListener('dragend', () => {
    draggedRulePath = null;
    advContainer.querySelectorAll('.drop-target').forEach(el => el.classList.remove('drop-target'));
  });
}
renderAdvancedFilters();

// --- Custom formulas UI (Phase 2 batch 2d) ---
function renderFormulaList() {
  const list = document.querySelector('#formulaList');
  if (!list) return;
  const parsed = customFormulas.map(parseCustomFormula);
  if (!parsed.length) { list.innerHTML = '<p class="filter-note">No custom formulas yet.</p>'; return; }
  list.innerHTML = parsed.map(f => {
    const count = f.ast ? stocks.filter(s => s[`formula:${f.id}`] != null).length : 0;
    return `<div class="formula-item"><div><b>${escapeHtml(f.name)}</b><span>${escapeHtml(f.expr)}</span>${f.error ? `<span class="formula-error">${escapeHtml(f.error)}</span>` : `<span>${count} of ${stocks.length || UNIVERSE_FALLBACK_COUNT} have a value</span>`}</div><button class="icon-button" type="button" data-delete-formula="${escapeHtml(f.id)}" aria-label="Delete ${escapeHtml(f.name)}">×</button></div>`;
  }).join('');
}
function refreshFormulas() {
  const cols = formulaColumns();
  COLS = [...BASE_COLS, ...cols];
  SORT_NUM = { ...BASE_SORT_NUM };
  for (const [key] of cols) SORT_NUM[key] = key;
  const headRow = document.querySelector('thead tr');
  if (headRow) {
    headRow.querySelectorAll('th[data-formula-col]').forEach(th => th.remove());
    const lastTh = headRow.querySelector('th:last-child');
    for (const [key, label] of cols) {
      const th = document.createElement('th');
      th.dataset.col = key;
      th.dataset.sort = key;
      th.setAttribute('scope', 'col');
      th.setAttribute('aria-sort', 'none');
      th.setAttribute('data-formula-col', '');
      th.innerHTML = `${escapeHtml(label)} <span class="sort-ind"></span>`;
      headRow.insertBefore(th, lastTh);
    }
  }
  const sortSelect = document.querySelector('#sortSelect');
  if (sortSelect) {
    sortSelect.querySelectorAll('option[data-formula-sort]').forEach(o => o.remove());
    for (const [key, label] of cols) {
      for (const dir of ['desc', 'asc']) {
        const opt = document.createElement('option');
        opt.value = `${key}-${dir}`;
        opt.textContent = `${label} ${dir === 'desc' ? '↓' : '↑'}`;
        opt.setAttribute('data-formula-sort', '');
        sortSelect.appendChild(opt);
      }
    }
    sortSelect.value = `${sortKey}-${sortDir}`;
  }
  computeFormulaValues();
  renderFormulaList();
  renderRows();
  renderAdvancedFilters();
}
document.querySelector('#addFormulaBtn').addEventListener('click', () => {
  const nameInput = document.querySelector('#formulaNameInput');
  const exprInput = document.querySelector('#formulaExprInput');
  const errorEl = document.querySelector('#formulaError');
  const name = (nameInput.value || '').trim();
  const expr = (exprInput.value || '').trim();
  const fail = msg => { if (errorEl) { errorEl.hidden = false; errorEl.textContent = msg; } };
  if (!expr) { fail('Enter a formula first.'); return; }
  const parsed = parseFormula(expr, validFormulaFields());
  if (!parsed.ok) { fail(parsed.error); return; }
  const finalName = name || `Formula ${customFormulas.length + 1}`;
  if (customFormulas.some(f => f.name === finalName)) { fail(`A formula named "${finalName}" already exists.`); return; }
  customFormulas = [...customFormulas, { id: `f${Date.now().toString(36)}`, name: finalName, expr }];
  lsSet(LS_KEYS.formulas, customFormulas);
  nameInput.value = '';
  exprInput.value = '';
  if (errorEl) errorEl.hidden = true;
  refreshFormulas();
  showToast(`Formula "${finalName}" added. Turn it on in Configure columns to see it.`);
});
// Formula field picker (batch 2j): every friendly name, so a formula
// can be built without guessing internal keys. The picker inserts the
// friendly name, which normalizeFormulaExpr maps to the field key.
(function initFormulaFieldPicker() {
  const picker = document.querySelector('#formulaFieldPicker');
  if (!picker) return;
  picker.innerHTML = FORMULA_FIELD_ALIASES.map(([alias]) => `<option value="${escapeHtml(alias)}">${escapeHtml(alias)}</option>`).join('');
})();
document.querySelector('#insertFormulaField').addEventListener('click', () => {
  const picker = document.querySelector('#formulaFieldPicker');
  const exprInput = document.querySelector('#formulaExprInput');
  if (!picker || !exprInput) return;
  const alias = picker.value;
  const cur = exprInput.value;
  exprInput.value = cur + (cur && !/[\s(+\-*/]$/.test(cur) ? ' ' : '') + alias + ' ';
  exprInput.focus();
});
document.querySelector('#formulaList').addEventListener('click', event => {
  const del = event.target.closest('[data-delete-formula]');
  if (!del) return;
  const id = del.dataset.deleteFormula;
  const removed = customFormulas.find(f => f.id === id);
  customFormulas = customFormulas.filter(f => f.id !== id);
  lsSet(LS_KEYS.formulas, customFormulas);
  visibleCols.delete(`formula:${id}`);
  saveColumns();
  if (sortKey === `formula:${id}`) setSort('cap', 'desc');
  refreshFormulas();
  if (removed) showToast(`Formula "${removed.name}" deleted.`);
});
refreshFormulas();
document.querySelector('#applyFiltersBtn').addEventListener('click', () => {
  refilter();
  const count = filteredSortedStocks().length;
  showToast(`Filters applied — ${count} ${count === 1 ? 'company' : 'companies'}`);
  closeMobileFilters();
  document.querySelector('.results-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
const filterSearchInput = document.querySelector('#filterSearch');
if (filterSearchInput) {
  filterSearchInput.addEventListener('input', () => {
    const q = filterSearchInput.value.trim().toLowerCase();
    document.querySelectorAll('.filter-group').forEach(group => {
      group.style.display = !q || group.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
  });
}

// --- Ownership data (13F): lazy-loaded once, only when an ownership
// filter is used. Values are the reported institutional / insider
// percentages for the 13F quarter in the file.
let ownershipLoaded = false;
let ownershipLoading = false;
let ownershipQuarter = '';
async function loadOwnership() {
  if (ownershipLoaded || ownershipLoading) return;
  ownershipLoading = true;
  try {
    // A hung fetch left the note on "Loading ownership data…" with no
    // error and no retry (batch 2j): 15 s, then the catch below shows
    // the error state instead.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
      response = await fetch('data/top-holders.json', { cache: 'default', signal: controller.signal });
    } finally {
      clearTimeout(timeoutId);
    }
    if (!response.ok) throw new Error(`Ownership data unavailable: ${response.status}`);
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Ownership data is malformed');
    ownershipQuarter = data.label || data.quarter || '';
    let covered = 0;
    stocks.forEach(stock => {
      const entry = data.entries && data.entries[stock.ticker];
      if (!entry) return;
      stock.instPct = entry.institutions ? fin(entry.institutions.pct) : null;
      stock.insiderPct = entry.insiders ? fin(entry.insiders.total_pct) : null;
      if (stock.instPct != null) covered += 1;
    });
    ownershipLoaded = true;
    const note = document.querySelector('#ownershipNote');
    if (note) note.textContent = `Institutional ownership for ${covered} of ${stocks.length} companies · SEC Form 13F${ownershipQuarter ? `, ${ownershipQuarter}` : ''} · 13F is quarterly and delayed, never real-time. Missing values are excluded, never guessed.`;
    refilter();
  } catch (error) {
    const note = document.querySelector('#ownershipNote');
    if (note) note.textContent = 'Ownership data could not be loaded. Ownership filters are off until it loads.';
  } finally {
    ownershipLoading = false;
  }
}

// --- Saved screens: store the current filter/sort/sector/search state ---
function currentScreenState() {
  const f = activeFilters();
  return { cap: f.cap, russell: f.russell, roe: f.roe, growth: f.growth, peMin: f.peMin, peMax: f.peMax, tech: f.tech, divYield: f.divYield, instOwn: f.instOwn, insiderOwn: f.insiderOwn, roce: f.roce, debt: f.debt, score: f.score, peg: f.peg, ps: f.ps, pfcf: f.pfcf, fcfYield: f.fcfYield, roa: f.roa, grossMargin: f.grossMargin, opMargin: f.opMargin, netMargin: f.netMargin, quickRatio: f.quickRatio, currentRatio: f.currentRatio, interestCoverage: f.interestCoverage, revCagr3y: f.revCagr3y, revCagr5y: f.revCagr5y, epsCagr3y: f.epsCagr3y, epsCagr5y: f.epsCagr5y, fcfGrowth: f.fcfGrowth, advanced: JSON.parse(JSON.stringify(advancedRoot)), sort: `${sortKey}-${sortDir}`, sector: activeSector, query: companyQuery };
}
function applyScreenState(state) {
  state = state && typeof state === 'object' && !Array.isArray(state) ? state : {};
  const set = (selector, value, fallback) => { const el = document.querySelector(selector); if (el) el.value = value != null && value !== '' ? value : fallback; };
  set('#marketCap', state.cap, 'all');
  set('#russellIndex', state.russell, 'all');
  set('#roe', state.roe, 'all');
  set('#growth', state.growth, 'any');
  document.querySelector('#peMin').value = state.peMin != null ? state.peMin : '';
  document.querySelector('#peMax').value = state.peMax != null ? state.peMax : '';
  set('#techMove', state.tech, 'any');
  set('#divYield', state.divYield, 'any');
  set('#instOwn', state.instOwn, 'any');
  set('#insiderOwn', state.insiderOwn, 'any');
  set('#roce', state.roce, 'any');
  set('#debt', state.debt, 'any');
  set('#score', state.score, 'any');
  set('#peg', state.peg, 'any');
  set('#ps', state.ps, 'any');
  set('#pfcf', state.pfcf, 'any');
  set('#fcfYield', state.fcfYield, 'any');
  set('#roa', state.roa, 'any');
  set('#grossMargin', state.grossMargin, 'any');
  set('#opMargin', state.opMargin, 'any');
  set('#netMargin', state.netMargin, 'any');
  set('#quickRatio', state.quickRatio, 'any');
  set('#currentRatio', state.currentRatio, 'any');
  set('#interestCoverage', state.interestCoverage, 'any');
  set('#revCagr3y', state.revCagr3y, 'any');
  set('#revCagr5y', state.revCagr5y, 'any');
  set('#epsCagr3y', state.epsCagr3y, 'any');
  set('#epsCagr5y', state.epsCagr5y, 'any');
  set('#fcfGrowth', state.fcfGrowth, 'any');
  advancedRoot = state.advanced ? JSON.parse(JSON.stringify(state.advanced)) : emptyAdvancedGroup();
  renderAdvancedFilters();
  if (state.instOwn && state.instOwn !== 'any') loadOwnership();
  activeSector = state.sector || 'all';
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('selected', c.dataset.filter === activeSector));
  companyQuery = state.query || '';
  const companyInput = document.querySelector('#companySearch');
  if (companyInput) { companyInput.value = companyQuery; document.querySelector('#clearCompanySearch').hidden = !companyQuery; }
  const [key, dir] = (state.sort || 'cap-desc').split('-');
  setSort(key, dir);
  refilter();
}
function savedScreens() { return normalizeScreens(lsGet(LS_KEYS.screens, [])); }
document.querySelector('#saveScreenBtn').addEventListener('click', event => {
  event.currentTarget.setAttribute('data-popover-opener', '');
  const screens = savedScreens();
  openPopover(`<h3>Save screen</h3><p class="popover-note">Saves the current filters, sort, sector and search on this device.</p><div class="popover-row"><input id="screenNameInput" placeholder="Screen name" autocomplete="off" /><button class="button button-dark" id="saveScreenConfirm">Save</button></div>${screens.length ? `<div class="popover-list">${screens.map((s, i) => `<div class="popover-item"><button class="popover-apply" data-apply-screen="${i}">${escapeHtml(s.name)}</button><button class="popover-duplicate" data-duplicate-screen="${i}" aria-label="Duplicate ${escapeHtml(s.name)}" title="Duplicate"><i data-lucide="copy"></i></button><button class="popover-delete" data-delete-screen="${i}" aria-label="Delete ${escapeHtml(s.name)}">×</button></div>`).join('')}</div>` : '<p class="popover-note">No saved screens yet.</p>'}<button class="button button-quiet full" data-close-popover>Close</button>`);
  document.querySelector('#saveScreenConfirm').addEventListener('click', () => {
    const name = (document.querySelector('#screenNameInput').value || '').trim() || `Screen ${screens.length + 1}`;
    const next = [...screens, { name, state: currentScreenState(), savedAt: Date.now() }];
    lsSet(LS_KEYS.screens, next);
    showToast(`Screen "${name}" saved.`);
    closePopover();
  });
});
popoverEl.addEventListener('click', event => {
  const apply = event.target.closest('[data-apply-screen]');
  if (apply) { const screen = savedScreens()[Number(apply.dataset.applyScreen)]; if (screen) { applyScreenState(screen.state); showToast(`Applied screen "${screen.name}".`); } closePopover(); return; }
  const del = event.target.closest('[data-delete-screen]');
  if (del) { const next = savedScreens().filter((_, i) => i !== Number(del.dataset.deleteScreen)); lsSet(LS_KEYS.screens, next); showToast('Screen deleted.'); closePopover(); return; }
  const dup = event.target.closest('[data-duplicate-screen]');
  if (dup) { const list = savedScreens(); const source = list[Number(dup.dataset.duplicateScreen)]; if (source) { const copy = { name: `${source.name} copy`, state: { ...source.state }, savedAt: Date.now() }; list.splice(Number(dup.dataset.duplicateScreen) + 1, 0, copy); lsSet(LS_KEYS.screens, list); showToast(`Duplicated as "${copy.name}".`); } closePopover(); return; }
  if (event.target.closest('[data-close-popover]')) closePopover();
  const delAlert = event.target.closest('[data-delete-alert]');
  if (delAlert) { const next = loadAlerts().filter(a => a.id !== delAlert.dataset.deleteAlert); lsSet(LS_KEYS.alerts, next); updateNotificationsBadge(); showToast('Alert deleted.'); closePopover(); return; }
  const delFundAlert = event.target.closest('[data-delete-fund-alert]');
  if (delFundAlert) { saveFundAlerts(loadFundAlerts().filter(a => a.id !== delFundAlert.dataset.deleteFundAlert)); updateNotificationsBadge(); showToast('Fundamental alert deleted.'); closePopover(); return; }
  const clearNotes = event.target.closest('[data-clear-notifications]');
  if (clearNotes) { lsSet(LS_KEYS.notifications, []); updateNotificationsBadge(); showToast('Notifications cleared.'); closePopover(); }
});

// --- Price alerts: evaluated against live quotes on every refresh. ---
function loadAlerts() { return normalizePriceAlerts(lsGet(LS_KEYS.alerts, [])); }
function loadNotifications() { return normalizeNotifications(lsGet(LS_KEYS.notifications, [])); }
function updateNotificationsBadge() {
  const badge = document.querySelector('#notificationsBadge');
  const unread = loadNotifications().filter(n => !n.read).length + loadAlerts().filter(a => !a.triggered).length + loadFundAlerts().filter(a => !a.triggered).length;
  badge.hidden = unread === 0;
  badge.textContent = String(unread);
}
function evaluateAlerts(quotes) {
  const alerts = loadAlerts();
  let changed = false;
  const notes = loadNotifications();
  quotes.forEach(quote => {
    alerts.forEach(alert => {
      if (alert.triggered || alert.ticker !== quote.symbol) return;
      if (fin(quote.price) == null) return;
      const hit = alert.side === 'above' ? quote.price >= alert.price : quote.price <= alert.price;
      if (!hit) return;
      alert.triggered = true;
      changed = true;
      notes.unshift({ id: `n${Date.now()}${alert.id}`, text: `${alert.ticker} is ${alert.side === 'above' ? 'above' : 'below'} $${alert.price.toFixed(2)} (now $${quote.price.toFixed(2)})`, at: Date.now(), read: false });
      if ('Notification' in window && Notification.permission === 'granted') {
        try { new Notification('Northstar alert', { body: `${alert.ticker} is ${alert.side === 'above' ? 'above' : 'below'} $${alert.price.toFixed(2)}` }); } catch (error) { /* in-page notification still stands */ }
      }
    });
  });
  if (changed) {
    lsSet(LS_KEYS.alerts, alerts);
    lsSet(LS_KEYS.notifications, notes.slice(0, 50));
    updateNotificationsBadge();
    showToast('A price alert was triggered. See the bell for details.');
  }
}
document.querySelector('#createAlertBtn').addEventListener('click', event => {
  event.currentTarget.setAttribute('data-popover-opener', '');
  const first = currentPageStocks()[0];
  openPopover(`<h3>Create alert</h3><p class="popover-note">Checked against live quotes on every refresh while this page is open. Triggered alerts stay listed under the bell.</p><label class="popover-field">Ticker<input id="alertTicker" value="${first ? escapeHtml(first.ticker) : ''}" autocomplete="off" /></label><label class="popover-field">Condition<select id="alertSide"><option value="above">Price above</option><option value="below">Price below</option></select></label><label class="popover-field">Price (USD)<input id="alertPrice" inputmode="decimal" placeholder="e.g. 150.00" /></label><button class="button button-dark full" id="saveAlertConfirm">Create alert</button><button class="button button-quiet full" data-close-popover>Cancel</button>`);
  document.querySelector('#saveAlertConfirm').addEventListener('click', () => {
    const ticker = (document.querySelector('#alertTicker').value || '').trim().toUpperCase();
    const price = parseFloat(document.querySelector('#alertPrice').value);
    if (!/^[A-Z0-9.\-]{1,12}$/.test(ticker)) { showToast('Enter a valid US ticker, such as AAPL.'); return; }
    if (!Number.isFinite(price) || price <= 0) { showToast('Enter a price above zero.'); return; }
    if ('Notification' in window && Notification.permission === 'default') { try { Notification.requestPermission(); } catch (error) { /* in-page alerts still work */ } }
    const alerts = loadAlerts();
    alerts.push({ id: `a${Date.now()}`, ticker, side: document.querySelector('#alertSide').value, price, triggered: false, createdAt: Date.now() });
    lsSet(LS_KEYS.alerts, alerts);
    updateNotificationsBadge();
    showToast(`Alert created: ${ticker} ${document.querySelector('#alertSide').value} $${price.toFixed(2)}.`);
    closePopover();
  });
});
document.querySelector('#notificationsBtn').addEventListener('click', event => {
  event.currentTarget.setAttribute('data-popover-opener', '');
  const alerts = loadAlerts();
  const fundAlerts = loadFundAlerts();
  const notes = loadNotifications();
  openPopover(`<h3>Alerts and notifications</h3>${alerts.length ? `<div class="popover-list">${alerts.map(a => `<div class="popover-item"><span>${escapeHtml(a.ticker)} ${escapeHtml(a.side)} $${Number(a.price).toFixed(2)}${a.triggered ? ' · triggered' : ''}</span><button class="popover-delete" data-delete-alert="${escapeHtml(a.id)}" aria-label="Delete alert">×</button></div>`).join('')}</div>` : '<p class="popover-note">No price alerts yet. Create one to be notified when a ticker crosses a price.</p>'}${fundAlerts.length ? `<h3>Fundamental alerts</h3><div class="popover-list">${fundAlerts.map(a => { const metric = wlMetricByKey(a.metric); return `<div class="popover-item"><span>${escapeHtml(a.ticker)} ${escapeHtml(metric ? metric.label : a.metric)} ${a.side === 'above' ? 'at or above' : 'at or below'} ${escapeHtml(wlFormatDisplayValue(metric, a.value))}${a.triggered ? ' · triggered' : ''}</span><button class="popover-delete" data-delete-fund-alert="${escapeHtml(a.id)}" aria-label="Delete fundamental alert">×</button></div>`; }).join('')}</div><p class="popover-note">Checked in-app on load and refresh. Not real-time monitoring; no email/push.</p>` : ''}${notes.length ? `<h3>Notifications</h3><div class="popover-list">${notes.slice(0, 10).map(n => `<div class="popover-item"><span>${escapeHtml(n.text)}</span></div>`).join('')}</div><button class="button button-quiet full" data-clear-notifications>Clear notifications</button>` : ''}<button class="button button-quiet full" data-close-popover>Close</button>`);
  lsSet(LS_KEYS.notifications, notes.map(n => ({ ...n, read: true })));
  updateNotificationsBadge();
});
document.querySelector('#accountBtn').addEventListener('click', event => {
  event.currentTarget.setAttribute('data-popover-opener', '');
  openPopover(`<h3>Guest — local only</h3><p class="popover-note">There is no Northstar account. Everything you save — ${favorites.size} starred ${favorites.size === 1 ? 'company' : 'companies'}, ${watchlistState.lists.length} watchlists, ${savedScreens().length} saved screens, ${loadAlerts().length} price alerts, ${loadFundAlerts().length} fundamental alerts, ${loadPortfolio().length} portfolio holdings — lives only in this browser and is never sent to a Northstar account. Anyone who can use this browser profile can see and export it, and clearing site data deletes it. Exported JSON/CSV files are unencrypted, so store them like financial records.</p><button class="button button-quiet full" id="clearSavedData">Clear all saved data</button><button class="button button-quiet full" data-close-popover>Close</button>`);
  document.querySelector('#clearSavedData').addEventListener('click', () => {
    if (!confirm('Delete all Northstar data saved in this browser (stars, watchlists and thesis notes, screens, alerts, notifications, portfolio holdings, column choices, custom formulas, score weights, saved peer groups, volume-scanner symbols and alerts)? Your Classic/V2 look and cookie choice are kept.')) return;
    [...Object.values(LS_KEYS), 'northstar.v1.volumeAlerts', 'northstar.v1.volumeSymbols']
      .forEach(key => { try { localStorage.removeItem(key); } catch (error) { /* ignore */ } });
    favorites.clear();
    watchlistState = normalizeWatchlists(null, []);
    wlUnevaluatedIds = new Set();
    visibleCols = new Set(COLS.map(([key]) => key));
    saveColumns();
    renderRows();
    if (!document.querySelector('#watchlistsView').hidden) renderWatchlist(false);
    if (!document.querySelector('#portfolioView').hidden) renderPortfolio();
    updateNotificationsBadge();
    showToast('All saved Northstar data was cleared.');
    closePopover();
  });
});

// --- Views: Screener / Watchlists / Discover ---
// Phase 10: portfolio — holdings with cost basis, stored only in this
// browser. portfolioRows() joins holdings to the stock list and values
// each holding at the snapshot price; a holding with no price yet gets
// a null value, never a guessed one. Pure: no DOM, no storage.
function portfolioRows(holdings, stocks) {
  const byTicker = new Map((stocks || []).map(s => [s.ticker, s]));
  const rows = [];
  let totalCost = 0, totalValue = 0, valued = 0, valuedCost = 0;
  let dayGain = 0, dayCovered = 0, yieldValue = 0, yieldCoveredValue = 0, yieldCovered = 0;
  for (const h of holdings || []) {
    if (!h || !Number.isFinite(h.shares) || !Number.isFinite(h.cost)) continue;
    const stock = byTicker.get(h.ticker);
    const rawPrice = stock ? stock.priceNum : null;
    // A missing, non-finite or negative snapshot price is "no price",
    // never a value: NaN/negative prices used to poison every total.
    const price = Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : null;
    const basis = h.shares * h.cost;
    const value = price != null && Number.isFinite(h.shares * price) ? h.shares * price : null;
    const gain = value != null ? value - basis : null;
    const changeNum = stock && Number.isFinite(stock.changeNum) && stock.changeNum > -100
      ? stock.changeNum : null;
    // 1D gain backed out of today's percent move: value - value/(1+r).
    const rowDayGain = value != null && changeNum != null
      ? value - value / (1 + changeNum / 100) : null;
    const divYieldNum = stock && Number.isFinite(stock.divYieldNum) && stock.divYieldNum >= 0
      ? stock.divYieldNum : null;
    totalCost += basis;
    if (value != null) {
      totalValue += value; valued++; valuedCost += basis;
      if (rowDayGain != null) { dayGain += rowDayGain; dayCovered++; }
      if (divYieldNum != null) {
        yieldValue += value * divYieldNum; yieldCoveredValue += value; yieldCovered++;
      }
    }
    rows.push({ ticker: h.ticker, name: stock ? stock.name : h.ticker, icon: stock ? stock.icon : h.ticker.slice(0, 2), sector: stock ? stock.sector : null, shares: h.shares, cost: h.cost, date: h.date || null, price, basis, value, gain, gainPct: gain != null && basis > 0 ? gain / basis : null, changeNum, dayGain: rowDayGain, divYieldNum });
  }
  // P/L covers priced holdings only: totalValue - totalCost charged
  // the cost of unpriced holdings against a value that excludes them,
  // inventing a loss. valuedCost is the matching denominator.
  const totalGain = valued ? totalValue - valuedCost : null;
  return { rows, totals: { totalCost, totalValue, valuedCost, unvaluedCost: totalCost - valuedCost, totalGain, totalGainPct: totalGain != null && valuedCost > 0 ? totalGain / valuedCost : null, valued, dayGain: dayCovered ? dayGain : null, dayCovered, weightedDivYield: yieldCoveredValue > 0 ? yieldValue / yieldCoveredValue : null, yieldCovered } };
}
// parsePortfolioCsv() validates holdings from CSV text. Accepted:
// headerless ticker,shares,cost[,date] rows, or a header row naming
// ticker/symbol, shares/quantity, a cost column (cost, cost per
// share, avg/average cost -- never a bare "price", which in broker
// exports is the current price, not cost) and optionally date.
// Quoted fields, $ and thousands separators in numbers, a UTF-8 BOM
// and CRLF are handled. Unknown tickers and bad numbers are reported
// per line and skipped, never imported; a repeated ticker replaces
// the earlier row (like the add form) and says so. Pure.
function parseCsvRows(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const src = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = ''; rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
function parsePortfolioNumber(raw) {
  // Plain decimals only, with optional $ / thousands commas. Number()
  // alone would accept hex (0x10), '' as 0 and 'Infinity'.
  const text = String(raw == null ? '' : raw).trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text)) return NaN;
  return Number(text);
}
function parsePortfolioCsv(text, knownTickers) {
  const holdings = [];
  const errors = [];
  const known = new Set(knownTickers || []);
  const cap = typeof WL_MAX_HOLDINGS !== 'undefined' ? WL_MAX_HOLDINGS : 1000;
  const validNumbers = typeof wlValidHoldingNumbers === 'function'
    ? wlValidHoldingNumbers
    : (shares, cost) => Number.isFinite(shares) && shares > 0 && Number.isFinite(cost) && cost >= 0;
  const validDate = typeof wlValidDateString === 'function'
    ? wlValidDateString : value => /^\d{4}-\d{2}-\d{2}$/.test(value || '');
  const parsedRows = parseCsvRows(text);
  let columns = null; // header mapping {ticker, shares, cost, date}
  let considered = 0;
  const atByTicker = new Map();
  parsedRows.forEach((parts, i) => {
    const lineNo = i + 1;
    const cells = parts.map(part => part.trim());
    if (cells.every(cell => cell === '')) return;
    if (columns === 'invalid') return;
    if (!columns && considered === 0 && holdings.length === 0 && !errors.length) {
      const heads = cells.map(cell => cell.toLowerCase().replace(/[\s_-]+/g, ' '));
      const find = names => heads.findIndex(head => names.includes(head));
      const mapped = {
        ticker: find(['ticker', 'symbol']),
        shares: find(['shares', 'quantity', 'qty', 'units']),
        cost: find(['cost', 'cost per share', 'avg cost', 'average cost', 'cost basis per share', 'purchase price']),
        date: find(['date', 'purchase date', 'buy date']),
      };
      if (mapped.ticker >= 0 && mapped.shares >= 0 && mapped.cost >= 0) { columns = mapped; return; }
      if (heads.some(head => ['ticker', 'symbol', 'shares', 'quantity'].includes(head))) {
        // A header we cannot map (e.g. only a current-price column):
        // abort rather than guess which column is cost.
        errors.push('Line 1: header row needs ticker, shares and a cost column (for example ticker,shares,cost). Nothing was imported.');
        columns = 'invalid';
        return;
      }
    }
    if (considered >= cap) {
      if (considered === cap) errors.push(`File has more than ${cap} holdings; only the first ${cap} were considered.`);
      considered++;
      return;
    }
    considered++;
    const pick = key => {
      const index = columns ? columns[key] : { ticker: 0, shares: 1, cost: 2, date: 3 }[key];
      return index >= 0 && index < cells.length ? cells[index] : '';
    };
    if (!columns && (cells.length < 3 || cells.length > 4)) {
      errors.push(`Line ${lineNo}: expected ticker,shares,cost per share.`);
      return;
    }
    const upper = pick('ticker').toUpperCase();
    if (!known.has(upper)) {
      const shown = upper.replace(/[^\x20-\x7E]/g, '').slice(0, 24) || '(blank)';
      errors.push(`Line ${lineNo}: ${shown} is not in the ${(known.size || UNIVERSE_FALLBACK_COUNT).toLocaleString('en-US')}-company universe.`);
      return;
    }
    const shares = parsePortfolioNumber(pick('shares'));
    const cost = parsePortfolioNumber(pick('cost'));
    if (!validNumbers(shares, cost)) {
      errors.push(`Line ${lineNo}: shares must be a number above zero and cost per share a number of zero or more, with a finite total cost.`);
      return;
    }
    const holding = { ticker: upper, shares, cost };
    const date = pick('date');
    if (date) {
      if (validDate(date)) holding.date = date;
      else errors.push(`Line ${lineNo}: purchase date is not a real YYYY-MM-DD date and was dropped.`);
    }
    if (atByTicker.has(upper)) {
      holdings[atByTicker.get(upper)] = holding;
      errors.push(`Line ${lineNo}: ${upper} replaces an earlier row for the same ticker.`);
    } else {
      atByTicker.set(upper, holdings.length);
      holdings.push(holding);
    }
  });
  return { holdings, errors };
}
// Phase 10 risk: concentration — largest holding, top-3 share, sector
// split and effective position count (1 / Herfindahl index), as shares
// of total portfolio value. Only valued holdings count; a holding with
// no price yet is excluded, never guessed. Pure.
function portfolioRisk(rows, totals) {
  const valued = (rows || []).filter(r => r && Number.isFinite(r.value) && r.value > 0);
  const totalValue = valued.reduce((sum, r) => sum + r.value, 0);
  if (!valued.length || !(totalValue > 0)) return null;
  const sorted = [...valued].sort((a, b) => b.value - a.value);
  const bySector = new Map();
  let hhi = 0;
  for (const r of valued) {
    const sector = r.sector || 'Unknown';
    bySector.set(sector, (bySector.get(sector) || 0) + r.value);
    const share = r.value / totalValue;
    hhi += share * share;
  }
  const sectors = [...bySector.entries()]
    .map(([sector, value]) => ({ sector, value, pct: value / totalValue }))
    .sort((a, b) => b.value - a.value);
  const withPct = valued.filter(r => r.gainPct != null && Number.isFinite(r.gainPct));
  const best = withPct.length ? withPct.reduce((a, b) => (b.gainPct > a.gainPct ? b : a)) : null;
  const worst = withPct.length ? withPct.reduce((a, b) => (b.gainPct < a.gainPct ? b : a)) : null;
  return {
    largestTicker: sorted[0].ticker,
    largestPct: sorted[0].value / totalValue,
    top3Pct: sorted.slice(0, 3).reduce((sum, r) => sum + r.value, 0) / totalValue,
    sectors,
    effectivePositions: hhi > 0 ? 1 / hhi : null,
    best: best ? { ticker: best.ticker, gainPct: best.gainPct } : null,
    worst: worst && worst !== best ? { ticker: worst.ticker, gainPct: worst.gainPct } : null,
  };
}
function loadPortfolio() { return normalizePortfolio(lsGet(LS_KEYS.portfolio, [])); }
function savePortfolio(holdings) { return lsSet(LS_KEYS.portfolio, holdings); }
function fmtMoney(n) { const v = (typeof n === 'number' && Number.isFinite(n)) ? n : null; return v == null ? '—' : `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
let pfPerfYears = 5;
let pfRenderSeq = 0;
async function renderPortfolioPerformance(holdings, rows, seq) {
  const el = document.querySelector('#portfolioPerformance');
  if (!el) return;
  if (!holdings.length) {
    el.textContent = 'Add holdings to see value-weighted price performance.';
    return;
  }
  el.textContent = 'Loading price history…';
  const capped = holdings.slice(0, WL_FETCH_CAP);
  const settled = await Promise.allSettled(capped.map(h => wlFetchChartPoints(h.ticker)));
  if (seq !== pfRenderSeq) return; // a newer render owns the panel
  const series = {};
  capped.forEach((h, i) => {
    series[h.ticker] = settled[i].status === 'fulfilled' ? settled[i].value : null;
  });
  const perf = portfolioPerformance(capped, rows, series, pfPerfYears, Math.floor(Date.now() / 1000));
  if (perf.ret == null) {
    el.textContent = `No usable ${pfPerfYears}Y price history for your valued holdings, so no performance figure is shown.`;
    return;
  }
  const parts = [
    `Value-weighted price performance, ${pfPerfYears}Y: ${perf.ret >= 0 ? '+' : ''}${(perf.ret * 100).toFixed(1)}% across ${perf.included.length} ${perf.included.length === 1 ? 'holding' : 'holdings'}, weighted by current value. Price only: excludes dividends, fees and taxes. The cost-basis gain above is separate.`,
  ];
  if (perf.partialCount) parts.push(`${perf.partialCount} ${perf.partialCount === 1 ? 'holding has' : 'holdings have'} shorter history than ${pfPerfYears}Y, so ${perf.partialCount === 1 ? 'its' : 'their'} return covers less than the full window.`);
  if (perf.excluded.length) parts.push(`Excluded (no current value or no usable price history): ${perf.excluded.join(', ')}.`);
  if (holdings.length > WL_FETCH_CAP) parts.push(`Covers the first ${WL_FETCH_CAP} of ${holdings.length} holdings.`);
  el.textContent = parts.join(' ');
}
function renderPortfolio() {
  const seq = ++pfRenderSeq;
  const table = document.querySelector('#portfolioTable');
  const empty = document.querySelector('#portfolioEmpty');
  const totalsEl = document.querySelector('#portfolioTotals');
  const holdings = loadPortfolio();
  const { rows, totals } = portfolioRows(holdings, stocks);
  const allocations = portfolioAllocations(rows);
  empty.hidden = rows.length > 0;
  table.innerHTML = rows.length ? `<thead><tr><th scope="col">Company</th><th scope="col">Shares</th><th scope="col">Cost / share</th><th scope="col">Purchase date</th><th scope="col">Price</th><th scope="col">Market value</th><th scope="col">Allocation</th><th scope="col">Gain / loss</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${rows.map((r, i) => `<tr><td><button class="company-cell row-button" data-stock="${escapeHtml(r.ticker)}"><span class="company-icon">${escapeHtml(r.icon)}</span><span><span class="company-name">${escapeHtml(r.name)}</span><span class="company-ticker">${escapeHtml(r.ticker)}</span></span></button></td><td>${escapeHtml(r.shares)}</td><td>${fmtMoney(r.cost)}</td><td>${r.date ? escapeHtml(r.date) : '—'}</td><td>${fmtMoney(r.price)}</td><td>${fmtMoney(r.value)}</td><td>${allocations[i].allocation != null ? `${(allocations[i].allocation * 100).toFixed(1)}%` : '—'}</td><td class="${r.gain == null ? '' : r.gain >= 0 ? 'positive' : 'negative'}">${r.gain == null ? '—' : `${r.gain >= 0 ? '+' : ''}${fmtMoney(r.gain)}${r.gainPct != null ? ` (${(r.gainPct * 100).toFixed(1)}%)` : ''}`}</td><td><button class="row-button" data-unhold="${escapeHtml(r.ticker)}" aria-label="Remove ${escapeHtml(r.ticker)}">×</button></td></tr>`).join('')}</tbody>` : '';
  if (totalsEl) {
    if (!rows.length) totalsEl.textContent = '';
    else if (!totals.valued) totalsEl.textContent = `Total cost ${fmtMoney(totals.totalCost)} · No holding has a snapshot price yet, so market value and gain / loss are not shown.`;
    else {
      const unpriced = rows.length - totals.valued;
      totalsEl.textContent = `Market value ${fmtMoney(totals.totalValue)} · Cost of priced holdings ${fmtMoney(totals.valuedCost)} · Gain / loss ${totals.totalGain >= 0 ? '+' : ''}${fmtMoney(totals.totalGain)}${totals.totalGainPct != null ? ` (${totals.totalGainPct >= 0 ? '+' : ''}${(totals.totalGainPct * 100).toFixed(1)}% on priced holdings)` : ''}${unpriced ? ` · ${unpriced} holding${unpriced === 1 ? '' : 's'} without a price yet (cost ${fmtMoney(totals.unvaluedCost)}, excluded from value and gain / loss)` : ` · Total cost ${fmtMoney(totals.totalCost)}`}`;
    }
  }
  const asOfEl = document.querySelector('#portfolioAsOf');
  if (asOfEl) asOfEl.textContent = `${summaryVintageLabel()} · delayed snapshot prices; may be stale.`;
  const riskEl = document.querySelector('#portfolioRisk');
  if (riskEl) {
    const risk = portfolioRisk(rows, totals);
    if (!risk) riskEl.textContent = '';
    else {
      const parts = [
        `Largest holding: ${risk.largestTicker}, ${(risk.largestPct * 100).toFixed(1)}% of portfolio value`,
        `top 3: ${(risk.top3Pct * 100).toFixed(1)}%`,
        `effective positions: ${risk.effectivePositions.toFixed(1)}`,
        `sectors: ${risk.sectors.map(sec => `${sec.sector} ${(sec.pct * 100).toFixed(1)}%`).join(' · ')}`,
      ];
      if (risk.best) parts.push(`best position by %: ${risk.best.ticker} ${risk.best.gainPct >= 0 ? '+' : ''}${(risk.best.gainPct * 100).toFixed(1)}%`);
      if (risk.worst) parts.push(`worst: ${risk.worst.ticker} ${risk.worst.gainPct >= 0 ? '+' : ''}${(risk.worst.gainPct * 100).toFixed(1)}%`);
      if (totals.dayGain != null) parts.push(`1D change (snapshot): ${totals.dayGain >= 0 ? '+' : ''}${fmtMoney(totals.dayGain)} across ${totals.dayCovered} of ${totals.valued} priced holdings`);
      if (totals.weightedDivYield != null) parts.push(`dividend yield, value-weighted: ${(totals.weightedDivYield * 100).toFixed(2)}% across ${totals.yieldCovered} of ${totals.valued} priced holdings with a stored yield`);
      riskEl.textContent = parts.join('. ') + '.';
    }
  }
  renderPortfolioPerformance(holdings, rows, seq);
}
document.querySelector('#portfolioPerfSwitch').addEventListener('click', event => {
  const button = event.target.closest('[data-pf-years]');
  if (!button) return;
  pfPerfYears = Number(button.dataset.pfYears);
  document.querySelectorAll('#portfolioPerfSwitch button').forEach(b => {
    b.classList.toggle('selected', b === button);
    b.setAttribute('aria-pressed', String(b === button));
  });
  const holdings = loadPortfolio();
  renderPortfolioPerformance(holdings, portfolioRows(holdings, stocks).rows, ++pfRenderSeq);
});
document.querySelector('#portfolioForm').addEventListener('submit', event => {
  event.preventDefault();
  const message = document.querySelector('#portfolioMessage');
  const ticker = document.querySelector('#portfolioTicker').value.trim().toUpperCase();
  const shares = Number(document.querySelector('#portfolioShares').value);
  const cost = Number(document.querySelector('#portfolioCost').value);
  const date = document.querySelector('#portfolioDate').value;
  if (!stockByTicker(ticker)) { message.textContent = `${ticker || 'That ticker'} is not in the ${universeCountLabel()}-company universe.`; return; }
  if (!wlValidHoldingNumbers(shares, cost)) { message.textContent = 'Shares must be above zero and cost per share zero or more, with a finite total cost.'; return; }
  if (date && !wlValidDateString(date)) { message.textContent = 'Purchase date must be a real date (YYYY-MM-DD), or left blank.'; return; }
  const existed = loadPortfolio().some(h => h.ticker === ticker);
  const holdings = loadPortfolio().filter(h => h.ticker !== ticker);
  holdings.push(date ? { ticker, shares, cost, date } : { ticker, shares, cost });
  const saved = savePortfolio(holdings);
  message.textContent = (existed ? `${ticker} holding updated.` : `${ticker} added.`)
    + (saved ? '' : ' Warning: this browser could not save it, so it will not survive a reload.');
  document.querySelector('#portfolioForm').reset();
  renderPortfolio();
});
document.querySelector('#portfolioTable').addEventListener('click', event => {
  const unhold = event.target.closest('[data-unhold]');
  if (unhold) { savePortfolio(loadPortfolio().filter(h => h.ticker !== unhold.dataset.unhold)); renderPortfolio(); return; }
  const row = event.target.closest('[data-stock]');
  if (row) window.openProfile?.(row.dataset.stock);
});
document.querySelector('#portfolioCsv').addEventListener('change', async event => {
  const file = event.target.files[0];
  const message = document.querySelector('#portfolioMessage');
  event.target.value = ''; // reset first, so re-picking the same file refires
  if (!file) return;
  if (file.size > WL_IMPORT_MAX_BYTES) {
    message.textContent = 'That file is larger than 2 MB, so nothing was imported.';
    return;
  }
  if (!stocksLoaded) { message.textContent = 'The company list is still loading; try the import again in a moment.'; return; }
  let text;
  try { text = await file.text(); } catch (error) {
    message.textContent = 'That file could not be read, so nothing was imported.';
    return;
  }
  const { holdings, errors } = parsePortfolioCsv(text, wlKnownTickers());
  const shownErrors = errors.length
    ? ` ${errors.slice(0, 5).join(' ')}${errors.length > 5 ? ` And ${errors.length - 5} more.` : ''}` : '';
  if (!holdings.length) {
    message.textContent = errors.length ? `Nothing imported.${shownErrors}` : 'Nothing imported: the file has no holdings.';
    return;
  }
  const importedTickers = new Set(holdings.map(h => h.ticker));
  const merged = loadPortfolio().filter(h => !importedTickers.has(h.ticker));
  const combined = [...merged, ...holdings].slice(0, WL_MAX_HOLDINGS);
  const saved = savePortfolio(combined);
  message.textContent = `Imported ${holdings.length} holding${holdings.length === 1 ? '' : 's'} (merged with existing holdings; same-ticker rows replaced).`
    + (errors.length ? ` Skipped or noted ${errors.length}:${shownErrors}` : '')
    + (saved ? '' : ' Warning: this browser could not save the import, so it will not survive a reload.');
  renderPortfolio();
});
document.querySelector('#portfolioDownload').addEventListener('click', () => {
  const holdings = loadPortfolio();
  if (!holdings.length) {
    document.querySelector('#portfolioMessage').textContent = 'No holdings to download yet.';
    return;
  }
  const lines = ['ticker,shares,cost,date',
    ...holdings.map(h => [csvCell(h.ticker), csvCell(h.shares), csvCell(h.cost), csvCell(h.date || '')].join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'northstar-portfolio.csv';
  a.click();
  URL.revokeObjectURL(a.href);
});
document.querySelector('#portfolioClear').addEventListener('click', () => {
  if (loadPortfolio().length && !confirm('Delete all portfolio holdings saved in this browser?')) return;
  savePortfolio([]);
  document.querySelector('#portfolioMessage').textContent = 'All holdings deleted.';
  renderPortfolio();
});
function showView(name) {
  const mains = { home: document.querySelector('#homeView'), screener: document.querySelector('#screenerMain'), watchlists: document.querySelector('#watchlistsView'), portfolio: document.querySelector('#portfolioView'), discover: document.querySelector('#discoverView'), volume: document.querySelector('#volumeView'), profile: document.querySelector('#profileView') };
  Object.entries(mains).forEach(([key, el]) => { if (el) el.hidden = key !== name; });
  document.querySelectorAll('.nav-links a').forEach(a => { a.classList.remove('active'); a.removeAttribute('aria-current'); });
  const link = { home: '#navHome', screener: '#navScreener', watchlists: '#navWatchlists', portfolio: '#navPortfolio', discover: '#navDiscover', volume: '#navVolume' }[name];
  if (link) { const el = document.querySelector(link); el.classList.add('active'); el.setAttribute('aria-current', 'page'); }
  document.querySelectorAll('.mobile-nav button').forEach(b => {
    const current = b.dataset.view === name;
    b.classList.toggle('active', current);
    if (current) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  closeMobileFilters();
  if (['screener', 'watchlists', 'portfolio', 'discover'].includes(name)) ensureUniverse();
  if (name === 'screener') refreshStrip();
  if (name === 'watchlists') renderWatchlist(true);
  if (name === 'portfolio') renderPortfolio();
  if (name === 'discover') renderDiscover();
  // Persist the view in the URL so a reload restores it (batch 2j).
  // replaceState, not location.hash: switching views must not fill the
  // Back-button history. A profile overwrites this with
  // #profile-TICKER in openProfile (profile.js).
  const hash = name === 'home' ? '' : name === 'volume' ? '#extra-addon' : `#${name}`;
  history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
  if (window.__northstarRouteMeta) window.__northstarRouteMeta();
  window.scrollTo(0, 0);
}
// Pure: the view a URL hash restores (batch 2j). Returns { view } for a
// main view, { profile: ticker } for a profile, or null for home or an
// unknown hash.
function viewFromHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return null;
  if (['screener', 'watchlists', 'portfolio', 'discover', 'volume', 'extra-addon'].includes(raw)) return { view: raw === 'extra-addon' ? 'volume' : raw };
  const m = raw.match(/^profile-([A-Za-z0-9.\-]+)$/);
  if (m) return { profile: m[1].toUpperCase() };
  return null;
}
function restoreViewFromHash() {
  const parsed = viewFromHash(location.hash);
  if (!parsed) return;
  if (parsed.view) showView(parsed.view);
  else if (parsed.profile && window.openProfile) window.openProfile(parsed.profile);
}
window.addEventListener('hashchange', restoreViewFromHash);
document.querySelector('#navHome').addEventListener('click', event => { event.preventDefault(); showView('home'); });
document.querySelector('#navScreener').addEventListener('click', event => { event.preventDefault(); showView('screener'); });
document.querySelector('#navWatchlists').addEventListener('click', event => { event.preventDefault(); showView('watchlists'); });
document.querySelector('#navPortfolio').addEventListener('click', event => { event.preventDefault(); showView('portfolio'); });
document.querySelector('#navDiscover').addEventListener('click', event => { event.preventDefault(); showView('discover'); });
document.querySelector('#navVolume')?.addEventListener('click', event => { event.preventDefault(); showView('volume'); });
document.querySelector('.brand').addEventListener('click', event => { event.preventDefault(); showView('home'); });
document.querySelector('#homeFooterScreener').addEventListener('click', event => { event.preventDefault(); showView('screener'); });
document.querySelector('#homeFooterPortfolio').addEventListener('click', event => { event.preventDefault(); showView('portfolio'); });
// Mobile bottom nav (visible at <=800px): the same views as the top bar.
document.querySelectorAll('.mobile-nav button').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
document.querySelector('#homeCardScreens').addEventListener('click', () => showView('screener'));
document.querySelector('#homeCardFundamentals').addEventListener('click', () => { document.querySelector('#homeSearchInput')?.focus(); document.querySelector('#homeSearchInput')?.scrollIntoView({ block: 'center' }); });
function askNerd(question) {
  const toggle = document.querySelector('#chatToggle');
  if (toggle && toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
  if (question) setTimeout(() => { const input = document.querySelector('#chatInput'); const form = document.querySelector('#chatForm'); if (input && form) { input.value = question; form.requestSubmit(); } }, 60);
}
document.querySelector('#homeCardValuation').addEventListener('click', () => askNerd());
document.querySelector('#homeExampleAsk')?.addEventListener('click', () => askNerd('Why did AAOI total assets grow since FY2024?'));
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', async () => {
  const preset = PRESET_SCREENS.find(p => p.id === button.dataset.preset);
  if (!preset) return;
  showView('screener');
  await ensureUniverse();
  if (presetSelect) presetSelect.value = preset.id;
  if (applyPreset(preset)) showToast(`Applied screen "${preset.name}".`);
}));
document.querySelector('#homeFooterWatchlists').addEventListener('click', event => { event.preventDefault(); showView('watchlists'); });
document.querySelector('#homeFooterDiscover').addEventListener('click', event => { event.preventDefault(); showView('discover'); });
// --- Phase 9: watchlists -------------------------------------------
// Multiple named lists with per-list columns and thesis notes, on
// top of the old starred favorites. The 'starred' list mirrors the
// screener stars both ways (syncStarredFromFavorites /
// syncFavoritesFromStarred). Pure logic lives in watchlist.js;
// this section owns storage, fetching and rendering. Metric
// changes and performance cover at most the first 25 tickers of a
// list (one financials / chart fetch each, cached in memory), and
// the UI says so when a list is longer.
const WL_FETCH_CAP = 25;
// Phase 11: live quote refresh covers at most this many tickers per
// render (4 batch requests of 25); the table note says so when a list
// is longer, instead of fanning out unbounded requests.
const WL_QUOTE_REFRESH_CAP = 100;
const wlFinancialsCache = new Map(); // ticker -> Promise<changes|null>
const wlChartCache = new Map(); // ticker -> Promise<points|null>
let wlPerfYears = 5;
let wlRenderSeq = 0;
let wlQuoteRefreshInFlight = false;
let wlUnevaluatedIds = new Set();

function loadFundAlerts() { return normalizeFundAlerts(lsGet(LS_KEYS.fundAlerts, [])); }
function saveFundAlerts(alerts) { lsSet(LS_KEYS.fundAlerts, alerts); }
function wlActiveList() {
  return watchlistState.lists.find(list => list.id === watchlistState.activeId)
    || watchlistState.lists[0];
}
let wlKnownCache = null;
function wlKnownTickers() {
  if (!wlKnownCache || wlKnownCache.size !== stocks.length) {
    wlKnownCache = new Set(stocks.map(s => s.ticker));
  }
  return wlKnownCache;
}
function wlFormatDisplayValue(metric, value) {
  if (value == null || !Number.isFinite(value)) return '—';
  if (!metric) return String(value);
  if (metric.format === 'pct' || metric.format === 'pctPoints') return `${value.toFixed(1)}%`;
  if (metric.format === 'usd') return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (metric.format === 'money') return fmtCap(value);
  return `${value.toFixed(2)}x`;
}
function wlCell(key, stock) {
  if (!stock) return '—';
  // Dividend yield has no formatted string on the stock row (only
  // divYieldNum), so format it here; every other WL key reuses the
  // screener's formatted cell.
  if (key === 'divYield') return stock.divYieldNum != null ? `${(stock.divYieldNum * 100).toFixed(2)}%` : '—';
  return columnCell(key, stock);
}
// Fundamental alerts are checked against the stored summary
// snapshot when it loads, on the minute refresh, and whenever the
// watchlists view renders. In-app only: not real-time monitoring,
// no email/push. An alert with no stored value stays untriggered
// and is listed as not evaluated, never guessed.
function evaluateFundamentalAlertsNow() {
  const alerts = loadFundAlerts();
  if (!alerts.length) { wlUnevaluatedIds = new Set(); return; }
  const byTicker = {};
  for (const alert of alerts) {
    if (!(alert.ticker in byTicker)) {
      byTicker[alert.ticker] = stockByTicker(alert.ticker);
    }
  }
  const periodLabel = summaryVintageLabel().toLowerCase();
  const result = evaluateFundamentalAlerts(alerts, byTicker, periodLabel);
  wlUnevaluatedIds = new Set(result.unevaluated);
  if (!result.newlyTriggered.length) return;
  saveFundAlerts(result.alerts);
  const notes = loadNotifications();
  for (const hit of result.newlyTriggered) {
    const metric = wlMetricByKey(hit.alert.metric);
    const text = `${hit.alert.ticker} ${metric ? metric.label : hit.alert.metric} is ${hit.alert.side === 'above' ? 'at or above' : 'at or below'} ${wlFormatDisplayValue(metric, hit.alert.value)} (now ${wlFormatDisplayValue(metric, hit.actual)}, ${hit.periodLabel})`;
    notes.unshift({ id: `n${Date.now()}${hit.alert.id}`, text, at: Date.now(), read: false });
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification('Northstar fundamental alert', { body: text }); } catch (error) { /* in-page notification still stands */ }
    }
  }
  lsSet(LS_KEYS.notifications, notes.slice(0, 50));
  updateNotificationsBadge();
  showToast('A fundamental alert was triggered. See the bell for details.');
}
function wlFetchMetricChanges(ticker) {
  if (!wlFinancialsCache.has(ticker)) {
    wlFinancialsCache.set(ticker, NorthstarAPI.financials(ticker)
      .then(data => metricChangesFromAnnual(data && data.annual))
      .catch(() => null));
  }
  return wlFinancialsCache.get(ticker);
}
function wlFetchChartPoints(ticker) {
  if (!wlChartCache.has(ticker)) {
    wlChartCache.set(ticker, NorthstarAPI.chart(ticker, '5y')
      .then(data => (data && Array.isArray(data.points) ? data.points : null))
      .catch(() => null));
  }
  return wlChartCache.get(ticker);
}
function wlMetricChangesText(changes) {
  if (!changes) return '—';
  const pp = value => `${value >= 0 ? '+' : ''}${value.toFixed(1)}pp`;
  const pct = value => `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}%`;
  const parts = [];
  if (changes.opMarginDeltaPp != null) parts.push(`Op margin ${pp(changes.opMarginDeltaPp)} vs FY${changes.priorFy}`);
  if (changes.netMarginDeltaPp != null) parts.push(`Net margin ${pp(changes.netMarginDeltaPp)} vs FY${changes.priorFy}`);
  if (changes.revenueGrowth != null) parts.push(`Revenue ${pct(changes.revenueGrowth)} FY${changes.fy}`);
  if (changes.epsChangePct != null) parts.push(`EPS ${pct(changes.epsChangePct)} FY${changes.fy}`);
  return parts.length ? parts.join(' · ') : '—';
}
async function wlFillMetricChanges(tickers, seq) {
  const results = await Promise.allSettled(tickers.map(ticker => wlFetchMetricChanges(ticker)));
  if (seq !== wlRenderSeq) return; // a newer render owns the table
  results.forEach((result, i) => {
    const el = document.querySelector(`[data-wl-changes="${tickers[i]}"]`);
    if (el) el.textContent = wlMetricChangesText(result.status === 'fulfilled' ? result.value : null);
  });
}
async function wlRenderPerformance(list, seq) {
  const el = document.querySelector('#wlPerformance');
  if (!el) return;
  const tickers = list.tickers.slice(0, WL_FETCH_CAP);
  if (!tickers.length) {
    el.textContent = 'Add companies to this list to see equal-weight price performance.';
    return;
  }
  el.textContent = 'Loading price history…';
  const settled = await Promise.allSettled(tickers.map(ticker => wlFetchChartPoints(ticker)));
  if (seq !== wlRenderSeq) return;
  const series = {};
  tickers.forEach((ticker, i) => {
    series[ticker] = settled[i].status === 'fulfilled' ? settled[i].value : null;
  });
  const perf = equalWeightPerformance(series, wlPerfYears, Math.floor(Date.now() / 1000));
  if (perf.ret == null) {
    el.textContent = `No usable ${wlPerfYears}Y price history for the companies in "${list.name}", so no performance figure is shown.`;
    return;
  }
  const parts = [
    `Equal-weight price performance, ${wlPerfYears}Y: ${perf.ret >= 0 ? '+' : ''}${(perf.ret * 100).toFixed(1)}% across ${perf.count} ${perf.count === 1 ? 'company' : 'companies'} in "${list.name}". Price only, excludes dividends.`,
  ];
  if (perf.partialCount) parts.push(`${perf.partialCount} ${perf.partialCount === 1 ? 'company has' : 'companies have'} shorter history than ${wlPerfYears}Y, so ${perf.partialCount === 1 ? 'its' : 'their'} return covers less than the full window.`);
  if (perf.missing.length) parts.push(`No usable price history for ${perf.missing.join(', ')}, excluded rather than counted as zero.`);
  if (list.tickers.length > WL_FETCH_CAP) parts.push(`Covers the first ${WL_FETCH_CAP} of ${list.tickers.length} companies in this list.`);
  el.textContent = parts.join(' ');
}
function wlRenderAlertsPanel() {
  const priceEl = document.querySelector('#wlPriceAlerts');
  if (priceEl) {
    const alerts = loadAlerts();
    priceEl.innerHTML = alerts.length
      ? `<div class="wl-alert-list">${alerts.map(a => `<div class="wl-alert-item"><span>${escapeHtml(a.ticker)} price ${escapeHtml(a.side)} $${Number(a.price).toFixed(2)}${a.triggered ? ' · triggered' : ''}</span><button class="row-button" type="button" data-wl-delete-price-alert="${escapeHtml(a.id)}" aria-label="Delete price alert for ${escapeHtml(a.ticker)}">×</button></div>`).join('')}</div>`
      : '<p class="wl-note">No price alerts yet. Create one from the screener toolbar.</p>';
  }
  const fundEl = document.querySelector('#wlFundAlerts');
  if (fundEl) {
    const alerts = loadFundAlerts();
    fundEl.innerHTML = alerts.length
      ? `<div class="wl-alert-list">${alerts.map(a => {
          const metric = wlMetricByKey(a.metric);
          const state = a.triggered ? 'triggered' : (wlUnevaluatedIds.has(a.id) ? 'not evaluated yet: no stored value' : 'waiting');
          return `<div class="wl-alert-item"><span>${escapeHtml(a.ticker)} ${escapeHtml(metric ? metric.label : a.metric)} ${a.side === 'above' ? 'at or above' : 'at or below'} ${escapeHtml(wlFormatDisplayValue(metric, a.value))} · ${state}</span><button class="row-button" type="button" data-wl-delete-fund-alert="${escapeHtml(a.id)}" aria-label="Delete fundamental alert for ${escapeHtml(a.ticker)}">×</button></div>`;
        }).join('')}</div>`
      : '<p class="wl-note">No fundamental alerts yet. They check the stored summary metrics, for example ROE at or above 15%.</p>';
  }
}
function wlPopulateMetricSelect() {
  const select = document.querySelector('#fundAlertMetric');
  if (!select || select.options.length) return;
  select.innerHTML = WL_METRICS.map(m => `<option value="${m.key}">${escapeHtml(m.label)}</option>`).join('');
  select.value = 'roe';
  wlUpdateAlertUnit();
}
function wlUpdateAlertUnit() {
  const select = document.querySelector('#fundAlertMetric');
  const unit = document.querySelector('#fundAlertUnit');
  if (!select || !unit) return;
  const metric = wlMetricByKey(select.value);
  unit.textContent = metric ? `in ${wlMetricUnit(metric)}` : '';
}
function renderWatchlist(refreshQuotesToo) {
  const seq = ++wlRenderSeq;
  evaluateFundamentalAlertsNow();
  const list = wlActiveList();
  const tabs = document.querySelector('#wlTabs');
  if (tabs) {
    tabs.innerHTML = watchlistState.lists.map(l => `<button type="button" aria-pressed="${l.id === list.id}" class="wl-tab${l.id === list.id ? ' active' : ''}" data-wl-tab="${escapeHtml(l.id)}">${escapeHtml(l.name)} <span class="wl-tab-count">${l.tickers.length}</span></button>`).join('');
  }
  const renameInput = document.querySelector('#wlRenameName');
  if (renameInput && document.activeElement !== renameInput) renameInput.value = list.name;
  const deleteBtn = document.querySelector('#wlDeleteList');
  if (deleteBtn) {
    deleteBtn.disabled = list.id === WL_STARRED_ID;
    deleteBtn.title = list.id === WL_STARRED_ID
      ? 'The Starred list mirrors the screener stars and cannot be deleted.'
      : `Delete "${list.name}"`;
  }
  const columnsEl = document.querySelector('#wlColumns');
  if (columnsEl) {
    columnsEl.innerHTML = WL_METRICS.map(m => `<label class="wl-column-check"><input type="checkbox" data-wl-column="${m.key}"${list.columns.includes(m.key) ? ' checked' : ''} /> ${escapeHtml(m.label)}</label>`).join('');
  }
  wlPopulateMetricSelect();
  const table = document.querySelector('#watchlistTable');
  const empty = document.querySelector('#watchlistEmpty');
  const rows = list.tickers.map(ticker => ({ ticker, stock: stockByTicker(ticker) }));
  if (empty) empty.hidden = rows.length > 0;
  const columns = list.columns.map(key => wlMetricByKey(key)).filter(Boolean);
  table.innerHTML = rows.length ? `<thead><tr><th scope="col">Company</th>${columns.map(m => `<th scope="col">${escapeHtml(m.label)}</th>`).join('')}<th scope="col">Thesis note</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${rows.map(({ ticker, stock }) => {
    const note = list.notes[ticker] || '';
    return `<tr><td><button class="company-cell row-button" data-stock="${escapeHtml(ticker)}"><span class="company-icon">${escapeHtml(stock ? stock.icon : ticker[0])}</span><span><span class="company-name">${escapeHtml(stock ? stock.name : ticker)}</span><span class="company-ticker">${escapeHtml(ticker)}</span></span></button><div class="wl-changes" data-wl-changes="${escapeHtml(ticker)}">Metric changes loading…</div></td>${columns.map(m => `<td>${wlCell(m.key, stock)}</td>`).join('')}<td class="wl-note-cell">${note ? `<span class="wl-note-text">${escapeHtml(note)}</span>` : '—'} <button class="button button-quiet wl-note-edit" type="button" data-wl-note="${escapeHtml(ticker)}">${note ? 'Edit' : 'Add note'}</button></td><td><button class="row-button" type="button" data-wl-remove="${escapeHtml(ticker)}" aria-label="Remove ${escapeHtml(ticker)} from ${escapeHtml(list.name)}">×</button></td></tr>`;
  }).join('')}</tbody>` : '';
  const noteEl = document.querySelector('#wlTableNote');
  if (noteEl) {
    const parts = [`Fundamentals from the stored summary (${summaryVintageLabel().toLowerCase()}); prices are delayed. A dash means the value is not stored for that company, never an estimate. Metric changes compare the latest reported fiscal year with the prior one.`];
    if (list.tickers.length > WL_FETCH_CAP) parts.push(`Metric changes and performance cover the first ${WL_FETCH_CAP} of ${list.tickers.length} companies in this list.`);
    if (list.tickers.length > WL_QUOTE_REFRESH_CAP) parts.push(`Live quote refresh covers the first ${WL_QUOTE_REFRESH_CAP} of ${list.tickers.length} companies in this list.`);
    noteEl.textContent = parts.join(' ');
  }
  wlRenderAlertsPanel();
  if (rows.length) wlFillMetricChanges(list.tickers.slice(0, WL_FETCH_CAP), seq);
  wlRenderPerformance(list, seq);
  if (refreshQuotesToo && rows.length && !wlQuoteRefreshInFlight) {
    wlQuoteRefreshInFlight = true;
    const chunks = [];
    const refreshRows = rows.slice(0, WL_QUOTE_REFRESH_CAP);
    for (let i = 0; i < refreshRows.length; i += 25) chunks.push(refreshRows.slice(i, i + 25).map(r => r.ticker));
    Promise.allSettled(chunks.map(tickers => NorthstarAPI.quotes(tickers))).then(results => {
      wlQuoteRefreshInFlight = false;
      let changed = false;
      for (const result of results) {
        if (result.status !== 'fulfilled') continue;
        for (const quote of result.value.quotes || []) {
          const stock = stockByTicker(quote.symbol);
          if (!stock) continue;
          stock.price = fin(quote.price) == null ? '—' : `$${quote.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
          stock.change = fin(quote.changePercent) == null ? '—' : `${quote.changePercent >= 0 ? '+' : ''}${quote.changePercent.toFixed(2)}%`;
          stock.priceNum = fin(quote.price);
          stock.changeNum = fin(quote.changePercent);
          changed = true;
        }
      }
      // Re-render without another quote fetch: the old code called
      // renderWatchlist() here, which fetched quotes again forever.
      if (changed && !document.querySelector('#watchlistsView').hidden) renderWatchlist(false);
      if (changed) renderRows();
    });
  }
}
function wlApplyResult(result, successMessage) {
  const message = document.querySelector('#wlMessage');
  if (result.error) {
    if (message) message.textContent = result.error;
    return false;
  }
  watchlistState = result.state;
  saveWatchlists();
  if (message) message.textContent = successMessage || '';
  renderWatchlist(false);
  return true;
}
document.querySelector('#wlTabs').addEventListener('click', event => {
  const tab = event.target.closest('[data-wl-tab]');
  if (tab) wlApplyResult(wlSetActive(watchlistState, tab.dataset.wlTab), '');
});
document.querySelector('#wlCreateForm').addEventListener('submit', event => {
  event.preventDefault();
  const input = document.querySelector('#wlNewListName');
  if (wlApplyResult(wlCreateList(watchlistState, input.value), `List "${input.value.trim()}" created.`)) input.value = '';
});
document.querySelector('#wlRenameForm').addEventListener('submit', event => {
  event.preventDefault();
  const input = document.querySelector('#wlRenameName');
  wlApplyResult(wlRenameList(watchlistState, watchlistState.activeId, input.value), 'List renamed.');
});
document.querySelector('#wlDeleteList').addEventListener('click', () => {
  const list = wlActiveList();
  if (list.id === WL_STARRED_ID) return;
  if (!confirm(`Delete the watchlist "${list.name}" and its thesis notes? The companies themselves stay in the screener.`)) return;
  wlApplyResult(wlDeleteList(watchlistState, list.id), `List "${list.name}" deleted.`);
});
document.querySelector('#wlAddForm').addEventListener('submit', event => {
  event.preventDefault();
  const input = document.querySelector('#wlAddTicker');
  const ticker = input.value.trim().toUpperCase();
  if (!stocksLoaded) {
    document.querySelector('#wlMessage').textContent = 'The company list is still loading; try again in a moment.';
    return;
  }
  const list = wlActiveList();
  if (wlApplyResult(wlAddTicker(watchlistState, list.id, ticker, wlKnownTickers()), `${ticker} added to "${list.name}".`)) {
    input.value = '';
    if (list.id === WL_STARRED_ID) { syncFavoritesFromStarred(); renderRows(); }
  }
});
document.querySelector('#wlColumns').addEventListener('change', () => {
  const keys = [...document.querySelectorAll('[data-wl-column]:checked')].map(el => el.dataset.wlColumn);
  const result = wlSetColumns(watchlistState, watchlistState.activeId, keys);
  if (result.error) {
    document.querySelector('#wlMessage').textContent = result.error;
    renderWatchlist(false); // restore the checkbox that was just cleared
    return;
  }
  watchlistState = result.state;
  saveWatchlists();
  renderWatchlist(false);
});
document.querySelector('#watchlistTable').addEventListener('click', event => {
  const remove = event.target.closest('[data-wl-remove]');
  if (remove) {
    const list = wlActiveList();
    if (wlApplyResult(wlRemoveTicker(watchlistState, list.id, remove.dataset.wlRemove), `${remove.dataset.wlRemove} removed from "${list.name}".`)
      && list.id === WL_STARRED_ID) {
      syncFavoritesFromStarred();
      renderRows();
    }
    return;
  }
  const noteBtn = event.target.closest('[data-wl-note]');
  if (noteBtn) {
    const list = wlActiveList();
    const ticker = noteBtn.dataset.wlNote;
    const current = list.notes[ticker] || '';
    const text = prompt(`Thesis note for ${ticker} in "${list.name}" (blank clears it, up to ${WL_NOTE_MAX} characters):`, current);
    if (text == null) return;
    wlApplyResult(wlSetNote(watchlistState, list.id, ticker, text), text.trim() ? `Note saved for ${ticker}.` : `Note cleared for ${ticker}.`);
    return;
  }
  const row = event.target.closest('[data-stock]');
  if (row) window.openProfile?.(row.dataset.stock);
});
document.querySelector('#wlPerfSwitch').addEventListener('click', event => {
  const button = event.target.closest('[data-wl-years]');
  if (!button) return;
  wlPerfYears = Number(button.dataset.wlYears);
  document.querySelectorAll('#wlPerfSwitch button').forEach(b => {
    b.classList.toggle('selected', b === button);
    b.setAttribute('aria-pressed', String(b === button));
  });
  wlRenderPerformance(wlActiveList(), wlRenderSeq);
});
document.querySelector('#fundAlertMetric').addEventListener('change', wlUpdateAlertUnit);
document.querySelector('#fundAlertForm').addEventListener('submit', event => {
  event.preventDefault();
  const message = document.querySelector('#fundAlertMessage');
  const ticker = document.querySelector('#fundAlertTicker').value.trim().toUpperCase();
  const metric = wlMetricByKey(document.querySelector('#fundAlertMetric').value);
  const side = document.querySelector('#fundAlertSide').value;
  const value = Number(document.querySelector('#fundAlertValue').value);
  if (!stocksLoaded) { message.textContent = 'The company list is still loading; try again in a moment.'; return; }
  if (!stocks.some(s => s.ticker === ticker)) { message.textContent = `${ticker || 'That ticker'} is not in the ${universeCountLabel()}-company universe.`; return; }
  if (!metric) { message.textContent = 'Choose a metric.'; return; }
  if (!Number.isFinite(value)) { message.textContent = `Enter a value in ${wlMetricUnit(metric)}, for example ${metric.format === 'pct' || metric.format === 'pctPoints' ? '15' : '20'}.`; return; }
  if ((metric.format === 'usd' || metric.format === 'money') && value <= 0) { message.textContent = 'Enter a value above zero.'; return; }
  const alerts = loadFundAlerts();
  alerts.push({ id: `f${Date.now()}`, ticker, metric: metric.key, side, value, triggered: false, createdAt: Date.now() });
  saveFundAlerts(alerts);
  message.textContent = `Alert created: ${ticker} ${metric.label} ${side === 'above' ? 'at or above' : 'at or below'} ${wlFormatDisplayValue(metric, value)}. Checked in-app on load and refresh, not in real time.`;
  document.querySelector('#fundAlertForm').reset();
  document.querySelector('#fundAlertMetric').value = metric.key;
  wlUpdateAlertUnit();
  evaluateFundamentalAlertsNow();
  wlRenderAlertsPanel();
  updateNotificationsBadge();
});
document.querySelector('#watchlistsView').addEventListener('click', event => {
  const delPrice = event.target.closest('[data-wl-delete-price-alert]');
  if (delPrice) {
    lsSet(LS_KEYS.alerts, loadAlerts().filter(a => a.id !== delPrice.dataset.wlDeletePriceAlert));
    updateNotificationsBadge();
    wlRenderAlertsPanel();
    showToast('Price alert deleted.');
    return;
  }
  const delFund = event.target.closest('[data-wl-delete-fund-alert]');
  if (delFund) {
    saveFundAlerts(loadFundAlerts().filter(a => a.id !== delFund.dataset.wlDeleteFundAlert));
    updateNotificationsBadge();
    wlRenderAlertsPanel();
    showToast('Fundamental alert deleted.');
  }
});
document.querySelector('#wlExport').addEventListener('click', () => {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    watchlists: watchlistState,
    portfolio: loadPortfolio(),
    fundAlerts: loadFundAlerts(),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'northstar-watchlists.json';
  a.click();
  URL.revokeObjectURL(a.href);
  document.querySelector('#wlIoMessage').textContent = 'Exported watchlists, portfolio and fundamental alerts to JSON.';
});
document.querySelector('#wlImport').addEventListener('change', async event => {
  const file = event.target.files[0];
  const message = document.querySelector('#wlIoMessage');
  event.target.value = '';
  if (!file) return;
  if (file.size > WL_IMPORT_MAX_BYTES) {
    message.textContent = 'That file is larger than 2 MB, so nothing was imported.';
    return;
  }
  if (!stocksLoaded) { message.textContent = 'The company list is still loading; try the import again in a moment.'; return; }
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch (error) {
    message.textContent = 'That file is not valid JSON, so nothing was imported.';
    return;
  }
  const result = validateWatchlistImport(parsed, wlKnownTickers());
  const summary = `${result.state.lists.length} watchlists, ${result.portfolio.length} portfolio holdings and ${result.fundAlerts.length} fundamental alerts`;
  if (!confirm(`Replace your saved watchlists, portfolio and fundamental alerts with this import (${summary})?${result.errors.length ? ` ${result.errors.length} item${result.errors.length === 1 ? '' : 's'} will be skipped; details after import.` : ''}`)) {
    message.textContent = 'Import cancelled; nothing was changed.';
    return;
  }
  watchlistState = result.state;
  saveWatchlists();
  syncFavoritesFromStarred();
  savePortfolio(result.portfolio);
  saveFundAlerts(result.fundAlerts);
  evaluateFundamentalAlertsNow();
  renderWatchlist(false);
  renderRows();
  updateNotificationsBadge();
  const skipped = result.errors.length
    ? ` Skipped ${result.errors.length}: ${result.errors.slice(0, 5).join(' ')}${result.errors.length > 5 ? ` And ${result.errors.length - 5} more.` : ''}`
    : '';
  message.textContent = `Imported ${summary}.${skipped}`;
});
function discoverList(title, rows, format) {
  return `<article class="discover-card"><h3>${title}</h3>${rows.length ? `<ol>${rows.map(s => `<li><button class="row-button discover-row" data-stock="${escapeHtml(s.ticker)}"><span><span class="company-name">${escapeHtml(s.name)}</span><span class="company-ticker">${escapeHtml(s.ticker)}</span></span><b>${format(s)}</b></button></li>`).join('')}</ol>` : '<p class="popover-note">No data yet — still loading the company list.</p>'}</article>`;
}
function renderDiscover() {
  const grid = document.querySelector('#discoverGrid');
  if (!stocksLoaded) {
    grid.innerHTML = universeFailed
      ? '<p class="popover-note">The company list could not be loaded. Reopen Discover to retry.</p>'
      : '<p class="popover-note">Loading the company list…</p>';
    return;
  }
  const byChange = [...stocks].filter(s => s.changeNum != null).sort((a, b) => b.changeNum - a.changeNum);
  const gainers = byChange.slice(0, 8);
  const losers = byChange.slice(-8).reverse();
  const byRoe = [...stocks].filter(s => s.roeNum != null).sort((a, b) => b.roeNum - a.roeNum).slice(0, 8);
  grid.innerHTML =
    discoverList('Top gainers today', gainers, s => `${s.changeNum >= 0 ? '+' : ''}${s.changeNum.toFixed(2)}%`) +
    discoverList('Top losers today', losers, s => `${s.changeNum >= 0 ? '+' : ''}${s.changeNum.toFixed(2)}%`) +
    discoverList('Highest return on equity', byRoe, s => `${(s.roeNum * 100).toFixed(1)}%`);
  lucide.createIcons();
}
document.querySelector('#discoverGrid').addEventListener('click', event => {
  const row = event.target.closest('[data-stock]');
  if (row) window.openProfile?.(row.dataset.stock);
});

updateNotificationsBadge();

// --- Lazy profile modules (Phase 12) ---
// dcf.js, peer-compare.js, research.js and profile.js are only needed
// once a company profile opens, so they no longer load with the page:
// 248 KB raw / 68 KB gzip stays off the initial load (and off the
// parse path) for every visit that never opens a profile. The first
// openProfile call loads them in order — the same order index.html
// used — then profile.js replaces window.openProfile with the real
// one and the queued call runs. A failed load resets so the next
// click retries; scripts that already loaded are never re-inserted
// (peer-compare.js declares consts, which cannot be redeclared).
const PROFILE_SCRIPTS = ['dcf.js?v=3', 'peer-compare.js?v=3', 'research.js?v=1', 'profile.js?v=38'];
const profileScriptsLoaded = new Set();
let profileScriptsPromise = null;
function loadProfileScripts() {
  if (!profileScriptsPromise) {
    profileScriptsPromise = PROFILE_SCRIPTS.reduce((chain, src) => chain.then(() => {
      if (profileScriptsLoaded.has(src)) return undefined;
      return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.onload = () => { profileScriptsLoaded.add(src); resolve(); };
        script.onerror = () => { script.remove(); reject(new Error(`Could not load ${src}`)); };
        document.head.appendChild(script);
      });
    }), Promise.resolve()).catch(error => { profileScriptsPromise = null; throw error; });
  }
  return profileScriptsPromise;
}
window.openProfile = function (symbol, section) {
  return loadProfileScripts()
    .then(() => {
      // profile.js restores the view from the hash when it loads;
      // this call is already opening the profile, so it must not
      // restore (and open) a second time.
      window.__northstarProfileOpened = true;
      return window.openProfile(symbol, section);
    })
    .catch(() => { showToast('The company profile could not load. Check your connection and try again.'); });
};

// Accessibility: every .range-switch is a set of toggle buttons; keep
// aria-pressed in step with the visual .selected class, including
// programmatic resets in profile.js (class changes are observed).
document.querySelectorAll('.range-switch button').forEach(button => {
  button.setAttribute('aria-pressed', String(button.classList.contains('selected')));
});
if (typeof MutationObserver !== 'undefined') {
  const rangeObserver = new MutationObserver(records => {
    for (const record of records) {
      const el = record.target;
      if (el instanceof HTMLElement && el.closest('.range-switch')) {
        el.setAttribute('aria-pressed', String(el.classList.contains('selected')));
      }
    }
  });
  document.querySelectorAll('.range-switch').forEach(switchEl => {
    rangeObserver.observe(switchEl, { attributes: true, attributeFilter: ['class'], subtree: true });
  });
}
// Skip link: jump to the heading of whichever view is visible.
document.querySelector('#skipLink')?.addEventListener('click', event => {
  event.preventDefault();
  const visibleMain = [...document.querySelectorAll('main')].find(main => !main.hidden);
  const heading = visibleMain ? visibleMain.querySelector('h1') : null;
  if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus(); }
});
renderRows(); lucide.createIcons();
setSort('cap', 'desc');
// Home is the default view and needs no universe data; a deep link to a
// data view loads it via restoreViewFromHash -> showView. Only refresh
// the market strip when the screener (its home) is actually shown.
if (['screener', 'watchlists', 'portfolio', 'discover'].includes((location.hash || '').replace(/^#/, ''))) {
  ensureUniverse();
  if (location.hash === '#screener') refreshStrip();
}
// Restore the view from the URL on load (batch 2j). This used to run
// at the end of profile.js; with the profile modules lazy (Phase 12)
// it runs here, so #screener / #watchlists / #portfolio / #discover
// restore without loading them, and #profile-TICKER goes through the
// loader above.
restoreViewFromHash();
setInterval(() => {
  if (document.hidden) return;
  if (!document.querySelector('#screenerMain').hidden) { refreshQuotes(); refreshStrip(); }
}, 60000);

// WebMCP (guarded): expose two navigation tools to in-browser agents
// where navigator.modelContext exists; a no-op everywhere else.
try {
  if (navigator.modelContext && navigator.modelContext.provideContext) {
    navigator.modelContext.provideContext({ tools: [
      { name: 'open_screener', description: 'Open the Northstar stock screener (5,515 US companies, filterable by valuation, growth, quality and financial health).',
        inputSchema: { type: 'object', properties: {} },
        execute: async () => { showView('screener'); return { content: [{ type: 'text', text: 'Screener opened.' }] }; } },
      { name: 'open_company_profile', description: 'Open a company profile by US ticker, with SEC fundamentals, statements, ownership and price chart.',
        inputSchema: { type: 'object', properties: { ticker: { type: 'string', description: 'US ticker, e.g. AAPL' } }, required: ['ticker'] },
        execute: async ({ ticker }) => { const t = String(ticker || '').toUpperCase(); if (!/^[A-Z0-9.\-]{1,10}$/.test(t)) return { content: [{ type: 'text', text: 'Invalid ticker.' }] }; window.openProfile(t); return { content: [{ type: 'text', text: `Profile opened for ${t}.` }] }; } },
    ] });
  }
} catch (error) { /* WebMCP is progressive enhancement only */ }

// --- Home story: market strip + real AAOI example (fetched data only) ---
async function loadHomeExample() {
  const body = document.querySelector('#homeExampleBody');
  if (!body) return;
  try {
    let data = null;
    try { const r = await fetchWithTimeout('/api/financials?symbol=AAOI'); if (r.ok) data = await r.json(); } catch (e) { /* fall through */ }
    if (!data) { const r = await fetchWithTimeout('data/financials/AAOI.json'); if (r.ok) data = await r.json(); }
    if (!data || !window.NorthstarChat?.growthModel) throw new Error('unavailable');
    const m = window.NorthstarChat.growthModel(data, 'assets', 2024, null);
    const drivers = (m.sections?.[0]?.rows || []).slice(0, 3);
    body.innerHTML = '';
    const verdict = document.createElement('p'); verdict.className = 'home-example-verdict'; verdict.textContent = m.verdict; body.appendChild(verdict);
    if (m.card) { const card = document.createElement('p'); card.className = 'home-example-card'; card.textContent = `${m.card.label}: ${m.card.from} → ${m.card.to} (${m.card.change}, ${m.card.pct})`; body.appendChild(card); }
    if (drivers.length) { const ul = document.createElement('ul'); drivers.forEach(d => { const li = document.createElement('li'); li.textContent = `${d.name}: ${d.deltaText}`; ul.appendChild(li); }); body.appendChild(ul); }
    if (m.read) { const read = document.createElement('p'); read.textContent = m.read; body.appendChild(read); }
    const src = document.createElement('p'); src.className = 'home-trust'; src.textContent = `Source: fetched SEC fundamentals · ${(m.sources || []).join(' ')}`; body.appendChild(src);
  } catch (e) {
    body.innerHTML = '<p class="home-example-loading">AAOI example unavailable right now. Ask the nerd and it will fetch the same data live.</p>';
  }
}
if (document.querySelector('#homeView')) { refreshStrip(); loadHomeExample(); }
