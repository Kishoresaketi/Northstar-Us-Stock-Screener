// Pure peer-comparison math (Phase 7, advanced peer comparison).
// No DOM, no network: every figure comes from the stored per-ticker
// financials or chart points the caller passes in.
//
// Honesty rules: a figure that was not reported stays null, never
// zero-filled or estimated. EPS growth from a non-positive prior-year
// EPS is not meaningful, so it returns null with a note instead of a
// fake percentage. Price change is price-only, not total return.
//
// Rates are decimals throughout (0.05 = 5%); only the export helpers
// convert percentage metrics to percentage points, and they label the
// column with (%) when they do.

const PEER_MAX = 10;

const PEER_METRICS = [
  { key: 'revGrowth', label: 'Revenue growth', format: 'signedPct', better: 'high', period: 'TTM',
    definition: 'How much trailing-twelve-month revenue grew compared with the previous twelve months.' },
  { key: 'epsGrowth', label: 'EPS growth', format: 'signedPct', better: 'high', period: 'Latest FY vs prior FY',
    definition: 'The change in earnings per share from the prior fiscal year to the latest fiscal year.' },
  { key: 'grossMargin', label: 'Gross margin', format: 'pct', better: 'high', period: 'TTM',
    definition: 'Gross profit as a share of trailing-twelve-month revenue.' },
  { key: 'opMargin', label: 'Operating margin', format: 'pct', better: 'high', period: 'TTM',
    definition: 'Operating income as a share of trailing-twelve-month revenue.' },
  { key: 'netMargin', label: 'Net margin', format: 'pct', better: 'high', period: 'TTM',
    definition: 'Net income as a share of trailing-twelve-month revenue.' },
  { key: 'roic', label: 'ROIC', format: 'pct', better: 'high', period: 'TTM',
    definition: 'Return on invested capital over the trailing twelve months.' },
  { key: 'roe', label: 'ROE', format: 'pct', better: 'high', period: 'TTM',
    definition: 'Return on equity over the trailing twelve months.' },
  { key: 'fcfMargin', label: 'FCF margin', format: 'pct', better: 'high', period: 'TTM',
    definition: 'Free cash flow as a share of trailing-twelve-month revenue.' },
  { key: 'debtEquity', label: 'Debt / equity', format: 'num2', better: 'low', period: 'Latest balance sheet',
    definition: 'Total debt divided by shareholders equity on the latest balance sheet.' },
  { key: 'netDebt', label: 'Net debt', format: 'cap', better: 'low', period: 'Latest balance sheet',
    definition: 'Total debt minus cash on the latest balance sheet, so a negative figure means net cash.' },
  { key: 'pe', label: 'P/E', format: 'num1', better: 'low', period: 'Price',
    definition: 'Share price divided by trailing-twelve-month earnings per share.' },
  { key: 'evEbitda', label: 'EV / EBITDA', format: 'num1', better: 'low', period: 'Price',
    definition: 'Enterprise value divided by trailing-twelve-month EBITDA.' },
  { key: 'ps', label: 'Price / sales', format: 'num1', better: 'low', period: 'Price',
    definition: 'Market capitalisation divided by trailing-twelve-month revenue.' },
  { key: 'pfcf', label: 'Price / FCF', format: 'num1', better: 'low', period: 'Price',
    definition: 'Market capitalisation divided by trailing-twelve-month free cash flow.' },
  { key: 'perf1y', label: 'Price change 1Y', format: 'signedPct', better: 'high', period: 'Price only',
    definition: 'The share price change over the last year, excluding dividends.' },
  { key: 'perf3y', label: 'Price change 3Y', format: 'signedPct', better: 'high', period: 'Price only',
    definition: 'The share price change over the last three years, excluding dividends.' },
  { key: 'perf5y', label: 'Price change 5Y', format: 'signedPct', better: 'high', period: 'Price only',
    definition: 'The share price change over the last five years, excluding dividends.' },
];

const PEER_DEFAULT_COLUMNS = [
  'revGrowth', 'epsGrowth', 'grossMargin', 'opMargin', 'netMargin',
  'roic', 'roe', 'fcfMargin', 'debtEquity', 'pe', 'evEbitda',
  'perf1y', 'perf3y',
];

function peerMetricByKey(key) {
  for (const metric of PEER_METRICS) {
    if (metric.key === key) return metric;
  }
  return null;
}

function peerFiniteOrNull(value) {
  return (typeof value === 'number' && Number.isFinite(value)) ? value : null;
}

function peerNormalizeTicker(ticker) {
  return typeof ticker === 'string' ? ticker.trim().toUpperCase() : '';
}

// Extract the comparison values from one stored financials record.
// Returns { symbol, name, periodLabel, values, epsGrowthNote } where
// values holds every PEER_METRICS key as a number or null. The price
// change keys stay null here; the caller fills them from chart data
// with peerPerformance.
function peerMetricsFromFinancials(data) {
  const record = (data && typeof data === 'object') ? data : {};
  const metrics = (record.metrics && typeof record.metrics === 'object') ? record.metrics : {};
  const values = {};
  for (const metric of PEER_METRICS) values[metric.key] = null;

  values.revGrowth = peerFiniteOrNull(metrics.growth);
  values.grossMargin = peerFiniteOrNull(metrics.gross_margin);
  values.opMargin = peerFiniteOrNull(metrics.op_margin);
  values.netMargin = peerFiniteOrNull(metrics.net_margin);
  values.roic = peerFiniteOrNull(metrics.roic);
  values.roe = peerFiniteOrNull(metrics.roe);
  values.debtEquity = peerFiniteOrNull(metrics.debt_equity);
  values.netDebt = peerFiniteOrNull(metrics.net_debt);
  values.pe = peerFiniteOrNull(metrics.pe);
  values.evEbitda = peerFiniteOrNull(metrics.ev_ebitda);
  values.ps = peerFiniteOrNull(metrics.ps);
  values.pfcf = peerFiniteOrNull(metrics.pfcf);

  // FCF margin: the stored margin where reported, otherwise free cash
  // flow over revenue, but only when both are reported and revenue is
  // positive. Anything less stays null.
  values.fcfMargin = peerFiniteOrNull(metrics.fcf_margin);
  if (values.fcfMargin == null) {
    const fcf = peerFiniteOrNull(metrics.fcf_ttm);
    const revenue = peerFiniteOrNull(metrics.revenue_ttm);
    if (fcf != null && revenue != null && revenue > 0) {
      values.fcfMargin = fcf / revenue;
    }
  }

  // EPS growth: the latest annual row carrying an EPS against the row
  // stored before it. No skipping back over a missing year, and no
  // percentage at all when the prior-year EPS was not positive.
  let epsGrowthNote = null;
  const annual = Array.isArray(record.annual) ? record.annual : [];
  let latestIndex = -1;
  for (let i = annual.length - 1; i >= 0; i--) {
    if (annual[i] && annual[i].eps != null) { latestIndex = i; break; }
  }
  if (latestIndex > 0) {
    const latest = annual[latestIndex];
    const prior = annual[latestIndex - 1];
    const latestEps = peerFiniteOrNull(latest.eps);
    const priorEps = prior ? peerFiniteOrNull(prior.eps) : null;
    if (latestEps != null && priorEps != null) {
      if (priorEps <= 0) {
        const priorFy = prior.fy != null ? `FY${prior.fy}` : 'the prior fiscal year';
        const latestFy = latest.fy != null ? `FY${latest.fy}` : 'the latest fiscal year';
        epsGrowthNote = `EPS growth is not meaningful because prior-year EPS was not positive (${priorFy} to ${latestFy}).`;
      } else {
        values.epsGrowth = latestEps / priorEps - 1;
      }
    }
  }

  return {
    symbol: typeof record.symbol === 'string' && record.symbol ? record.symbol : null,
    name: typeof record.name === 'string' && record.name ? record.name : null,
    periodLabel: typeof metrics.period_label === 'string' && metrics.period_label
      ? metrics.period_label : null,
    values,
    epsGrowthNote,
  };
}

// Close-to-close price change over the requested years, as a decimal.
// The starting point is the close closest to exactly `years` before
// the last close, and it must fall within 45 days of that date: a
// shorter history (or a gap around the start date) returns null
// rather than quietly measuring a different span.
function peerPerformance(points, years) {
  if (!Array.isArray(points)) return null;
  if (typeof years !== 'number' || !Number.isFinite(years) || years <= 0) return null;
  const usable = [];
  for (const point of points) {
    if (!Array.isArray(point)) continue;
    const ts = peerFiniteOrNull(point[0]);
    const close = peerFiniteOrNull(point[1]);
    if (ts != null && close != null && close > 0) usable.push([ts, close]);
  }
  if (usable.length < 2) return null;
  const last = usable[usable.length - 1];
  const targetTs = last[0] - years * 365.25 * 86400;
  const tolerance = 45 * 86400;
  let first = null;
  let firstDistance = Infinity;
  for (const point of usable) {
    if (point[0] >= last[0]) continue;
    const distance = Math.abs(point[0] - targetTs);
    if (distance < firstDistance) {
      first = point;
      firstDistance = distance;
    }
  }
  if (first == null || firstDistance > tolerance) return null;
  return last[1] / first[1] - 1;
}

// Rebase a price series to 100 at the first point on or after
// startTs, for overlaying companies on one chart. Points with a
// missing or non-positive close are dropped; fewer than two usable
// points returns an empty array.
function rebaseSeries(points, startTs) {
  if (!Array.isArray(points)) return [];
  const start = peerFiniteOrNull(startTs);
  if (start == null) return [];
  const usable = [];
  for (const point of points) {
    if (!Array.isArray(point)) continue;
    const ts = peerFiniteOrNull(point[0]);
    const close = peerFiniteOrNull(point[1]);
    if (ts != null && ts >= start && close != null && close > 0) {
      usable.push({ ts, close });
    }
  }
  if (usable.length < 2) return [];
  const base = usable[0].close;
  return usable.map(point => ({ ts: point.ts, value: point.close / base * 100 }));
}

// Best and worst row index per metric key, for highlighting. Only
// metrics with an unambiguous better direction are judged, only when
// at least two rows report a value, and only when best and worst
// actually differ. Ties go to the first row holding the value.
function peerBestWorst(rows, keys) {
  const result = {};
  if (!Array.isArray(rows) || !Array.isArray(keys)) return result;
  for (const key of keys) {
    const metric = peerMetricByKey(key);
    if (!metric || metric.better == null) continue;
    let bestIndex = -1;
    let worstIndex = -1;
    let bestValue = null;
    let worstValue = null;
    let count = 0;
    rows.forEach((row, index) => {
      const value = row ? peerFiniteOrNull(row[key]) : null;
      if (value == null) return;
      count++;
      const isBetter = metric.better === 'high'
        ? (bestValue == null || value > bestValue)
        : (bestValue == null || value < bestValue);
      const isWorse = metric.better === 'high'
        ? (worstValue == null || value < worstValue)
        : (worstValue == null || value > worstValue);
      if (isBetter) { bestIndex = index; bestValue = value; }
      if (isWorse) { worstIndex = index; worstValue = value; }
    });
    if (count >= 2 && bestValue !== worstValue) {
      result[key] = { best: bestIndex, worst: worstIndex };
    }
  }
  return result;
}

// Add a ticker to the peer list. Returns { list, error }: on success
// a new list with the normalized ticker appended and error null; on
// failure a copy of the unchanged list and a plain-sentence error.
function addPeer(list, ticker, subject) {
  const current = Array.isArray(list) ? list.slice() : [];
  const normalized = peerNormalizeTicker(ticker);
  if (!normalized) {
    return { list: current, error: 'Enter a ticker symbol to add a peer.' };
  }
  if (normalized === peerNormalizeTicker(subject)) {
    return { list: current, error: `${normalized} is the company being compared, so it cannot also be a peer.` };
  }
  if (current.some(entry => peerNormalizeTicker(entry) === normalized)) {
    return { list: current, error: `${normalized} is already in the peer list.` };
  }
  if (current.length >= PEER_MAX) {
    return { list: current, error: `The peer list is full at ${PEER_MAX} companies. Remove one before adding another.` };
  }
  return { list: [...current, normalized], error: null };
}

function removePeer(list, ticker) {
  if (!Array.isArray(list)) return [];
  const normalized = peerNormalizeTicker(ticker);
  return list.filter(entry => peerNormalizeTicker(entry) !== normalized);
}

// Validate a saved peer group (from storage, so nothing is trusted).
// Returns the normalized { name, subject, peers, columns, savedAt }
// or null when the name, subject or peer list is unusable. A group
// needs at least one peer after deduplication and removing the
// subject. Unknown columns are dropped, and an empty or invalid
// column list falls back to the defaults.
function normalizePeerGroup(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > 60) return null;
  const subject = peerNormalizeTicker(raw.subject);
  if (!subject || !/^[A-Z0-9.\-]+$/.test(subject)) return null;
  if (!Array.isArray(raw.peers)) return null;
  const peers = [];
  for (const entry of raw.peers) {
    const ticker = peerNormalizeTicker(entry);
    if (!ticker || !/^[A-Z0-9.\-]+$/.test(ticker)) continue;
    if (ticker === subject || peers.includes(ticker)) continue;
    peers.push(ticker);
    if (peers.length >= PEER_MAX) break;
  }
  if (!peers.length) return null;
  let columns = [];
  if (Array.isArray(raw.columns)) {
    for (const key of raw.columns) {
      if (peerMetricByKey(key) && !columns.includes(key)) columns.push(key);
    }
  }
  if (!columns.length) columns = PEER_DEFAULT_COLUMNS.slice();
  const savedAt = peerFiniteOrNull(raw.savedAt);
  return { name, subject, peers, columns, savedAt };
}

function peerRound(value, places) {
  const factor = Math.pow(10, places);
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

// One metric value as it should appear in an export: percentage
// metrics become percentage points rounded to two decimals, plain
// numbers round to at most four decimals, and money stays as raw
// dollars. Missing stays null.
function peerExportValue(metric, value) {
  const num = peerFiniteOrNull(value);
  if (num == null) return null;
  if (metric.format === 'pct' || metric.format === 'signedPct') {
    return peerRound(num * 100, 2);
  }
  if (metric.format === 'cap') return peerRound(num, 0);
  return peerRound(num, 4);
}

function peerExportLabel(metric) {
  return (metric.format === 'pct' || metric.format === 'signedPct')
    ? `${metric.label} (%)` : metric.label;
}

function peerSelectedMetrics(keys) {
  if (!Array.isArray(keys)) return [];
  const metrics = [];
  for (const key of keys) {
    const metric = peerMetricByKey(key);
    if (metric) metrics.push(metric);
  }
  return metrics;
}

function peerCsvCell(value) {
  if (value == null) return '';
  // Numeric cells stay numeric (a negative number is not a formula).
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = String(value);
  // Phase 11: neutralize spreadsheet formula injection in text cells
  // (company names, period labels): a leading =, +, -, @ (or tab/CR
  // before one) would execute as a formula; an apostrophe forces text.
  if (/^[\s\uFEFF\u0000-\u001F]*[=+\-@|]/.test(text) || /^[\t\r\uFEFF]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) || text !== text.trim()
    ? `"${text.replace(/"/g, '""')}"` : text;
}

// The comparison as CSV text: a title block naming the subject, the
// generation date and the peers, a sources note, then one row per
// company. A blank cell means the figure was not reported.
function peerCompareCsv(meta, rows, keys) {
  const info = (meta && typeof meta === 'object') ? meta : {};
  const metrics = peerSelectedMetrics(keys);
  const subject = typeof info.subject === 'string' ? info.subject : '';
  const subjectName = typeof info.subjectName === 'string' ? info.subjectName : '';
  const title = subjectName
    ? `Northstar peer comparison — ${subjectName} (${subject})`
    : `Northstar peer comparison — ${subject}`;
  const peerSymbols = Array.isArray(info.peerSymbols) ? info.peerSymbols : [];
  const lines = [
    peerCsvCell(title),
    ['Generated', peerCsvCell(info.generatedDate || '')].join(','),
    ['Peers', ...peerSymbols.map(peerCsvCell)].join(','),
    peerCsvCell('Sources: figures are from stored reported financials (SEC filings via EDGAR); periods as labelled; blank = not reported; price change is price-only, not total return.'),
    '',
    ['Ticker', 'Company', 'Period', ...metrics.map(metric => peerCsvCell(peerExportLabel(metric)))].join(','),
  ];
  for (const row of Array.isArray(rows) ? rows : []) {
    const values = (row && row.values && typeof row.values === 'object') ? row.values : {};
    const cells = [
      peerCsvCell(row ? row.symbol : null),
      peerCsvCell(row ? row.name : null),
      peerCsvCell(row ? row.periodLabel : null),
      ...metrics.map(metric => {
        const exported = peerExportValue(metric, values[metric.key]);
        return exported == null ? '' : peerCsvCell(exported);
      }),
    ];
    lines.push(cells.join(','));
  }
  return lines.join('\n') + '\n';
}

// The same comparison shaped for the existing Excel writer: columns
// as [key, label] pairs and one plain object per company, keyed by
// column key, with real numbers or null for a blank cell.
function peerCompareExportRows(rows, keys) {
  const metrics = peerSelectedMetrics(keys);
  const columns = [
    ['symbol', 'Ticker'],
    ['name', 'Company'],
    ['periodLabel', 'Period'],
    ...metrics.map(metric => [metric.key, peerExportLabel(metric)]),
  ];
  const exportRows = (Array.isArray(rows) ? rows : []).map(row => {
    const values = (row && row.values && typeof row.values === 'object') ? row.values : {};
    const out = {
      symbol: row && typeof row.symbol === 'string' && row.symbol ? row.symbol : null,
      name: row && typeof row.name === 'string' && row.name ? row.name : null,
      periodLabel: row && typeof row.periodLabel === 'string' && row.periodLabel
        ? row.periodLabel : null,
    };
    for (const metric of metrics) {
      out[metric.key] = peerExportValue(metric, values[metric.key]);
    }
    return out;
  });
  return { columns, rows: exportRows };
}
