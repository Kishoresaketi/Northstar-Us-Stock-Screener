// Phase 9: watchlists + portfolio upgrades — pure logic only.
// No DOM, no storage, no network: app.js owns rendering, localStorage
// and fetching, and calls into these globals. Loaded before app.js.
//
// Honesty rules that shape this module:
// - Only metrics Northstar actually stores are offered (WL_METRICS).
//   A missing value is reported as missing, never estimated.
// - Fundamental alert thresholds are stored in DISPLAY units (the
//   number the user typed: 15 means 15% for a percent metric), while
//   stock fields hold decimals (0.15). Conversion happens in exactly
//   one place, wlDisplayValue().
// - Performance is price-only, from stored chart points. A series
//   shorter than the requested window is flagged partial, never
//   silently treated as a full window.

// Column / fundamental-alert metric catalogue. `field` is the numeric
// field on a stock row; `format` says how the stored number reads:
//   usd       dollars per share (priceNum)
//   money     dollars, large (capNum)
//   x         a multiple / ratio (peNum, debtNum, ...)
//   pct       a decimal fraction: 0.15 means 15% (roeNum, ...)
//   pctPoints already in percent units: -7.81 means -7.81%
//             (changeNum is the one field stored this way)
const WL_METRICS = [
  { key: 'price', label: 'Price', field: 'priceNum', format: 'usd' },
  { key: 'change', label: '1D change', field: 'changeNum', format: 'pctPoints' },
  { key: 'cap', label: 'Market cap', field: 'capNum', format: 'money' },
  { key: 'pe', label: 'P/E', field: 'peNum', format: 'x' },
  { key: 'ps', label: 'P/S', field: 'psNum', format: 'x' },
  { key: 'pfcf', label: 'P/FCF', field: 'pfcfNum', format: 'x' },
  { key: 'peg', label: 'PEG', field: 'pegNum', format: 'x' },
  { key: 'evEbitda', label: 'EV / EBITDA', field: 'evEbitdaNum', format: 'x' },
  { key: 'fcfYield', label: 'FCF yield', field: 'fcfYieldNum', format: 'pct' },
  { key: 'divYield', label: 'Dividend yield', field: 'divYieldNum', format: 'pct' },
  { key: 'roe', label: 'ROE', field: 'roeNum', format: 'pct' },
  { key: 'roa', label: 'ROA', field: 'roaNum', format: 'pct' },
  { key: 'roce', label: 'ROCE', field: 'roceNum', format: 'pct' },
  { key: 'roic', label: 'ROIC', field: 'roicNum', format: 'pct' },
  { key: 'growth', label: 'Revenue growth', field: 'growthNum', format: 'pct' },
  { key: 'grossMargin', label: 'Gross margin', field: 'grossMarginNum', format: 'pct' },
  { key: 'opMargin', label: 'Operating margin', field: 'opMarginNum', format: 'pct' },
  { key: 'netMargin', label: 'Net margin', field: 'netMarginNum', format: 'pct' },
  { key: 'fcfMargin', label: 'FCF margin', field: 'fcfMarginNum', format: 'pct' },
  { key: 'debt', label: 'Debt / equity', field: 'debtNum', format: 'x' },
  { key: 'netDebtEbitda', label: 'Net debt / EBITDA', field: 'netDebtEbitdaNum', format: 'x' },
  { key: 'revCagr3y', label: 'Revenue CAGR 3Y', field: 'revCagr3yNum', format: 'pct' },
  { key: 'epsCagr3y', label: 'EPS CAGR 3Y', field: 'epsCagr3yNum', format: 'pct' },
];
const WL_METRIC_BY_KEY = {};
for (const metric of WL_METRICS) WL_METRIC_BY_KEY[metric.key] = metric;
const WL_STARRED_ID = 'starred';
const WL_NOTE_MAX = 2000;
const WL_NAME_MAX = 60;
const WL_TICKER_RE = /^[A-Z0-9.\-]{1,12}$/;

function wlMetricByKey(key) { return WL_METRIC_BY_KEY[key] || null; }
function wlDefaultColumns() { return ['price', 'change', 'cap', 'pe', 'roe', 'growth']; }

// Stored number -> the units a user reads and types. Only 'pct'
// changes scale (0.15 -> 15); pctPoints/usd/money/x are already in
// display units. Returns null for missing / non-finite input.
function wlDisplayValue(metric, raw) {
  if (!metric || raw == null || !Number.isFinite(Number(raw))) return null;
  const value = Number(raw);
  return metric.format === 'pct' ? value * 100 : value;
}
// Unit hint for the alert form, in display units.
function wlMetricUnit(metric) {
  if (!metric) return '';
  if (metric.format === 'pct' || metric.format === 'pctPoints') return '%';
  if (metric.format === 'usd' || metric.format === 'money') return '$';
  return 'x';
}

function wlCleanTicker(value) {
  if (typeof value !== 'string') return null;
  const ticker = value.trim().toUpperCase();
  return WL_TICKER_RE.test(ticker) ? ticker : null;
}
function wlCleanTickers(values) {
  const out = [];
  const seen = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const ticker = wlCleanTicker(value);
    if (ticker && !seen.has(ticker)) { seen.add(ticker); out.push(ticker); }
  }
  return out;
}
function wlCleanColumns(values) {
  const out = [];
  const seen = new Set();
  for (const key of Array.isArray(values) ? values : []) {
    if (WL_METRIC_BY_KEY[key] && !seen.has(key)) { seen.add(key); out.push(key); }
  }
  return out;
}
function wlCleanName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\s+/g, ' ');
  return name && name.length <= WL_NAME_MAX ? name : null;
}
function wlCleanNotes(notes, tickers) {
  const out = {};
  if (!notes || typeof notes !== 'object' || Array.isArray(notes)) return out;
  const allowed = new Set(tickers);
  for (const [rawTicker, text] of Object.entries(notes)) {
    const ticker = wlCleanTicker(rawTicker);
    if (!ticker || !allowed.has(ticker)) continue;
    if (typeof text !== 'string') continue;
    const trimmed = text.slice(0, WL_NOTE_MAX);
    if (trimmed.trim()) out[ticker] = trimmed;
  }
  return out;
}

// Validate / repair stored watchlist state. Corrupt or missing raw
// data migrates the old starred favorites into a 'starred' list, and
// a 'starred' list always exists containing at least the favorites
// (union, so a star added anywhere is never lost here). The result
// is always fresh objects; inputs are never mutated.
function normalizeWatchlists(raw, favoritesArray) {
  const favorites = wlCleanTickers(favoritesArray);
  const lists = [];
  const byId = new Map();
  const rawLists = raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray(raw.lists)
    ? raw.lists : [];
  rawLists.slice(0, WL_MAX_LISTS).forEach((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    // Phase 11: ids are interpolated into markup, so only plain
    // tokens survive; anything else is regenerated, never trusted.
    let id = typeof entry.id === 'string' && WL_ID_RE.test(entry.id.trim())
      ? entry.id.trim() : '';
    const name = wlCleanName(entry.name) || (id === WL_STARRED_ID ? 'Starred' : null);
    if (!name) return; // a list with no usable name is dropped
    if (!id) {
      id = `list-${index + 1}`;
      for (let n = 2; byId.has(id); n++) id = `list-${index + 1}-${n}`;
    }
    const tickers = wlCleanTickers(entry.tickers).slice(0, WL_MAX_TICKERS_PER_LIST);
    const columns = wlCleanColumns(entry.columns);
    const notes = wlCleanNotes(entry.notes, tickers);
    const existing = byId.get(id);
    if (existing) {
      // Duplicate id (corrupt storage): merge into the first list
      // rather than dropping its tickers.
      for (const ticker of tickers) if (!existing.tickers.includes(ticker)) existing.tickers.push(ticker);
      Object.assign(existing.notes, wlCleanNotes(notes, existing.tickers));
      return;
    }
    const list = {
      id, name, tickers,
      columns: columns.length ? columns : wlDefaultColumns(),
      notes,
    };
    byId.set(id, list);
    lists.push(list);
  });
  let starred = byId.get(WL_STARRED_ID);
  if (!starred) {
    starred = {
      id: WL_STARRED_ID, name: 'Starred', tickers: [...favorites],
      columns: wlDefaultColumns(), notes: {},
    };
    lists.unshift(starred);
  } else {
    for (const ticker of favorites) {
      if (!starred.tickers.includes(ticker)) starred.tickers.push(ticker);
    }
  }
  const wantedActive = raw && typeof raw === 'object' ? raw.activeId : null;
  const activeId = lists.some(list => list.id === wantedActive) ? wantedActive : lists[0].id;
  return { lists, activeId };
}

// Deep-clone a (presumed valid) state through the normalizer. The
// favorites union uses the starred list's own tickers, so cloning
// never adds or removes anything.
function wlCloneState(state) {
  const starred = state && Array.isArray(state.lists)
    ? state.lists.find(list => list && list.id === WL_STARRED_ID) : null;
  return normalizeWatchlists(state, starred ? starred.tickers : []);
}
function wlFindList(state, id) {
  return state.lists.find(list => list.id === id) || null;
}
function wlKnownSet(known) {
  if (!known) return null;
  if (known instanceof Set) return known;
  if (Array.isArray(known)) return new Set(known.map(t => String(t).toUpperCase()));
  return null;
}

// --- Pure CRUD: each returns { state, error } and never mutates
// the state it was given. On error the returned state is an
// unchanged copy.
function wlCreateList(state, name) {
  const next = wlCloneState(state);
  const clean = wlCleanName(name);
  if (!clean) return { state: next, error: `Enter a list name (up to ${WL_NAME_MAX} characters).` };
  if (next.lists.some(list => list.name.toLowerCase() === clean.toLowerCase())) {
    return { state: next, error: `A list named "${clean}" already exists.` };
  }
  const base = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'list';
  let id = base === WL_STARRED_ID ? 'starred-list' : base;
  for (let n = 2; next.lists.some(list => list.id === id); n++) id = `${base}-${n}`;
  next.lists.push({ id, name: clean, tickers: [], columns: wlDefaultColumns(), notes: {} });
  next.activeId = id;
  return { state: next, error: null };
}
function wlRenameList(state, id, name) {
  const next = wlCloneState(state);
  const list = wlFindList(next, id);
  if (!list) return { state: next, error: 'That list no longer exists.' };
  const clean = wlCleanName(name);
  if (!clean) return { state: next, error: `Enter a list name (up to ${WL_NAME_MAX} characters).` };
  if (next.lists.some(other => other.id !== id && other.name.toLowerCase() === clean.toLowerCase())) {
    return { state: next, error: `A list named "${clean}" already exists.` };
  }
  list.name = clean;
  return { state: next, error: null };
}
function wlDeleteList(state, id) {
  const next = wlCloneState(state);
  if (id === WL_STARRED_ID) {
    return { state: next, error: 'The Starred list cannot be deleted. It mirrors the stars in the screener.' };
  }
  const index = next.lists.findIndex(list => list.id === id);
  if (index < 0) return { state: next, error: 'That list no longer exists.' };
  next.lists.splice(index, 1);
  if (next.activeId === id) next.activeId = next.lists[0].id;
  return { state: next, error: null };
}
function wlAddTicker(state, id, ticker, knownSet) {
  const next = wlCloneState(state);
  const list = wlFindList(next, id);
  if (!list) return { state: next, error: 'That list no longer exists.' };
  const clean = wlCleanTicker(typeof ticker === 'string' ? ticker : '');
  if (!clean) return { state: next, error: 'Enter a valid US ticker, such as NVDA.' };
  const known = wlKnownSet(knownSet);
  if (known && !known.has(clean)) {
    return { state: next, error: `${clean} is not in the Northstar company universe, so it cannot be added.` };
  }
  if (list.tickers.includes(clean)) {
    return { state: next, error: `${clean} is already in "${list.name}".` };
  }
  list.tickers.push(clean);
  return { state: next, error: null };
}
function wlRemoveTicker(state, id, ticker) {
  const next = wlCloneState(state);
  const list = wlFindList(next, id);
  if (!list) return { state: next, error: 'That list no longer exists.' };
  const clean = wlCleanTicker(typeof ticker === 'string' ? ticker : '');
  if (!clean || !list.tickers.includes(clean)) {
    return { state: next, error: `${clean || 'That ticker'} is not in "${list.name}".` };
  }
  list.tickers = list.tickers.filter(t => t !== clean);
  delete list.notes[clean];
  return { state: next, error: null };
}
function wlSetColumns(state, id, keys) {
  const next = wlCloneState(state);
  const list = wlFindList(next, id);
  if (!list) return { state: next, error: 'That list no longer exists.' };
  const columns = wlCleanColumns(keys);
  if (!columns.length) return { state: next, error: 'Choose at least one column.' };
  list.columns = columns;
  return { state: next, error: null };
}
function wlSetNote(state, id, ticker, text) {
  const next = wlCloneState(state);
  const list = wlFindList(next, id);
  if (!list) return { state: next, error: 'That list no longer exists.' };
  const clean = wlCleanTicker(typeof ticker === 'string' ? ticker : '');
  if (!clean || !list.tickers.includes(clean)) {
    return { state: next, error: `${clean || 'That ticker'} is not in "${list.name}".` };
  }
  const note = typeof text === 'string' ? text.slice(0, WL_NOTE_MAX) : '';
  if (note.trim()) list.notes[clean] = note;
  else delete list.notes[clean];
  return { state: next, error: null };
}
function wlSetActive(state, id) {
  const next = wlCloneState(state);
  if (!wlFindList(next, id)) return { state: next, error: 'That list no longer exists.' };
  next.activeId = id;
  return { state: next, error: null };
}

// --- Fundamental alerts -------------------------------------------
// Alert: { id, ticker, metric, side: 'above'|'below', value,
// triggered, createdAt }. `value` is in display units. Evaluated
// against the stored summary snapshot (byTicker: Map or plain
// object of stock rows) — in-app only, when the app loads /
// refreshes; this is not real-time monitoring. An alert whose
// stock or metric value is missing is NOT triggered and is
// reported in `unevaluated`, so the UI can say so honestly.
function evaluateFundamentalAlerts(alerts, byTicker, periodLabel, nowMs) {
  const lookup = ticker => {
    if (!byTicker) return null;
    if (byTicker instanceof Map) return byTicker.get(ticker) || null;
    return byTicker[ticker] || null;
  };
  const updated = [];
  const newlyTriggered = [];
  const unevaluated = [];
  for (const alert of Array.isArray(alerts) ? alerts : []) {
    const copy = { ...alert };
    updated.push(copy);
    if (copy.triggered) continue;
    const metric = wlMetricByKey(copy.metric);
    const stock = lookup(copy.ticker);
    const actual = metric && stock ? wlDisplayValue(metric, stock[metric.field]) : null;
    if (!metric || actual == null || !Number.isFinite(Number(copy.value))
      || (copy.side !== 'above' && copy.side !== 'below')) {
      unevaluated.push(copy.id);
      continue;
    }
    const hit = copy.side === 'above' ? actual >= Number(copy.value) : actual <= Number(copy.value);
    if (!hit) continue;
    copy.triggered = true;
    copy.triggeredAt = Number.isFinite(nowMs) ? nowMs : Date.now();
    newlyTriggered.push({ alert: copy, actual, periodLabel: periodLabel || null });
  }
  return { alerts: updated, newlyTriggered, unevaluated };
}

// --- Metric changes from reported annual financials ----------------
// Latest fiscal year vs the prior one. Margin deltas are in
// percentage points (2.1 means the margin rose 2.1pp); revenue
// growth and EPS change are decimal fractions (0.12 means +12%).
// Each figure is null when it cannot be computed from the reported
// numbers (missing values, zero / negative revenue denominator,
// zero prior EPS) — never estimated. Needs at least two years.
function metricChangesFromAnnual(annual) {
  const years = (Array.isArray(annual) ? annual : [])
    .filter(entry => entry && Number.isFinite(Number(entry.fy)))
    .slice()
    .sort((a, b) => Number(a.fy) - Number(b.fy));
  if (years.length < 2) return null;
  const latest = years[years.length - 1];
  const prior = years[years.length - 2];
  const num = value => (value == null || !Number.isFinite(Number(value)) ? null : Number(value));
  const marginDeltaPp = field => {
    const rev = num(latest.revenue);
    const priorRev = num(prior.revenue);
    const value = num(latest[field]);
    const priorValue = num(prior[field]);
    if (rev == null || priorRev == null || value == null || priorValue == null) return null;
    if (rev <= 0 || priorRev <= 0) return null;
    return (value / rev - priorValue / priorRev) * 100;
  };
  const rev = num(latest.revenue);
  const priorRev = num(prior.revenue);
  const eps = num(latest.eps);
  const priorEps = num(prior.eps);
  return {
    fy: Number(latest.fy),
    priorFy: Number(prior.fy),
    opMarginDeltaPp: marginDeltaPp('operating_income'),
    netMarginDeltaPp: marginDeltaPp('net_income'),
    revenueGrowth: rev != null && priorRev != null && priorRev > 0 ? rev / priorRev - 1 : null,
    // |prior EPS| as the denominator, so an improvement from a loss
    // reads positive instead of flipping sign.
    epsChangePct: eps != null && priorEps != null && priorEps !== 0
      ? (eps - priorEps) / Math.abs(priorEps) : null,
  };
}

// --- Price performance from chart points ---------------------------
// points: [[epochSec, close], ...]. The end is the last point; the
// start is the first point at or after the cutoff (now - years).
// If the earliest point is already after the cutoff the series is
// shorter than the window: the return uses that earliest point and
// is flagged partial, so the UI states the shorter history instead
// of implying a full window. ret is a decimal fraction.
function seriesReturn(points, years, nowSec) {
  if (!Number.isFinite(years) || years <= 0 || !Number.isFinite(nowSec)) return null;
  const clean = (Array.isArray(points) ? points : [])
    .filter(point => Array.isArray(point) && Number.isFinite(Number(point[0]))
      && Number.isFinite(Number(point[1])) && Number(point[1]) > 0)
    .map(point => [Number(point[0]), Number(point[1])])
    .sort((a, b) => a[0] - b[0]);
  if (clean.length < 2) return null;
  const cutoff = nowSec - years * 365.25 * 86400;
  const end = clean[clean.length - 1];
  if (end[0] < cutoff) return null; // no data inside the window at all
  const partial = clean[0][0] > cutoff;
  const start = partial ? clean[0] : clean.find(point => point[0] >= cutoff);
  if (!start || start[0] >= end[0]) return null;
  return { ret: end[1] / start[1] - 1, partial, fromTs: start[0], toTs: end[0] };
}
function wlSeriesLookup(seriesByTicker, ticker) {
  if (!seriesByTicker) return null;
  if (seriesByTicker instanceof Map) return seriesByTicker.get(ticker) || null;
  return seriesByTicker[ticker] || null;
}
// Equal-weight average of per-ticker price returns. Tickers with no
// usable history are listed in `missing`, never counted as zero.
function equalWeightPerformance(seriesByTicker, years, nowSec) {
  const tickers = seriesByTicker instanceof Map
    ? [...seriesByTicker.keys()]
    : Object.keys(seriesByTicker || {});
  let sum = 0;
  let count = 0;
  let partialCount = 0;
  const missing = [];
  for (const ticker of tickers) {
    const result = seriesReturn(wlSeriesLookup(seriesByTicker, ticker), years, nowSec);
    if (!result) { missing.push(ticker); continue; }
    sum += result.ret;
    count++;
    if (result.partial) partialCount++;
  }
  return { ret: count ? sum / count : null, count, partialCount, missing };
}
// Current-value-weighted price performance for a portfolio. Weights
// come from portfolioRows() values; a holding with no current value
// or no usable price history is excluded and listed. This is a
// price-only figure: no dividends, fees or taxes, and the weights
// are today's, not the weights held over the window.
function portfolioPerformance(holdings, rows, seriesByTicker, years, nowSec) {
  const rowByTicker = new Map((Array.isArray(rows) ? rows : []).map(row => [row.ticker, row]));
  const included = [];
  const excluded = [];
  const seen = new Set(); // a duplicated holding must not double-weight
  let weightedSum = 0;
  let weightTotal = 0;
  let partialCount = 0;
  for (const holding of Array.isArray(holdings) ? holdings : []) {
    const ticker = holding && holding.ticker;
    if (ticker && seen.has(ticker)) continue;
    if (ticker) seen.add(ticker);
    const row = ticker ? rowByTicker.get(ticker) : null;
    const result = ticker
      ? seriesReturn(wlSeriesLookup(seriesByTicker, ticker), years, nowSec) : null;
    if (!row || !Number.isFinite(row.value) || !(row.value > 0) || !result) {
      if (ticker) excluded.push(ticker);
      continue;
    }
    weightedSum += row.value * result.ret;
    weightTotal += row.value;
    included.push(ticker);
    if (result.partial) partialCount++;
  }
  return {
    ret: weightTotal > 0 ? weightedSum / weightTotal : null,
    included, excluded, partialCount,
  };
}
// Allocation share per portfolio row (decimal fraction of total
// value), parallel to `rows`. A row with no value, or a portfolio
// with no total value, gets null — shown as a dash, never 0%.
function portfolioAllocations(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const usable = row => row && Number.isFinite(row.value) && row.value >= 0;
  const total = list.reduce((sum, row) => sum + (usable(row) ? row.value : 0), 0);
  return list.map(row => ({
    ticker: row ? row.ticker : null,
    allocation: usable(row) && total > 0 ? row.value / total : null,
  }));
}

// --- Export / import ------------------------------------------------
// Validates an exported JSON object { version, watchlists,
// portfolio, fundAlerts? }. Never throws on corrupt input: unknown
// tickers and malformed entries are dropped with an error note each,
// and the rest still imports.
function validateWatchlistImport(obj, knownSet) {
  const errors = [];
  // P0 audit: cap the error list itself. A 2 MB file of unknown
  // tickers used to build an unbounded errors array (one long string
  // per entry) before any section cap applied.
  let errorsDropped = 0;
  const pushError = message => {
    if (errors.length < 100) errors.push(message);
    else errorsDropped++;
  };
  const known = wlKnownSet(knownSet);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return {
      state: normalizeWatchlists(null, []), portfolio: [], fundAlerts: [],
      errors: ['The file is not a Northstar watchlist export.'],
    };
  }
  if (obj.version != null && obj.version !== 1) {
    pushError(`Export version ${String(obj.version).slice(0, 32)} is not version 1; importing what is recognized.`);
  }
  // Phase 11 entry-count caps (the file-size cap is enforced by the
  // caller before parsing): oversized sections are truncated with a
  // note, never imported whole.
  if (Array.isArray(obj.portfolio) && obj.portfolio.length > WL_MAX_HOLDINGS) {
    pushError(`Portfolio has ${obj.portfolio.length} entries; only the first ${WL_MAX_HOLDINGS} were considered.`);
  }
  if (Array.isArray(obj.fundAlerts) && obj.fundAlerts.length > WL_MAX_ALERTS) {
    pushError(`Fundamental alerts has ${obj.fundAlerts.length} entries; only the first ${WL_MAX_ALERTS} were considered.`);
  }
  const rawListsIn = Array.isArray(obj.watchlists) ? obj.watchlists
    : (obj.watchlists && Array.isArray(obj.watchlists.lists) ? obj.watchlists.lists : null);
  if (rawListsIn && rawListsIn.length > WL_MAX_LISTS) {
    pushError(`Watchlists has ${rawListsIn.length} lists; only the first ${WL_MAX_LISTS} were considered.`);
  }
  // Watchlists: accept the stored state shape or a bare list array.
  let rawState = obj.watchlists;
  if (Array.isArray(rawState)) rawState = { lists: rawState, activeId: null };
  if (rawState && Array.isArray(rawState.lists) && known) {
    rawState = {
      activeId: rawState.activeId,
      lists: rawState.lists.slice(0, WL_MAX_LISTS).map(list => {
        if (!list || typeof list !== 'object') return list;
        const kept = [];
        for (const value of (Array.isArray(list.tickers) ? list.tickers : []).slice(0, WL_MAX_TICKERS_PER_LIST)) {
          const ticker = wlCleanTicker(typeof value === 'string' ? value : '');
          if (ticker && known.has(ticker)) kept.push(ticker);
          else pushError(`${(ticker || String(value)).slice(0, 32)} in list "${String(list.name || list.id || '?').slice(0, 60)}" is not in the company universe and was skipped.`);
        }
        return { ...list, tickers: kept };
      }),
    };
  } else if (rawState != null && !(rawState && Array.isArray(rawState.lists))) {
    pushError('The export has no usable watchlists; starting from the Starred list only.');
    rawState = null;
  }
  const importedStarred = rawState && Array.isArray(rawState.lists)
    ? rawState.lists.find(list => list && list.id === WL_STARRED_ID) : null;
  const state = normalizeWatchlists(rawState, importedStarred ? importedStarred.tickers : []);
  // Portfolio holdings.
  const portfolio = [];
  const seenHoldings = new Set();
  (Array.isArray(obj.portfolio) ? obj.portfolio.slice(0, WL_MAX_HOLDINGS) : []).forEach((entry, index) => {
    const label = `Portfolio entry ${index + 1}`;
    if (!entry || typeof entry !== 'object') { pushError(`${label} is malformed and was skipped.`); return; }
    const ticker = wlCleanTicker(typeof entry.ticker === 'string' ? entry.ticker : '');
    if (!ticker || (known && !known.has(ticker))) {
      pushError(`${label} (${ticker || 'no ticker'}) is not in the company universe and was skipped.`);
      return;
    }
    const shares = Number(entry.shares);
    const cost = Number(entry.cost);
    if (!wlValidHoldingNumbers(shares, cost)) { pushError(`${label} (${ticker}): shares must be above zero and cost per share zero or more, with a finite total cost; skipped.`); return; }    const holding = { ticker, shares, cost };
    if (entry.date != null && entry.date !== '') {
      if (wlValidDateString(entry.date)) holding.date = entry.date;
      else pushError(`${label} (${ticker}): purchase date is not a real YYYY-MM-DD date and was dropped.`);    }
    if (seenHoldings.has(ticker)) {
      const at = portfolio.findIndex(h => h.ticker === ticker);
      portfolio[at] = holding; // last entry wins, like the add form
      pushError(`${label} (${ticker}) replaces an earlier entry for the same ticker.`);
    } else {
      seenHoldings.add(ticker);
      portfolio.push(holding);
    }
  });
  // Fundamental alerts.
  const fundAlerts = [];
  (Array.isArray(obj.fundAlerts) ? obj.fundAlerts.slice(0, WL_MAX_ALERTS) : []).forEach((entry, index) => {
    const label = `Fundamental alert ${index + 1}`;
    if (!entry || typeof entry !== 'object') { pushError(`${label} is malformed and was skipped.`); return; }
    const ticker = wlCleanTicker(typeof entry.ticker === 'string' ? entry.ticker : '');
    if (!ticker || (known && !known.has(ticker))) {
      pushError(`${label} (${ticker || 'no ticker'}) is not in the company universe and was skipped.`);
      return;
    }
    if (!wlMetricByKey(entry.metric)) { pushError(`${label} (${ticker}): unknown metric "${String(entry.metric).slice(0, 32)}"; skipped.`); return; }
    if (entry.side !== 'above' && entry.side !== 'below') { pushError(`${label} (${ticker}): condition must be above or below; skipped.`); return; }
    if (!Number.isFinite(Number(entry.value))) { pushError(`${label} (${ticker}): threshold is not a number; skipped.`); return; }
    fundAlerts.push({
      // Phase 11: imported ids are regenerated, never trusted -- an
      // id from a file must not reach innerHTML.
      id: `imported-${fundAlerts.length + 1}`,
      ticker, metric: entry.metric, side: entry.side, value: Number(entry.value),
      triggered: entry.triggered === true,
      createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : 0,
      ...(Number.isFinite(entry.triggeredAt) ? { triggeredAt: entry.triggeredAt } : {}),
    });
  });
  if (errorsDropped) errors.push(`And ${errorsDropped} more skipped items (error list truncated).`);
  return { state, portfolio, fundAlerts, errors };
}

// --- Phase 11: stored-state normalizers ------------------------------
// localStorage and imported files are untrusted input: a corrupt or
// crafted entry must never inject markup (ids/sides interpolated into
// innerHTML) or crash rendering (price.toFixed on a string). Every
// loader in app.js runs its raw value through one of these; valid
// existing data passes through unchanged in shape and order, invalid
// entries are dropped, and ids that are not plain tokens are
// regenerated. Counts are capped so a bloated store cannot wedge the
// UI or fan out unbounded fetches.
const WL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
// A purchase date must be a real calendar date, not just YYYY-MM-DD
// shaped (2024-02-31 passed the old regex). Future dates are allowed:
// the field is a user record, and clock/timezone edges are not ours
// to police.
function wlValidDateString(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
// shares x cost must stay a finite, exactly-representable money
// figure; 1e308 shares at 1e308 cost otherwise poisons every total
// with Infinity. The cap is far above any real retail holding.
const WL_MAX_BASIS = Number.MAX_SAFE_INTEGER;
function wlValidHoldingNumbers(shares, cost) {
  return Number.isFinite(shares) && shares > 0
    && Number.isFinite(cost) && cost >= 0
    && Number.isFinite(shares * cost) && shares * cost <= WL_MAX_BASIS;
}
const WL_IMPORT_MAX_BYTES = 2000000; // 2 MB import file cap (app.js)
const WL_MAX_LISTS = 100;
const WL_MAX_TICKERS_PER_LIST = 5530;
const WL_MAX_ALERTS = 500;
const WL_MAX_HOLDINGS = 1000;
const WL_MAX_NOTIFICATIONS = 50;
const WL_MAX_SCREENS = 100;

function wlCleanId(value, prefix, index, seen) {
  let id = typeof value === 'string' && WL_ID_RE.test(value) ? value : `${prefix}-${index + 1}`;
  if (seen.has(id)) {
    let n = 2;
    while (seen.has(`${id}-${n}`)) n++;
    id = `${id}-${n}`;
  }
  seen.add(id);
  return id;
}
function wlFinite(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizePriceAlerts(raw) {
  const out = [];
  const seen = new Set();
  for (const entry of (Array.isArray(raw) ? raw : []).slice(0, WL_MAX_ALERTS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const ticker = wlCleanTicker(entry.ticker);
    const price = wlFinite(entry.price);
    if (!ticker || price == null || price <= 0) continue;
    if (entry.side !== 'above' && entry.side !== 'below') continue;
    out.push({
      id: wlCleanId(entry.id, 'a', out.length, seen),
      ticker, side: entry.side, price,
      triggered: entry.triggered === true,
      createdAt: wlFinite(entry.createdAt) || 0,
    });
  }
  return out;
}

function normalizeFundAlerts(raw) {
  const out = [];
  const seen = new Set();
  for (const entry of (Array.isArray(raw) ? raw : []).slice(0, WL_MAX_ALERTS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const ticker = wlCleanTicker(entry.ticker);
    const value = wlFinite(entry.value);
    if (!ticker || !wlMetricByKey(entry.metric) || value == null) continue;
    if (entry.side !== 'above' && entry.side !== 'below') continue;
    const alert = {
      id: wlCleanId(entry.id, 'f', out.length, seen),
      ticker, metric: entry.metric, side: entry.side, value,
      triggered: entry.triggered === true,
      createdAt: wlFinite(entry.createdAt) || 0,
    };
    const triggeredAt = wlFinite(entry.triggeredAt);
    if (triggeredAt != null) alert.triggeredAt = triggeredAt;
    out.push(alert);
  }
  return out;
}

function normalizePortfolio(raw) {
  const out = [];
  const at = new Map();
  for (const entry of (Array.isArray(raw) ? raw : []).slice(0, WL_MAX_HOLDINGS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const ticker = wlCleanTicker(entry.ticker);
    const shares = wlFinite(entry.shares);
    const cost = wlFinite(entry.cost);
    if (!ticker || shares == null || cost == null || !wlValidHoldingNumbers(shares, cost)) continue;    const holding = { ticker, shares, cost };
    if (wlValidDateString(entry.date)) {
      holding.date = entry.date;
    }
    if (at.has(ticker)) out[at.get(ticker)] = holding; // last wins, like the add form
    else { at.set(ticker, out.length); out.push(holding); }
  }
  return out;
}

function normalizeNotifications(raw) {
  const out = [];
  const seen = new Set();
  for (const entry of (Array.isArray(raw) ? raw : []).slice(0, WL_MAX_NOTIFICATIONS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    if (typeof entry.text !== 'string' || !entry.text) continue;
    out.push({
      id: wlCleanId(entry.id, 'n', out.length, seen),
      text: entry.text.slice(0, 500),
      at: wlFinite(entry.at) || 0,
      read: entry.read === true,
    });
  }
  return out;
}

// Saved screens: whitelist the state keys currentScreenState() writes,
// keep only scalar values, and sanitize the advanced-filter tree
// (bounded depth/nodes, known ops) so a corrupt screen cannot crash
// applyScreenState or the filter evaluator.
const WL_SCREEN_STATE_KEYS = ['cap', 'roe', 'growth', 'peMin', 'peMax', 'tech',
  'divYield', 'instOwn', 'insiderOwn', 'roce', 'debt', 'score', 'peg', 'ps',
  'pfcf', 'fcfYield', 'roa', 'grossMargin', 'opMargin', 'netMargin',
  'quickRatio', 'currentRatio', 'interestCoverage', 'revCagr3y', 'revCagr5y',
  'epsCagr3y', 'epsCagr5y', 'fcfGrowth', 'sort', 'sector', 'query'];
function wlSanitizeAdvanced(node, depth, budget) {
  if (!node || typeof node !== 'object' || Array.isArray(node)
    || depth > 4 || budget.count <= 0) return null;
  budget.count--;
  if (node.type === 'rule') {
    if (typeof node.field !== 'string' || !/^[A-Za-z0-9_:.-]{1,64}$/.test(node.field)) return null;
    if (!['>', '>=', '<', '<=', '=', 'between'].includes(node.op)) return null;
    return {
      type: 'rule', field: node.field, op: node.op,
      value: node.value == null ? null : wlFinite(node.value),
      value2: node.value2 == null ? null : wlFinite(node.value2),
    };
  }
  if (node.type === 'group') {
    const children = [];
    for (const child of Array.isArray(node.children) ? node.children : []) {
      const clean = wlSanitizeAdvanced(child, depth + 1, budget);
      if (clean) children.push(clean);
      if (budget.count <= 0) break;
    }
    return { type: 'group', op: node.op === 'or' ? 'or' : 'and', children };
  }
  return null;
}
function normalizeScreens(raw) {
  const out = [];
  for (const entry of (Array.isArray(raw) ? raw : []).slice(0, WL_MAX_SCREENS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    if (typeof entry.name !== 'string' || !entry.name.trim()) continue;
    const rawState = entry.state && typeof entry.state === 'object'
      && !Array.isArray(entry.state) ? entry.state : {};
    const state = {};
    for (const key of WL_SCREEN_STATE_KEYS) {
      const value = rawState[key];
      if (typeof value === 'string') state[key] = value.slice(0, 200);
      else if (typeof value === 'number' && Number.isFinite(value)) state[key] = value;
      else if (value == null) state[key] = value;
    }
    state.advanced = wlSanitizeAdvanced(rawState.advanced, 0, { count: 200 })
      || { type: 'group', op: 'and', children: [] };
    out.push({
      name: entry.name.trim().slice(0, 120),
      state,
      savedAt: wlFinite(entry.savedAt) || 0,
    });
  }
  return out;
}
