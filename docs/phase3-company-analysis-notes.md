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
  15-year annuals once the rebuild lands).
- Full multi-year insider transaction history (enumerate all Form 4s per
  owner, not just the latest filing).
- Business description via a verified free source (e.g. Wikipedia summary
  with a ticker→article map, if coverage proves adequate).
- Segment revenue if a free machine-readable source is found (e.g. parsing
  10-K documents — a large build).
- Static data rebuild so `data/financials/*.json` carries 15 annual years.
- Mobile check of the new sections on a real phone.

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
