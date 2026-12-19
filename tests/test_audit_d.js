// Audit D: portfolio/CSV safety, accessibility, performance and
// local-storage disclosure pins. Contrast is computed, not asserted
// from memory. Run: node tests/test_audit_d.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(ROOT, name), 'utf8');
const html = read('index.html');
const app = read('app.js');
const css = read('readability.css');
const privacy = read('privacy.html');

let checks = 0;
function has(text, needle, label) {
  checks++;
  assert.ok(text.includes(needle), `${label} (missing: ${needle.slice(0, 80)})`);
}
function lacks(text, needle, label) {
  checks++;
  assert.ok(!text.includes(needle), `${label} (unexpected: ${needle.slice(0, 80)})`);
}

// --- Contrast (WCAG 2.2 AA: 4.5:1 text, 3:1 non-text UI) ---
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const textPairs = [
  ['#43566e', '#f4f7fb', 'Classic muted on canvas'],
  ['#4b6179', '#ffffff', 'Classic placeholder on white'],
  ['#ffffff', '#4338ca', 'Classic accent button text'],
  ['#046c4e', '#f1f5fa', 'Classic positive on alt row'],
  ['#9b1c1c', '#e2ecf8', 'Classic negative on hover row'],
  ['#aebdd0', '#0a1428', 'V2 muted on panel'],
  ['#5ed6a5', '#27436e', 'V2 positive on selected row'],
  ['#fca5a5', '#27436e', 'V2 negative on selected row'],
  ['#b9c6d8', '#27436e', 'V2 muted on selected row'],
];
for (const [fg, bg, label] of textPairs) {
  checks++;
  assert.ok(ratio(fg, bg) >= 4.5, `${label}: ${ratio(fg, bg).toFixed(2)}:1 < 4.5:1`);
}
const uiPairs = [
  ['#64748b', '#ffffff', 'Classic input border (--hc-border)'],
  ['#5b7296', '#121c2e', 'V2 input border (--hc-border)'],
  ['#1d4ed8', '#f4f7fb', 'Classic focus ring'],
  ['#7dd3fc', '#0b1220', 'V2 focus ring'],
];
for (const [fg, bg, label] of uiPairs) {
  checks++;
  assert.ok(ratio(fg, bg) >= 3, `${label}: ${ratio(fg, bg).toFixed(2)}:1 < 3:1`);
}
has(css, 'input,select,textarea{border-color:var(--hc-border)}',
  'input borders use the >=3:1 token, not --line');

// --- Keyboard / labels / live regions ---
has(html, 'id="skipLink"', 'skip link present');
has(css, '.skip-link:focus{top:12px}', 'skip link visible on focus');
lacks(html, 'id="portfolioCsv" accept=".csv,text/csv" hidden',
  'CSV file input is not hidden from keyboard');
lacks(html, 'id="wlImport" accept=".json,application/json" hidden',
  'JSON file input is not hidden from keyboard');
has(css, '.file-import:focus-within{outline:3px solid var(--hc-focus)',
  'file import label shows focus');
has(html, 'id="portfolioMessage" role="status" aria-live="polite"',
  'portfolio messages announced');
has(html, 'id="portfolioPerformance" aria-live="polite"',
  'portfolio performance announced');
has(html, 'role="img" aria-labelledby="chartTitle chartSummary"',
  'price chart has an accessible name and summary');
has(html, 'id="chartSummary" aria-live="polite"', 'chart summary announced');
has(html, 'id="toast" hidden role="status" aria-live="polite"', 'toast announced');
has(app, "aria-pressed=\"${favorites.has(s.ticker)}\"", 'star toggle exposes pressed state');
has(app, "el.setAttribute('aria-current', 'page')", 'nav exposes current page');
has(app, "event.key === 'Escape' && !popoverEl.hidden", 'Escape closes popover');
has(app, 'popoverOpener.focus()', 'focus returns to popover opener');
has(css, '.row-button{min-width:24px;min-height:24px}', '24px target minimum (2.5.8)');
has(html, 'role="region" aria-label="Portfolio table, scrollable"',
  'portfolio table region keyboard-scrollable');
has(html, 'role="tablist"', 'profile groups use a complete tab pattern');

// --- Performance: indexed lookups, no redundant icon scans ---
has(app, 'function stockByTicker(ticker)', 'ticker index exists');
lacks(app, 'stocks.find(s => s.ticker === ticker)', 'no per-ticker universe scan in watchlist');
const renderPortfolio = app.slice(app.indexOf('function renderPortfolio()'),
  app.indexOf("document.querySelector('#portfolioPerfSwitch')"));
lacks(renderPortfolio, 'lucide.createIcons()', 'portfolio render skips whole-DOM icon scan');
has(app, 'renderPortfolioPerformance(holdings, portfolioRows(holdings, stocks).rows, ++pfRenderSeq)',
  'performance window switch re-renders only the panel');

// --- CSV / portfolio safety wiring ---
has(app, "'ticker,shares,cost,date'", 'portfolio CSV export carries header and date');
has(app, "'No holdings to download yet.'",
  'empty CSV download explains itself');
has(app, 'event.target.value = \'\'; // reset first',
  'CSV input resets before validation so same file can be re-picked');
has(app, 'never a bare "price"',
  'price column is never treated as cost (comment pin)');

// --- Local-storage disclosure ---
has(privacy, 'anyone who can use that profile can see and export',
  'privacy page warns about shared browser profiles');
has(privacy, 'Exported JSON and CSV files are also unencrypted',
  'privacy page warns exports are unencrypted');
has(privacy, 'volume-scanner symbols and alerts',
  'privacy page enumerates volume-scanner storage');
has(html, 'Anyone who can use this browser profile can see and export these holdings',
  'portfolio view carries the same warning');
has(app, "'northstar.v1.volumeAlerts', 'northstar.v1.volumeSymbols'",
  'clear-all removes volume-scanner keys');
has(app, 'could not save your data (storage full or blocked)',
  'storage failure is surfaced, not silent');

console.log(`test_audit_d.js: ${checks} checks passed`);
