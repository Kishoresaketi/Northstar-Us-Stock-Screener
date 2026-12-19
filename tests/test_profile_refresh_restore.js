// Regression tests for the refresh-restore behaviour (batch 2j fix 9,
// user-reported Dec 7, 2026): refreshing the page while viewing a company
// profile must stay on that profile instead of landing on Home.
//
// The mechanism: openProfile writes #profile-TICKER into the URL with
// history.replaceState; on startup, profile.js calls restoreViewFromHash(),
// which parses the hash with the pure viewFromHash() and re-opens the
// profile (or the named main view). A plain load with no hash shows Home.
//
// The Dec 7 report turned out NOT to be a defect in this branch: the
// production deployment (main branch) has no hash-restore code at all —
// main's profile.js/app.js contain no viewFromHash, restoreViewFromHash
// or hashchange listener — so a refresh there always lands on Home. These
// tests lock the branch behaviour in so a future edit cannot silently
// drop the wiring (batch 2j shipped it with no tests and "live check
// owed"). A live-browser reload check on the preview is still owed.
//
// Run: node tests/test_profile_refresh_restore.js
//
// NOTE: no 'use strict' here on purpose — the extracted functions are
// loaded with a direct eval in sloppy mode so their declarations land
// in this file's scope.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const profileSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

let checks = 0;
function check(condition, label) {
  checks++;
  assert.ok(condition, label);
}

// --- 1. viewFromHash: the pure hash parser (from app.js) ---------------
eval(extractFunction(appSrc, 'viewFromHash'));

check(JSON.stringify(viewFromHash('#profile-NVDA')) === JSON.stringify({ profile: 'NVDA' }),
  'profile hash parses to the ticker');
check(viewFromHash('#profile-nvda').profile === 'NVDA',
  'a lowercase ticker in the hash is uppercased');
check(viewFromHash('#profile-BRK.B').profile === 'BRK.B',
  'a ticker with a dot parses');
check(viewFromHash('#profile-BF.B').profile === 'BF.B',
  'a ticker with a dot parses (second case)');
check(viewFromHash('#screener').view === 'screener', 'screener hash parses to the view');
check(viewFromHash('#watchlists').view === 'watchlists', 'watchlists hash parses to the view');
check(viewFromHash('#portfolio').view === 'portfolio', 'portfolio hash parses to the view');
check(viewFromHash('#discover').view === 'discover', 'discover hash parses to the view');
check(viewFromHash('') === null, 'no hash restores nothing (plain load shows Home)');
check(viewFromHash('#') === null, 'a bare # restores nothing');
check(viewFromHash('#home') === null, 'home hash restores nothing (Home is the default)');
check(viewFromHash('#bogus') === null, 'an unknown hash restores nothing');
check(viewFromHash('#profile-') === null, 'a profile hash with no ticker restores nothing');
check(viewFromHash('#profile-NVDA!') === null, 'a profile hash with junk after the ticker restores nothing');
check(viewFromHash('#profile-NVDA/extra') === null, 'a profile hash with a path after the ticker restores nothing');

// --- 2. restoreViewFromHash: the startup dispatcher ----------------------
// Stub the two things it calls: showView (a bare identifier in app.js)
// and window.openProfile. location is a bare global too.
let showViewCalls = [];
function showView(name) { showViewCalls.push(name); }
let openProfileCalls = [];
globalThis.window = { openProfile: symbol => { openProfileCalls.push(symbol); } };
globalThis.location = { hash: '' };
eval(extractFunction(appSrc, 'restoreViewFromHash'));

function restoreWith(hash) {
  showViewCalls = [];
  openProfileCalls = [];
  globalThis.location.hash = hash;
  restoreViewFromHash();
  return { views: showViewCalls, profiles: openProfileCalls };
}

let r = restoreWith('#profile-NVDA');
check(r.profiles.length === 1 && r.profiles[0] === 'NVDA' && r.views.length === 0,
  'startup with #profile-NVDA re-opens NVDA and does not switch views');
r = restoreWith('#profile-aapl');
check(r.profiles.length === 1 && r.profiles[0] === 'AAPL',
  'startup with a lowercase profile hash re-opens the uppercased ticker');
r = restoreWith('#screener');
check(r.views.length === 1 && r.views[0] === 'screener' && r.profiles.length === 0,
  'startup with #screener shows the screener and opens no profile');
r = restoreWith('');
check(r.views.length === 0 && r.profiles.length === 0,
  'startup with no hash opens nothing (Home stays, as loaded)');
r = restoreWith('#bogus');
check(r.views.length === 0 && r.profiles.length === 0,
  'startup with an unknown hash opens nothing (Home stays)');
delete globalThis.window;
delete globalThis.location;

// --- 3. Wiring: the pieces the behaviour depends on ----------------------
check(appSrc.includes('function viewFromHash'), 'app.js defines viewFromHash');
check(appSrc.includes('function restoreViewFromHash'), 'app.js defines restoreViewFromHash');
check(appSrc.includes("window.addEventListener('hashchange', restoreViewFromHash)"),
  'app.js re-restores on hashchange (Back/forward and in-page hash links)');
check(appSrc.includes("history.replaceState(null, '', `${location.pathname}${location.search}${hash}`)"),
  'showView persists the view in the URL with replaceState');
check(appSrc.includes("const hash = name === 'home' ? '' : name === 'volume' ? '#extra-addon' : `#${name}`"),
  'showView clears the hash for Home and writes #view for the other views');

const openProfileAt = profileSrc.indexOf('window.openProfile = async function');
check(openProfileAt >= 0, 'profile.js defines window.openProfile');
check(profileSrc.includes("#profile-${symbol}`"),
  'openProfile writes #profile-TICKER into the URL after switching views');
const restoreCallAt = profileSrc.indexOf('restoreViewFromHash();');
check(restoreCallAt > openProfileAt,
  'profile.js calls restoreViewFromHash() at load, after openProfile is defined');
check(profileSrc.includes('clearProfileForNavigation();'),
  'the restore path goes through openProfile, so it gets the batch 3c clear-to-loading behaviour');
check(profileSrc.indexOf('showView(\'profile\')') > openProfileAt &&
      profileSrc.indexOf('showView(\'profile\')') < profileSrc.indexOf('history.replaceState', openProfileAt),
  'openProfile switches to the profile view before writing the profile hash');

// Script order (Phase 12): app.js loads eagerly (deferred) and
// profile.js only through the app.js lazy loader, so
// restoreViewFromHash is always defined before profile.js can run.
const appTag = html.indexOf('src="app.js');
check(appTag >= 0 && !html.includes('src="profile.js'),
  'index.html loads app.js eagerly and profile.js lazily (Phase 12)');
check(appSrc.includes("'profile.js?v=38'"),
  'app.js lazy loader carries profile.js?v=38');
// Default view is Home: the profile view starts hidden.
check(html.includes('id="profileView"'), 'index.html has the profile view');
check(/<[^>]*id="profileView"[^>]*hidden/.test(html) || /hidden[^>]*id="profileView"/.test(html),
  'the profile view is hidden by default, so a plain load shows Home');
check(!/<main[^>]*id="homeView"[^>]*hidden/.test(html) && !/<section[^>]*id="homeView"[^>]*hidden/.test(html),
  'the home view is not hidden by default');

console.log(`ALL CHECKS PASSED (${checks} checks)`);
