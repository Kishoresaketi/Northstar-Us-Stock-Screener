# Phase 11 data-accuracy validation notes

Validator: `scripts/validate_data.py` (read-only, never writes data).
Run on the stored 517-ticker snapshot in this tree; reference date
2026-12-06 (the newest quote `generatedAt`, so the snapshot is judged
against its own build date). Financials `asOf` is 2026-11-17 for all
517; quotes were generated 2026-12-06; source is present on 517/517
("SEC EDGAR company facts + Yahoo Finance price").

```
python3 scripts/validate_data.py            # human report
python3 scripts/validate_data.py --json     # machine report
python3 scripts/validate_data.py --strict   # exit 1 on defect failures
```

**Rerun after the first full build** and compare check by check. The
stored snapshot currently fails `--strict` (246 defect failures);
that is the point of the report, and the normal test suite does not
assert on stored data, so it stays green. `--strict` is the gate to
adopt once a rebuild is expected to be clean. Diagnostics (4,881
flags) never fail `--strict`: they are expected for legitimate
reasons explained per check below.

Severity: **defect** = the stored figure is wrong, missing, or
mislabelled in a way that misleads a reader. **Diagnostic** = a flag
that is usually legitimate (noncontrolling-interest residuals,
snapshot-age or ratio-basis differences, crash-shaped chart jumps)
and needs review, not automatic fixing.

## Exact counts on stored data (517 symbols)

| check | severity | pass | fail | uncheckable |
|---|---|---:|---:|---:|
| `files_presence` | defect | 517 | 0 | 0 |
| `extra_files` | diagnostic | 5174 | 0 | 0 |
| `symbol_consistency` | defect | 517 | 0 | 0 |
| `annual_period_order` | defect | 507 | 0 | 10 |
| `annual_gaps` | defect | 478 | 29 | 10 |
| `quarterly_period_order` | defect | 499 | 0 | 18 |
| `quarterly_gaps` | defect | 476 | 23 | 18 |
| `latest_quarter_staleness` | defect | 478 | 39 | 0 |
| `period_label_coverage` | defect | 493 | 24 | 0 |
| `financials_freshness` | defect | 517 | 0 | 0 |
| `source_coverage` | defect | 517 | 0 | 0 |
| `quote_freshness` | defect | 517 | 0 | 0 |
| `annual_fcf_identity` | defect | 6229 | 0 | 844 |
| `quarterly_fcf_identity` | defect | 4567 | 0 | 1377 |
| `annual_expenses_identity` | defect | 5181 | 0 | 1892 |
| `quarterly_expenses_identity` | defect | 4676 | 0 | 1268 |
| `annual_assets_ge_equity` | defect | 6527 | 4 | 542 |
| `quarterly_assets_ge_equity` | defect | 5526 | 0 | 418 |
| `annual_cogs_vs_revenue` | defect | 3677 | 20 | 3376 |
| `quarterly_cogs_vs_revenue` | defect | 3506 | 2 | 2436 |
| `annual_revenue_magnitude` | defect | 6570 | 2 | 501 |
| `annual_net_income_residual` | diagnostic | 4141 | 1957 | 975 |
| `quarterly_net_income_residual` | diagnostic | 4089 | 1430 | 425 |
| `annual_shares_magnitude` | defect | 6384 | 38 | 651 |
| `annual_eps_magnitude` | defect | 5865 | 28 | 1180 |
| `annual_eps_identity` | defect | 5893 | 0 | 1180 |
| `annual_balance_magnitude` | defect | 7047 | 2 | 24 |
| `annual_shares_jump` | defect | 5881 | 35 | 660 |
| `annual_ratio_opm` | defect | 5181 | 0 | 1892 |
| `annual_ratio_net_margin` | defect | 5985 | 0 | 1088 |
| `annual_ratio_debt_equity` | defect | 5221 | 0 | 1852 |
| `annual_ratio_fcf_margin` | defect | 5847 | 0 | 1226 |
| `annual_ratio_asset_turnover` | defect | 6461 | 0 | 612 |
| `summary_internal` | defect | 511 | 0 | 6 |
| `fundamentals_internal` | defect | 511 | 0 | 6 |
| `price_consistency` | defect | 517 | 0 | 0 |
| `financials_price_vs_quote` | diagnostic | 13 | 504 | 0 |
| `cross_current_ratio` | diagnostic | 43 | 379 | 95 |
| `cross_quick_ratio` | diagnostic | 29 | 252 | 236 |
| `cross_fcf_ttm` | diagnostic | 85 | 282 | 150 |
| `ttm_revenue_recompute` | diagnostic | 454 | 20 | 43 |
| `ttm_fcf_recompute` | diagnostic | 329 | 26 | 162 |
| `chart_sanity` | defect | 517 | 0 | 0 |
| `chart_split_shaped` | diagnostic | 486 | 31 | 0 |

Definitions/tolerances: identities (FCF = CFO − capex, expenses =
revenue − operating income) and ratio recomputation at rel tol 1e-6;
cross-snapshot agreement at 0.1%; net-income residual within $5m or
3% of PBT − tax; shares plausible > 100k with adjacent jumps < 10x;
|EPS| ≤ 1000; revenue ≥ $1m; COGS ≤ 1.5x revenue; quarter gaps
60–130 days; latest quarter within 270 days of the reference date;
financials `asOf` no more than 45 days older than the same ticker's
quote; split-shaped = adjacent weekly close ratio outside 0.6x–1.67x.
Row-level checks count rows; period/freshness/cross checks count
tickers. Uncheckable = an input is missing, so the check cannot judge
(it is not a pass).

## Worst defects (stored data, not fixed by editing data)

- **Wrong revenue concept (CPT, LHX).** CPT annual revenue is
  $3.5–13m for 2018–2025 against COGS ~$343–567m (COGS up to 159x
  revenue, 2023); a minor revenue line was picked instead of total
  revenue, and it flows into P/S (664x) and margins. LHX 2010 is the
  same shape (29.8x). Quarterly COGS flags (MRNA Q1 FY2026 2.5x, WDC
  Q2 FY2024 1.9x) look like real gross-loss quarters. Build guard
  added (below); stored rows stay wrong until a rebuild.
- **Share-count scale/placeholder (26 tickers ≤100k shares, 27 with
  ≥10x jumps, 28 rows |EPS| > 1000).** WAT 2024 shares 59,388
  (thousands-scaled; EPS $10,740 against ~$11 neighbours), MPWR one
  year 38,291, HAL first year 921, SPG 8,000, spin-off placeholders
  of 100 shares (VTRS, SW, GEHC, FTV, VLTO), FOX/FOXA 2019 EPS
  $1,595,000,000, YUM 2016 shares 3.67e14 (trillions-scaled). EPS
  identity itself recomputes exactly — the share input is the defect.
- **Stale/missing quarters (39 tickers).** 18 have no quarterly rows;
  21 more end over 270 days before the reference date, the oldest
  NEE Q3 FY2013, CBOE/JBHT Q4 FY2017, AKAM/BNY/DUK/TJX 2018. Period
  labels: 7 missing (ARM, ASML, CCEP, FER, NBIS, PDD, TRI), 17 stale
  (back to NEE Q3 FY2013). TTM figures for these cannot be current;
  the profile now shows the reporting period and build date so the
  staleness is visible instead of implied-current.
- **Fiscal gaps.** Annual gaps > 1y in 29 tickers (DECK and SYY 6y,
  AXP/MAA 5y); quarter gaps outside 60–130d in 23 (AWK 3,469d,
  BNY 821d, DUK/CAH/FDXF/HONA/XOM 273d). Period order itself is clean
  wherever rows exist (507/507 annual, 499/499 quarterly).
- **Assets < equity, 4 annual rows:** AXON 2018 ($169m vs $467m),
  TMUS 2011, VRTX 2018, JCI 2013 (small). Quarterly is clean
  (5,526/5,526). Negative debt: JBHT 2012/2014. Zero revenue:
  VRT 2016/2017.
- **What is exact:** FCF and expenses identities (6,229 + 4,567 and
  5,181 + 4,676 rows, zero failures), all five annual ratio
  recomputations, summary/fundamentals internal cap/EV/P-S/P-FCF/
  FCF-yield/P-E (511/511 checkable each), summary = fundamentals =
  quote price 517/517, file presence and symbol consistency 517/517
  (including BF-B/BRK-B → BF_B/BRK_B), chart timestamps/prices
  517/517.

## Diagnostics, explained

- **Net income vs PBT − tax** is outside $5m/3% on 1,957 annual and
  1,430 quarterly rows. This is mostly noncontrolling interest,
  discontinued operations and attribution (net income attributable to
  common vs total), not an arithmetic defect — the identities that
  must hold exactly do. Kept diagnostic with worst offenders listed.
- **Financials price vs quote price** differs > 0.1% on 504/517:
  financials are the 2026-11-17 build, quotes 2026-12-06. SNDK is the
  extreme (809.11 vs 102.46) and its stored chart also ends
  2026-11-13 near $885, so that ticker's stored price history and
  quote disagree by ~8x — worth a rebuild check, not a code guess.
- **Current/quick ratio basis:** financials.metrics (annual balance
  sheet) vs fundamentals (latest quarter) disagreed > 0.1% on
  379/422 current and 252/281 quick. Code is now aligned on the
  latest-quarter basis (below); stored files keep the old basis
  until a rebuild, so these diagnostics should collapse then.
- **FCF TTM basis/staleness:** financials.metrics vs fundamentals
  differs on 282/367. The fundamentals side is the regen basis:
  it matches the strict 4-quarter sum of the stored quarterly rows
  on 329/355 checkable tickers (`ttm_fcf_recompute`), and revenue
  TTM on 454/474. The 26/20 mismatches are the live-refreshed stale
  tickers (metrics() from newer filings than the stored quarters)
  plus window differences. So the disagreement is mostly the
  Nov-17 build-time metrics window vs the later regen window —
  snapshot age, not two formulas. After a single full build both
  sides come from one run and this should collapse; if it does not,
  the remaining names are the ones to investigate.
- **Split-shaped chart jumps (31 tickers at the 0.6x threshold).**
  Stored closes are split-adjusted: AAPL Aug 2020 sits at ~$124.8
  (the $499 pre-split close / 4) and NVDA Jun 2024 at ~$120.9
  ($1,208 / 10), with no jump at either split, and 2016 AAPL at
  ~$27.5. Yahoo's chart `close` is split-adjusted (not
  dividend-adjusted), and rebasing/performance math
  (`rebaseSeries`, `peerPerformance`, `seriesReturn`) is plain
  close-to-close on those closes, excluding missing/non-positive
  points — no code change needed. Flagged jumps are crashes and
  corporate actions, not unadjusted splits: Mar 2020 (APA, NCLH,
  TRGP, RCL, OKE), PCG Jan 2019 (wildfire bankruptcy), KDP Jul 2018
  (Dr Pepper Snapple merger, 0.20x), SKYD Mar 2021. The profile
  already notes charts are split-adjusted and exclude dividends.

## Code fixes in this pass

- **Liquidity basis aligned.** `lib/edgar.metrics()` now uses the
  latest quarter-end balance sheet reporting both current assets and
  current liabilities (inventory from the same quarter), identical to
  `scripts/regen_fundamentals.py` (which also now scans back for the
  latest quarter with both sides instead of only the last row).
  Documented in `docs/metric-formulas.md`. Stored data unchanged.
- **Build guards (drop to unknown, never rescale).**
  `_sanitize_shares_by_year`: non-positive, ≤100k-against-100x-larger
  median, and ≥1000x-median share counts are dropped (WAT/MPWR/
  spin-off/YUM shapes); a genuinely small float is kept.
  `_latest_shares`: a ≤100k cover-page count 100x below the weighted
  count falls back to weighted. `_revenue_is_implausible`: revenue
  non-positive, or COGS > 10x revenue while revenue < 1% of assets
  (CPT shape), becomes unknown in annual/quarterly statements and
  TTM revenue; a real gross-loss quarter (MRNA 2.5x) is untouched.
  Picking the correct CPT revenue concept needs EDGAR fixture
  evidence and is deferred to the rebuild — the validator flags the
  stored rows meanwhile.
- **Missing never renders as 0/NaN/'null'/'undefined'.** Profile and
  app formatters (`money`, `fmt*`, `escapeHtml`, table cells) dash
  missing/non-finite values; a reported zero still shows as zero.
  `entry.filers || 0` → "An unknown number of managers"; old
  valuation growth `m.growth || 0` → blank input with "not reported"
  placeholder; DCF missing net debt/growth is named missing and the
  model does not run (an explicit user growth assumption still
  runs); summary non-finite values sanitize to unknown on load;
  quote price/change display paths finite-guarded.
- **Freshness labelling.** Profile header: "Financials built
  Nov 17, 2026 · Source: … · Reporting period: Q4 FY2026", with
  "stale snapshot, N days old" past 45 days; quote refresh appends
  the quote's own date instead of overwriting with a time-only
  "Updated HH:MM". Screener/watchlist/portfolio/alert labels call
  the summary Last-Modified what it is — "Summary file dated …
  (file date, not a filing date)" — and breadth no longer says
  "Snapshot today". `api-client.js` `updatedAt` is the newest stored
  `generatedAt` or `null` (never epoch 0, never `Date.now()` for
  static fundamentals); callers show "Quote time unknown".
- Cache busts: `app.js?v=21`, `profile.js?v=35`, `dcf.js?v=2`,
  `api-client.js?v=4` (superseding the security-pass pins in
  `docs/phase11-security-notes.md`; watchlist v2 / peer-compare v2
  unchanged). Tests: `tests/test_data_validation.py` (fixtures),
  guard/liquidity tests in `tests/test_edgar_metrics.py` and
  `tests/test_regen_fundamentals.py`, `tests/test_phase11_data.js`.

## Deferred

- Stored-data defects above (CPT concept, scaled shares, stale
  quarters, gaps) need the first full build; rerun the validator
  after it and adopt `--strict` once defect failures reach zero.
- SNDK stored price/chart vs quote (~8x) to verify at rebuild.
- Live-preview check of the new freshness labels is owed after push
  (no real-browser check was possible locally; DOM-stub smoke only).
- NS-09 (historical secret scan) was not run, per instructions.

## Audit follow-up (2026-12-13)

A read-only audit after the first Phase 11 push found major defects
the first pass missed. Code fixes landed in this follow-up; stored
data was NOT edited, so stored figures stay wrong until the first
full rebuild and the validator flags them. NS-09 was not run.

### New validator checks, counts on stored data (517 symbols, ref 2026-12-06)

| check | severity | pass | fail | uncheckable |
|---|---|---:|---:|---:|
| `fin_fcf_ttm_vs_quarters` | defect | 72 | 305 | 140 |
| `phase4_fundamentals_coverage` | defect | 0 | 3400 | 1253 |
| `phase4_summary_coverage` | defect | 0 | 3400 | 1253 |
| `bs_anchor_staleness` | defect | 475 | 22 | 20 |
| `currency_presence` | defect | 0 | 517 | 0 |
| `freshness_schema` | defect | 0 | 517 | 0 |
| `negative_payments` | defect | 508 | 9 | 0 |
| `duplicate_quarter_labels` | defect | 496 | 3 | 18 |

Phase 4 coverage counts ticker-fields (9 fields x 517), hence the
large fail counts: every non-null Phase 4 figure in
financials.metrics (3,400 of them) is null in fundamentals and in
the summary. Total defect failures rise from 246 to 8,419 almost
entirely from these new checks (6,800 Phase 4 ticker-fields, 517
currency, 517 freshness, 305 FCF TTM); diagnostics unchanged at
4,881. Worst offenders: SOLV/BA/CBOE on FCF TTM (YTD contamination),
PNR/UNH equity anchor FY2014 vs Q3 FY2026, CCI negative
dividends/capex, FDX/FDXF/FERG duplicate/scrambled quarter labels.

### Fixes

1. **TTM FCF YTD contamination.** `metrics()` built CFO/capex
   quarters from framed/smallest-magnitude points, summing
   year-to-date cash-flow figures as quarters. CFO/capex (and
   depreciation, already correct) now use YTD differencing
   (`_quarterly_flow_ytd_series`, the `statements()` basis), strict
   consecutive windows ending at the same quarter; margins, cash
   conversion, coverage and EBITDA require aligned window ends.
   Interest/COGS/revenue/income/EBIT are income-statement lines with
   real 3-month 10-Q figures and keep the framed series; SBC/tax/PBT
   are annual-only inputs. The metrics test fixture now carries
   realistic YTD cash-flow points (framed points masked the bug),
   with Q2-latest and Q3-latest TTM-equals-quarter-sum tests.
   P/FCF, FCF yield/margin/growth are fixed by construction.
2. **Phase 4 regen parity.** `regen_fundamentals.compute_metrics`
   now computes fcf_margin, roic, cash_conversion_ttm,
   net_debt_ebitda, ev_ebitda, ebitda_ttm, sbc_pct_revenue and share
   dilution from stored statements (missing stays null), the summary
   builder carries them, and a shape-parity test pins regen keys
   against `metrics()` keys. EPS/share CAGRs from stored rows are
   unknown across a >40% share jump (unadjusted split). Note NVDA's
   stored quarterly capex is entirely null, so its regen FCF margin
   stays honestly null until a rebuild captures the capex concept.
3. **Balance-sheet anchor.** Equity falls back to the NCI-inclusive
   concept when attributable goes stale; each balance-derived metric
   anchors to the latest year with all inputs and is null (with a
   data note and `balance_sheet_fy`) when the anchor is >1 FY behind
   the TTM period. Liquidity is gated the same way. Stored files
   still mix periods until rebuild; the profile notes the anchor.
4. **Units/currency.** `_points` reads USD only for money concepts
   and shares only for share concepts; `currency` is stored in
   financials/fundamentals/summary (USD, or null fail-closed for
   non-USD filers); profile unit labels read it with an honest
   not-stored fallback, and fmtMillions drops the $ sign when the
   currency is not USD.
5. **Missing-as-zero / truthiness.** Debt aggregation precedence
   (comprehensive concept wins, no double-count, missing current
   portion unknown, negative component voids); genuine zeros compute
   as zero (EPS, ROE, growth, book value, DPS/yield); negative
   dividends/capex/debt/revenue become unknown. DCF missing-net-debt
   behaviour from the first pass verified unchanged by its suite.
6. **Freshness schema.** Rebuild restamps asOf/generatedAt and
   recomputes pros/cons; fundamentals/summary carry build stamps,
   currency and period label; the summary builder recomputes
   price-derived figures from the fresh quote price (or nulls them),
   so fast mode no longer leaves cap/P-E stale; screener/profile
   labels read the stamps with file-date fallback.
7. **EPS/share honesty.** EPS relabelled "EPS (net income / shares)"
   everywhere (annual cover shares, quarterly latest shares; not
   reported diluted EPS). Historical valuation dashes split-suspect
   years (>40% share jump or |EPS| > 1000) instead of dividing
   split-adjusted closes by unadjusted per-share figures.
8. **Stale quarters / periods.** Profile data notes flag empty or
   >270-day-stale quarterly rows beside the TTM period, duplicate
   labels, stale equity anchor, missing currency, build-time
   `data_notes`, and mixed peer vintage. TTM/growth in the profile
   require label-consecutive quarters (dedupe + sort), never
   slice(-4) over scrambled rows. Annual rows now store
   curr_assets/curr_liab/receivables/inventory so liquidity and
   working-capital series are reproducible from stored files.
9. **Small audit items.** pros_cons revenue CAGR counts fiscal years
   not rows; negative-equity debt/equity is a watchout, never
   "modest leverage"; negative dividends give no yield; peer entries
   carry a vintage label and the UI states live/static mixing.

Cache busts: `app.js?v=22`, `profile.js?v=36` (changed files);
`dcf.js?v=2`, `api-client.js?v=4`, `watchlist.js?v=2`,
`peer-compare.js?v=2` unchanged. Tests:
`tests/test_phase11_audit_followup.py` (17) and
`tests/test_phase11_audit_followup.js` (31 checks), plus fixture
updates (YTD cash-flow points, shares-unit fixtures, cache-bust
pins, validator clean fixture carries currency/stamps/Phase 4).

### Deferred, with evidence

- **True diluted weighted-average EPS** from EDGAR
  (`EarningsPerShareDiluted` / diluted weighted shares): not built;
  the relabel is the honest minimum. The concept needs its own
  unit/period fixture evidence (USD/shares unit, quarterly vs YTD
  frames) before it can replace NI/shares without repeating the
  unit-contamination defect.
- **Re-anchoring `statements()` quarters** off the revenue series
  (35 stale/empty quarterly arrays): display now notes the lag;
  re-anchoring changes every quarterly table's basis and needs a
  rebuild comparison to validate, so it rides with the first full
  build rather than this pass.
- **Stored-data defects** (all counts above, CPT concept, scaled
  shares, stale quarters): first full build, then rerun the
  validator; `--strict` stays the gate once defect failures reach
  zero. Phase 4 summary coverage should go to ~0 fails after a
  regen/rebuild with the parity fix; currency/freshness to 0 after
  a rebuild stamps them.
- **Live-preview check** of the new labels/notes is owed after push
  (DOM-stub smoke only locally, as before).
- NS-09 (historical secret scan) was not run, per instructions.
