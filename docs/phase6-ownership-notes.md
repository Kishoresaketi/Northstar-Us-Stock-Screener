# Phase 6 batch 6a — institutional and insider tracking (Dec 13, 2026)

Builds the Phase 6 gaps from the master plan
(`master-plan-professional-platform.md`, Phase 6): quarterly 13F
position changes, institutional ownership trend, Form 4 filing dates
alongside transaction dates, and reporting-period vs filing-date
labelling throughout the ownership section. Code, tests and docs
only — no `data/` files were changed and no pipeline was run against
live EDGAR.

## Audit (confirmed Dec 13, 2026)

| Phase 6 item | Stored data today | Batch 6a outcome |
|---|---|---|
| Form 13F institutional holdings | `data/shareholding.json`: one quarter, Q2 2026 (period ended 2026-06-30), 517 tickers, institutions %/shares/filers, no filing dates | Already rendered; now labelled with the reporting period end and delayed-data wording |
| Quarterly position changes (new / increased / reduced / closed) | One quarter only — nothing to compare | Engine + UI built; with one quarter stored the panel says so plainly and lights up automatically once a second quarter is stored (shape below) |
| Form 4 insider transactions | `data/insider-transactions.json`: 509 tickers, transaction dates only, no filing dates | Pipeline now captures filing dates going forward; UI shows transaction date and filing date in separate columns, blank + stated plainly where not stored |
| Insider ownership | `data/top-holders.json` top insiders, with Form 4 filing dates | Already rendered; header renamed "Latest Form 4 filing date" |
| Institutional ownership trends | One quarter only | Trend table built over stored quarters only; one quarter = one labelled point |
| Reporting dates and filing dates separately | Mixed/absent labelling | Audited across the ownership rendering (below); delayed 13F data is never called real-time |

## What was built

- **Position-change engine** (`profile.js`, pure functions):
  `ownershipHistory(symbol, shareholding, topHolders)` merges the two
  files into per-quarter rows, oldest first;
  `positionChanges(prevHolders, currHolders)` classifies each manager
  as new / increased / reduced / closed / unchanged with share change
  and % change relative to the prior position (null for new — never
  infinite). Managers match on CIK (zero-padding ignored), falling
  back to normalized name; duplicate rows for one manager aggregate
  before comparing.
- **Scope honesty**: only the top 5 holders are stored today, so
  entering/leaving that list is labelled "New to stored top holders"
  / "Left stored top holders", not proof a position opened or closed.
  If a future build stores the full list as `institutions.holders`,
  the labels become "New position" / "Closed position" automatically.
- **Ownership trend**: one row per stored quarter (label, reporting
  period ended, institutions %, institutional shares, managers
  reporting, change vs prior quarter in percentage points). Stored
  quarters only; nothing is interpolated.
- **Single-quarter state (today)**: current holdings render as before,
  the changes panel states that only one quarter is stored and that
  changes appear once a second quarter is stored, and the trend shows
  its single labelled point. No prior quarter is ever fabricated.
- **Form 4 filing-date pipeline**: `lib/form4.parse_form4_transactions`
  now stamps `filing_date` + `accession` when the caller supplies
  them (the XML itself has no filing date; unknown stays `None`,
  never inferred from the transaction date).
  `lib/form4.filing_index_from_hits` folds EDGAR enumeration hits
  (efts `file_date`, already returned by `enumerate_filings` under the
  declared user agent and 4/s rate limiter) into
  `{accession: filing_date}`. `scripts/build_insider_transactions.py`
  accepts `--filing-index PATH` (JSON) or `--enumerate-filing-dates`
  (live enumeration, one per issuer CIK) and stamps each row; cache
  files are already named by accession, which is the join key.
- **Date labelling audit**: shareholding note states the reporting
  period end, that 13F reports are filed after the quarter ends so
  holdings are delayed and not real-time, and whether institutional
  filing dates are stored (today: not stored, stated plainly; the
  Filing date column is blank). Top insiders header names the filing
  date. Insider transactions split Transaction date / Filing date
  columns with the same stored/not-stored wording. Position-change
  and trend notes repeat the delayed wording and name both reporting
  periods being compared.
- **Clear-on-navigation (batch 3c rule)**: `positionChangesTable` and
  `ownershipTrendTable` joined `PROFILE_TABLE_IDS`,
  `positionChangesNote` and `ownershipTrendNote` joined
  `PROFILE_NOTE_IDS`, and `clearProfileExtras` now also collapses
  open holder groups and blanks the holder percentage spans. No new
  view switching; `showView` still hides every other view and scrolls
  to top. Cache busts: `profile.js?v=29`, `profile.css?v=12`.

## Expected future data shape (lights up with no code change)

Two-quarter position changes and the multi-point trend need a
top-level `quarters` array in either ownership file (both files may
carry it; quarters merge by period-end date). Entry shapes are
exactly today's per-ticker entries:

```json
// data/shareholding.json (top-holders.json analogous)
{
  "quarter": "2026-09-30", "label": "Q3 2026",
  "entries": { "NVDA": { "...today's entry shape..." } },
  "quarters": [
    { "quarter": "2026-06-30", "label": "Q2 2026",
      "entries": { "NVDA": { "institutions_pct": 0.6837,
                             "institutions_shares": 16476322089,
                             "filers": 5902 } } },
    { "quarter": "2026-09-30", "label": "Q3 2026",
      "entries": { "NVDA": { "institutions_pct": 0.70,
                             "institutions_shares": 17000000000,
                             "filers": 6000 } } }
  ]
}
```

Optional per-holder and per-transaction fields, shown when present:

- `data/top-holders.json` holder rows: `"filing_date": "2026-08-14"`
  (that manager's 13F filing date) fills the Filing date column.
- `data/top-holders.json` `institutions.holders`: full holder list
  (same row shape as `institutions.top`) switches change labels to
  true new/closed.
- `data/insider-transactions.json` transaction rows:
  `"filing_date": "2026-11-06", "accession": "0001197647-26-000013"`
  fills the Filing date column. Produced by running
  `scripts/build_insider_transactions.py --enumerate-filing-dates`
  (or `--filing-index`) on a future data build.

## Deferred

- Storing a second 13F quarter (Q3 2026 build) and re-running the
  insider-transactions build with filing dates: data work, needs its
  own approved run; this batch only makes the UI and pipeline ready.
- Per-manager 13F filing dates in `top-holders.json`: needs the 13F
  build to record each manager's filing date; the column and wording
  already handle present/absent.
- Full holder lists (`institutions.holders`): file size vs value is a
  data-build decision; top-5 scope labelling covers the meantime.

## Verification (Dec 13, 2026, local)

- Python suite and Node suites: see the batch report (baseline was
  Python 250/250, Node 21/21 suites; this batch adds
  `tests/test_form4_filing_dates.py` and
  `tests/test_profile_ownership.js`).
- Local check via `server.py` + DOM stub against stored NVDA data:
  ownership renders Q2 2026 holdings with the reporting period
  labelled, filing-date absence stated, single-quarter changes state,
  insider transaction/filing dates separate, navigation clears
  ownership state, DCF and chart still render.
- Not verified in a real browser: no headless browser is available in
  this environment, so console errors, profile visibility at the top
  after navigation, and mobile-width layout rest on code inspection.
  A live-browser check on the Vercel preview is owed after the push.
- No `data/` files modified (mtimes checked before/after).
