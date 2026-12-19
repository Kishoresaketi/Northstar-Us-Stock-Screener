// Tests for Phase 10 UI/UX consistency pass (CSS tokens, focus,
// tabular numbers, labels, breakpoints, cache busts). No DOM needed:
// the pass is CSS + index.html attributes only, no behaviour change.
// Run: node tests/test_phase10_ui.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const styles = read('styles.css');
const profileCss = read('profile.css');
const fixes = read('fixes.css');
const search = read('search.css');
const html = read('index.html');
const app = read('app.js');
const allCss = styles + profileCss + fixes + search;

let checks = 0;
function check(cond, label) {
  checks++;
  assert.ok(cond, label);
}
function checkHas(haystack, needle, label) {
  checks++;
  assert.ok(haystack.includes(needle), `${label} (missing: ${needle})`);
}
function checkLacks(haystack, needle, label) {
  checks++;
  assert.ok(!haystack.includes(needle), `${label} (still present: ${needle})`);
}

// --- Design tokens defined once in styles.css :root ---
for (const token of ['--ink:#1a2234', '--muted:#5d6a7d', '--muted-2:#647069',
  '--body-2:#536059', '--surface:#fff', '--th-bg:#f7f9f6', '--row-line:#edf0ed',
  '--good-bg:#eef5e1', '--bad-bg:#fbeae9', '--warn-bg:#fffdf4',
  '--warn-line:#e7ddba', '--warn-ink:#6b5d1f', '--warn-accent:#c9a227',
  '--amber:#b7791f', '--placeholder:#7d8a81', '--radius-sm:3px',
  '--radius:5px', '--radius-lg:8px', '--radius-pill:15px']) {
  checkHas(styles, token, `token ${token} defined`);
}
// No self-referential or partial-hex token corruption from bulk swaps.
checkLacks(allCss, 'var(--surface)df4', 'no partial #fffdf4 corruption');
checkLacks(styles, '--surface:var(--surface)', 'surface token is a value');
checkLacks(styles, '--muted-2:var(--muted-2)', 'muted-2 token is a value');
// Repeated hard-coded colours now go through tokens.
for (const hex of ['#647069', '#64716a', '#536059', '#f7f9f6', '#edf0ed',
  '#eef5e1', '#fbeae9', '#89ad43']) {
  const outsideRoot = allCss.replace(/:root\{[^}]*\}/, '');
  checkLacks(outsideRoot, hex, `${hex} only in :root token`);
}

// --- Contrast: sub-4.5:1 muted greys are gone from text roles ---
for (const hex of ['#718078', '#7b8780', '#78837d', '#8a958e', '#98a39c',
  '#6e7b74', '#738078', '#65716a', '#94a39a', '#91a09a']) {
  checkLacks(allCss, hex, `low-contrast ${hex} removed`);
}

// --- Focus: one visible style, no drifted outline colours ---
checkHas(fixes, ':focus-visible { outline: 2px solid var(--accent)',
  'global focus-visible ring');
checkLacks(allCss, 'outline-color:var(--green)', 'no green focus drift');
checkLacks(allCss, 'outline-color: var(--green)', 'no green focus drift (spaced)');
checkHas(fixes, '.company-search:focus-within', 'search focus-within ring');

// --- Tables: tabular numbers + sticky header within scroll wraps ---
checkHas(fixes, 'font-variant-numeric: tabular-nums', 'tabular numbers');
checkHas(fixes, '.data-table-wrap thead th', 'sticky profile table header');
checkHas(fixes, '.data-panel thead th:first-child { z-index: 3',
  'sticky corner above both axes');
checkHas(styles, 'text-align:right', 'numeric columns right aligned (screener)');
checkHas(profileCss, 'position:sticky;left:0', 'sticky first column kept');

// --- Nav / anchors / view switching (standing rule) ---
checkHas(fixes, '.profile-section { scroll-margin-top: 16px; }',
  'anchor scroll offset');
checkHas(app, 'el.hidden = key !== name', 'showView hides every other view');
checkHas(app, 'window.scrollTo(0, 0)', 'showView scrolls to top');
for (const view of ['homeView', 'screenerMain', 'watchlistsView',
  'portfolioView', 'discoverView', 'profileView']) {
  checkHas(app, `'#${view}'`, `showView knows ${view}`);
}

// --- Controls: danger variant + mobile touch targets ---
checkHas(fixes, '.button-danger', 'danger button style');
checkHas(html, 'class="button button-danger" id="wlDeleteList"',
  'delete list is danger');
checkHas(html, 'class="button button-danger" id="portfolioClear"',
  'delete holdings is danger');
checkHas(fixes, '.icon-button { width: 40px; height: 40px; }',
  'mobile icon touch target');
checkHas(fixes, 'input, select, textarea { font-size: 16px; }',
  'mobile input size stops iOS zoom');
checkHas(fixes, '.market-strip { overflow-x: auto; }',
  'market strip scrolls, not clips');
checkHas(fixes, '.profile-head { grid-template-columns: 1fr; }',
  'profile head stacks on mobile');

// --- One breakpoint everywhere ---
const breakpoints = allCss.match(/@media\s*\(max-width:\s*(\d+)px\)/g) || [];
check(breakpoints.length >= 8, 'mobile breakpoints present');
check(breakpoints.every(b => b.includes('800px')),
  `single 800px breakpoint (got ${[...new Set(breakpoints)]})`);

// --- Labels on previously unlabelled inputs / icon buttons ---
for (const needle of ['id="stockSearchInput" autocomplete="off" aria-label=',
  'id="filterSearch" placeholder="Search filters" aria-label=',
  'id="configureColumnsBtn" title="Configure columns" aria-label=',
  'id="portfolioTicker" placeholder="Ticker, e.g. NVDA" maxlength="12" autocomplete="off" aria-label=',
  'id="portfolioShares" type="number" min="0" step="any" placeholder="Shares" aria-label=',
  'aria-label="Cost per share in dollars"']) {
  checkHas(html, needle, `labelled: ${needle.slice(0, 40)}`);
}

// --- Empty/loading states share one style; honesty wording intact ---
checkHas(fixes, '.view-empty, .research-empty, .peer-cmp-empty',
  'shared empty-state style');
checkHas(html, 'Assumptions, not reported data', 'DCF honesty badge intact');
checkHas(html, 'Prices delayed', 'delayed-prices label intact');
checkHas(html, 'a dash means the figure is not reported',
  'dash meaning intact');

// --- Cache busts for every changed stylesheet ---
checkHas(html, 'styles.css?v=16', 'styles cache bust v11');
checkHas(html, 'search.css?v=3', 'search cache bust v3');
checkHas(html, 'profile.css?v=16', 'profile cache bust v15');
checkHas(html, 'fixes.css?v=8', 'fixes cache bust v5');

checkHas(html, 'profile.css?v=16', 'profile cache bust v16');
checkHas(html, 'fixes.css?v=8', 'fixes cache bust v5');

console.log(`test_phase10_ui: ${checks} checks passed`);
