// Phase 11 data-accuracy fixes, client side: missing figures render
// as a dash (never 0/NaN/'null'/'undefined'), DCF missing net debt or
// growth is unavailable (never zero-filled), freshness labels carry a
// full date + source + period, and the summary Last-Modified date is
// labelled as a file date.
// Run: node tests/test_phase11_data.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');

let checks = 0;
function check(actual, expected, label) {
  checks++;
  assert.strictEqual(actual, expected, `${label} (got ${actual}, want ${expected})`);
}
function checkHas(text, needle, label) {
  checks++;
  assert.ok(String(text).includes(needle), `${label} (missing "${needle}")`);
}
function checkLacks(text, needle, label) {
  checks++;
  assert.ok(!String(text).includes(needle), `${label} (found "${needle}")`);
}

function extract(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}
function loadFns(file, names) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const body = names.map(n => extract(src, n)).join('\n');
  return new Function(`${body}\nreturn { ${names.join(', ')} };`)();
}

// --- Profile formatters: missing is a dash, real zero is zero ---
{
  const f = loadFns('profile.js', ['fin', 'currencyOf', 'currencyUnitLabel', 'money', 'escapeHtml', 'fmtMillions',
    'fmtCap', 'fmtPct', 'fmtSignedPct', 'fmtNum', 'fmtDollars', 'fmtDays',
    'fmtShares', 'fmtSignedShares', 'profileFreshnessLabel']);
  for (const bad of [null, undefined, NaN, Infinity, '12', {}]) {
    check(f.money(bad), '—', `money(${String(bad)}) is a dash`);
    check(f.fmtCap(bad), '—', `fmtCap(${String(bad)}) is a dash`);
    check(f.fmtPct(bad), '—', `fmtPct(${String(bad)}) is a dash`);
    check(f.fmtNum(bad), '—', `fmtNum(${String(bad)}) is a dash`);
    check(f.fmtShares(bad), '—', `fmtShares(${String(bad)}) is a dash`);
  }
  check(f.money(0), '$0', 'reported zero money stays zero');
  check(f.fmtPct(0), '0.0%', 'reported zero pct stays zero');
  check(f.escapeHtml(null), '—', 'escapeHtml(null) is a dash, not "null"');
  check(f.escapeHtml(undefined), '—', 'escapeHtml(undefined) is a dash');
  check(f.escapeHtml(NaN), '—', 'escapeHtml(NaN) is a dash');
  check(f.escapeHtml('<b>'), '&lt;b&gt;', 'escapeHtml still escapes markup');

  // Freshness: full date + source + period; stale snapshots say so.
  const asOf = Math.floor(Date.UTC(2026, 10, 17) / 1000);
  const fresh = f.profileFreshnessLabel(
    { asOf, source: 'SEC EDGAR', metrics: { period_label: 'Q4 FY2026' } },
    asOf + 5 * 86400);
  checkHas(fresh, 'Financials built Nov 17, 2026', 'full build date shown');
  checkHas(fresh, 'Source: SEC EDGAR', 'source shown');
  checkHas(fresh, 'Reporting period: Q4 FY2026', 'period shown');
  checkLacks(fresh, 'stale', 'fresh snapshot not called stale');
  const stale = f.profileFreshnessLabel(
    { asOf, source: 'SEC EDGAR', metrics: {} }, asOf + 90 * 86400);
  checkHas(stale, 'stale snapshot, 90 days old', 'stale snapshot dated in words');
  checkHas(stale, 'Reporting period: not stored', 'missing period stated');
  checkHas(f.profileFreshnessLabel({}, asOf), 'build date unknown',
    'missing asOf is unknown, not epoch');
}

// --- App formatters ---
{
  const f = loadFns('app.js', ['escapeHtml', 'fin', 'fmtCap', 'fmtMoney']);
  check(f.fmtCap(null), '—', 'app fmtCap(null) dash');
  check(f.fmtCap(NaN), '—', 'app fmtCap(NaN) dash');
  check(f.fmtMoney(undefined), '—', 'app fmtMoney(undefined) dash');
  check(f.fmtMoney(0), '$0.00', 'app fmtMoney(0) stays zero');
  check(f.escapeHtml(null), '—', 'app escapeHtml(null) dash');
}

// --- DCF: missing net debt / growth never zero-filled ---
{
  const f = loadFns('dcf.js', ['dcfEnterpriseValueBreakdown', 'dcfEnterpriseValue', 'dcfTerminalWarning', 'dcfPerShare',
    'impliedGrowthRate', 'medianValue', 'dcfScenarios']);
  const base = { fcf: 100, years: 5, growthRate: 0, discountRate: 0.10,
    terminalGrowth: 0, shares: 100 };
  check(f.dcfPerShare({ ...base, netDebt: null }), null,
    'missing net debt -> no per-share value');
  check(f.dcfPerShare({ ...base, netDebt: 0 }) != null, true,
    'reported zero net debt still computes');
  const noDebt = f.dcfScenarios({ fcf: 100, shares: 100, netDebt: null,
    price: 8, growth: 0.05, peerPes: [] });
  check(noDebt.missing.includes('net debt'), true, 'net debt named missing');
  check(noDebt.base, null, 'no base case without net debt');
  const noGrowth = f.dcfScenarios({ fcf: 100, shares: 100, netDebt: 0,
    price: 8, growth: null, peerPes: [] });
  check(noGrowth.missing.includes('revenue growth'), true,
    'missing growth named, not 0%');
  check(noGrowth.base, null, 'no base case without growth');
  const userGrowth = f.dcfScenarios({ fcf: 100, shares: 100, netDebt: 0,
    price: 8, growth: null, baseGrowth: 0.05, peerPes: [] });
  check(userGrowth.base != null, true,
    'explicit user growth assumption still runs');
  check(f.impliedGrowthRate({ fcf: 100, shares: 100, netDebt: null,
    price: 8, discountRate: 0.10, terminalGrowth: 0.025 }), null,
    'reverse DCF needs net debt');
}

// --- api-client: updatedAt is honest (null, never epoch / now) ---
{
  const src = fs.readFileSync(path.join(ROOT, 'api-client.js'), 'utf8');
  const makeApi = fetchImpl => {
    const window = { location: { search: '?static=1', hostname: 'x.github.io' } };
    return new Function('window', 'fetch',
      `${src}\nreturn NorthstarAPI;`)(window, fetchImpl);
  };
  const jsonResponse = body => Promise.resolve({
    ok: true, json: () => Promise.resolve(body),
  });
  (async () => {
    let api = makeApi(() => jsonResponse(
      { symbol: 'AAA', price: 1, changePercent: 0 }));
    let out = await api.quotes(['AAA']);
    check(out.updatedAt, null, 'quote without generatedAt -> updatedAt null');
    api = makeApi(() => jsonResponse(
      { symbol: 'AAA', price: 1, changePercent: 0, generatedAt: 12345 }));
    out = await api.quotes(['AAA']);
    check(out.updatedAt, 12345, 'quote generatedAt carried through');
    api = makeApi(() => jsonResponse({ symbol: 'AAA', price: 1 }));
    out = await api.fundamentals(['AAA']);
    check(out.updatedAt, null,
      'static fundamentals updatedAt null, not Date.now()');

    // --- Source pins: labels and removed zero-fills ---
    const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    const profileSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    checkHas(appSrc, 'Summary file dated', 'summary labelled as file date');
    checkHas(appSrc, 'file date, not a filing date', 'file-date caveat stated');
    checkLacks(appSrc, 'summaryAsOf', 'old summaryAsOf name gone');
    checkLacks(profileSrc, 'entry.filers || 0', 'filers never zero-filled');
    checkHas(profileSrc, 'An unknown number of', 'unknown filers wording');
    checkLacks(profileSrc, 'm.growth || 0', 'valuation growth never zero-filled');
    checkLacks(profileSrc, 'toLocaleTimeString([], { hour:',
      'no time-only profile timestamp');
    checkHas(html, 'app.js?v=33', 'app cache bust v22');
    checkHas(html, 'api-client.js?v=5', 'api-client cache bust v4');
    checkHas(appSrc, "'profile.js?v=38'", 'profile cache bust v36');
    checkHas(appSrc, "'dcf.js?v=3'", 'dcf cache bust v2');

    checkHas(html, 'api-client.js?v=5', 'api-client cache bust v4');
    checkHas(appSrc, "'profile.js?v=38'", 'profile cache bust v36');
    checkHas(html, 'app.js?v=33', 'app cache bust v32');
    checkHas(appSrc, "'profile.js?v=38'", 'profile cache bust v37');
    checkHas(appSrc, "'dcf.js?v=3'", 'dcf cache bust v3');

    console.log(`test_phase11_data: ${checks} checks passed`);
  })().catch(err => { console.error(err); process.exit(1); });
}
