# Phase 3 — Professional Company Analysis: gap audit + build notes

Master plan: `~/workspace/northstar-screener/master-plan-professional-platform.md`
(Phase 3, lines 120-159). Work on branch `universe-expansion`, Vercel focus
(GitHub Pages paused). Audit done Dec 6, 2026, against head `3349226e`
(batch 2l). Live data: `data/financials/*.json` (10 annual years, 12 quarters),
`data/shareholding.json` (13F Q2 2026), `data/top-holders.json` (13F +
Form 4 holdings), `~/workspace/northstar-screener/insiders-2026Q2.json`
(Form 4 holdings, 516 tickers, 18,490 owners).

## Gap audit — the 16 required sections

| # | Section | Status | Notes |
|---|---------|--------|-------|
| 1 | Company overview | PARTIAL | Head (name, ticker, price), "At a glance" key metrics, pros & cons exist. Missing: business description, sector/industry (only an 8-ticker hardcoded map in profile.js), website, employees, HQ. |
| 2 | Business description | MISSING — unbuildable | No description field in EDGAR company facts; the Yahoo chart API used for prices carries none; Yahoo quoteSummary (`v10/finance/quoteSummary`) returns **401** from here (verified Dec 6, 2026) — it needs an auth crumb since 2024. Wikipedia summary is a possible future source (mapping ticker→article is unreliable, coverage varies), not built now. |
| 3 | Revenue segments | MISSING — unbuildable via facts API | The SEC company-facts API carries **zero** segment-dimensioned points: AAPL `Revenues`/`RevenueFromContractWithCustomerExcludingAssessedTax` (120 points, 0 segmented) and MSFT all us-gaap concepts (32,880 points, 0 segmented), verified Dec 6, 2026 against live `data.sec.gov` responses. Segment revenue is disclosed inside the 10-K document only. A profile section with this honest note is added instead. |
| 4 | Quarterly financials | EXISTS, thin | Quarterly results table: 5 rows × 12 quarters. No reporting dates shown (data has period-end dates), no per-quarter YoY/QoQ, no search/sort. |
| 5 | Annual financial statements | EXISTS | P&L, 10 annual years + a TTM column. Capped at 10 years in `lib/edgar.py` `statements()` (`[-10:]`). |
| 6 | Balance sheet | EXISTS | Annual + half-yearly + quarterly; yearly view appends a Latest-Q column. No standalone TTM view. |
| 7 | Cash flow | EXISTS | Annual + half-yearly + quarterly; yearly view appends a Latest-Q column. No standalone TTM view. |
| 8 | Financial ratios | EXISTS | Annual + half-yearly + quarterly ratios. No standalone TTM view. |
| 9 | Historical valuation | MISSING — buildable | Only a current DCF + peer P/E exist. Year-end P/E, P/S, P/B per year are computable from the 10y chart closes + annual EPS/revenue/shares/equity already in the data. Built in 3a. |
| 10 | Institutional ownership | EXISTS | 13F shareholding + top institutions (Q2 2026). |
| 11 | Insider transactions | PARTIAL — holdings only | Top insiders from each holder's latest Form 4 are shown (holdings + filing date). *Transactions* (buys/sells with dates, shares, prices) were never parsed. Buildable from the cached Form 4 XMLs (35,895 files, 307 MB, `~/workspace/northstar-screener/form4-cache/`). Built in 3d. |
| 12 | Competitor comparison | EXISTS | Closest peers + sector-peer modes. |
| 13 | SEC filings | EXISTS | Documents table with EDGAR links. |
| 14 | Earnings history | PARTIAL | Quarterly EPS exists inside the quarterly P&L table, but there is no dedicated earnings history (no per-quarter EPS + YoY + reporting dates). Estimates/earnings-surprise are unbuildable: no free estimates source. Built in 3b. |
| 15 | Investment risks | EXISTS | Risk-measures table (leverage, interest cover, debt burden) + watchouts in pros & cons. |
| 16 | Research insights | EXISTS, thin | 3 computed cards (revenue trend, returns, capital returns) + computed pros & cons. Extended in 3e with margin-trend and growth-consistency cards, both computed from annuals. |

## Cross-cutting requirements

- **10-15 years of history**: capped at 10 years (`statements()` `[-10:]`, data files 10y). Raised to 15 in 3f; the live Vercel API gets 15 years immediately, static files on the next full rebuild. Quarterly stays at 12 quarters.
- **Quarterly / Annual / TTM switching**: Yearly/Half-yearly/Quarterly switches exist on P&L, balance sheet, cash flow, ratios. P&L yearly already appends a TTM column. No standalone TTM view on any table. Added in 3a (TTM button on all four switches).
- **YoY / QoQ growth**: Growth section has latest-quarter YoY + QoQ cards (revenue, net income, EPS) and TTM growth. Per-quarter YoY added in the earnings-history table (3b).
- **CAGR**: Growth section has 10/5/3Y + TTM for sales, profit, price, ROE. Exists.
- **Historical margins**: ratios table has operating/net margin per period. Exists.
- **Financial trends**: Growth section. Exists (basic).
- **Reporting dates**: quarterly entries carry period-end dates (`end`), but no table shows them. Added: a "Period ended" row on the quarterly table and dates in the earnings-history table (3b).
- **Statements expandable, searchable, sortable**: missing entirely. Added in 3a: a search box per statement table (filters rows by metric name), click-to-sort on period columns (numeric, nulls last), and a collapse toggle per statement section.

## What was built in 3a (batch 3a, Dec 6, 2026)

- **TTM period option** on all four statement switches (P&L, balance sheet,
  cash flow, ratios). P&L TTM = sum of last four reported quarters (reuses
  `ttmFor`, null unless all four report the figure). Balance-sheet TTM =
  latest quarter-end balances. Cash-flow TTM = sum of last four quarters.
  Ratios TTM = recomputed from TTM flows + latest balances (same trailing
  basis as the half-yearly ratios).
- **Statement search / sort / collapse**: search box in each statement
  toolbar filters rows by metric name; clicking a period column header
  sorts rows by that period's displayed value (numeric parse, `—` last,
  click again reverses); a Collapse button hides each statement panel.
  Search/sort state is per table and resets on period change.
- **Historical valuation section** (`#histval`): per fiscal year, the
  calendar year-end close (nearest 10y-chart close to Dec 31, within 10
  days, else blank), P/E (close / EPS), P/S (close / revenue per share),
  P/B (close / book value per share). Pure helper `histValRows(annual,
  points)`. No chart history → honest empty state.
- **Earnings history section** (`#earnings`): one row per reported quarter
  (newest first): quarter, period ended, revenue, net income, EPS diluted,
  YoY EPS growth vs the same quarter a year ago. No estimates or
  surprises: no free estimates source exists, so none are shown.
- **Insider transactions section** (`#insiders`): recent open-market and
  other Form 4 transactions from `data/insider-transactions.json` (built
  by `scripts/build_insider_transactions.py` from the cached Form 4 XMLs:
  most recent 20 transactions per ticker, newest first, with date, insider,
  code + plain label, shares, price, value, shares after). Joint filings
  are attributed to the first reporting owner (same caveat as the holdings
  build). Tickers with no cached transactions show an honest empty state.
  Build result Dec 6, 2026: **508 tickers, 5,704 transactions**
  (3,574 sells, 2,130 buys; codes S 1,904, F 1,162, M 1,042, A 742,
  G 377, J 197, P 151, D 71, C 34, X 11, I 8, W 3); 8 tickers have no
  transactions in their latest filings; 0 cache misses, 0 parse errors,
  5 issuer mismatches dropped. A zero reported price (gifts, some
  grants) is stored as no price, never as a $0 value. File:
  `data/insider-transactions.json` (1.77 MB) — kept on Vercel
  (`.vercelignore` excludes only data/quotes, data/fundamentals,
  data/chart and data/financials/*).
- **Revenue segments section** (`#segments`): honest "not available" state
  explaining that segment revenue is disclosed in the 10-K but the SEC's
  machine-readable company facts publish no segment breakdown (verified
  on AAPL and MSFT), with a pointer to the Documents section.
- **Insights extension**: two more computed cards in the overview —
  margin trend (latest net margin vs 5 years ago) and growth consistency
  (share of the last 10 years with revenue growth). Pure helpers
  `marginTrendCard(annual)`, `growthConsistencyCard(annual)`.
- **15-year history**: `statements()` cap raised 10 → 15 years (annuals
  and ratios). Live API serves 15 immediately; static files pick it up
  on the next full rebuild. Section subtitles now use the actual year
  count instead of the hardcoded "ten".
- **Quarterly table**: "Period ended" row added (from each quarter's `end`
  date). Along the way the pipeline was fixed: derived Q4 quarters used
  to carry `end: null`; they now carry the fiscal year-end date (the
  10-K period end, a reported fact) — `lib/edgar.py` `_quarterly_series`.
  The static files still have null Q4 dates until the next full rebuild;
  the live API serves them now.

## Unbuildable (with evidence)

- **Business description**: EDGAR company facts have no description field;
  Yahoo v8 chart API (the only Yahoo endpoint in use) carries none;
  Yahoo quoteSummary v10 returns HTTP 401 from this environment (needs an
  auth crumb). Wikipedia page summaries are a possible future source but
  ticker→article mapping is unreliable and coverage varies by company.
- **Revenue segments**: SEC company-facts API carries no segment-dimensioned
  points (AAPL 0/120 on the revenue concepts; MSFT 0/32,880 across all
  us-gaap concepts; live `data.sec.gov` responses, Dec 6, 2026). Segment
  detail exists only inside 10-K documents, which this build does not
  parse.
- **Earnings estimates / surprise**: no free estimates source. The earnings
  history shows reported EPS only.
- **Insider transaction history beyond the latest filing per owner**: the
  transactions built here come from each top owner's most recent Form 4
  (the cached XMLs). Full multi-year transaction history per insider
  would need enumerating every Form 4 per owner and is a follow-up build.

## Remaining for follow-up batches

- Live-browser verification of the new sections on the Vercel preview
  (TTM switch, statement search/sort/collapse, historical valuation,
  earnings history, insider transactions, segments note, insights cards,
  15-year annuals, business descriptions).
- Mobile check of the new sections on a real phone.
- Investigate the duplicate-quarter / missing-Q4 root cause in
  `_quarterly_series` (see "Batch 3b" below): fixing it would restore
  TTM metrics for many of the 72 tickers that went value→null on
  `eps_ttm` in the rebuild.
- Segment revenue stays unbuildable (see "Batch 3b" below); revisit only
  if a free machine-readable segment source appears.

## Tests

- Python suite: **193 tests OK** (was 185): +2 in
  `tests/test_edgar_fuller.py` (derived-Q4 end date, 15-year cap +
  `shares` field), +6 in new `tests/test_insider_transactions.py`
  (Form 4 transaction parsing from a fixture XML + build-script wiring
  against temp staging/cache/CIK map).
- Node suites: **all 17 pass**. New `tests/test_phase3_company.js`
  (**74 checks**): TTM rows, historical-valuation rows, earnings-history
  rows, margin-trend and growth-consistency cards, statement search/sort
  helpers, `renderHistVal` with a stubbed chart (incl. the honest empty
  state), plus real-data checks on AAPL (P/E coverage, earnings-history
  dates). Three existing test files needed the Phase 3 statement-table
  state defined (`test_profile_periods.js`, `test_profile_fuller.js`,
  `test_profile_screenerin.js`); two version-pin assertions were bumped
  to v19 (`test_price_history.js`, `test_profile_topholders.js`).
- Cache busts: profile.js v=19, profile.css v=5 (index.html updated).

## What was built in 3b (batch 3b, Dec 6, 2026)

### 1. Static data rebuild — 15-year financials

- Ran the project's own `scripts/rebuild_financials.py` (8 workers,
  ~79s). Backup:
  `~/workspace/northstar-screener/financials-backup-3b-2026-12-06`.
  The old validation report was preserved (copied to `.orig`, then
  restored); the new report is
  `scripts/financials-rebuild-validation-2026-12-06.json`.
- **517 tickers, 0 failed**; 2,160 annual new years; 2,160 ratio new
  years; 0 quarterly sum mismatches; 0 Q4-vs-annual mismatches; 18
  tickers with no quarterly ratios (pre-existing coverage gap).
- Spot checks PASS: AAPL and NVDA both have 15 annual years
  (2012–2026), `shares` on 15/15 rows (AAPL FY2025: 14,702,703,000;
  NVDA FY2025: 24,300,000,000), Q4 end dates present (AAPL
  2024-09-28, 2025-09-27, 2026-09-26; NVDA 2024-01-28, 2025-01-26,
  2026-01-25).
- Validation details: 255 old quarterly diffs (218 EPS restatements,
  11 net income, 2 revenue, 2 operating income, 22 label-missing =
  quarters rolling out of the 12-quarter window, e.g. ADI Q4 FY2023,
  NTAP Q3/Q1 FY2011); 50 annual changed values + 32 ratio changed
  values (small SEC restatements, e.g. ADSK FY2026 EPS 5.378→5.404,
  AVY debt restatements).
- **117 tickers' metrics changed; 72 went value→null on `eps_ttm`
  (74 roe, 68 pe, 30 growth, 13 roce): INVESTIGATED, NOT a rebuild
  regression.** Root cause: the current code's strict TTM rule
  (`_ttm_strict` in `lib/edgar.py`: None unless the last 4 quarters
  are consecutive) applied to quarterly series that lack a derived Q4
  or have a gap; the Nov 22 code produced a value instead (old ACN
  `eps_ttm` 13.660916065772565 = exactly FY2026 annual net income
  8,367,056,000 / weighted shares 612,481,327). Verified directly that
  the LIVE API already returns the same nulls with current code
  (`edgar.metrics("ACN", price=250)` → eps_ttm/pe/roe None, cap
  works), so the rebuilt static files now match live behaviour. The
  screener summary (`data/fundamentals-summary.json`) is NOT rebuilt
  by this script, so screener P/E coverage is untouched.
- Contributing data quirks: 22 tickers have duplicate quarterly
  labels (e.g. ACN shows Q1 twice per FY — pre-existing in the Nov 22
  files, caused by duplicate points in `_points` that `_quarterly`
  dedupes by end date but `_quarterly_series` groups into duplicate
  (fy,fp) rows; only 7 of the 72 null tickers overlap the dup-label
  set), 32 tickers have NO Q4 row at all.
- **Follow-up investigation item:** why the duplicate quarters /
  missing derived Q4s occur in `_quarterly_series`; fixing it would
  restore TTM metrics for many of the 72 tickers.
- **PUSH SIZE: all 517 `data/financials` files changed, total
  14.33 MB — exceeds the ~10 MB push-files size limit, so the
  financials push must be split into 2–3 pushes (e.g. ~7 MB each).**

### 2. Full multi-year insider transaction history

- Assessment first (parsed all 35,895 cached Form 4 XMLs,
  `~/workspace/northstar-screener/form4-cache/`, 307 MB): 0 parse
  errors; 2,237 unmapped issuers skipped (filings where our CIK is
  only a reporting owner); 20,476 filings with transactions; 13,182
  filings with no transactions (holdings-only); **43,149 total
  transactions across 506 tickers, date range 2008-03-11 to
  2026-11-20**; per-ticker median 68, p90 132, max 965 (ABT), then
  CMI 858, HUM 784, ADI 653, ACN 604; per-owner median 1 tx, p90 4,
  max 355; filings per owner median 1, p90 3, max 28. Date skew: 2026
  alone has 16,083 tx (cache built Nov 2026, latest filings
  dominate); last 2 years = 22,737, last 3 years = 25,010.
- Projected sizes at ~200 B/tx compact: all tx ~8.6 MB (too big),
  latest 50/ticker ~4.7 MB, latest 30/ticker ~3.0 MB, latest
  20/ticker ~2.0 MB.
- **CAP CHOSEN: latest 20 transactions per ticker, compact JSON
  (~2.0 MB)** — same row count the profile already displays well,
  same file-size order as 3a (1.77 MB), but drawn from ALL cached
  filings (2016–2026) instead of only each top owner's latest filing.
- `scripts/build_insider_transactions.py` was REWRITTEN IN PLACE to
  full-cache enumeration (CIK→ticker mapping, EXCLUDED_OWNER_CIKS
  skip, joint filings to first owner, $0 price stored as no price,
  rows sorted by transaction date only — the cache carries no filing
  dates, so the `filing_date` field was dropped from rows; profile.js
  does not display it).
- First run: 506 tickers, 10,092 tx, 2.02 MB; AAPL 20 tx (was 14),
  2026-11-17 → 2026-10-02; NVDA 20 tx, 2026-11-04 → 2026-06-25.
- **BUG FOUND AND FIXED in that run:** FOX, GOOG, NWS were missing
  (and BALL newly added) because three CIKs are shared by class pairs
  (FOX/FOXA CIK 1754301, GOOG/GOOGL CIK 1652044, NWS/NWSA CIK
  1564708) and the CIK→ticker inversion kept only one ticker per CIK.
  Fixed with `tickers_by_cik` (CIK → sorted list) and parsing
  transactions once per class ticker (`title_matches` filters by
  class).
- Final run: **509 tickers, 10,128 tx, 2.13 MB**; FOX 10 tx
  (2019–2025), FOXA 20, GOOG 20, GOOGL 20, NWS 6, NWSA 20, BALL 20;
  missing vs 3a: none. Old 3a file preserved at
  `/tmp/insider-transactions-3a.json`.
- Frontend: insider note text updated to "The most recent 20 insider
  transactions per company, from all Form 4 filings on file
  (2016–2026, SEC EDGAR), newest first. Gifts and grants often carry
  no price, so their value is blank."; empty-state text updated to
  "No insider transactions reported for this company in the Form 4
  filings on file."

### 3. Business description via Wikipedia

- Verified: REST summary endpoint
  `GET https://en.wikipedia.org/api/rest_v1/page/summary/{title}` —
  no key, descriptive User-Agent required, returns JSON with `type`,
  `title`, `description` (Wikidata one-liner), `extract` (plain-text
  lead), `content_urls.desktop.page`; CORS
  `Access-Control-Allow-Origin: *`. AAPL/Nvidia/Microsoft all HTTP
  200 with real business-description extracts. Missing title → HTTP
  404 — clean failure mode. (`browser.open` could NOT fetch the raw
  API URL — page-reference failure, not an HTTP error — so
  verification was done with a small Python urllib check; the build
  script fetches the same endpoint the same way the project's scripts
  fetch data.sec.gov.)
- **Licensing verified via search: Wikipedia text is CC BY-SA 4.0;
  attribution = a hyperlink/URL to the page re-used (a link back to
  the article satisfies it), plus a licensing notice.** The profile
  renders "Source: Wikipedia (CC BY-SA)" linking to the article URL
  stored per ticker.
- MediaWiki search API top hit verified correct for 12/12 test names
  (Apple Inc.→Apple Inc., NVIDIA Corporation→Nvidia, Microsoft
  Corporation→Microsoft, Alphabet Inc.→Alphabet Inc., Meta
  Platforms, Inc.→Meta Platforms, Berkshire Hathaway Inc.→Berkshire
  Hathaway, General Electric Company→General Electric Company, Ford
  Motor Company, Target Corporation, Lumen Technologies, Brighthouse
  Financial, Agilent Technologies).
- Builder `scripts/build_descriptions.py` with guards: title match
  after normalisation (lowercase, punctuation stripped, trailing
  corporate suffixes dropped; equal, prefix, or token-subset), page
  type must be "standard", defunct guard, extract capped at 800 chars
  on a sentence boundary (first sentence kept whole up to 1,200),
  ~4 req/s, compact JSON output `data/company-descriptions.json`
  with entries + unmatched list with reasons.
- **GE TRAP FOUND:** "General Electric Company" resolves to the
  DEFUNCT BRITISH General Electric Company (GEC) — "The General
  Electric Company (GEC) was a major British industrial
  conglomerate..." — NOT the American company. Caught by the defunct
  guard. Hand-verified override: GE → "GE Aerospace" (extract
  confirms: "General Electric Company is an American aircraft engine
  supplier... legal successor to the o[ld GE]").
- First full build (Dec 6, ~13 min): matched 473, unmatched 44.
  Diagnosing the 44 found three matcher bugs, all fixed and
  regression-tested:
  - (a) apostrophes were spaced instead of removed ("McDonald's" →
    "mcdonald s") and accented letters were dropped ("Estée" →
    "est e") — fixed with NFKD transliteration + apostrophe removal;
  - (b) "&" expanded to "and" left a stray token, and "corp"/"co"
    mid-name did not match "corporation"/"company" ("PACKAGING CORP
    OF AMERICA") — fixed with an "and" stopword and an abbreviation
    canonicalisation map;
  - (c) "U.S." split into "u s" vs "us", and backslash state suffixes
    ("US BANCORP \DE\") survived `clean_name` — fixed with a
    "u.s."→"us" replacement and backslash splitting.
  Plus a token-subset match rule (word order differs: "HORTON D R"
  vs "D.R. Horton", "DEERE" vs "John Deere"; single-token subsets
  must be ≥4 chars), and `resolve()` now skips a defunct first hit
  and tries later hits (W. R. Berkley: the top hit is the late
  founder, the second hit is the company).
- **15 further hand-verified overrides** (each target's summary
  extract was read by hand and describes the listed company): ADP →
  "ADP (company)", BNY → "BNY", DECK → "Deckers Brands", ERIE →
  "Erie Insurance Group", FER → "Ferrovial", FICO → "FICO", FIS →
  "FIS (company)", KEY → "KeyCorp", MSTR → "MicroStrategy", ON →
  "Onsemi", ORLY → "O'Reilly Auto Parts", PCG → "Pacific Gas and
  Electric Company", PDD → "PDD Holdings", SMCI → "Supermicro", WAB
  → "Wabtec". Note: KEY's "KeyCorp" redirects to the KeyBank article
  and PDD's "PDD Holdings" to "Pinduoduo" — both extracts name the
  parent company and describe its business.
- Final file after the merge re-run: **513 entries (99.2%), 4
  unmatched, 283.8 KB.**
- The 4 unmatched are correctly unmatched (verified by hand):
  - HON (Honeywell): the article is past-tense ("Honeywell
    International Inc. was an American...") with Wikidata description
    "Defunct..." — the company split; no current-company article
    exists yet.
  - TECH (Bio-Techne): past-tense extract ("was an American life
    sciences company... Merck Group...") — acquired by Merck Group;
    the guard correctly rejects it.
  - PODD (Insulet): "Insulet" redirects to the "Insulin pump" device
    article and "Insulet Corporation" is a 404 — no company article
    exists.
  - VYLR (Vylor): "Vylor" redirects to Corteva, a different company
    — no article exists.
- Frontend wiring: description div in the overview section (after
  price-history, before overview-grid) with eyebrow "ABOUT THE
  COMPANY", extract + "Source: Wikipedia (CC BY-SA)" link; honest
  "No business description is available for this company." state;
  lazy fetch with 15s timeout and "Business description data is still
  being built — check back soon." error state. `.company-description`
  styles in profile.css. `descriptionState()` pure helper +
  `loadDescription()` in profile.js, called in `renderFinancials`
  next to `loadInsiderTx`.

### 4. Segment revenue: CLOSED, unbuildable

- Focused check via `lib/edgar.facts("AAPL")` scan: 520 concepts,
  25,604 points, **0 points with segment/dimension keys**; only
  non-standard key is "start" (a period-start date for flow concepts,
  not a segment). Leave the honest "not available" state as is;
  document the check.

### Tests (3b)

- Python suite: **211 tests OK** (was 193): +10 in new
  `tests/test_descriptions.py` (normalize/match/defunct/cap/resolve/
  build with stubs; the defunct-first-hit-skip case), +6 in new
  `tests/test_static_financials.py` (AAPL/NVDA 15 years, shares, Q4
  end dates, ≤15-year cap, rebuild validation report), +2 net in
  `tests/test_insider_transactions.py` (rewritten for the full-cache
  builder: temp-cache build, shared-CIK class tickers, excluded spoof
  owner).
- Node suites: **all 17 pass**. `tests/test_phase3_company.js`
  **88 checks** (was 74): +`descriptionState` checks, description
  wiring checks (index.html block, profile.js?v=20 / profile.css?v=6,
  CC BY-SA attribution), and two stale comments fixed — earnings
  history dates now expected on all 12 quarters, P/S and P/B now
  expected on the static AAPL file (shares landed in the rebuild).
  Version pins bumped to v=20/v=6 in `test_price_history.js` and
  `test_profile_topholders.js`.
- Cache busts: profile.js v=20, profile.css v=6 (index.html updated).

## What was built in 3c (batch 3c, Dec 6, 2026)

Fix for the stale-profile flash found by the live Vercel preview check
(Dec 6, 19:26 CST): switching profiles by hash showed the previous
ticker's content for a few seconds while the new ticker's filings
loaded (GE briefly showed Apple's About text, HON briefly showed GE's,
NVDA briefly showed HON's figures).

### Root cause (two defects, not one)

1. **Incomplete clearing.** `openProfile` called
   `renderFinancialsUnavailable('Loading filings…')` at navigation
   start, but that function cleared only 13 of the 17 profile tables
   (earnings-quality, dividends, risks and technicals were missing) and
   nothing else. The DCF valuation cards, every section note, the
   price-history section below the chart, the About-the-company block
   and the header timestamp all kept the previous ticker's content
   until the new filings rendered.
2. **No out-of-order guard.** Every async profile load
   (`NorthstarAPI.financials`, the chart fetch, the 10y/1y chart fetches
   in historical valuation and technicals, the four lazy JSON loads,
   the 60 s quote refresh) rendered unconditionally when it resolved.
   A slow fetch from an earlier navigation could overwrite the newer
   ticker's sections after they had already rendered.

### The fix

- **Navigation token.** Module-level `profileNavSeq`, bumped on every
  `openProfile` call (`profileNavToken()` / `isCurrentProfileNav()`).
  Every async load captures the token at entry and returns early after
  each await if it is stale: `openProfile` (financials fetch and its
  error path), `loadChart`, `renderHistVal`, `renderTechnicals`,
  `loadShareholding` (both JSON fetches), `loadInsiderTx`,
  `loadDescription`, `loadDocuments`, `refreshProfileQuote` (captures
  the symbol too). A sequence number, not the symbol, is the guard:
  navigating A → B → A must still discard the first A's late load.
- **Full clear on navigation.** New `clearProfileForNavigation()`,
  called at the top of `openProfile` before any fetch: all 17 tables
  to "Loading filings…", valuation grid emptied with a "Loading
  valuation…" note, all 9 section notes blanked, price history to
  "Loading price history…", description to "Loading business
  description…", header timestamp to "Loading…", chart legend hidden,
  statement search/sort state and data-notes dropped. Shared pieces
  (`clearProfileShell`, `clearProfileTables`, `clearProfileExtras`,
  `setPriceHistoryMessage`, `setDescriptionMessage`) are reused by
  `renderFinancialsUnavailable`, so a failed load clears the same
  sections instead of leaving the previous ticker's content behind.
- **Chart cleared on a fresh load.** Non-silent `loadChart` clears the
  SVG and the hover state before fetching; the loading overlay already
  covered the chart area, but the drawn line underneath was stale.
  Silent 60 s refetches keep the rendered chart (batch 2j rule).
- **Duplicate id fixed.** The earnings-quality note shared the
  earnings-history note's `id="earningsNote"`, so writing one wrote
  the other (the quality note never displayed). It is now
  `id="earningsQualityNote"` in `index.html` and
  `renderEarningsQuality`, and it is in the note-clear list.

### Other view transitions checked

- Screener → profile, home cards → profile, hashchange → profile all
  go through `openProfile`, so they are covered by the same clear +
  token. Back-to-screener is a plain `showView` with no data load.
  The 60 s interval and the range switch call `loadChart`, which is
  guarded. No router redesign was needed.

### Tests (3c)

- Python suite: **211 tests OK** (unchanged — no Python touched).
- Node suites: **all 17 pass**. `tests/test_phase3_company.js` now
  **88 + 103 checks**: the 3c block seeds every section with stale
  content and asserts the navigation clear and the error clear remove
  it, asserts the token goes stale after a navigation, and runs a
  real race against the extracted `loadInsiderTx` with a hand-resolved
  fetch stub (a stale load writes nothing; a current-token load
  renders). Wiring pins assert the guard lives in all nine async
  loaders and that the clear runs in `openProfile`. One harness
  lesson: the brace-matching `extract()` helper mistakes a default
  object parameter (`opts = {}`) for the function body, so `loadChart`
  is checked by source slice instead of extraction.
- Cache bust: profile.js v=21 (index.html updated; profile.css
  unchanged at v=6). Version pins bumped to v=21 in
  `test_phase3_company.js`, `test_price_history.js` and
  `test_profile_topholders.js`.
- Verified every id the new clear code references exists in
  `index.html`, and `earningsNote` now occurs exactly once.

### Remaining for follow-up batches

- Live-browser check of the fix on the Vercel preview (navigate
  AAPL → GE → HON → NVDA quickly and confirm no stale content
  flashes; also confirm the earnings-quality note now displays).
- Mobile check on Kishore's phone (still owed).
- The `_quarterly_series` duplicate-quarter / missing-Q4 investigation
  is DONE in batch 3d below (66 of 72 tickers regained TTM values;
  6 remain null on genuine EDGAR data holes).
- Segment revenue stays unbuildable; merge of `universe-expansion`
  to main is still Kishore's call.

## What was built in 3d (batch 3d, Dec 6–7, 2026)

Fixes the duplicate-quarter / missing-Q4 root cause in the quarterly
series, so TTM values come back for the tickers that lost them in the
3b rebuild. The 3b rebuild was NOT a regression: the Nov 22 code
produced values from mislabelled quarters, and the strict TTM rule
(`_ttm_strict`: None unless the last 4 quarters are consecutive)
correctly refused to sum them. The fix is in `lib/edgar.py`
(`_quarterly`, `_quarterly_concept`, `_quarterly_series`, plus two new
helpers); no frontend file changed, so no cache bust was needed.

### Root causes (four, all verified against live EDGAR facts)

1. **10-K restatements carry the CALENDAR quarter in their frame.**
   `_quarterly` took the fiscal quarter from the frame, which is the
   fiscal quarter only for December year-ends. For a non-calendar
   fiscal year the 10-K restatement of a quarter gets the wrong label:
   Accenture (FY ends Aug 31) fiscal Q2 (ends Feb) carries a CY2025Q1
   frame and was labelled Q1, colliding with the real fiscal Q1 (ends
   Nov); every fiscal year showed duplicate `(fy, Q1)` labels, the
   derived Q4 never fired (`len(qs) == 4`, not 3), and the TTM broke.
   This is the dominant cause: 63 of the 72 tickers had duplicate
   labels, almost all of them non-calendar fiscal years (Jan year-ends
   such as ADSK, CRM, TGT show only Q3/Q4 per year; Aug year-ends
   such as ACN, EMR show Q1/Q2/Q3 with a duplicated Q1).
2. **A quarter's own 10-Q can carry the wrong fp, and so can a later
   comparative filing — in opposite directions.** Arch Capital's Q3
   FY2024 10-Q tags the Sep 2024 quarter as fp Q2, and PPG's Q2 FY2023
   10-Q tags Jun 2023 as fp Q1; meanwhile Autodesk's fiscal Q1 (ends
   Apr 30) is reported by the Q3 10-Q as fp Q3 with a CY2026Q1 frame.
   Neither "earliest filing wins" nor "latest filing wins" is right
   for the label. The first 3d attempt used the earliest 10-Q fp and
   fixed ADSK but broke ACGL and PPG (their growth/roce went null);
   the date is the only ground truth.
3. **Annual figures leak into the quarterly series.** A 10-K
   restatement of an ANNUAL figure can carry a quarter frame: Oracle
   FY2018's $39.4B full-year revenue carries a CY2018Q2 frame and was
   accepted as a Q2 point with the full-year value.
4. **`_quarterly_concept` picked ONE concept wholesale.** When the
   preferred net-income tag was current but sparse it won the whole
   series and dropped quarters another tag has: KDP's preferred tag
   has 4 quarterly points against 53 for NetIncomeLoss, yet won
   because its latest end tied; FCX's NetIncomeLoss has 6 against 56
   for ProfitLoss; Tesla's preferred tag has no Q1 FY2026 at all
   (the base tag does). A fifth, related defect: when the preferred
   annual series is sparse, quarters from gap years were labelled
   with a much later fiscal year (Oracle: 2011 quarters labelled
   FY2024, with a derived Q4 built from them).

### The fix

- **Date-first labelling.** The fiscal quarter is read off the END
  DATE (`_fiscal_quarter`: position inside its fiscal year, from the
  year-ends), never off a filing's fp or frame. A filing's fp is only
  a fallback when the date cannot be placed (no enclosing year-end),
  then the frame; a point that cannot be placed at all is skipped.
  Year-ends are projected up to 5 years past the last reported annual
  (`_extrapolated_year_ends`, same month/day), so a concept whose
  annuals stop (PPG's operating income ends at FY2023) still labels
  its later quarters correctly.
- **Annual-figure exclusion.** A 10-K candidate whose value equals
  the annual figure for that year-end is skipped (Oracle). 10-K
  frames ending Q4 are now accepted too, so a restated quarter ending
  in Oct–Dec (e.g. Accenture's fiscal Q1, frame CY2025Q4) keeps its
  restated value; it is labelled by date, not by the frame.
- **Per-quarter concept merge.** `_quarterly_concept` merges across
  synonym tags keyed by end date: the most current concept (or the
  preferred one, when it is within 45 days of the best) wins each
  quarter it has, and the next concept fills quarters it lacks. A
  filled quarter comes from a synonym tag for the same line, never
  from a different line, and a concept never overrides a quarter the
  winner already has.
- **Honest Q4 derivation in `_quarterly_series`.** Quarters are
  deduplicated by fiscal quarter (latest end wins) and restricted to
  those ending within 400 days before the year-end, so gap-year
  quarters cannot feed a derived Q4. When Q1–Q3 are complete the
  derived Q4 wins over a reported Q4 (the four quarters sum to the
  annual); when they are incomplete a reported Q4 stands as-is. The
  trailing-quarters branch is unchanged.

### Before / after (3b output → 3d rebuild, all 517 files)

| metric | null before | null after | regained | lost |
|---|---|---|---|---|
| eps_ttm | 86 | 20 | 66 | 0 |
| roe | 91 | 23 | 68 | 0 |
| pe | 107 | 45 | 62 | 0 |
| growth | 57 | 35 | 22 | 0 |
| roce | 178 | 171 | 7 | 0 |

Of the 72 tickers that lost `eps_ttm` in 3b, **66 regained a value
and 6 remain null**. Spot checks: ACN `eps_ttm` 13.6609 — exactly
the Nov 22 value (FY2026 quarters sum to the FY2026 annual net
income, 8,367,056,000); ADSK 8.95, ORCL 6.20, TSLA 0.81, FCX 2.45,
KDP 1.10. The ACGL growth and PPG roce regressions found in the
first 3d attempt (both went null under earliest-fp labelling) are
gone: both now equal their 3b values exactly. 112 files changed on
metrics; 265 files changed in total (7.65 MB — the rest are quarterly
table / annual-debt corrections with no metric change, e.g. ABT and
AMZN each gained a Q4 FY2023 interest value). Validation report:
`scripts/financials-rebuild-validation-2026-12-06-3d.json` —
quarterly sum mismatches 0, Q4-vs-annual mismatches 0, metrics
changed 112. 24 annual rows changed, all in the `debt` field for old
years (2011–2023): derived year-end balances that now pick the
correct year-end quarter instead of a mislabelled one (e.g. BMY 2011
debt 115M → 5,437M).

### What remains null and why (all 6 are genuine EDGAR holes)

CAH, DOW, EIX, HONA, URI, XOM. For each, an entire quarter's 10-Q
is absent from EDGAR's companyfacts — zero 10-Q points at that
quarter-end under ANY concept — so no code fix can restore it and
the TTM stays honestly null:

- DOW Q2 FY2026 (ends 2026-06-30): no 10-Q point at that end, any concept.
- CAH Q3 FY2026 (ends 2026-03-31): same.
- XOM Q1 FY2025 and Q1 FY2026: same (only Q2/Q3 points exist under
  NetIncomeLoss / ProfitLoss).
- HONA Q1 FY2025 and Q1 FY2026: same pattern as XOM.
- URI Q2 FY2026 (ends 2026-06-30): same.
- EIX Q2 FY2026 (ends 2026-06-30): the Q3 10-Q's comparative columns
  carry 8 points at that end, but none is a net-income figure — the
  Q2 income statement was not ingested.

These 6 also had values under the Nov 22 code; those values were
computed from the mislabelled quarters and are not recoverable from
the current facts. If EDGAR later ingests the missing quarters, a
plain rebuild restores them.

### Tests (3d)

- Python suite: **220 tests OK** (211 + 9 new, all fixture-based, no
  network). `tests/test_edgar_quarterly.py` gains
  `TestFiscalQuarterLabels` (10-K frame relabelling on an Aug
  year-end fixture with Q4 derivation; comparative column not
  renaming the quarter; annual figure restated as a quarter skipped
  with the derived Q4 winning over a reported one; reported Q4 used
  when Q1–Q3 are incomplete; ancient quarters not labelled as the
  current year; a 10-Q with the wrong fp labelled by date;
  `_fiscal_quarter` unit checks) and `TestQuarterlyConceptMerge`
  (preferred-concept hole filled from the base tag; stale preferred
  concept not winning). The intermediate earliest-fp version is
  documented in the 3d section above as the fix that regressed ACGL
  and PPG — do not revert to it.
- Node suites: **all 17 pass** (unchanged — no frontend touched).
- No frontend change, so no cache bust and no version-pin change.

### Remaining for follow-up batches

- Live-browser check of the 3d fix on the Vercel preview (spot-check
  ACN, ADSK, and one of the six still-null tickers, e.g. XOM, to
  confirm the restored values render and the nulls render as
  unknown, not as a wrong number).
- Mobile check on Kishore's phone (still owed).
- The trailing-quarters fiscal-year label: when a concept's annuals
  are stale by more than a year, trailing quarters all carry
  `last_annual_year + 1` as their fy, so a TTM window can mix a
  recent quarter with a much older Q4 (PPG operating income). The
  values match the pre-3b behaviour, but the label is wrong; a
  follow-up could assign trailing fiscal years by year-offset from
  the last annual end.
- Segment revenue stays unbuildable; merge of `universe-expansion`
  to main is still Kishore's call.
