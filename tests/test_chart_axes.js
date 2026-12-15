// Chart axis / 1D hotfix tests for production main (Dec 13, 2026).
// Fixture-only: main's stored chart data is not needed to pin the math,
// labels, wiring, or honest empty-state text.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'profile.css'), 'utf8');
function extractFunction(name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} not found`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`unbalanced ${name}`);
}
eval(extractFunction('fmtDollars'));
for (const name of ['fmtChartDate','fmtChartTime','fmtChartDateTime','normalizeChartPoints','nearestChartIndex','chartHoverLabel','chartRangeLabel','chartSummaryLine','fmtAxisPrice','fmtAxisDate','niceAxisStep','chartAxisTicks','isDailySeries']) eval(extractFunction(name));
var CHART_PLOT_LEFT = Number(src.match(/const CHART_PLOT_LEFT = (\d+);/)[1]);
var CHART_PLOT_WIDTH = Number(src.match(/const CHART_PLOT_WIDTH = (\d+);/)[1]);
eval(extractFunction('chartPlotX'));
let checks = 0;
const check = (a,b,label)=>{checks++;assert.strictEqual(a,b,`${label}: ${a} !== ${b}`)};
const checkTrue = (v,label)=>{checks++;assert.ok(v,label)};
const contains = (h,n,label)=>checkTrue(h.includes(n),label);
const DAY=86400, ts=(y,m,d)=>Date.UTC(y,m-1,d,14,30)/1000;
const rising=[]; for(let i=0;i<250;i++) rising.push([ts(2025,12,5)+i*DAY,300+50*i/249]);
check(fmtAxisPrice(348.27,10),'$348','axis price coarse');
check(niceAxisStep(50,5),20,'nice step');
check(CHART_PLOT_LEFT,0,'plot left');
check(CHART_PLOT_WIDTH,880,'right gutter reserved');
check(chartPlotX(249,250),880,'last point before price labels');
const ticks=chartAxisTicks(rising,300,350,'1y');
check(ticks.yTicks.map(t=>t.label).join(','),'$300,$320,$340','price ticks');
check(ticks.xTicks.length,5,'five date ticks');
check(ticks.xTicks[0].label,'Dec 5','first date below');
check(ticks.xTicks[4].leftPct,88,'last date before gutter');
check(chartAxisTicks(rising,300,350,'5y').xTicks[0].label,'Dec 2025','long range month year');
check(chartAxisTicks([[ts(2026,12,4),100]],100,100,'1y').yTicks.length,0,'single point no ticks');
const start=Date.UTC(2026,11,11,14,30)/1000, intra=[];
for(let i=0;i<79;i++) intra.push([start+i*300,260+Math.sin(i/9)*3+i*.02]);
const closes=intra.map(p=>p[1]), it=chartAxisTicks(intra,Math.min(...closes),Math.max(...closes),'1d');
check(it.xTicks[0].label,'9:30 AM','1D first time');
check(it.xTicks[4].label,'4:00 PM','1D last time');
checkTrue(it.yTicks.length>=2 && it.yTicks.every(t=>t.label.startsWith('$')),'1D price labels');
check(fmtChartDateTime(start),'Dec 11, 2026, 9:30 AM ET','hover/summary datetime');
check(chartHoverLabel({ts:start,close:260},'1d').date,'Dec 11, 2026, 9:30 AM ET','hover carries date and time');
checkTrue(chartSummaryLine(intra,'1d').intraday,'summary intraday');
checkTrue(!isDailySeries(intra),'intraday is not daily');
checkTrue(isDailySeries(rising),'daily closes are daily');
contains(html,'<button data-range="1d">1D</button>','1D button');
checkTrue(html.indexOf('data-range="1d"')<html.indexOf('data-range="1mo"'),'1D first');
contains(html,'id="chartSummary"','summary element');
contains(html,'id="chartAxisDates"','date strip');
contains(html,'id="chartTooltip"','hover tooltip');
contains(html,'profile.js?v=16','profile cache bust');
contains(html,'profile.css?v=4','css cache bust');
contains(html,'api-client.js?v=1','api client cache bust');
contains(css,'.chart-axis-label{position:absolute;right:0;','prices right');
contains(css,'.chart-axis-dates','dates below styled');
contains(src,'Intraday (1D) price data is unavailable for','honest empty state');
contains(src,"range !== '1d' && isDailySeries(series)",'intraday excluded from averages');
const apiClient=fs.readFileSync(path.join(ROOT,'api-client.js'),'utf8');
contains(apiClient,"range === '1d'",'static intraday live fetch');
const chartApi=fs.readFileSync(path.join(ROOT,'api/chart.py'),'utf8');
contains(chartApi,'interval = "5m" if period == "1d" else "1d"','api intraday interval');
console.log(`ALL CHECKS PASSED (${checks} checks)`);
// Regression guard (Dec 14, 2026): the hotfix insertion split
// `async function loadChart`, leaving a stray `async` line that threw
// ReferenceError at load and killed every company profile in production.
checkTrue(!/\nasync\s*\n/.test(src), 'no stray async line in profile.js');
console.log('REGRESSION GUARD PASSED');
// Regression guard (Dec 14, 2026): production lacked the branch's
// batch 2j hidden-popover guard, so the empty popover rendered as a
// white box top-right over the header price. Pin the global guard
// and its cache bust.
const fixesCss=fs.readFileSync(path.join(ROOT,'fixes.css'),'utf8');
contains(fixesCss,'[hidden]{display:none!important}','global hidden guard');
contains(html,'fixes.css?v=3','fixes cache bust v3');
console.log('HIDDEN GUARD PASSED');
