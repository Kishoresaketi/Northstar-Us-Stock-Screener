#!/usr/bin/env node
// Phase 6 batch 6a: institutional position changes, ownership trend,
// and reporting-period vs filing-date labelling. Extracts the pure
// ownership functions from profile.js and runs them against fixtures
// (one stored quarter = today's shape; two quarters = the future
// "quarters" array shape), plus a DOM-stub render of
// renderOwnershipHistory and the clear-on-navigation state. When the
// real data files exist, also checks the stored single quarter reads
// as exactly one labelled point with no invented prior quarter.
// No network, no push.
//
// Run:  node tests/test_profile_ownership.js
//
// NOTE: no 'use strict' — extracted functions are loaded with a direct
// eval in sloppy mode so their declarations land in this file's scope.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extract(name) {
  let start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in profile.js`);
  if (src.slice(start - 6, start) === 'async ') start -= 6;
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

let checks = 0;
function check(cond, msg) { assert.ok(cond, msg); checks++; }
function checkEq(actual, expected, msg) { assert.strictEqual(actual, expected, `${msg} (got ${JSON.stringify(actual)})`); checks++; }

// Header consts the extracted functions close over.
const POSITION_CHANGE_HEADERS = ['Manager', 'Change', 'Prior shares', 'Current shares', 'Share change', '% change'];
const OWNERSHIP_TREND_HEADERS = ['Quarter', 'Reporting period ended', 'Institutions', 'Institutional shares', 'Managers reporting', 'Change vs prior quarter'];
const INSIDER_TX_HEADERS = ['Transaction date', 'Filing date', 'Insider', 'Transaction', 'Shares', 'Price', 'Value', 'Shares after'];
let shareholdingData = null;
let topHoldersData = null;

for (const name of ['escapeHtml', 'table', 'emptyTable', 'fmtPct', 'fmtSignedPct', 'fmtDate',
  'fmtShares', 'fmtDollars', 'fmtMillions', 'topInstitutionRows', 'topInsiderRows',
  'ownershipQuarterList', 'ownershipHistory', 'ownershipHolders', 'holderKey',
  'positionChanges', 'fmtSignedShares', 'positionChangeRows', 'ownershipTrendRows',
  'ownershipDateNote', 'positionChangesNote', 'ownershipTrendNote',
  'renderOwnershipHistory', 'insiderTxRows', 'insiderTxNoteText']) {
  eval(extract(name));
}

// --- Position-change engine: all five statuses -------------------------
const prev = [
  { name: 'Alpha Capital', cik: '111', shares: 1000, pct: 0.01 },
  { name: 'Beta Fund', cik: '222', shares: 2000, pct: 0.02 },
  { name: 'Gamma Trust', cik: '333', shares: 3000, pct: 0.03 },
  { name: 'Delta Partners', cik: '444', shares: 4000, pct: 0.04 },
  { name: 'Epsilon LLC', cik: '555', shares: 5000, pct: 0.05 },
];
const curr = [
  { name: 'Alpha Capital', cik: '000111', shares: 1500, pct: 0.015 }, // increased (CIK zero-pad match)
  { name: 'Beta Fund', cik: '222', shares: 1000, pct: 0.01 },          // reduced
  { name: 'Gamma Trust', cik: '333', shares: 3000, pct: 0.03 },        // unchanged
  { name: 'Zeta New', cik: '666', shares: 700, pct: 0.007 },           // new
  // Delta and Epsilon absent: closed.
];
const changes = positionChanges(prev, curr);
const byName = Object.fromEntries(changes.map(c => [c.name, c]));
checkEq(byName['Alpha Capital'].status, 'increased', 'increased status');
checkEq(byName['Alpha Capital'].shareChange, 500, 'increased share change');
checkEq(byName['Alpha Capital'].pctChange, 0.5, 'increased % change is relative to prior');
checkEq(byName['Beta Fund'].status, 'reduced', 'reduced status');
checkEq(byName['Beta Fund'].shareChange, -1000, 'reduced share change');
checkEq(byName['Beta Fund'].pctChange, -0.5, 'reduced % change');
checkEq(byName['Gamma Trust'].status, 'unchanged', 'unchanged status');
checkEq(byName['Gamma Trust'].shareChange, 0, 'unchanged share change');
checkEq(byName['Zeta New'].status, 'new', 'new status');
checkEq(byName['Zeta New'].prevShares, null, 'new has no prior shares');
checkEq(byName['Zeta New'].pctChange, null, 'new has no % change (never infinite)');
checkEq(byName['Delta Partners'].status, 'closed', 'closed status');
checkEq(byName['Delta Partners'].currShares, null, 'closed has no current shares');
checkEq(byName['Delta Partners'].pctChange, -1, 'closed is -100%');
checkEq(changes[0].status, 'new', 'new positions sort first');
checkEq(changes[changes.length - 1].status, 'unchanged', 'unchanged sorts last');
checkEq(positionChanges([], []).length, 0, 'empty holder lists give no changes');
checkEq(positionChanges(null, curr).every(c => c.status === 'new'), true, 'no prior list means all new');
checkEq(positionChanges(prev, null).every(c => c.status === 'closed'), true, 'no current list means all closed');
// Duplicate rows for one manager aggregate before comparing.
const dup = positionChanges(
  [{ name: 'Split Co', cik: '9', shares: 100 }, { name: 'Split Co', cik: '9', shares: 50 }],
  [{ name: 'Split Co', cik: '9', shares: 150 }]);
checkEq(dup.length, 1, 'duplicate manager rows aggregate');
checkEq(dup[0].status, 'unchanged', 'aggregated duplicate compares on the total');
// Name-key fallback when no CIK is stored.
checkEq(positionChanges([{ name: 'No Cik Fund', shares: 10 }], [{ name: 'no cik fund', shares: 20 }])[0].status,
  'increased', 'name fallback matches case-insensitively');

// Row labels: full holder list vs stored-top-holders scope.
const fullRows = positionChangeRows(changes, true);
const topRows = positionChangeRows(changes, false);
check(fullRows.some(r => r[1] === 'New position'), 'complete list labels new positions plainly');
check(fullRows.some(r => r[1] === 'Closed position'), 'complete list labels closed positions plainly');
check(topRows.some(r => r[1] === 'New to stored top holders'), 'top-only scope does not claim a position opened');
check(topRows.some(r => r[1] === 'Left stored top holders'), 'top-only scope does not claim a position closed');
check(topRows.find(r => r[0] === 'Beta Fund')[4].startsWith('-'), 'reduced share change carries a minus sign');
checkEq(fmtSignedShares(0), '0', 'zero change formats as 0');
checkEq(fmtSignedShares(null), '—', 'missing change formats as a dash');

// --- History: today's single-quarter shape ------------------------------
const shareSingle = {
  quarter: '2026-06-30', label: 'Q2 2026',
  entries: { NVDA: { institutions_pct: 0.6837, institutions_shares: 16476322089, filers: 5902 } },
};
const topSingle = {
  quarter: '2026-06-30', label: 'Q2 2026',
  entries: { NVDA: { institutions: { top: [{ name: 'BlackRock, Inc.', cik: '2012383', shares: 1941918386, pct: 0.0806 }], managers: 5902, total_shares: 16476322089, pct: 0.6837 } } },
};
const hist1 = ownershipHistory('NVDA', shareSingle, topSingle);
checkEq(hist1.length, 1, 'single stored quarter gives a one-point history');
checkEq(hist1[0].label, 'Q2 2026', 'single quarter keeps its label');
const trend1 = ownershipTrendRows(hist1);
checkEq(trend1.length, 1, 'trend has one row for one quarter');
checkEq(trend1[0][1], 'Jun 30, 2026', 'trend labels the reporting period end');
checkEq(trend1[0][5], '—', 'first trend point has no prior-quarter change');
check(positionChangesNote(hist1, false).includes('Only one quarter'), 'single-quarter note says changes cannot be computed yet');
check(positionChangesNote(hist1, false).includes('once a second quarter is stored'), 'single-quarter note says when changes appear');
check(ownershipTrendNote(hist1).includes('single point'), 'single-quarter trend note is honest');
checkEq(ownershipHistory('ZZZZ', shareSingle, topSingle).length, 0, 'unknown ticker has no history');
checkEq(ownershipHistory('NVDA', null, null).length, 0, 'missing data files give empty history');
check(positionChangesNote([], false).includes('No 13F quarters are stored'), 'empty history note');
checkEq(ownershipDateNote([], []), '', 'no history means no date note');

// Date labelling: reporting period vs filing date, delayed wording.
const dateNote = ownershipDateNote(hist1, topSingle.entries.NVDA.institutions.top);
check(dateNote.includes('Reporting period ended Jun 30, 2026 (Q2 2026)'), 'date note labels the reporting period end');
check(dateNote.includes('delayed, not real-time'), 'date note never implies real-time');
check(dateNote.includes('Filing dates for institutional holders are not stored'), 'missing filing dates are stated plainly');
const dateNoteWithFiling = ownershipDateNote(hist1, [{ name: 'X', filing_date: '2026-08-14' }]);
check(dateNoteWithFiling.includes('Filing dates are shown where stored'), 'stored filing dates are labelled as shown');
check(!/real-time(?!.*not)/.test(dateNote.replace('not real-time', '')), 'no real-time claim anywhere in the date note');

// --- History: future two-quarter "quarters" shape lights up -------------
const shareTwo = {
  quarter: '2026-09-30', label: 'Q3 2026',
  entries: { NVDA: { institutions_pct: 0.70, institutions_shares: 17000000000, filers: 6000 } },
  quarters: [
    { quarter: '2026-06-30', label: 'Q2 2026', entries: { NVDA: { institutions_pct: 0.6837, institutions_shares: 16476322089, filers: 5902 } } },
    { quarter: '2026-09-30', label: 'Q3 2026', entries: { NVDA: { institutions_pct: 0.70, institutions_shares: 17000000000, filers: 6000 } } },
  ],
};
const topTwo = {
  quarter: '2026-09-30', label: 'Q3 2026', entries: {},
  quarters: [
    { quarter: '2026-06-30', label: 'Q2 2026', entries: { NVDA: { institutions: { top: prev, managers: 5902 } } } },
    { quarter: '2026-09-30', label: 'Q3 2026', entries: { NVDA: { institutions: { top: curr, managers: 6000 } } } },
  ],
};
const hist2 = ownershipHistory('NVDA', shareTwo, topTwo);
checkEq(hist2.length, 2, 'two stored quarters give a two-point history');
checkEq(hist2[0].quarter, '2026-06-30', 'history is oldest first');
const trend2 = ownershipTrendRows(hist2);
checkEq(trend2.length, 2, 'trend has one row per stored quarter');
checkEq(trend2[1][5], '+1.6 pts', 'trend change is in percentage points vs prior quarter');
check(ownershipTrendNote(hist2).includes('oldest first'), 'two-quarter trend note');
check(positionChangesNote(hist2, false).includes('stored top holders only'), 'top-only change note states its scope');
check(positionChangesNote(hist2, true).includes('all stored institutional holders'), 'complete change note states its scope');
check(positionChangesNote(hist2, true).includes('delayed, not real-time'), 'change note carries delayed wording');
// Full holder list (institutions.holders) marks the scope complete.
checkEq(ownershipHolders({ institutions: { holders: curr, top: prev } }).complete, true, 'holders list is the complete scope');
checkEq(ownershipHolders({ institutions: { top: prev } }).complete, false, 'top list is not the complete scope');
checkEq(ownershipHolders(null).holders.length, 0, 'missing top entry gives no holders');

// --- Insider dates: transaction vs filing, missing-date honesty ---------
const txNoFiling = [{ date: '2026-11-04', owner: 'COXE TENCH', label: 'Gift', code: 'G', shares: 500000, price: null, value: null, shares_after: 23171360 }];
const txRowsNoFiling = insiderTxRows(txNoFiling);
checkEq(txRowsNoFiling[0][0], 'Nov 4, 2026', 'transaction date column');
checkEq(txRowsNoFiling[0][1], '—', 'missing filing date is a blank dash, never the transaction date');
check(insiderTxNoteText(txNoFiling).includes('filing dates are not stored'), 'insider note states filing dates are not stored');
const txWithFiling = [{ ...txNoFiling[0], filing_date: '2026-11-06', accession: '0001197647-26-000013' }];
checkEq(insiderTxRows(txWithFiling)[0][1], 'Nov 6, 2026', 'stored filing date shows separately');
check(insiderTxNoteText(txWithFiling).includes('when the Form 4 reached EDGAR'), 'insider note separates the two dates');
checkEq(insiderTxRows([]).length, 0, 'no transactions give no rows');
check(insiderTxNoteText([]).includes('not stored'), 'empty transactions still label filing-date absence');
// Top-holder rows carry the filing-date column.
checkEq(topInstitutionRows([{ name: 'A', shares: 10, pct: 0.1 }])[0][4], '—', 'institution filing date blank when not stored');
checkEq(topInstitutionRows([{ name: 'A', shares: 10, pct: 0.1, filing_date: '2026-08-14' }])[0][4], 'Aug 14, 2026', 'institution filing date shown when stored');

// --- DOM-stub render + clear-on-navigation ------------------------------
const els = {};
function el(sel) {
  if (!els[sel]) els[sel] = { innerHTML: '', textContent: '', hidden: false, value: '' };
  return els[sel];
}
global.document = { querySelector: el, querySelectorAll: () => [] };

// Single quarter (today): honest states render, nothing invented.
shareholdingData = shareSingle; topHoldersData = topSingle;
renderOwnershipHistory('NVDA');
check(el('#positionChangesTable').innerHTML.includes('only one is stored'), 'single-quarter changes table states the limit');
check(el('#positionChangesNote').textContent.includes('Only one quarter'), 'single-quarter changes note renders');
check(el('#ownershipTrendTable').innerHTML.includes('Q2 2026'), 'trend renders the one stored quarter');
check(el('#ownershipTrendTable').innerHTML.includes('Jun 30, 2026'), 'trend renders the reporting period end');
check(!el('#ownershipTrendTable').innerHTML.includes('Q1 2026'), 'no invented prior quarter in the trend');

// Two quarters: changes light up from the stored shape alone.
shareholdingData = shareTwo; topHoldersData = topTwo;
renderOwnershipHistory('NVDA');
check(el('#positionChangesTable').innerHTML.includes('New to stored top holders'), 'two-quarter changes render new entrants');
check(el('#positionChangesTable').innerHTML.includes('Left stored top holders'), 'two-quarter changes render departures');
check(el('#positionChangesTable').innerHTML.includes('Increased'), 'two-quarter changes render increases');
check(el('#ownershipTrendTable').innerHTML.includes('Q3 2026'), 'trend renders both quarters');

// Missing data: honest empty states.
shareholdingData = null; topHoldersData = null;
renderOwnershipHistory('NVDA');
check(el('#positionChangesTable').innerHTML.includes('No 13F holdings are stored'), 'missing data changes empty state');
check(el('#ownershipTrendTable').innerHTML.includes('No 13F holdings are stored'), 'missing data trend empty state');

// Clear-on-navigation wiring: new tables/notes are in the batch 3c lists,
// holder groups collapse and pct spans blank in clearProfileExtras.
const tableIds = src.match(/const PROFILE_TABLE_IDS = \[([^\]]+)\]/)[1];
const noteIds = src.match(/const PROFILE_NOTE_IDS = \[([^\]]+)\]/)[1];
check(tableIds.includes('positionChangesTable') && tableIds.includes('ownershipTrendTable'), 'ownership tables clear on navigation');
check(noteIds.includes('positionChangesNote') && noteIds.includes('ownershipTrendNote'), 'ownership notes clear on navigation');
const clearExtras = extract('clearProfileExtras');
check(clearExtras.includes("'.holder-group.open'"), 'navigation collapses open holder groups');
check(clearExtras.includes('holderPctInstitutions'), 'navigation blanks holder percentage spans');
check(src.includes("renderOwnershipHistory(symbol)"), 'shareholding load renders ownership history');
check(src.includes("'Latest Form 4 filing date'"), 'top insiders header names the filing date');
check(src.includes("'Filing date'"), 'top institutions header names the filing date');
check(html.includes('id="positionChangesTable"') && html.includes('id="ownershipTrendTable"'), 'index.html has the ownership panels');
check(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8').includes('profile.js?v=38'), 'app.js lazy-loads profile.js?v=38 (Phase 12)');
check(html.includes('profile.css?v=16'), 'index.html loads profile.css?v=16');

check(html.includes('profile.css?v=16'), 'index.html loads profile.css?v=16');

// --- Real stored data: exactly one quarter, honestly labelled -----------
const sharePath = path.join(ROOT, 'data', 'shareholding.json');
const topPath = path.join(ROOT, 'data', 'top-holders.json');
if (fs.existsSync(sharePath) && fs.existsSync(topPath)) {
  const realShare = JSON.parse(fs.readFileSync(sharePath, 'utf8'));
  const realTop = JSON.parse(fs.readFileSync(topPath, 'utf8'));
  const realHist = ownershipHistory('NVDA', realShare, realTop);
  checkEq(realHist.length, 1, 'stored data holds exactly one quarter today');
  checkEq(realHist[0].quarter, realShare.quarter, 'stored quarter matches the file');
  check(positionChangesNote(realHist, false).includes('Only one quarter'), 'real data gets the single-quarter note');
  const realTrend = ownershipTrendRows(realHist);
  checkEq(realTrend.length, 1, 'real trend is a single labelled point');
  checkEq(realTrend[0][2], fmtPct(realShare.entries.NVDA.institutions_pct), 'real trend pct matches stored data');
}

console.log(`ALL CHECKS PASSED (${checks} checks)`);
