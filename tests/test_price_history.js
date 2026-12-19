// Tests for the chart price-history feature (batch 2k): the section
// below the chart (1-day-ago and 1-week-ago closes with dates, plus
// the past closes within 0.5% of the latest close) and the hover/scrub
// tooltip (date + price at that point).
// Run: node tests/test_price_history.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'profile.css'), 'utf8');

function extractFunction(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in profile.js`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

eval(extractFunction('fmtChartDate'));
eval(extractFunction('fmtChartTime'));
eval(extractFunction('fmtChartDateTime'));
eval(extractFunction('fmtDollars'));
eval(extractFunction('normalizeChartPoints'));
eval(extractFunction('priceHistorySummary'));
eval(extractFunction('nearestChartIndex'));
eval(extractFunction('chartHoverLabel'));
eval(extractFunction('chartRangeLabel'));

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkClose(actual, expected, label, tol = 0.001) {
  checks++;
  assert.ok(actual != null && Math.abs(actual - expected) <= tol, `${label} (got ${actual}, want ${expected} ± ${tol})`);
}
function checkContains(haystack, needle, label) {
  checks++;
  assert.ok(haystack.includes(needle), `${label} (missing ${needle})`);
}
function checkTrue(value, label) {
  checks++;
  assert.ok(value, label);
}

const DAY = 86400;
// Fixture: daily closes, latest Dec 4, 2026 (a Friday) at $100.00.
// Yahoo daily stamps sit at 09:30 ET = 14:30 UTC.
const ts = (y, m, d) => Date.UTC(y, m - 1, d, 14, 30) / 1000;
const fixture = [
  [ts(2026, 11, 19), 102.00],
  [ts(2026, 11, 20), 100.00],
  [ts(2026, 11, 23), 100.51],
  [ts(2026, 11, 24), 100.49],
  [ts(2026, 11, 25), 95.00],
  [ts(2026, 11, 26), 99.60],
  [ts(2026, 11, 27), 100.10],
  [ts(2026, 11, 30), 100.40],
  [ts(2026, 12, 1), 100.90],
  [ts(2026, 12, 2), 99.40],
  [ts(2026, 12, 3), 98.00],
  [ts(2026, 12, 4), 100.00],
];

// fmtChartDate: market-timezone dates, never the day before.
check(fmtChartDate(ts(2026, 12, 4)), 'Dec 4, 2026', 'Dec 4 2026 formats as Dec 4, 2026');
check(fmtChartDate(ts(2026, 1, 2)), 'Jan 2, 2026', 'Jan 2 2026 formats as Jan 2, 2026');
check(fmtChartDate(null), '—', 'null timestamp formats as a dash');

// normalizeChartPoints: both shapes, nulls dropped, sorted.
const mixed = normalizeChartPoints([
  { timestamp: ts(2026, 12, 3), close: 98.00 },
  [ts(2026, 12, 4), 100.00],
  [ts(2026, 12, 2), null],
  [ts(2026, 12, 1), 101.00],
  { ts: ts(2026, 11, 30), close: '100.40' },
  [NaN, 50],
]);
check(mixed.length, 4, 'normalizing drops null closes and non-finite stamps');
check(mixed[0].ts, ts(2026, 11, 30), 'normalized points sort ascending by timestamp');
check(mixed[3].close, 100.00, 'normalized points keep the latest close');
check(normalizeChartPoints(null).length, 0, 'null input normalizes to an empty series');
check(normalizeChartPoints([]).length, 0, 'empty input normalizes to an empty series');

// priceHistorySummary on the fixture.
const summary = priceHistorySummary(fixture);
check(summary.latest.ts, ts(2026, 12, 4), 'latest point is Dec 4');
checkClose(summary.latest.close, 100.00, 'latest close is $100.00');
check(summary.oneDayAgo.ts, ts(2026, 12, 3), '1 trading day ago is Dec 3');
checkClose(summary.oneDayAgo.close, 98.00, '1-day-ago close is $98.00');
check(summary.oneWeekAgo.ts, ts(2026, 11, 27), '1 week ago is the last close on or before 7 days before Dec 4');
checkClose(summary.oneWeekAgo.close, 100.10, '1-week-ago close is $100.10');
check(summary.nearTotal, 5, 'five past closes sit within 0.5% of $100.00');
check(summary.nearMatches.length, 5, 'all five matches are returned (under the 10 cap)');
check(summary.nearMatches[0].ts, ts(2026, 11, 30), 'matches are most recent first (Nov 30 first)');
check(summary.nearMatches[4].ts, ts(2026, 11, 20), 'matches end with the oldest match (Nov 20)');
checkClose(summary.nearMatches[2].close, 99.60, 'third match is the Nov 26 close of $99.60');
check(summary.bandPct, 0.005, 'the default band is 0.5%');
// Boundary: $100.49 is 0.49% away (in), $100.51 is 0.51% away (out).
check(summary.nearMatches.some(p => p.ts === ts(2026, 11, 24)), true, '$100.49 (0.49% away) is a match');
check(summary.nearMatches.some(p => p.ts === ts(2026, 11, 23)), false, '$100.51 (0.51% away) is not a match');
check(summary.nearMatches.some(p => p.ts === ts(2026, 11, 25)), false, '$95.00 (5% away) is not a match');

// The 10-match cap: 12 matches in, 10 out, total still 12.
const many = [];
for (let i = 0; i < 14; i++) many.push([ts(2026, 11, 1) + i * DAY, 100 + (i % 2 === 0 ? 0.10 : -0.10)]);
many.push([ts(2026, 11, 20), 100.00]);
const capped = priceHistorySummary(many);
check(capped.nearTotal, 14, 'fourteen in-band closes give a total of 14');
check(capped.nearMatches.length, 10, 'matches are capped at the 10 most recent');
check(capped.nearMatches[0].ts, ts(2026, 11, 14), 'capped matches start with the most recent in-band close');

// No matches at all.
const far = [[ts(2026, 12, 1), 50], [ts(2026, 12, 2), 60], [ts(2026, 12, 3), 55], [ts(2026, 12, 4), 100]];
const none = priceHistorySummary(far);
check(none.nearTotal, 0, 'no in-band closes give a total of 0');
check(none.nearMatches.length, 0, 'no in-band closes give an empty match list');
check(none.oneDayAgo.ts, ts(2026, 12, 3), '1-day-ago still resolves when there are no matches');

// Weekly series: no daily close, so no 1-day-ago row; 1 week ago is
// the previous weekly point.
const weekly = [
  [ts(2026, 10, 23), 90.00],
  [ts(2026, 10, 30), 92.00],
  [ts(2026, 11, 6), 95.00],
  [ts(2026, 11, 13), 98.00],
  [ts(2026, 11, 20), 100.00],
];
const weeklySummary = priceHistorySummary(weekly);
check(weeklySummary.oneDayAgo, null, 'weekly series has no 1-day-ago close');
check(weeklySummary.oneWeekAgo.ts, ts(2026, 11, 13), 'weekly series 1-week-ago is the previous weekly point');

// Too few points: nulls and zero matches, never a guess.
const short = priceHistorySummary([[ts(2026, 12, 4), 100.00]]);
check(short.latest, null, 'a single point gives no latest');
check(short.oneDayAgo, null, 'a single point gives no 1-day-ago');
check(short.oneWeekAgo, null, 'a single point gives no 1-week-ago');
check(short.nearTotal, 0, 'a single point gives zero matches');
const emptySummary = priceHistorySummary(null);
check(emptySummary.latest, null, 'null input gives no latest');
check(emptySummary.nearTotal, 0, 'null input gives zero matches');

// Custom band: 1% admits the $99.40, $100.90 and $100.51 closes that
// 0.5% rejects (5 matches become 8).
const wide = priceHistorySummary(fixture, 0.01);
check(wide.nearTotal, 8, 'a 1% band admits three more closes than 0.5%');
check(wide.bandPct, 0.01, 'a custom band is echoed back');

// nearestChartIndex: the chart plots point i at x = i / (n - 1) * 1000.
check(nearestChartIndex(250, 0), 0, 'x=0 maps to the first point');
check(nearestChartIndex(250, 1000), 249, 'x=1000 maps to the last point');
check(nearestChartIndex(250, 500), 125, 'x=500 maps to the middle point');
check(nearestChartIndex(250, -50), 0, 'x below 0 clamps to the first point');
check(nearestChartIndex(250, 1200), 249, 'x above 1000 clamps to the last point');
check(nearestChartIndex(1, 500), 0, 'a one-point series always maps to index 0');
check(nearestChartIndex(0, 500), -1, 'an empty series maps to -1');

// chartHoverLabel: date and price for one point.
const label = chartHoverLabel({ ts: ts(2026, 12, 4), close: 138.81 });
check(label.date, 'Dec 4, 2026', 'hover label shows the trading date');
check(label.price, '$138.81', 'hover label shows the close as dollars');
check(chartHoverLabel(null), null, 'hover label of a missing point is null');

// chartRangeLabel: the section note names the loaded range.
check(chartRangeLabel('1y'), '1 year', '1y reads as 1 year');
check(chartRangeLabel('1mo'), '1 month', '1mo reads as 1 month');
check(chartRangeLabel('max'), 'full history', 'max reads as full history');
check(chartRangeLabel('2y'), '2y', 'an unknown range reads back as itself');

// Wiring pins: markup, styles and the loadChart/render hookup.
checkContains(html, 'id="priceHistory"', 'index.html has the price-history section');
checkContains(html, 'id="priceHistoryBody"', 'index.html has the price-history summary container');
checkContains(html, 'id="priceHistoryTable"', 'index.html has the price-history matches table');
checkContains(html, 'id="chartTooltip"', 'index.html has the chart tooltip');
checkContains(html, 'id="chartTooltipDate"', 'index.html has the tooltip date element');
checkContains(html, 'id="chartTooltipPrice"', 'index.html has the tooltip price element');
checkContains(html, 'id="chartCrosshair"', 'index.html has the crosshair line');
checkContains(html, 'id="chartCrosshairDot"', 'index.html has the crosshair dot');
checkContains(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), 'profile.js?v=38', 'app.js lazy-loads profile.js?v=38 (Phase 12)');
checkContains(html, 'profile.css?v=16', 'index.html loads profile.css?v=16');

checkContains(html, 'profile.css?v=16', 'index.html loads profile.css?v=16');
checkContains(css, '.chart-tooltip', 'profile.css styles the tooltip');
checkContains(css, '.chart-crosshair', 'profile.css styles the crosshair');
checkContains(css, '.price-history-grid', 'profile.css styles the history summary grid');
checkContains(css, 'touch-action:pan-y', 'profile.css lets horizontal chart drags reach the pointer handlers');
checkContains(src, 'renderPriceHistory(series, range)', 'loadChart renders the price-history section after drawing');
checkContains(src, 'chartHoverPoints = series', 'loadChart stores the drawn series for hover');
checkContains(src, "chartBox.addEventListener('pointermove', showChartHover)", 'the chart wires pointermove to the hover tooltip');
checkContains(src, "chartBox.addEventListener('pointerdown', showChartHover)", 'the chart wires pointerdown (touch tap) to the hover tooltip');
checkContains(src, "chartBox.addEventListener('pointerleave', hideChartHover)", 'the chart hides the hover on pointerleave');
checkContains(src, 'within 0.5% of the latest close', 'the section note labels the 0.5% band');
checkContains(src, 'No past closes within', 'the empty-matches message is honest about finding nothing');

// --- Batch 2l: the within-0.5% list renders dated entries when matches exist ---
// The Dec 6 live check only saw NVDA, whose sharp drop left zero matches,
// so the dated entries were never verified on any ticker. AAPL's real 1y
// history has two: Nov 11 $355.63 and Nov 12 $354.88, against a Nov 13
// close of $356.27.
const aapl = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/chart/AAPL-1y.json'), 'utf8'));
const aaplSummary = priceHistorySummary(aapl.points);
check(aaplSummary.nearTotal, 2, 'AAPL has two past closes within 0.5% of the latest close');
check(aaplSummary.nearMatches.length, 2, 'both AAPL matches are returned');
check(fmtChartDate(aaplSummary.nearMatches[0].ts), 'Nov 12, 2026', 'the most recent AAPL match is Nov 12');
checkClose(aaplSummary.nearMatches[0].close, 354.88, 'the Nov 12 AAPL close is $354.88');
check(fmtChartDate(aaplSummary.nearMatches[1].ts), 'Nov 11, 2026', 'the older AAPL match is Nov 11');
checkClose(aaplSummary.nearMatches[1].close, 355.63, 'the Nov 11 AAPL close is $355.63');
check(fmtChartDate(aaplSummary.oneDayAgo.ts), 'Nov 12, 2026', 'AAPL 1 trading day ago is Nov 12');
check(fmtChartDate(aaplSummary.oneWeekAgo.ts), 'Nov 6, 2026', 'AAPL 1 week ago is Nov 6');
checkClose(aaplSummary.oneWeekAgo.close, 342.37, 'the Nov 6 AAPL close is $342.37');

// --- Chart summary line above the chart: latest close with its date
// plus the date range of the selected range, from the series the
// chart just drew. ---
eval(extractFunction('chartSummaryLine'));

const line = chartSummaryLine(fixture, '1y');
check(line.latestPrice, '$100.00', 'summary latest price is $100.00');
check(line.latestDate, 'Dec 4, 2026', 'summary latest date is Dec 4, 2026');
check(line.rangeLabel, '1 year', 'summary range label is 1 year');
check(line.startDate, 'Nov 19, 2026', 'summary range starts at the earliest loaded close (Nov 19)');
check(line.endDate, 'Dec 4, 2026', 'summary range ends at the latest close (Dec 4)');
check(chartSummaryLine(fixture, '1mo').rangeLabel, '1 month', 'switching to 1M relabels the range');
check(chartSummaryLine(fixture, 'max').rangeLabel, 'full history', 'switching to MAX relabels the range');
const weeklyLine = chartSummaryLine(weekly, '5y');
check(weeklyLine.latestPrice, '$100.00', 'weekly series summary latest price is $100.00');
check(weeklyLine.startDate, 'Oct 23, 2026', 'weekly series summary starts at the earliest weekly close');
check(weeklyLine.endDate, 'Nov 20, 2026', 'weekly series summary ends at the latest weekly close');
check(chartSummaryLine([[ts(2026, 12, 4), 100.00]], '1y'), null, 'a single point gives no summary line');
check(chartSummaryLine(null, '1y'), null, 'null input gives no summary line');

// Real data: AAPL 1y runs Nov 17, 2025 ($267.46) to Nov 13, 2026 ($356.27).
const aaplLine = chartSummaryLine(aapl.points, '1y');
check(aaplLine.latestPrice, '$356.27', 'AAPL summary latest price is $356.27');
check(aaplLine.latestDate, 'Nov 13, 2026', 'AAPL summary latest date is Nov 13, 2026');
check(aaplLine.startDate, 'Nov 17, 2025', 'AAPL summary range starts Nov 17, 2025');
check(aaplLine.endDate, 'Nov 13, 2026', 'AAPL summary range ends Nov 13, 2026');
check(aaplLine.rangeLabel, '1 year', 'AAPL summary range label is 1 year');

// Wiring pins: markup order, styles, and the loadChart / navigation hookup.
checkContains(html, 'id="chartSummary"', 'index.html has the chart summary line element');
checkTrue(html.indexOf('id="chartSummary"') > html.indexOf('id="rangeSwitch"'), 'the summary line sits below the range switch');
checkTrue(html.indexOf('id="chartSummary"') < html.indexOf('class="price-chart"'), 'the summary line sits above the chart');
checkContains(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), 'profile.js?v=38', 'app.js lazy-loads profile.js?v=38 (Phase 12)');
checkContains(html, 'profile.css?v=16', 'index.html loads profile.css?v=16');

checkContains(html, 'profile.css?v=16', 'index.html loads profile.css?v=16');
checkContains(css, '.chart-summary', 'profile.css styles the summary line');
checkContains(css, 'flex-wrap:wrap', 'the summary line wraps instead of overflowing on a phone');
checkContains(src, 'renderChartSummary(series, range)', 'loadChart renders the summary line after drawing');
checkContains(src, "setChartSummaryMessage('Loading…')", 'navigation clears the summary line to a loading state');
checkContains(src, 'setChartSummaryMessage(message)', 'a failed chart load sets the summary line to the honest error');
checkContains(src, 'Intraday (1D) price data is unavailable for', 'a failed 1D load names the intraday data, not a generic blank');

// Intraday 1D (Dec 13, 2026): 5-minute points must not read as daily
// closes anywhere — hover carries the session time, the summary is
// intraday-stamped, and priceHistorySummary claims no day-ago close.
const session = [];
for (let i = 0; i < 79; i++) session.push([ts(2026, 12, 4) + i * 300, 260 + i * 0.05]);
const intraLabel = chartHoverLabel({ ts: ts(2026, 12, 4), close: 260 }, '1d');
check(intraLabel.date, 'Dec 4, 2026, 9:30 AM ET', '1D hover shows date and session time');
check(chartRangeLabel('1d'), '1 day', '1d reads as 1 day');
const intraSummary = priceHistorySummary(session);
check(intraSummary.oneDayAgo, null, 'intraday points give no 1-trading-day-ago close');
const intraLine = chartSummaryLine(session, '1d');
check(intraLine.rangeLabel, '1 day', '1D summary range label is 1 day');
check(intraLine.startDate, 'Dec 4, 2026, 9:30 AM ET', '1D summary starts at the session open');
check(intraLine.endDate, 'Dec 4, 2026, 4:00 PM ET', '1D summary ends at the session close');
check(intraLine.intraday, true, '1D summary is flagged intraday');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
