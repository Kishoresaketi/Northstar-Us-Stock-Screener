# Phase 4 batch 4a — financial-intelligence metrics (Dec 7, 2026)

Builds the genuine gaps from the Phase 4 audit: FCF margin, ROIC,
net debt / EBITDA (and EV / EBITDA), TTM cash conversion, share
dilution, SBC as a share of revenue, and a working-capital trend view
on the profile. Revenue per employee was verified absent and skipped
honestly. Every formula is written down here and in
`docs/metric-formulas.md`; a metric with missing inputs shows a dash,
never a number from partial inputs.

## Audit table (confirmed)

| Metric | Audit status | Batch 4a outcome |
|---|---|---|
| Free cash flow | Exists | Unchanged |
| FCF margin | GENUINE GAP | Built: `fcf_margin` (TTM) + annual `fcf_margin` |
| ROIC | GENUINE GAP | Built: `roic` (annual) + annual/quarterly/half-yearly rows |
| ROE / ROA | Exist | Unchanged |
| Net debt | Exists as a value | Unchanged |
| Net debt / EBITDA | GENUINE GAP IF quarterly depreciation coverage adequate | Built: measured first — TTM EBITDA computable for 270/517 (52.2%), a majority, so built with an honest dash for the rest |
| Cash conversion | Partial: per-year + CCC on profile; no TTM in `metrics()` | Built: `cash_conversion_ttm` in `metrics()` + documented |
| Earnings quality | Exists; documentation gap only | Documented below (and the TTM note now appears on the profile) |
| Share dilution | GENUINE GAP | Built: `shares_growth_1y`, `shares_cagr_3y`, `shares_cagr_5y` |
| SBC % of revenue | UNVERIFIED at audit time | Verified: annual SBC present for 496/517 (95.9%) — built |
| Working capital trends | Partial: day counts as rows, no formula doc | Built: dedicated trend view on the profile + formulas below |
| Revenue per employee | Almost certainly ABSENT | Verified absent (34/517, 6.6%, cover-page figure only) — skipped honestly |

## Coverage measured before building (all 517 index tickers, live EDGAR companyfacts)

- **TTM depreciation complete**: 367/517 (71.0%). TTM EBIT complete:
  409/517 (79.1%). **TTM EBITDA computable (both TTMs present and
  ending at the same quarter): 270/517 (52.2%)** — a majority, so the
  metric is worth building; the other 247 show a dash.
- **Annual SBC present**: 496/517 (95.9%); the latest SBC year matches
  the latest revenue year for 451/517. Median SBC history: 18 years.
  Tag checked on a 10-ticker sample first (AAPL, MSFT, NVDA, JPM,
  GOOGL, META, AMZN, TSLA, CRM, ADBE): `us-gaap:ShareBasedCompensation`
  exists (e.g. AAPL 183 points, ADBE 157), with
  `AllocatedShareBasedCompensationExpense` as the fallback.
- **Headcount**: no true headcount tag in the 10-ticker sample (only
  benefit/liability tags such as `EmployeeRelatedLiabilitiesCurrent`).
  Across all 517, only 34 tickers (6.6%) report any employee-count
  concept (`EntityNumberOfEmployees` on 33, `NumberOfEmployees` on 1)
  — a cover-page figure with no annual series. Not a metric.
- Measurement script: `/tmp/measure_4a_seq.py`, results in
  `/tmp/measure_4a_coverage.json` (517/517 tickers, 0 failures).

## Formulas

### FCF margin — `fcf_margin` (TTM), annual `fcf_margin`

- TTM: `fcf_ttm / ttm_revenue`. Annual: annual FCF / annual revenue.
- `None` when either input is missing. Kept signed: a cash-burning
  company shows a negative margin. Plain language: "the share of
  revenue left as free cash after running the business and paying for
  equipment."

### ROIC — `roic` (annual)

- `NOPAT / invested capital`, where
  `NOPAT = operating income × (1 − effective tax rate)`,
  `effective tax rate = income tax / pre-tax income`, and
  `invested capital = equity + debt`.
- **Latest-complete-year rule**: all five inputs (operating income,
  pre-tax income, tax, equity, debt) come from the same annual year —
  the latest year that has all five. Never a mix of years. `None` when
  pre-tax income ≤ 0, tax is missing, or invested capital ≤ 0.
  Negative NOPAT gives a negative ROIC, reported as-is.
- Invested capital uses the same denominator as the existing ROCE
  (equity + debt), so ROIC and ROCE stay directly comparable. ROIC
  differs from ROCE in the numerator: NOPAT (after-tax operating
  profit) instead of EBIT, so it answers "what the operations earn
  after tax on the money tied up in them."
- The profile shows the annual ROIC series alongside ROE/ROCE in the
  statements table, the latest value in the key-metrics card, and
  TTM/half-yearly versions built the same way from trailing EBIT,
  trailing tax and trailing pre-tax income.

### EBITDA (TTM) — `ebitda_ttm`, and the alignment guard

- `EBITDA (TTM) = TTM operating income + TTM depreciation`.
- Depreciation comes from the quarterly YTD series: 10-Qs report
  depreciation year-to-date, so each quarter is the difference from
  the prior YTD point in the same fiscal year
  (`_quarterly_flow_ytd_series` with `non_negative=True`).
- **Alignment guard**: both TTM windows must be complete strict
  windows ending at the same quarter. If either has a gap quarter, or
  the two end at different quarters, EBITDA is `None` — otherwise the
  sum would mix periods. Same guard on the profile's TTM and
  half-yearly builders.
- Annual EBITDA (statements table) is operating income + depreciation
  for the same year.

### Net debt / EBITDA — `net_debt_ebitda`, and EV / EBITDA — `ev_ebitda`

- `net_debt_ebitda = latest net debt / TTM EBITDA`;
  `ev_ebitda = EV / TTM EBITDA`.
- `None` when net debt/EV or EBITDA is missing, or when EBITDA ≤ 0
  (leverage is not infinite when earnings are negative). Plain
  language: "years of EBITDA to repay the net debt."
- EV/EBITDA is a one-line follow-on: once TTM EBITDA exists, the
  ratio costs nothing and is the standard companion valuation multiple.

### Cash conversion — `cash_conversion_ttm` (TTM) and per-year

- TTM: `TTM operating cash flow / TTM net income`. `None` when either
  TTM is missing or TTM net income ≤ 0 (the ratio has no meaning on a
  loss year).
- Per-year (profile earnings-quality table): CFO / net income for each
  of the last 5 years, plus the accruals ratio.
- **Guard difference, deliberate**: the per-year earnings-quality
  table uses a looser guard and can show a negative conversion on a
  loss year (it is a quality diagnostic: cash flow vs the loss). The
  TTM metric in `metrics()` uses the strict guard above, matching the
  other `metrics()` ratios. Both are documented; neither is wrong.
- Plain language: "how much of each dollar of profit arrived as cash."

### Share dilution — `shares_growth_1y`, `shares_cagr_3y`, `shares_cagr_5y`

- From annual weighted-average shares outstanding (10-K), one point
  per fiscal year. 1Y: `latest shares / shares one year earlier − 1`.
  3Y/5Y: `(latest shares / shares N years earlier) ^ (1/N) − 1`.
- `None` when either endpoint is missing or ≤ 0. A positive value
  means the share count grew (dilution); negative means buybacks
  shrank it. The statements table also shows the per-year share-count
  change.

### SBC as % of revenue — `sbc_pct_revenue` (annual)

- `latest annual SBC expense / latest annual revenue`, both from the
  same latest year that has SBC and revenue. `None` when either is
  missing.
- SBC is the expense as reported in the 10-K
  (`us-gaap:ShareBasedCompensation`, falling back to
  `AllocatedShareBasedCompensationExpense`). Filers that do not break
  it out get `None`, never an estimate. Plain language: "the share of
  revenue paid to staff in stock instead of cash."

### Working-capital day counts (statement ratios, not `metrics()` keys)

- Debtor days = receivables / revenue × 365 — days to collect from customers.
- Inventory days = inventory / COGS × 365 — days stock sits before sale.
- Payable days = payables / COGS × 365 — days taken to pay suppliers.
- Working-capital days = (current assets − current liabilities) / revenue × 365.
- Cash conversion cycle (CCC) = debtor days + inventory days − payable days.
- Each is `None` when its inputs are missing or the denominator is
  zero; CCC is `None` unless all three day counts are present.
- The profile's new working-capital section shows the last 5 annual
  years of these six figures plus the current ratio, with a note
  calling out the CCC trend from the first to the last year shown.
  Plain language on the section: "The cash conversion cycle counts
  the days from paying suppliers to collecting cash from customers;
  fewer days means cash comes back faster."

### Earnings quality (documentation only — the section already existed)

- Per-year table (last 5 years): net income, operating cash flow,
  free cash flow, cash conversion (CFO / net income), accruals ratio.
  The profile note now also states the TTM cash conversion when
  `metrics()` has one: "Trailing twelve months: operating cash flow
  was Nx net income."

## Trailing-fiscal-year label fix (3d follow-up)

The audit's 3d follow-up is DONE in this batch, not left for later.
`_quarterly_series` used to label every trailing quarter
`fy = last_annual_year + 1`, even when the annuals were stale by more
than a year — so a TTM window could mix a recent quarter with a much
older Q4 (PPG operating income was the named example). The fix assigns
each trailing quarter its fiscal year from the extrapolated year-ends
(`_extrapolated_year_ends`): the year of the first (projected)
year-end on or after the quarter's end date, falling back to an
end-date inference when no year-end is derivable. Applied at all
three sites: `_quarterly_series`, `_quarterly_flow_ytd_series`
(trailing YTD points are grouped by their own computed fiscal year,
so differencing never subtracts a prior-year YTD figure), and
`_quarterly_stock_series`. The now-unused `last_annual_year` /
`last_fy` locals were removed.

Consequence, by design: a ticker whose annuals are stale and whose
Q4 cannot be derived now gets TTM `None` where the old code returned
a mixed-year sum. That is an honest loss, not breakage. The rebuild
validation below checks the 66 TTM values regained in batch 3d are
intact and inspects every TTM loser individually.

## What was built and where

- `lib/edgar.py`
  - Helpers `_nopat(ebit, pbt, tax)` and `_roic(ebit, pbt, tax, equity, debt)`.
  - Helper `_fy_for_trailing_end(end, extrapolated_ends)` for the
    trailing-fy fix (see above).
  - `metrics()`: 10 new keys — `fcf_margin`, `cash_conversion_ttm`,
    `ebitda_ttm`, `net_debt_ebitda`, `ev_ebitda`, `roic`,
    `sbc_pct_revenue`, `shares_growth_1y`, `shares_cagr_3y`,
    `shares_cagr_5y` — in both return dicts (normal and the P/E < 0.1
    share-class-guard early return, where `ev_ebitda` is `None` since
    EV is `None`).
  - `statements()`: annual rows gain `sbc`; annual ratio rows gain
    `roic`, `fcf_margin`, `cash_conversion`, `net_debt_ebitda`,
    `sbc_pct`, `shares_change`; quarterly ratio rows gain TTM-based
    `roic`, `fcf_margin`, `cash_conversion`, `net_debt_ebitda`.
- `profile.js`
  - `halfYearlyRatios` and `ttmRatios`: `roic`, `fcf_margin`,
    `cash_conversion`, `net_debt_ebitda`.
  - `ratiosRowsFor`: the four new rows in the shared list; yearly-only
    "SBC / revenue" and "Share count change" rows.
  - `riskMeasures`: `netDebtEbitda` (annual); `renderRisks` shows it.
  - Key-metrics card: ROIC, net debt / EBITDA, FCF margin, cash
    conversion (14 entries now).
  - Earnings-quality note: TTM cash conversion sentence.
  - New working-capital section: `workingCapitalRows` (last 5 annual
    years) + `renderWorkingCapital`; ids added to
    `PROFILE_TABLE_IDS` / `PROFILE_NOTE_IDS` and the 3c navigation
    clear lists.
- `index.html`
  - New `<section id="working-capital">` with table
    `workingCapitalTable`, note `workingCapitalNote`, and the
    plain-language definition in the heading.
  - Screener header: 6 new `<th>` (FCF margin, ROIC, Cash conv.,
    Net debt / EBITDA, EV / EBITDA, Share dil. 3Y).
  - Sort `<select>`: 12 new options (desc/asc for `fcfMargin`,
    `roic`, `cashConversion`, `netDebtEbitda`, `evEbitda`,
    `sharesCagr3y`).
  - Cache bumps: `app.js?v=16` → `v=17`, `profile.js?v=22` → `v=23`.
- `app.js` — 7 new opt-in columns (`fcfMargin`, `roic`,
  `cashConversion`, `netDebtEbitda`, `evEbitda`, `sharesCagr3y`,
  `sbcPct`): `loadSummary` mapping, placeholder stock, `BASE_SORT_NUM`,
  `BASE_COLS`, `OPT_IN_COLS`, `CSV_COLUMNS` (also advanced-filter
  fields and export columns), `computeCoverage` fields, coverage
  texts, `PERCENT_FIELD_KEYS` (the four percent fields), and
  `FORMULA_FIELD_ALIASES` (all seven). Counts now: sort keys 35,
  advanced fields 38, CSV columns 41 (last column AO). No new filter
  dropdowns (columns + sort + CSV + advanced filters only).
- `scripts/build_static_data.py` — `build_fundamentals_summary` maps
  the 10 new keys (`fcfMargin`, `roic`, `cashConversion`,
  `netDebtEbitda`, `evEbitda`, `ebitdaTtm`, `sharesGrowth1y`,
  `sharesCagr3y`, `sharesCagr5y`, `sbcPctRevenue`) from the per-ticker
  fundamentals files into the summary.
- `docs/metric-formulas.md` — every new `metrics()` key documented;
  "Not computed" updated (net debt/EBITDA, EV/EBITDA, SBC and
  dilution removed; revenue per employee kept with the measured
  reason).
- `docs/phase2-screener-notes.md` — counts updated (sort keys 28 →
  35, numeric fields 31 → 38, CSV columns 34 → 41, last column AH →
  AO, aliases 34 → 41).

## What was honestly skipped and why

- **Revenue per employee**: no standard XBRL headcount tag in EDGAR
  companyfacts. Only 34/517 tickers (6.6%) report any employee-count
  concept, and it is a cover-page figure with no annual series. No
  metric built; the screener still lists it as not available.
- **Net debt / EBITDA for 247/517 tickers**: the TTM EBITDA window is
  incomplete for them (gap quarter or mismatched ends). They show a
  dash, never an annual approximation.
- **No forward P/E, no short interest**: still need a paid source;
  unchanged from before.
- **No revenue segments**: unbuildable from free sources (per the
  standing Phase 4 direction); honest "not available" states remain.

## Tests

- Python: `tests/test_edgar_metrics.py` — 31 tests (20 pre-existing +
  11 new); `tests/test_edgar_fuller.py` — 15 tests (11 + 4 new);
  `tests/test_edgar_quarterly.py` — 28 tests (25 + 3 new
  `TestTrailingFiscalYear`). New cases cover negative earnings, zero
  denominators, missing tax/PBT, gap depreciation quarters, the
  share-class guard, and the trailing-fy fix (a quarterly series with
  annuals ending FY2023 and 10-Qs through Q3 FY2025 labels the
  trailing quarters FY2024 Q1–Q3 and FY2025 Q1–Q3, and `_ttm_strict`
  is `None` where the old code returned a seven-quarter mixed sum).
- Node: `tests/test_screener_filters.js` — 642 checks; new
  `tests/test_profile_phase4.js` — 27 checks (working-capital rows,
  half-yearly and TTM Phase 4 fields, gap/loss cases);
  `tests/test_profile_risks.js` — 17 checks (net debt / EBITDA,
  missing depreciation, non-positive EBITDA). Cache-busting versions
  updated in `tests/test_price_history.js`,
  `tests/test_phase3_company.js`, `tests/test_profile_topholders.js`
  (profile.js v=22 → v=23).
- Full suites: Python `python3 -m unittest discover -s tests` and all
  Node suites — counts recorded in the final report.

## Rebuild validation

Rebuild run Dec 7, 2026 (`scripts/rebuild_financials.py --backup
~/workspace/northstar-screener/financials-backup-4a-2026-12-07
--workers 4`): 517 tickers rebuilt, 0 failed among the 517 (the
5,013 "failed" log lines are the other universe tickers, which have
no `data/financials` file and are skipped by design). Full report:
`scripts/financials-rebuild-validation-2026-12-07-4a.json` (built-in
numbers merged in from the rebuild's own validation pass).

- **All 517 files changed** (16.78 MB total, up from 15 MB): every
  file gains the new metrics keys and ratio rows. For the push, split
  into ~2–3 MB chunks (about 6 chunks).
- Built-in pass: old quarterly field diffs 29 (3d: 1,145), annual
  changed values 21 (3d: 27), ratio changed values 20 (3d: 26),
  quarterly sum mismatches 0, Q4-vs-annual mismatches 0, tickers
  with no quarterly ratios 18 (same as 3d), metrics changed 20
  (3d: 112), quarters total 5,943 (3d: 5,941).
- **No TTM value changed.** Across all TTM-derived keys, every
  surviving value is byte-identical to the backup; the only movements
  are gains (the new keys) and the 62 honest losses below. The fix
  removed invalid values without touching a single valid one.

### New-key coverage (of 517 tickers)

| Metric | Tickers with a value |
|---|---|
| `fcf_margin` | 440 |
| `cash_conversion_ttm` | 473 |
| `ebitda_ttm` | 270 — exactly the pre-build measurement (270/517) |
| `net_debt_ebitda` | 198 (EBITDA exists but net debt is missing or EBITDA ≤ 0 for the rest) |
| `ev_ebitda` | 196 |
| `roic` | 347 |
| `sbc_pct_revenue` | 486 (496 have annual SBC; 10 lack revenue in the same year) |
| `shares_growth_1y` | 498 |
| `shares_cagr_3y` | 492 |
| `shares_cagr_5y` | 466 |

Annual ratio rows (7,073 rows): `sbc` 6,636; `roic` 3,688;
`fcf_margin` 5,847; `cash_conversion` 5,885;
`net_debt_ebitda` 3,646; `sbc_pct` 6,172; `shares_change` 6,284.
Quarterly ratio rows (5,944 rows): `roic` 2,999; `fcf_margin`
4,386; `cash_conversion` 5,324; `net_debt_ebitda` 2,133.

### TTM losses: all 62 inspected, all honest (no regression)

Every loser was traced to its quarterly series. The pattern is one
mechanism: a Q4 value is derived as annual − (Q1+Q2+Q3), and when the
annual input for a concept is missing the derived Q4 is `None`, so
the correct strict TTM window is incomplete. The old values came
from windows the trailing-fy fix proved invalid.

- **Mislabeled quarters (CLX, FERG, DUK — 30 entries).** The old
  files carry duplicate quarterly labels: CLX has two rows labelled
  `Q1 FY2026` (1,429M and 1,905M revenue — the second is really
  Q1 FY2027); FERG has three rows labelled `Q1 FY2026`; DUK's
  latest quarter was labelled `Q1 FY2017` and is really `Q1 FY2018`.
  The old TTMs were computed over those duplicate/misdated windows.
  The fix labels the new quarters correctly (`Q1 FY2027` for CLX
  and FERG, `Q1 FY2018` for DUK) and the true consecutive windows
  are incomplete: CLX has no Q4 FY2026 row at all (no FY2026 annual
  to derive it from); FERG's Q4 FY2026 and Q1 FY2027 cash flows are
  missing. Only 3 tickers changed labels (CLX and FERG gained
  `Q1 FY2027`; DUK's `Q1 FY2017` became `Q1 FY2018`).
- **Missing annual operating income (PPG, GE, IP, LEN, PSA, SWK —
  16 entries).** Annual operating income is `None` for the relevant
  years (PPG: FY2024 and FY2025; GE/IP/LEN/PSA: all recent years),
  so the derived Q4 operating income is `None` and TTM EBIT is
  `None` (ROCE, operating margin, interest coverage). The old PPG
  values are the exact case the fix targets: the code comment
  records that the old window "summed a Q4 two years old with the
  last three quarters" (Q4 FY2023, whose annual exists). The fix
  also improves these series: PPG's quarterly operating income is
  now present for Q2/Q3 FY2025 and Q1–Q3 FY2026, where the old file
  showed `None` for every recent quarter.
- **Missing annual COGS (ATO, T, TT, RVTY — 4 entries).** Annual
  COGS is `None`, so the derived Q4 COGS is `None` and TTM COGS is
  `None` (gross margin only).
- **Missing annual capex (CMS, LNT, RL, WEC — 9 entries).** Annual
  capex is `None`, so the derived Q4 capex is `None` and TTM capex
  is `None` (FCF TTM, FCF yield, P/FCF).
- **Missing annual interest (CHTR, NCLH, RMD — 3 entries).**
  Annual interest is `None`, so the derived Q4 interest is `None`
  and TTM interest is `None` (interest coverage only).
  (30 + 16 + 4 + 9 + 3 = 62 — every loser entry is accounted for.)

**3d-regained check:** of the 106 tickers that regained any TTM-ish
value in batch 3d, 4 tickers lost 15 entries in 4a (FERG 9, DUK 3,
SWK 2, RVTY 1) — each traced to the mechanisms above, none a code
regression. Only one of the 102 tickers that held `fcf_ttm` after 3d
lost it (FERG, mislabeled-window case). PPG kept `fcf_ttm`,
growth and ROE identical (1,588M, 6.39%, 19.77%) and gained
`fcf_margin` 9.51% and `roic` 9.87%; its `ebitda_ttm` stays `None`
(TTM depreciation incomplete).

### Fundamentals files and summary: left to the daily workflow

The 517 `data/fundamentals/*.json` files and
`data/fundamentals-summary.json` were deliberately NOT refreshed
from this rebuild. The fundamentals files carry the live quote price
(AAPL $345.87), while the financials rebuild recomputed metrics
with the older stored price (AAPL $352.78) — the two prices differ
for 516/517 tickers, so copying financials metrics into the
fundamentals files would corrupt every price-dependent value (cap,
P/E, P/FCF, ...). The daily workflow rebuilds fundamentals from
live `metrics()` with the current quote price, and
`build_fundamentals_summary` already maps all ten new keys, so the
new screener columns populate on the next daily run. Until then the
columns show honest dashes (the `loadSummary` mapping treats
missing keys as null). Profile pages read the financials files
directly, so they show the new metrics immediately.
