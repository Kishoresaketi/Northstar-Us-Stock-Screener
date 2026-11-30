// Tests for the technical-indicator math (Phase 8).
// Run: node tests/test_technicals.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');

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

eval(extractFunction('rsiValue'));
eval(extractFunction('emaSeries'));
eval(extractFunction('macdValues'));

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkClose(actual, expected, label, tol = 0.01) {
  checks++;
  assert.ok(actual != null && Math.abs(actual - expected) <= tol, `${label} (got ${actual}, want ${expected} ± ${tol})`);
}

// RSI: a strictly rising series has no losses, so RSI is 100; a strictly
// falling series has no gains, so RSI is 0.
const rising = Array.from({ length: 20 }, (_, i) => 100 + i);
check(rsiValue(rising, 14), 100, 'rising closes give RSI 100');
const falling = Array.from({ length: 20 }, (_, i) => 100 - i);
check(rsiValue(falling, 14), 0, 'falling closes give RSI 0');

// Alternating equal gains and losses keep RSI at 50: with exactly 14
// changes (7 up, 7 down) the first average is half gains, half losses.
const flat = [100];
for (let i = 0; i < 14; i++) flat.push(flat[flat.length - 1] + (i % 2 === 0 ? 1 : -1));
checkClose(rsiValue(flat, 14), 50, 'alternating closes give RSI 50', 0.001);

// Hand-computed Wilder smoothing, period 3, closes 10,11,12,11,12,13:
// first three changes +1,+1,-1 give avgGain 2/3, avgLoss 1/3; after two
// more +1 changes avgGain is 23/27 and avgLoss 4/27, so RS is 23/4 and
// RSI is 100 - 100/6.75 = 85.19.
checkClose(rsiValue([10, 11, 12, 11, 12, 13], 3), 85.19, 'Wilder smoothing matches the hand calculation');

// Too few closes means no RSI.
check(rsiValue([100, 101, 102], 14), null, 'fewer than period+1 closes give no RSI');
check(rsiValue(null, 14), null, 'null input gives no RSI');

// A flat series has zero MACD, signal and histogram.
const flatSeries = Array.from({ length: 40 }, () => 100);
const flatMacd = macdValues(flatSeries);
checkClose(flatMacd.macd, 0, 'flat closes give MACD 0', 0.001);
checkClose(flatMacd.signal, 0, 'flat closes give signal 0', 0.001);
checkClose(flatMacd.histogram, 0, 'flat closes give histogram 0', 0.001);

// A steadily accelerating rise keeps the MACD line climbing, so it
// stays above its signal line. (A perfectly straight rise makes MACD
// settle at a constant, exactly on its signal, so it cannot test this.)
const risingMacd = macdValues(Array.from({ length: 60 }, (_, i) => 100 + (i * i) / 2));
check(risingMacd.macd > 0, true, 'rising closes give a positive MACD');
check(risingMacd.macd > risingMacd.signal, true, 'rising closes put MACD above its signal line');
checkClose(risingMacd.histogram, risingMacd.macd - risingMacd.signal, 'histogram is MACD minus signal', 0.001);

// Too few closes means no MACD.
check(macdValues(Array.from({ length: 30 }, (_, i) => 100 + i)), null, 'fewer than 34 closes give no MACD');
check(macdValues(null), null, 'null input gives no MACD');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
