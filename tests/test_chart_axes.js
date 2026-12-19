// Tests for the chart axis labels (Dec 7, 2026): the profile chart
// drew a price line with no scale — no price ticks on the Y axis and
// no date ticks on the X axis. chartAxisTicks computes both from the
// series the chart just drew; the Y labels are HTML overlays in
// .price-chart and the X labels live in the #chartAxisDates strip.
// Run: node tests/test_chart_axes.js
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
eval(extractFunction('normalizeChartPoints'));
// chartPlotX reads the gutter constants declared outside it in
// profile.js; mirror them from the source so the test tracks it.
const gutterMatch = src.match(/const CHART_PLOT_LEFT = (\d+);/);
const widthMatch = src.match(/const CHART_PLOT_WIDTH = (\d+);/);
assert.ok(gutterMatch && widthMatch, 'plot geometry constants are defined in profile.js');
var CHART_PLOT_LEFT = Number(gutterMatch[1]);
var CHART_PLOT_WIDTH = Number(widthMatch[1]);
eval(extractFunction('chartPlotX'));
eval(extractFunction('fmtAxisPrice'));
eval(extractFunction('fmtAxisDate'));
eval(extractFunction('niceAxisStep'));
eval(extractFunction('chartAxisTicks'));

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
const ts = (y, m, d) => Date.UTC(y, m - 1, d, 14, 30) / 1000;
// Fixture: 250 daily closes rising $300 → $350 over a year.
const rising = [];
for (let i = 0; i < 250; i++) rising.push([ts(2025, 12, 5) + i * DAY, 300 + (50 * i) / 249]);

// fmtAxisPrice: whole dollars when the step is coarse, decimals when fine.
check(fmtAxisPrice(348.27, 10), '$348', '$348.27 with a $10 step rounds to $348');
check(fmtAxisPrice(1234.5, 100), '$1,235', '$1234.50 with a $100 step rounds to $1,235');
check(fmtAxisPrice(7.25, 2), '$7.3', '$7.25 with a $2 step shows one decimal');
check(fmtAxisPrice(3.47, 0.5), '$3.47', '$3.47 with a $0.50 step shows two decimals');
check(fmtAxisPrice(100, 20), '$100', '$100 formats without decimals');

// niceAxisStep: 1 / 2 / 2.5 / 5 / 10 times a power of ten.
check(niceAxisStep(50, 5), 20, 'a $50 span over 5 ticks steps $20');
check(niceAxisStep(90, 5), 25, 'a $90 span over 5 ticks steps $25');
check(niceAxisStep(1000, 5), 250, 'a $1000 span over 5 ticks steps $250');
check(niceAxisStep(0.9, 5), 0.25, 'a $0.90 span over 5 ticks steps $0.25');

// chartPlotX: the plot stops at 880, reserving the right 120 units
// for the price labels (Dec 13: prices on the right, dates below).
check(CHART_PLOT_LEFT, 0, 'the plot starts at the left edge');
check(CHART_PLOT_WIDTH, 880, 'the plot leaves a 120-unit right gutter for price labels');
check(chartPlotX(0, 250), 0, 'the first point plots at the left edge');
check(chartPlotX(249, 250), 880, 'the last point plots before the right price labels');
checkClose(chartPlotX(124, 250), (124 / 249) * 880, 'a middle point plots proportionally');

// chartAxisTicks on the rising fixture, 1y range.
const ticks = chartAxisTicks(rising, 300, 350, '1y');
check(ticks.yTicks.length, 3, 'a $300–$350 range gets three Y ticks');
check(ticks.yTicks.map(t => t.label).join(','), '$300,$320,$340', 'Y labels are round whole-dollar prices');
checkTrue(ticks.yTicks.every(t => t.topPct > 0 && t.topPct < 100), 'Y tick positions sit inside the chart');
checkTrue(ticks.yTicks[0].topPct > ticks.yTicks[1].topPct && ticks.yTicks[1].topPct > ticks.yTicks[2].topPct, 'higher prices sit higher on the chart');
check(ticks.xTicks.length, 5, 'five X ticks span the series');
check(ticks.xTicks[0].label, 'Dec 5', 'the first X tick is the first trading date');
check(ticks.xTicks[4].label, 'Aug 11', 'the last X tick is the last trading date');
check(ticks.xTicks[0].edge, 'first', 'the first X tick is edge-flagged first');
check(ticks.xTicks[4].edge, 'last', 'the last X tick is edge-flagged last');
checkClose(ticks.xTicks[0].leftPct, 0, 'the first X tick sits at the plot left edge');
checkClose(ticks.xTicks[4].leftPct, 88, 'the last X tick sits at the plot right edge, before the price labels');
checkTrue(ticks.xTicks.every(t => !t.label.includes('202')), 'short-range X labels carry no year');

// No overlap at phone width: Y labels are ~10px in a 230px chart
// (4.3% of the height) and X labels ~48px in a ~320px plot (15%).
for (let i = 1; i < ticks.yTicks.length; i++) {
  checkTrue(ticks.yTicks[i - 1].topPct - ticks.yTicks[i].topPct >= 10, 'Y labels are at least 10 points apart vertically');
}
for (let i = 1; i < ticks.xTicks.length; i++) {
  checkTrue(ticks.xTicks[i].leftPct - ticks.xTicks[i - 1].leftPct >= 20, 'X labels are at least 20 points apart horizontally');
}

// Long ranges label dates with month + year, and the labels change
// when the range changes on the same series.
const longTicks = chartAxisTicks(rising, 300, 350, '5y');
check(longTicks.xTicks[0].label, 'Dec 2025', 'a 5y X tick shows month and year');
check(longTicks.xTicks[4].label, 'Aug 2026', 'the last 5y X tick shows month and year');
checkTrue(ticks.xTicks[0].label !== longTicks.xTicks[0].label, 'switching range relabels the X axis');
checkTrue(ticks.yTicks.map(t => t.label).join(',') === longTicks.yTicks.map(t => t.label).join(','), 'the Y ticks do not depend on the range');

// Short and flat series never crash and never invent ticks.
const short = chartAxisTicks([[ts(2026, 12, 1), 50], [ts(2026, 12, 2), 60], [ts(2026, 12, 3), 55]], 50, 60, '1mo');
checkTrue(short.xTicks.length >= 2 && short.xTicks.length <= 5, 'a 3-point series gets deduped X ticks');
checkTrue(short.yTicks.length >= 1, 'a 3-point series still gets a Y tick');
const flat = chartAxisTicks([[ts(2026, 12, 1), 100], [ts(2026, 12, 2), 100], [ts(2026, 12, 3), 100]], 100, 100, '1y');
check(flat.yTicks.length, 1, 'a flat series gets a single Y tick, not two overlapping labels');
check(flat.yTicks[0].label, '$100.00', 'the flat-series tick labels the flat price (two decimals at a sub-dollar step)');
check(chartAxisTicks([[ts(2026, 12, 4), 100]], 100, 100, '1y').yTicks.length, 0, 'a single point gives no ticks');
check(chartAxisTicks(null, 0, 0, '1y').xTicks.length, 0, 'null input gives no ticks');

// Real data: AAPL 1y runs Nov 17, 2025 to Nov 13, 2026.
const aapl = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/chart/AAPL-1y.json'), 'utf8'));
const aaplCloses = aapl.points.map(p => p[1]);
const aaplTicks = chartAxisTicks(aapl.points, Math.min(...aaplCloses), Math.max(...aaplCloses), '1y');
check(aaplTicks.yTicks.map(t => t.value).join(','), '250,300,350', 'AAPL Y ticks are $250/$300/$350');
check(aaplTicks.xTicks[0].label, 'Nov 17', 'AAPL first X tick is Nov 17');
check(aaplTicks.xTicks[4].label, 'Nov 13', 'AAPL last X tick is Nov 13');
checkTrue(aaplTicks.yTicks.every(t => t.topPct > 0 && t.topPct < 100), 'AAPL Y ticks sit inside the chart');

// Intraday 1D (Dec 13, 2026): AMZN-shaped 5-minute session points.
// X labels are session times (market time), Y labels are prices, and
// the last X tick still stops before the right-hand price gutter.
const sessionStart = Date.UTC(2026, 11, 11, 14, 30) / 1000; // 9:30 AM ET
const intraday = [];
for (let i = 0; i < 79; i++) intraday.push([sessionStart + i * 300, 260 + Math.sin(i / 9) * 3 + i * 0.02]);
const intraCloses = intraday.map(point => point[1]);
const intraTicks = chartAxisTicks(intraday, Math.min(...intraCloses), Math.max(...intraCloses), '1d');
check(intraTicks.xTicks.length, 5, '1D gets five time ticks below the chart');
check(intraTicks.xTicks[0].label, '9:30 AM', 'the first 1D tick is the session open time');
check(intraTicks.xTicks[4].label, '4:00 PM', 'the last 1D tick is the session close time');
checkTrue(intraTicks.xTicks.every(t => /AM|PM/.test(t.label)), 'every 1D X label is a time, not a repeated date');
checkTrue(intraTicks.yTicks.length >= 2, '1D gets right-side price ticks');
checkTrue(intraTicks.yTicks.every(t => t.label.startsWith('$')), 'every 1D Y label is a price');
checkClose(intraTicks.xTicks[4].leftPct, 88, 'the last 1D time tick stops before the price labels');
check(fmtChartDateTime(sessionStart), 'Dec 11, 2026, 9:30 AM ET', 'intraday stamps carry date, time, and ET');
// Real stored AMZN/NVDA daily series still produce both axes.
for (const ticker of ['AMZN', 'NVDA']) {
  const stored = JSON.parse(fs.readFileSync(path.join(ROOT, `data/chart/${ticker}-1y.json`), 'utf8'));
  const closes = stored.points.map(point => point[1]);
  const storedTicks = chartAxisTicks(stored.points, Math.min(...closes), Math.max(...closes), '1y');
  checkTrue(storedTicks.yTicks.length >= 2, `${ticker} 1y gets price ticks`);
  check(storedTicks.xTicks.length, 5, `${ticker} 1y gets five date ticks`);
  checkClose(storedTicks.xTicks[4].leftPct, 88, `${ticker} last date tick stops before the price labels`);
}

// Wiring pins: markup, styles, and the loadChart / hover hookup.
checkContains(html, 'id="chartAxisDates"', 'index.html has the X-axis date strip');
checkTrue(html.indexOf('id="chartAxisDates"') > html.indexOf('class="price-chart"'), 'the date strip sits below the chart');
checkTrue(html.indexOf('id="chartAxisDates"') < html.indexOf('id="chartLegend"'), 'the date strip sits above the legend');
checkContains(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), 'profile.js?v=38', 'app.js lazy-loads profile.js?v=38 (Phase 12)');
checkContains(html, 'profile.css?v=16', 'index.html loads profile.css?v=16');

checkContains(html, 'profile.css?v=16', 'index.html loads profile.css?v=16');
checkContains(css, '.chart-axis-label{position:absolute;right:0;', 'Y-axis price labels sit on the right side');
checkContains(html, '<button data-range="1d">1D</button>', 'the range switch offers a 1D chart');
checkTrue(html.indexOf('data-range="1d"') < html.indexOf('data-range="1mo"'), '1D is the first range button');
checkContains(src, "range === '1d'", 'loadChart handles the intraday range');
checkContains(src, 'Intraday (1D) price data is unavailable for', 'missing intraday data gets an honest empty state, not a blank chart');
checkContains(src, 'series.length < 2', 'a too-short series never draws a blank chart');
const apiClient = fs.readFileSync(path.join(ROOT, 'api-client.js'), 'utf8');
checkContains(apiClient, "range === '1d'", 'the API client fetches intraday live instead of a stale stored file');
const chartApi = fs.readFileSync(path.join(ROOT, 'api/chart.py'), 'utf8');
checkContains(chartApi, '"1d"', 'the chart API accepts the 1d range');
checkContains(chartApi, 'interval = "5m" if period == "1d" else "1d"', 'the chart API serves 5-minute intraday points for 1d');
checkContains(css, '.chart-axis-dates', 'profile.css styles the X-axis date strip');
checkContains(css, '#priceChart line.grid', 'profile.css styles the axis gridlines');
checkContains(src, 'chartPlotX(index, values.length)', 'loadChart plots the price line from the gutter');
checkContains(src, 'renderChartAxes(axes)', 'loadChart renders the axis labels after drawing');
checkContains(src, 'clearChartAxes()', 'a fresh chart load clears stale axis labels');
checkContains(src, 'const plotX = (xView - CHART_PLOT_LEFT) * 1000 / CHART_PLOT_WIDTH', 'hover maps the pointer into plot coordinates');
checkContains(src, 'chartPlotX(idx, chartHoverPoints.length) / 10', 'hover positions the crosshair in plot coordinates');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
