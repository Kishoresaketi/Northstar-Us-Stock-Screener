// Audit workstream C: 5-group profile navigation + DCF audit UI.
// Run: node tests/test_profile_groups_dcf_audit.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const profile = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'profile.css'), 'utf8');
let checks = 0;
const ok = (cond, label) => { checks++; assert.ok(cond, label); };
const eq = (a, b, label) => { checks++; assert.strictEqual(a, b, `${label} (got ${a}, want ${b})`); };

function extract(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`unbalanced ${name}`);
}

// --- Five tabs, exact labels/order, tab semantics ---
const tabs = [...html.matchAll(/<button type="button" role="tab" id="profileTab-(\w+)" data-profile-group="(\w+)" aria-selected="(true|false)"/g)];
eq(tabs.length, 5, 'exactly five profile group tabs');
eq(tabs.map(t => t[1]).join(','), 'overview,financials,valuation,ownership,performance', 'tab order');
for (const label of ['Overview', 'Financials', 'Valuation', 'Ownership', 'Performance']) {
  ok(html.includes(`>${label}</button>`), `tab label ${label}`);
}
eq(tabs.filter(t => t[3] === 'true').length, 1, 'one tab selected initially');

// --- Every profile section in exactly one group; sub-nav covers all ---
const sections = [...html.matchAll(/<section class="profile-section" id="([^"]+)" data-profile-group="(\w+)">/g)]
  .map(m => [m[1], m[2]]);
eq(sections.length, 23, '23 profile subsections preserved');
eq(new Set(sections.map(s => s[0])).size, 23, 'no duplicated subsection');
const links = [...html.matchAll(/<a href="#([^"]+)" data-profile-group="(\w+)" data-profile-section="([^"]+)">/g)];
eq(links.length, 23, 'sub-nav links every subsection (incl. previously unlinked valuation/dividends/risks/technicals)');
for (const [id, group] of sections) {
  const link = links.find(l => l[1] === id);
  ok(link && link[2] === group && link[3] === id, `sub-nav link for #${id} in ${group}`);
}
// Previously missing from nav, now reachable:
for (const id of ['valuation', 'earnings-quality', 'dividends', 'working-capital', 'risks', 'technicals']) {
  ok(links.some(l => l[1] === id), `#${id} reachable from sub-nav`);
}
// Existing inner tabs/controls preserved (period switches, chart ranges, holder groups).
for (const id of ['rangeSwitch', 'profitPeriodSwitch', 'balancePeriodSwitch', 'cashflowPeriodSwitch',
  'ratiosPeriodSwitch', 'peerCmpRangeSwitch', 'holderGroupInstitutions', 'dcfReset', 'valReset']) {
  ok(html.includes(`id="${id}"`), `existing control #${id} preserved`);
}

// --- PROFILE_GROUPS in profile.js matches the markup exactly ---
const groupsSrc = profile.slice(profile.indexOf('const PROFILE_GROUPS ='),
  profile.indexOf('};', profile.indexOf('const PROFILE_GROUPS =')) + 2);
eval(groupsSrc.replace('const PROFILE_GROUPS', 'globalThis.PROFILE_GROUPS'));
eq(Object.keys(PROFILE_GROUPS).join(','), 'overview,financials,valuation,ownership,performance', 'PROFILE_GROUPS keys');
const grouped = Object.entries(PROFILE_GROUPS).flatMap(([g, ids]) => ids.map(id => [id, g]));
eq(grouped.length, 23, 'PROFILE_GROUPS covers 23 subsections');
for (const [id, group] of sections) {
  ok(grouped.some(([i, g]) => i === id && g === group), `PROFILE_GROUPS maps #${id} -> ${group}`);
}
eval(extract(profile, 'profileGroupForSection'));
eq(profileGroupForSection('valuation'), 'valuation', 'DCF section is in Valuation');
eq(profileGroupForSection('shareholding'), 'ownership', 'shareholding is in Ownership');
eq(profileGroupForSection('technicals'), 'performance', 'technicals is in Performance');
eq(profileGroupForSection('profit'), 'financials', 'P&L is in Financials');
eq(profileGroupForSection('nope'), null, 'unknown section has no group');

// --- setProfileGroup behaviour on a minimal DOM stub ---
function fakeEl(group) {
  return { dataset: { profileGroup: group }, hidden: false, tabIndex: 0, attrs: {},
    classList: { _s: new Set(), toggle(c, on) { on ? this._s.add(c) : this._s.delete(c); },
      remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    setAttribute(k, v) { this.attrs[k] = v; } };
}
const fakeTabs = Object.keys(PROFILE_GROUPS).map(fakeEl);
const fakeSections = sections.map(([id, g]) => Object.assign(fakeEl(g), { id }));
const fakeLinks = sections.map(([id, g]) => Object.assign(fakeEl(g), { id }));
globalThis.document = { querySelectorAll: sel =>
  sel.includes('profileGroupNav') ? fakeTabs
  : sel.includes('profile-section') ? fakeSections : fakeLinks };
let activeProfileGroup = 'overview';
eval(extract(profile, 'setProfileGroup'));
setProfileGroup('valuation');
ok(fakeSections.filter(s => !s.hidden).every(s => s.dataset.profileGroup === 'valuation'), 'only Valuation sections visible');
eq(fakeSections.filter(s => !s.hidden).length, 4, 'Valuation shows its 4 subsections');
ok(fakeLinks.filter(l => !l.hidden).every(l => l.dataset.profileGroup === 'valuation'), 'sub-nav filtered to Valuation');
eq(fakeTabs.find(t => t.dataset.profileGroup === 'valuation').attrs['aria-selected'], 'true', 'valuation tab aria-selected');
setProfileGroup('bogus');
eq(fakeSections.filter(s => !s.hidden).length, PROFILE_GROUPS.overview.length, 'unknown group falls back to Overview');
ok(css.includes('.profile-section[hidden]{display:none!important}'), 'hidden sections cannot be overridden by section display rules');
ok(profile.includes("setProfileGroup(section ? (profileGroupForSection(section)"), 'openProfile activates the requested section group');
ok(profile.includes('event.preventDefault()') && profile.includes("link.dataset.profileSection"), 'sub-nav click preserves #profile-TICKER hash');
ok(profile.includes("'ArrowRight'"), 'tabs support arrow-key navigation');

// --- DCF audit UI wiring ---
for (const id of ['valAssumptions', 'valTerminalWarning', 'valSensitivity', 'valGrowthSource',
  'valDiscountSource', 'valTerminalSource', 'dcfTerminalWarning']) {
  ok(html.includes(`id="${id}"`), `#${id} present`);
}
ok(html.includes('Bear, base and bull are assumption sets, not reported data'), 'scenario assumptions labelled');
ok(html.includes('not guaranteed to stay in bear/base/bull order'), 'edited-base ordering caveat stated');
ok(html.includes('no mid-year discounting'), 'discounting convention stated');
ok(!profile.includes('Margin of safety:'), 'upside vs price no longer mislabelled margin of safety');
ok(profile.includes('Vs current price:'), 'vs-current-price label used');
ok(profile.includes('dcfFcfSensitivity('), 'FCF DCF WACC/discount x terminal sensitivity rendered');
ok(profile.includes('terminalWarning'), 'terminal-share warning rendered');
ok(css.includes('.dcf-warning-high'), 'high terminal-share warning styled');

// --- renderValuation: undefined edited base renders, never crashes ---
const dcfSrc = fs.readFileSync(path.join(ROOT, 'dcf.js'), 'utf8');
for (const name of ['dcfEnterpriseValueBreakdown', 'dcfEnterpriseValue', 'dcfTerminalWarning',
  'dcfFcfSensitivity', 'dcfPerShare', 'impliedGrowthRate', 'medianValue', 'dcfScenarios']) {
  eval(extract(dcfSrc, name));
}
const els = {};
const mkEl = id => els[id] = { id, innerHTML: '', textContent: '', value: '', placeholder: '',
  classList: { toggle() {} } };
['#valScenarios', '#valNote', '#valImplied', '#valComps', '#valTerminalWarning', '#valSensitivity',
 '#valGrowth', '#valDiscount', '#valTerminal', '#valGrowthSource'].forEach(mkEl);
globalThis.document = { querySelector: sel => els[sel] || null };
const fin = v => (typeof v === 'number' && Number.isFinite(v)) ? v : null;
const fmtPct = v => `${(v * 100).toFixed(1)}%`;
const fmtSignedPct = v => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
const fmtDollars = v => v == null ? '—' : `$${v.toFixed(2)}`;
const fmtMillions = v => `$${v}M`;
const fmtShares = v => `${v}`;
const fmtNum = (v, d) => v.toFixed(d);
const escapeHtml = v => String(v);
eval(extract(profile, 'renderValuation'));
const data = { price: 8, peers: [{ pe: 20 }],
  metrics: { fcf_ttm: 100, shares_outstanding: 100, net_debt: 200, growth: 0.40, eps_ttm: 1.5, period_label: 'TTM' } };
renderValuation(data, true);
ok(els['#valScenarios'].innerHTML.includes('Bear') && els['#valScenarios'].innerHTML.includes('Bull'), 'bear/base/bull cards render');
ok(els['#valScenarios'].innerHTML.includes('Terminal value:'), 'cards show terminal share %');
ok(els['#valSensitivity'].innerHTML.includes('dcf-sens-table'), 'WACC x terminal sensitivity table renders');
ok(els['#valGrowthSource'].textContent.includes('capped at 15.0%'), 'reported growth cap stated in source label');
ok(els['#valTerminalWarning'].textContent.includes('of enterprise value'), 'base terminal-share warning line renders');
// Edit discount below terminal growth: base undefined, bear/bull survive.
els['#valDiscount'].value = '2'; els['#valTerminal'].value = '2.5';
renderValuation(data, false);
ok(els['#valScenarios'].innerHTML.includes('Undefined under these assumptions'), 'undefined base shown, not crashed/clamped');
ok(els['#valScenarios'].innerHTML.includes('must be above terminal growth'), 'undefined reason named');
ok(els['#valSensitivity'].innerHTML.includes('Unavailable while the base case is undefined'), 'sensitivity unavailable with undefined base');
// Missing reported inputs: named, no invented value.
renderValuation({ price: 8, peers: [], metrics: {} }, true);
ok(els['#valNote'].textContent.includes('not reported'), 'missing inputs named unavailable');
eq(els['#valScenarios'].innerHTML, '', 'no scenario cards without reported inputs');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
