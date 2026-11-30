#!/usr/bin/env node
// Local verification for the US market calendar (Phase 3): NYSE holidays,
// early closes, weekends, and regular hours, all in America/New_York.
// Extracts the pure functions from app.js. No DOM, no network, no push.
//
// Run:  node tests/test_market_calendar.js
//
// NOTE: no 'use strict' here on purpose — the extracted functions are
// loaded with a direct eval in sloppy mode so their declarations land
// in this file's scope.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function extract(name) {
  let start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in app.js`);
  if (src.slice(start - 6, start) === 'async ') start -= 6;
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

function extractObjectLiteral(name) {
  // Returns the { ... } literal for `const NAME = { ... }`, so the caller
  // can eval it as an expression. (A const declared inside a direct eval
  // does not leak into this file's scope, so the literal is assigned here.)
  const start = src.indexOf(`const ${name} = `);
  if (start < 0) throw new Error(`const ${name} not found in app.js`);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(src.indexOf('{', start), i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

const MARKET_TZ = 'America/New_York';
const NYSE_HOLIDAYS = eval('(' + extractObjectLiteral('NYSE_HOLIDAYS') + ')');
const earlyStart = src.indexOf('const NYSE_EARLY_CLOSE = new Set([');
if (earlyStart < 0) throw new Error('NYSE_EARLY_CLOSE not found in app.js');
const arrayStart = src.indexOf('[', earlyStart);
const arrayEnd = src.indexOf(']', arrayStart);
const NYSE_EARLY_CLOSE = new Set(eval(src.slice(arrayStart, arrayEnd + 1)));
for (const name of ['etParts', 'nextTradingDay', 'marketStatusAt']) {
  eval(extract(name));
}

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, label);
}

// November is EST (UTC-5): 10:00 AM ET = 15:00 UTC.
function et(year, month, day, hour, minute) {
  // Build the instant from the ET wall time via a fixed EST/EDT offset.
  // November-March is EST (-05:00); April-October is EDT (-04:00).
  const offset = (month >= 4 && month <= 10) ? '-04:00' : '-05:00';
  return new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00${offset}`);
}

check(marketStatusAt(et(2026, 11, 27, 10, 0)).state, 'open', 'Friday after Thanksgiving is a regular trading day');
check(marketStatusAt(et(2026, 11, 27, 10, 0)).label, 'Market open · Closes 4:00 PM ET', 'regular close label');
check(marketStatusAt(et(2026, 11, 26, 10, 0)).state, 'closed', 'Thanksgiving is closed');
check(marketStatusAt(et(2026, 11, 26, 10, 0)).label, 'Market closed · Thanksgiving Day', 'Thanksgiving label');
check(marketStatusAt(et(2026, 11, 28, 10, 0)).state, 'closed', 'Saturday is closed');
check(marketStatusAt(et(2026, 11, 28, 10, 0)).label, 'Market closed · Weekend', 'weekend label');
check(marketStatusAt(et(2026, 7, 3, 10, 0)).state, 'closed', 'Independence Day (observed) is closed');
check(marketStatusAt(et(2026, 12, 25, 10, 0)).state, 'closed', 'Christmas Day is closed');
check(marketStatusAt(et(2026, 11, 25, 12, 0)).state, 'open', 'day before Thanksgiving is open before the 1 PM early close');
check(marketStatusAt(et(2026, 11, 25, 12, 0)).label, 'Market open · Closes 1:00 PM ET', 'early close label');
check(marketStatusAt(et(2026, 11, 25, 14, 0)).state, 'post', 'after the early close the market is closed');
check(marketStatusAt(et(2026, 11, 25, 14, 0)).label, 'Market closed · Opens Fri 9:30 AM ET', 'next trading day skips Thanksgiving');
check(marketStatusAt(et(2026, 11, 30, 8, 0)).state, 'pre', 'before the open is pre-market');
check(marketStatusAt(et(2026, 11, 30, 8, 0)).label, 'Market opens 9:30 AM ET', 'pre-market label');
check(marketStatusAt(et(2026, 11, 30, 16, 30)).state, 'post', 'after 4 PM is post-market');
check(marketStatusAt(et(2027, 1, 1, 10, 0)).state, 'closed', '2027 New Year\'s Day is closed');
check(marketStatusAt(et(2027, 3, 26, 10, 0)).label, 'Market closed · Good Friday', '2027 Good Friday label');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
