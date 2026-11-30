// Tests for the market-breadth math (Phase 9).
// Run: node tests/test_breadth.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function extractFunction(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in app.js`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

eval(extractFunction('marketBreadth'));

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}

const stocks = [
  { ticker: 'A', changeNum: 1.5 },
  { ticker: 'B', changeNum: -0.5 },
  { ticker: 'C', changeNum: 0 },
  { ticker: 'D', changeNum: 2.0 },
  { ticker: 'E', changeNum: -3.0 },
  { ticker: 'F', changeNum: null },
  { ticker: 'G' },
];
const b = marketBreadth(stocks);
check(b.up, 2, 'positive changes count as advancing');
check(b.down, 2, 'negative changes count as declining');
check(b.flat, 1, 'a zero change counts as unchanged');
check(b.missing, 2, 'a null or absent change counts as missing, never as flat');
check(b.total, 7, 'total counts every stock');

// A day when everything rises.
const allUp = marketBreadth([{ changeNum: 0.1 }, { changeNum: 5 }, { changeNum: 0.01 }]);
check(allUp.up, 3, 'all rising gives all advancing');
check(allUp.down, 0, 'all rising gives no declining');
check(allUp.flat, 0, 'all rising gives no unchanged');
check(allUp.missing, 0, 'all rising gives no missing');

// No data at all.
const empty = marketBreadth([]);
check(empty.up, 0, 'empty input gives no advancing');
check(empty.total, 0, 'empty input gives total zero');
const nulled = marketBreadth(null);
check(nulled.total, 0, 'null input gives total zero');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
