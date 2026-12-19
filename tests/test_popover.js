#!/usr/bin/env node
// Local verification for the batch 2j popover race (fix 2) and the
// debounced advanced-value refilter (fix 5). The popover is driven
// through a minimal DOM stub: the bug was that the click that opened a
// popover bubbled to the document handler, which saw a detached target
// (lucide replaced the icon inside the opener button) and closed the
// popover in the same click, so Configure columns never opened.
//
// Run:  node tests/test_popover.js
//
// NOTE: no 'use strict' here on purpose — the extracted functions are
// loaded with a direct eval in sloppy mode so their declarations land
// in this file's scope.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function extractFunction(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in app.js`);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}
function extractBlock(marker) {
  const start = src.indexOf(marker);
  if (start < 0) throw new Error(`"${marker}" not found in app.js`);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) {
        // The handler body ends here; the call itself ends with a
        // ')' right after (possibly over whitespace).
        let end = i + 1;
        while (end < src.length && /\s/.test(src[end])) end++;
        if (src[end] === ')') end++;
        return src.slice(start, end);
      }
    }
  }
  throw new Error(`unbalanced braces after "${marker}"`);
}

function extractArrayLiteral(name) {
  const start = src.indexOf(`const ${name} = [`);
  if (start < 0) throw new Error(`const ${name} not found in app.js`);
  let i = src.indexOf('[', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '[') depth++;
    else if (src[i] === ']') { depth--; if (depth === 0) return src.slice(src.indexOf('[', start), i + 1); }
  }
  throw new Error(`unbalanced brackets in ${name}`);
}
const PERCENT_FIELD_KEYS = eval('(' + extractArrayLiteral('PERCENT_FIELD_KEYS') + ')');

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, label);
}

// --- Minimal DOM stub ---
let popoverSuppressClose = false;
let popoverOpener = null;
class HTMLElement {}
const insideTarget = { closest: () => null };
const outsideTarget = { closest: () => null };
const openerTarget = { closest: (sel) => (sel === '[data-popover-opener]' ? {} : null) };
let popoverEl = {
  hidden: true,
  innerHTML: '',
  contains: (target) => target === insideTarget,
};
const lucide = { createIcons() {} };
const document = {
  listeners: {},
  activeElement: null,
  contains: () => false,
  addEventListener(type, fn) { this.listeners[type] = fn; },
  querySelector: () => null,
};

for (const name of ['closePopover', 'openPopover']) eval(extractFunction(name));
// The document click handler is an anonymous arrow function; extract
// the whole addEventListener call so it registers on the stub.
eval(extractBlock("document.addEventListener('click', event => {"));
const docClick = document.listeners.click;
assert(typeof docClick === 'function', 'the document click handler is registered');

function fakeEvent(target) { return { target }; }

// --- Fix 2: the opening click must not close the popover ---
check(popoverEl.hidden, true, 'popover starts hidden');
openPopover('<p>columns</p>');
check(popoverEl.hidden, false, 'openPopover shows the popover');
// The click that opened it is still bubbling; its target was detached
// by lucide.createIcons(), so closest() finds no opener. The popover
// must survive this click.
docClick(fakeEvent(outsideTarget));
check(popoverEl.hidden, false, 'the opening click does not close the popover');
// A later click outside closes it.
docClick(fakeEvent(outsideTarget));
check(popoverEl.hidden, true, 'a later click outside closes the popover');
// A click inside never closes it.
openPopover('<p>columns</p>');
docClick(fakeEvent(insideTarget));
check(popoverEl.hidden, false, 'a click inside the popover does not close it');
docClick(fakeEvent(insideTarget));
check(popoverEl.hidden, false, 'a second click inside still does not close it');
// A click on another opener does not close it either.
docClick(fakeEvent(openerTarget));
check(popoverEl.hidden, false, 'a click on an opener does not close the popover');
closePopover();
check(popoverEl.hidden, true, 'closePopover hides it and empties it');
check(popoverEl.innerHTML, '', 'closePopover empties the popover');

// --- Fix 5: the advanced value change handler must debounce ---
// setAdvancedValue with debounce=true schedules the refilter instead
// of running it synchronously: a refilter re-renders the pills, and
// a synchronous one on blur would detach the pill under the mouse
// between mousedown and click, swallowing the first click.
let refilterCalls = 0;
function refilter() { refilterCalls++; }
function resetPresetSelect() {}
let advTimer = null;
const ruleNode = { field: 'peNum', value: null, value2: null };
function advancedNodeAtPath() { return ruleNode; }
eval(extractFunction('setAdvancedValue'));
eval(extractFunction('ruleValueFromInput'));
eval(extractFunction('isPercentField'));
setAdvancedValue('0', 'value', '15', true);
check(ruleNode.value, 15, 'debounced set stores the value');
check(refilterCalls, 0, 'debounced set does not refilter synchronously');
setAdvancedValue('0', 'value', '20', false);
check(refilterCalls, 1, 'immediate set refilters synchronously');
// The wiring: the change handler for value inputs passes true.
check(src.includes("setAdvancedValue(value.dataset.advValue, 'value', value.value, true)"), true, 'the value change handler debounces');
check(src.includes("setAdvancedValue(value2.dataset.advValue2, 'value2', value2.value, true)"), true, 'the value2 change handler debounces');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
