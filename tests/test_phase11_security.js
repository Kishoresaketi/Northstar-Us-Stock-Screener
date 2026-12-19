// Phase 11 security fixes, client side: stored/imported state
// normalizers, CSV formula-injection neutralization, Wikipedia URL
// allowlist, clear-all peerGroups, import/fan-out caps, cache busts.
// Run: node tests/test_phase11_security.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkDeep(actual, expected, label) {
  checks++;
  assert.deepStrictEqual(actual, expected, label);
}
function checkHas(text, needle, label) {
  checks++;
  assert.ok(String(text).includes(needle), `${label} (missing "${needle}")`);
}
function checkLacks(text, needle, label) {
  checks++;
  assert.ok(!String(text).includes(needle), `${label} (found "${needle}")`);
}

const wlSrc = fs.readFileSync(path.join(ROOT, 'watchlist.js'), 'utf8');
const wl = (() => eval(wlSrc + `
;({ normalizeWatchlists, validateWatchlistImport, normalizePriceAlerts,
    normalizeFundAlerts, normalizePortfolio, normalizeNotifications,
    normalizeScreens, WL_IMPORT_MAX_BYTES, WL_MAX_ALERTS })`))();

const XSS = '"><svg onload=alert(1)>';

// --- Price alerts: corrupt entries dropped, bad ids regenerated ---
{
  const out = wl.normalizePriceAlerts([
    { id: 'a123', ticker: 'AAPL', side: 'above', price: 150.5, triggered: false, createdAt: 7 },
    { id: XSS, ticker: 'MSFT', side: 'below', price: '200', triggered: true, createdAt: 8 },
    { id: 'x', ticker: 'NVDA', side: XSS, price: 10 },
    { id: 'y', ticker: 'NVDA', side: 'above', price: XSS },
    { id: 'z', ticker: XSS, side: 'above', price: 10 },
    null, 'junk', { ticker: 'AMD', side: 'above', price: -1 },
  ]);
  check(out.length, 2, 'price alerts: only valid entries survive');
  check(out[0].id, 'a123', 'valid alert id preserved');
  check(out[0].price, 150.5, 'valid price preserved');
  check(/^[A-Za-z0-9_-]+$/.test(out[1].id), true, 'xss alert id regenerated');
  check(out[1].price, 200, 'string price coerced to number (toFixed safe)');
  checkDeep(wl.normalizePriceAlerts('not an array'), [], 'non-array alerts -> []');
  checkDeep(wl.normalizePriceAlerts(null), [], 'null alerts -> []');
  const many = Array.from({ length: 600 }, (_, i) => (
    { id: `a${i}`, ticker: 'AAPL', side: 'above', price: 1 }));
  check(wl.normalizePriceAlerts(many).length, wl.WL_MAX_ALERTS, 'alert count capped');
}

// --- Fundamental alerts ---
{
  const out = wl.normalizeFundAlerts([
    { id: 'f1', ticker: 'AAPL', metric: 'roe', side: 'above', value: 15, triggered: false, createdAt: 1 },
    { id: XSS, ticker: 'MSFT', metric: 'roe', side: 'below', value: 5 },
    { id: 'f3', ticker: 'MSFT', metric: XSS, side: 'below', value: 5 },
    { id: 'f4', ticker: 'MSFT', metric: 'roe', side: 'sideways', value: 5 },
    { id: 'f5', ticker: 'MSFT', metric: 'roe', side: 'below', value: 'x' },
  ]);
  check(out.length, 2, 'fund alerts: only valid entries survive');
  check(/^[A-Za-z0-9_-]+$/.test(out[1].id), true, 'xss fund alert id regenerated');
}

// --- Portfolio ---
{
  const out = wl.normalizePortfolio([
    { ticker: 'AAPL', shares: 10, cost: 150, date: '2024-01-02' },
    { ticker: 'MSFT', shares: XSS, cost: 10 },
    { ticker: 'NVDA', shares: 5, cost: 100, date: XSS },
    { ticker: 'AAPL', shares: 12, cost: 155 },
    'junk',
  ]);
  check(out.length, 2, 'portfolio: invalid dropped, duplicate last-wins');
  check(out[0].shares, 12, 'portfolio duplicate replaced');
  check('date' in out[1], false, 'bad purchase date dropped, holding kept');
  checkDeep(wl.normalizePortfolio({}), [], 'non-array portfolio -> []');
}

// --- Notifications ---
{
  const out = wl.normalizeNotifications([
    { id: 'n1', text: 'AAPL is above $150.00', at: 5, read: false },
    { id: XSS, text: 'x'.repeat(900), at: 'bad', read: 'yes' },
    { id: 'n3', text: 42 },
    null,
  ]);
  check(out.length, 2, 'notifications: only text entries survive');
  check(/^[A-Za-z0-9_-]+$/.test(out[1].id), true, 'xss notification id regenerated');
  check(out[1].text.length, 500, 'notification text capped');
  check(out[1].read, false, 'non-boolean read -> false');
}

// --- Screens ---
{
  const out = wl.normalizeScreens([
    { name: 'Cheap quality', savedAt: 9, state: {
      cap: 'large', peMax: 20, query: 'apple', sort: 'cap-desc',
      evil: XSS, advanced: { type: 'group', op: 'or', children: [
        { type: 'rule', field: 'roeNum', op: '>=', value: 0.15, value2: null },
        { type: 'rule', field: XSS, op: '>=', value: 1 },
        { type: 'rule', field: 'peNum', op: XSS, value: 1 },
        { type: 'group', op: 'and', children: [
          { type: 'rule', field: 'capNum', op: 'between', value: 'x', value2: 5 }] },
      ] } } },
    { name: '', state: {} },
    { name: 42, state: {} },
    'junk',
    { name: 'No state' },
  ]);
  check(out.length, 2, 'screens: only named entries survive');
  check(out[0].state.cap, 'large', 'screen state preserved');
  check('evil' in out[0].state, false, 'unknown screen state key dropped');
  const adv = out[0].state.advanced;
  check(adv.op, 'or', 'advanced group op preserved');
  check(adv.children.length, 2, 'invalid advanced rules dropped');
  check(adv.children[0].value, 0.15, 'advanced rule value preserved');
  check(adv.children[1].children[0].value, null, 'non-numeric rule value -> null (inert)');
  checkDeep(out[1].state.advanced, { type: 'group', op: 'and', children: [] },
    'missing advanced tree -> empty group');
  // Deeply nested corrupt tree cannot recurse without bound.
  let deep = { type: 'rule', field: 'peNum', op: '>', value: 1 };
  for (let i = 0; i < 500; i++) deep = { type: 'group', op: 'and', children: [deep] };
  const deepOut = wl.normalizeScreens([{ name: 'deep', state: { advanced: deep } }]);
  check(deepOut.length, 1, 'deep advanced tree normalized without crash');
}

// --- Watchlist ids + import id regeneration / caps ---
{
  const state = wl.normalizeWatchlists({ activeId: XSS, lists: [
    { id: XSS, name: 'Evil', tickers: ['AAPL'], columns: ['price'], notes: {} },
    { id: 'good-id', name: 'Good', tickers: ['MSFT'], columns: ['price'], notes: {} },
  ] }, []);
  for (const list of state.lists) {
    check(/^[A-Za-z0-9_-]+$/.test(list.id), true, `list id is a plain token (${list.id})`);
  }
  const imported = wl.validateWatchlistImport({
    version: 1,
    watchlists: { lists: [{ id: XSS, name: 'Imported', tickers: ['AAPL'] }] },
    portfolio: [{ ticker: 'AAPL', shares: 1, cost: 1 }],
    fundAlerts: [{ id: XSS, ticker: 'AAPL', metric: 'roe', side: 'above', value: 10 }],
  }, new Set(['AAPL']));
  check(imported.fundAlerts[0].id, 'imported-1', 'imported fund alert id regenerated');
  for (const list of imported.state.lists) {
    check(/^[A-Za-z0-9_-]+$/.test(list.id), true, 'imported list id is a plain token');
  }
  const big = wl.validateWatchlistImport({
    version: 1, watchlists: null,
    portfolio: Array.from({ length: 1500 }, () => ({ ticker: 'AAPL', shares: 1, cost: 1 })),
    fundAlerts: Array.from({ length: 900 }, () => (
      { ticker: 'AAPL', metric: 'roe', side: 'above', value: 1 })),
  }, new Set(['AAPL']));
  check(big.fundAlerts.length, 500, 'import fund alerts capped');
  check(big.errors.some(e => e.includes('only the first')), true,
    'import cap reported in errors');
  check(wl.WL_IMPORT_MAX_BYTES, 2000000, 'import file cap is 2 MB');
}

// --- CSV formula injection: app.js csvCell + peer-compare peerCsvCell ---
{
  const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const start = appSrc.indexOf('function csvCell');
  const end = appSrc.indexOf('\n}\n', start) + 3;
  const csvCell = (() => eval(appSrc.slice(start, end) + ';csvCell'))();
  check(csvCell('=2+5'), "'=2+5", 'csv = neutralized');
  check(csvCell('+2+5'), "'+2+5", 'csv + neutralized');
  check(csvCell('-2+5'), "'-2+5", 'csv - text neutralized');
  check(csvCell('@SUM(A1)'), "'@SUM(A1)", 'csv @ neutralized');
  check(csvCell('\t=2+5'), "'\t=2+5", 'csv tab-then-= neutralized');
  check(csvCell(' =2+5'), "' =2+5", 'csv space-then-= neutralized');
  check(csvCell(-42.5), '-42.5', 'csv negative number stays numeric');
  check(csvCell(42), '42', 'csv number stays numeric');
  check(csvCell('Apple Inc.'), 'Apple Inc.', 'csv plain text unchanged');
  check(csvCell('AT&T'), 'AT&T', 'csv ampersand text unchanged');
  check(csvCell(null), '', 'csv null blank');
  check(csvCell('a,b'), '"a,b"', 'csv comma quoted');

  const peerSrc = fs.readFileSync(path.join(ROOT, 'peer-compare.js'), 'utf8');
  const peer = (() => eval(peerSrc + ';({ peerCompareCsv, peerCsvCell })'))();
  check(peer.peerCsvCell('=cmd'), "'=cmd", 'peer csv = neutralized');
  check(peer.peerCsvCell(-1.5), '-1.5', 'peer csv negative number numeric');
  const csv = peer.peerCompareCsv(
    { subject: 'AAPL', subjectName: '=HYPERLINK("x")', generatedDate: '2026-12-13',
      peerSymbols: ['MSFT'] },
    [{ symbol: 'AAPL', name: '@evil', periodLabel: 'TTM', values: { pe: -3 } }],
    ['pe']);
  checkHas(csv, "'@evil", 'peer csv company name neutralized');
  checkHas(csv, ',-3', 'peer csv negative metric stays numeric');
}

// --- Wikipedia URL allowlist (profile.js descriptionState) ---
{
  const profileSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
  const start = profileSrc.indexOf('function descriptionState');
  const end = profileSrc.indexOf('\nlet companyDescData', start);
  const api = (() => eval(profileSrc.slice(start, end)
    + ';({ descriptionState })'))();
  const urlOf = value => api.descriptionState({ extract: 'T.', url: value }).url;
  check(urlOf('https://en.wikipedia.org/wiki/Apple_Inc.'),
    'https://en.wikipedia.org/wiki/Apple_Inc.', 'wikipedia https allowed');
  check(urlOf('https://wikipedia.org/wiki/X'),
    'https://wikipedia.org/wiki/X', 'bare wikipedia host allowed');
  for (const bad of ['javascript:alert(1)', 'http://en.wikipedia.org/wiki/X',
    'https://en.wikipedia.org.evil.com/wiki/X', 'https://evilwikipedia.org/wiki/X',
    'https://user:pass@en.wikipedia.org/wiki/X', 'https://en.wikipedia.org:8443/wiki/X',
    '//en.wikipedia.org/wiki/X', 'not a url', '', null, 42]) {
    check(urlOf(bad), null, `wikipedia url rejected: ${bad}`);
  }
  const state = api.descriptionState({ extract: 'Text.', url: 'javascript:alert(1)' });
  check(state.url, null, 'descriptionState drops bad url, keeps text');
  check(state.text, 'Text.', 'descriptionState keeps extract');
}

// --- Source-level pins: clear-all, caps, escaping, CSSOM, busts ---
{
  const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const profileSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  checkHas(appSrc, "peerGroups: 'northstar.v1.peerGroups'",
    'clear-all includes peerGroups key');
  checkHas(appSrc, '[...Object.values(LS_KEYS),',
    'clear-all removes every LS_KEYS entry plus volume keys');
  checkHas(appSrc, 'file.size > WL_IMPORT_MAX_BYTES',
    'import file-size cap checked before parse');
  checkHas(appSrc, 'WL_QUOTE_REFRESH_CAP = 100', 'quote refresh fan-out cap');
  checkHas(appSrc, 'Live quote refresh covers the first',
    'quote refresh cap noted in UI');
  checkHas(appSrc, 'escapeHtml(a.side)', 'alert side escaped at render');
  checkHas(appSrc, 'escapeHtml(a.id)', 'alert id escaped at render');
  checkHas(appSrc, 'escapeHtml(r.shares)', 'portfolio shares escaped at render');
  checkHas(appSrc, 'normalizePriceAlerts(lsGet', 'alerts normalized on load');
  checkHas(appSrc, 'normalizeFundAlerts(lsGet', 'fund alerts normalized on load');
  checkHas(appSrc, 'normalizePortfolio(lsGet', 'portfolio normalized on load');
  checkHas(appSrc, 'normalizeNotifications(lsGet', 'notifications normalized on load');
  checkHas(appSrc, 'normalizeScreens(lsGet', 'screens normalized on load');
  checkLacks(appSrc, 'style="', 'app.js generates no inline style attributes');
  checkLacks(profileSrc, 'style="', 'profile.js generates no inline style attributes');
  checkHas(appSrc, '.style.width', 'breadth widths via CSSOM');
  checkHas(profileSrc, '.style.background', 'peer swatches via CSSOM');
  checkHas(html, 'watchlist.js?v=4', 'watchlist cache bust');
  checkHas(html, 'app.js?v=33', 'app cache bust');
  checkHas(appSrc, "'peer-compare.js?v=3'", 'peer-compare cache bust');
  checkHas(appSrc, "'profile.js?v=38'", 'profile cache bust');

  checkHas(appSrc, "'peer-compare.js?v=3'", 'peer-compare cache bust');
  checkHas(appSrc, "'profile.js?v=38'", 'profile cache bust');
}

console.log(`test_phase11_security.js: ${checks} checks passed`);
