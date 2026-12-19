# Northstar metric formulas

Every number `lib/edgar.py` `metrics()` returns, with its formula and the
rule for when it is unknown (`None`, shown as a dash) instead of a
misleading value. The same rules apply to the per-ticker fundamentals
files, the `data/fundamentals-summary.json` screener table, and the live
`/api/fundamentals` response — they all come from `metrics()`.

## Inputs

- **Price**: live Yahoo price at request time (or the stored quote price
  in the static build).
- **Shares**: most recent shares outstanding — the cover-page figure when
  current (within 2 years), else weighted-average shares from the latest
  10-K. If neither is current, every share-derived figure is `None`.
- **TTM figures**: trailing-4-quarter sums from the strict quarterly
  windows (`_ttm_strict`). A gap quarter makes the TTM figure `None`,
  never a sum spanning five quarters. The prior TTM is the 4-quarter sum
  ending one year before the latest quarter (`_prior_ttm_strict`).
  Combined ratios (margins, coverage, FCF margin, cash conversion,
  EBITDA) additionally require both windows to end at the same quarter.
- **Cash-flow TTM figures are YTD-differenced.** 10-Q cash-flow
  statements report year-to-date CFO/capex/depreciation/dividends,
  never 3-month figures, so each quarter is the difference from the
  prior YTD point in the same fiscal year
  (`_quarterly_flow_ytd_series`, the basis `statements()` uses).
  `metrics()` previously built CFO/capex quarters from framed/
  smallest-magnitude points and summed YTD values as quarters; the
  audit found `fcf_ttm` disagreed with the stored-quarter sum for
  305/377 checkable tickers. Income-statement lines (revenue, income,
  EBIT, COGS, interest) do carry 3-month 10-Q figures and keep the
  framed quarterly series. SBC, tax and PBT enter only as annual
  figures (ROIC/SBC), so no YTD window applies to them.
- **Annual figures**: one 10-K point per fiscal year (`_annual_concept`).
  Flows (revenue, income) use the latest year available.
- **Balance-sheet anchor.** Each balance-derived metric (ROE, ROCE,
  debt/equity, book value, net debt, ROA, ROIC) anchors to the latest
  fiscal year reporting all its inputs, and is `None` when that anchor
  is more than one fiscal year behind the TTM period end, with a
  `data_notes` entry naming the anchor year (`balance_sheet_fy` is
  returned alongside). Equity is attributable `StockholdersEquity`
  when current, falling back to the NCI-inclusive
  `StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest`
  when the attributable tag goes stale (UNH/PNR: attributable stops
  FY2014). Liquidity anchors to the latest quarterly balance sheet
  and is gated the same way.
- **Units and currency.** EDGAR points are read through a per-concept
  unit allowlist: money concepts read `USD` points only, share-count
  concepts read `shares` only; `EUR`/`CNY`/`USD/shares` points never
  merge into a USD series. `currency` is `"USD"` when core statement
  concepts carry USD points, else `None` and money figures are
  unknown rather than mislabelled. Statement tables label units from
  the stored `currency` field, with an honest "currency not stored"
  fallback for older builds.
- **Debt aggregation.** The `Debt` concept wins when present. Else
  the comprehensive `LongTermDebtAndCapitalLeaseObligations` (which
  already includes long-term debt) plus short-term borrowings; else
  long-term + current + short-term. Components are never all summed
  (that double-counts), a missing current portion makes total debt
  unknown (not zero), and a negative component voids the total.
- **FCF (TTM)**: TTM operating cash flow minus TTM capex (capex is a
  positive payment, so FCF = CFO − capex), both YTD-differenced
  windows ending at the same quarter.
- **Net debt**: debt minus cash from the latest annual year reporting
  both, subject to the balance-sheet anchor gate.
- **EBITDA (TTM)**: TTM operating income plus TTM depreciation. Both
  series must be complete strict TTM windows ending at the same quarter;
  a gap quarter or mismatched ends makes EBITDA `None`. Depreciation
  comes from the quarterly YTD series (10-Qs report it year-to-date,
  so each quarter is the difference from the prior YTD point in the
  same fiscal year).
- **NOPAT**: operating income × (1 − effective tax rate), effective
  tax rate = income tax / pre-tax income from the same year. `None`
  when pre-tax income ≤ 0 or the tax is missing. Negative NOPAT is
  reported as-is (a negative ROIC is a real signal).
- **Invested capital**: latest equity + latest debt — the same
  denominator as ROCE, so ROIC and ROCE stay directly comparable.
- **Share-based compensation (SBC)**: the annual SBC expense tag
  (`us-gaap:ShareBasedCompensation`, falling back to
  `AllocatedShareBasedCompensationExpense`) from the 10-K.
- **Share counts**: annual weighted-average shares outstanding from
  the 10-K, one point per fiscal year.

## Valuation

| Metric | Key | Formula | Unknown when |
|---|---|---|---|
| Market cap | `cap` | price × shares | price or shares missing |
| Enterprise value | `ev` | cap + net debt | cap or net debt missing |
| P/E | `pe` | price / EPS TTM | EPS ≤ 0 or missing; also `None` when P/E < 0.1 (share count and price are not the same share class) |
| EPS (TTM) | `eps_ttm` | TTM net income / shares | income or shares missing |
| Price / sales | `ps` | cap / TTM revenue | cap or TTM revenue missing |
| Price / FCF | `pfcf` | cap / TTM FCF | cap missing, or FCF ≤ 0 (a P/FCF for cash-burning companies is not a valuation signal) |
| FCF yield | `fcf_yield` | TTM FCF / cap | FCF or cap missing (kept signed: negative FCF gives a negative yield) |
| PEG | `peg` | P/E / (EPS growth × 100), EPS growth = TTM income / prior TTM income − 1 | P/E missing, or EPS growth ≤ 0 (a PEG for shrinking earnings is not a signal) |
| Book value / share | `book_value_per_share` | latest equity / shares | equity or shares missing |

## Historical valuation (Phase 5)

Year-end multiples come from `histValRows()` in `profile.js`: the
year-end close is the closest trading close to Dec 31 of each fiscal
year (within 14 days, else that year is blank), combined with that
year's reported filings.

| Multiple | Formula (per fiscal year) | Unknown when |
|---|---|---|
| P/E | year-end close / EPS (net income / shares) | EPS ≤ 0 or missing; split-suspect year (below) |
| Price / sales | year-end close / (revenue / shares) | revenue or shares missing, or revenue per share ≤ 0 |
| Price / book | year-end close / (equity / shares) | equity or shares missing, or book value per share ≤ 0 |
| EV / EBITDA | (close × shares + debt − cash) / (operating income + depreciation) | close, shares, debt or cash missing; EBITDA ≤ 0 or missing |
| Price / FCF | year-end close / (FCF / shares) | close, FCF or shares missing; FCF per share ≤ 0 |

- **EPS is net income / shares, not reported diluted EPS.** Annual
  EPS divides net income by cover-page shares; quarterly EPS divides
  by the latest share count. The UI labels it "EPS (net income /
  shares)" everywhere. True diluted weighted-average EPS from EDGAR
  concepts is deferred (see phase11 notes).
- **Split/unit guard.** Chart closes are split-adjusted while EPS
  and share counts are as reported that year, so a year with a >40%
  share-count jump into or out of it (split-shaped), or |EPS| > 1000,
  shows a dash for every per-share multiple (P/E, P/S, P/B, EV/EBITDA,
  P/FCF) instead of a false multiple. The close itself still shows.
- **Valuation percentile**: the current multiple (live price, TTM
  figures from `metrics()`) ranked against its own year-end values.
  Midrank percentile: 100 × (below + 0.5 × equal) / n, rounded to a
  whole percent. A rank needs at least three past year-ends; fewer is
  noise, so the row says so instead of showing a rank. The current
  multiple and the history are close cousins, not twins: the current
  one uses TTM figures, the history uses reported fiscal-year figures.
- **Peer valuation table**: the same four multiples (P/E, EV/EBITDA,
  price/FCF, price/sales) for the company and its closest peers, plus
  the peer median — peers only, per multiple, over the peers with a
  reported value for that multiple. A peer missing a multiple shows a
  dash. Peer multiples are build-time values (from each peer's stored
  metrics), like the peer P/E already in the comparison table; the
  live `/api/financials` endpoint returns full peer metrics dicts.
- **Forward P/E** stays unbuilt: there is no free source for analyst
  earnings estimates (see "Not computed" below). The same holds for
  earnings estimates/surprise and short interest.

## DCF valuation (Phase 5 batch 5b)

The DCF figures are computed in the browser (`dcf.js`, rendered by
`renderValuation` and `renderDcfCalculator` in `profile.js`), not by
`metrics()`, so they are documented here for completeness rather than
as `metrics()` keys. Every input is a labelled assumption; reported
figures are only the starting defaults, and a figure that is not
reported is shown as unavailable, never filled in.

Two models sit in the Intrinsic value section:

- **Free-cash-flow DCF** (existing): trailing-twelve-month free cash
  flow grown for five years, plus a terminal value. Base growth is the
  reported revenue growth clamped to 0–15% at a 10% discount rate and
  2.5% terminal growth (all three editable); bear is 0% growth, 12%
  discount, 2% terminal; bull is base growth + 5 points (capped at
  20%), 8% discount, 3% terminal. The reverse DCF solves for the
  constant growth rate that makes the value equal the current price
  (bisection over −50% to +50%). Unknown (`null`, shown as a dash or an
  "unavailable" line naming the missing figure) when FCF ≤ 0 or
  missing, shares or price missing, or discount rate ≤ terminal
  growth. Audit C: an edited base case in that state is named
  (`invalid`) and shown undefined while the fixed bear/bull cases
  still compute; negative terminal growth (> −100%) is valid, as in
  the calculator. Each case reports its terminal share,
  PV(terminal value) / enterprise value (null when EV ≤ 0), with a
  warning at ≥75% and a stronger one at ≥90% / >100%. The figure
  formerly labelled "margin of safety" is (value − price) / price,
  i.e. upside vs the current price, and is labelled that way.
  A sensitivity grid shows base-case value per share across discount
  rate (the FCF model's WACC analogue, ±2 points) × terminal growth
  (±1 point); undefined pairs are blank cells. Cash flows are
  discounted a full year each (no mid-year discounting).
- **Customizable DCF calculator** (batch 5b, `dcfModel`): revenue is
  projected five years at the assumed revenue growth. Each year's
  free cash flow to the firm is

  `revenue × operating margin × (1 − tax rate) + depreciation − capital expenditure − working-capital build`

  where depreciation and capital expenditure are assumed fractions of
  revenue and the working-capital build is the assumed operating
  working-capital share of revenue times that year's revenue
  increase. Cash flows are discounted at WACC; the terminal value is
  the first post-projection year's free cash flow (revenue grown at
  terminal growth, same margins and fractions) divided by
  (WACC − terminal growth). Enterprise value is the present value of
  both parts; equity value is enterprise value minus reported net
  debt; value per share is equity value over reported shares
  outstanding. Bear/base/bull shift the entered assumptions by fixed,
  shown amounts (growth and margin ∓5 points, WACC ±2 points,
  terminal growth ∓0.5 points). Sensitivity grids show value per
  share across WACC × terminal growth and revenue growth × operating
  margin, with the base case highlighted; a combination with WACC ≤
  terminal growth is a blank cell. The calculator likewise reports
  terminal share = PV(terminal value) / EV from the model's own
  breakdown (`explicitPv + terminalPv = enterpriseValue`), with the
  same 75% / 90% warning bands; a non-positive EV has no terminal
  share rather than a meaningless percentage.

Calculator defaults, each labelled in the UI with its source:

| Assumption | Default | Unavailable when |
|---|---|---|
| Revenue growth | reported revenue growth clamped to 0–15% (annual growth if TTM growth is absent); the cap is stated when it bites | no reported growth |
| Operating margin | reported TTM operating margin, else latest fiscal year | neither reported |
| Tax rate | most recent effective rate, tax / profit before tax | no usable year, or the rate is outside 0–60% (shown in the label, not used) |
| Capital expenditure | most recent fiscal year, as a fraction of revenue | not reported in the last three fiscal years |
| Depreciation | most recent fiscal year, as a fraction of revenue | not reported in the last three fiscal years |
| Working capital | most recent quarter's receivables + inventory − payables, as a fraction of base revenue (inventory excluded and stated when not reported) | components not reported |
| WACC | 10% — pure assumption, no reported figure exists | — |
| Terminal growth | 2.5% — pure assumption | — |

The projection base is reported TTM revenue (else the latest fiscal
year's), reported shares outstanding (else the latest fiscal year's)
and reported net debt (else the latest quarter's or fiscal year's
debt − cash), each labelled. No reported revenue means no model;
missing net debt or shares means enterprise value still shows but
equity value, per-share value and the sensitivity grids stay
unavailable rather than assuming zero debt. WACC at or below terminal
growth shows an explanation instead of a value. Editing any input
marks it as the user's own assumption.

## Profitability

| Metric | Key | Formula | Unknown when |
|---|---|---|---|
| ROE | `roe` | TTM net income / latest equity | income or equity missing |
| ROCE | `roce` | TTM EBIT / (latest equity + latest debt) | EBIT, equity or debt missing |
| ROIC | `roic` | NOPAT / invested capital, both from the latest annual year that has operating income, pre-tax income, tax, equity and debt all present (never a mix of years) | any of the five inputs missing, pre-tax income ≤ 0, or invested capital ≤ 0 |
| ROA | `roa` | TTM net income / latest assets | income or assets missing |
| Gross margin | `gross_margin` | (TTM revenue − TTM COGS) / TTM revenue | revenue or TTM COGS missing |
| Operating margin | `op_margin` | TTM EBIT / TTM revenue | EBIT or revenue missing |
| Net margin | `net_margin` | TTM net income / TTM revenue | income or revenue missing |
| FCF margin | `fcf_margin` | TTM FCF / TTM revenue | FCF or TTM revenue missing (kept signed: a cash-burning company shows a negative margin) |

## Financial health

| Metric | Key | Formula | Unknown when |
|---|---|---|---|
| Debt / equity | `debt_equity` | latest debt / latest equity | debt or equity missing |
| Net debt | `net_debt` | latest debt − latest cash | debt or cash missing |
| Net debt / EBITDA | `net_debt_ebitda` | latest net debt / TTM EBITDA | net debt or EBITDA missing, or EBITDA ≤ 0 (leverage is not infinite when earnings are negative) |
| EV / EBITDA | `ev_ebitda` | EV / TTM EBITDA | EV or EBITDA missing, or EBITDA ≤ 0 |
| Quick ratio | `quick_ratio` | (current assets − inventory) / current liabilities, all from the latest quarter-end balance sheet that reports both current assets and current liabilities (inventory from that same quarter) | any input missing in that quarter, or current liabilities zero |
| Current ratio | `current_ratio` | current assets / current liabilities from the same latest quarter-end balance sheet as the quick ratio | any input missing, or current liabilities zero |
| Interest coverage | `interest_coverage` | TTM EBIT / TTM interest expense | EBIT or interest missing, or interest ≤ 0 (coverage is not infinite when a filer reports no interest) |

## Growth

| Metric | Key | Formula | Unknown when |
|---|---|---|---|
| Revenue growth (TTM) | `growth` | TTM revenue / prior TTM revenue − 1 | either TTM missing |
| Revenue CAGR 3Y / 5Y | `rev_cagr_3y` / `rev_cagr_5y` | (latest annual revenue / revenue N years earlier) ^ (1/N) − 1 | either endpoint missing or ≤ 0 |
| EPS CAGR 3Y / 5Y | `eps_cagr_3y` / `eps_cagr_5y` | (latest annual EPS / EPS N years earlier) ^ (1/N) − 1, annual EPS = annual income / annual weighted-average shares | either endpoint missing or ≤ 0, or a year without weighted shares |
| FCF growth | `fcf_growth` | TTM FCF / prior TTM FCF − 1 | either FCF missing, or prior FCF ≤ 0 |

## Other

| Metric | Key | Formula | Unknown when |
|---|---|---|---|
| Dividend / share | `dividend_per_share` | latest full-year dividends / shares (dividends year must be within 2 years) | dividends or shares missing, dividends stale, or dividends negative (a payment cannot be negative; CCI shape) |
| Dividend yield | `dividend_yield` | dividend per share / price | dividend per share or price missing (a reported zero dividend gives a 0% yield, not unknown) |
| Cash conversion (TTM) | `cash_conversion_ttm` | TTM operating cash flow / TTM net income | either TTM missing, or TTM income ≤ 0 (the ratio has no meaning on a loss year) |
| EBITDA (TTM) | `ebitda_ttm` | TTM operating income + TTM depreciation, both windows ending at the same quarter | either TTM missing, or the windows end at different quarters |
| SBC / revenue | `sbc_pct_revenue` | latest annual SBC expense / latest annual revenue, both from the same latest year that has SBC and revenue | SBC or revenue missing |
| Share dilution 1Y | `shares_growth_1y` | latest annual shares / shares one year earlier − 1 | either year's shares missing |
| Share dilution 3Y / 5Y | `shares_cagr_3y` / `shares_cagr_5y` | (latest annual shares / shares N years earlier) ^ (1/N) − 1 | either endpoint missing or ≤ 0 |
| Shares outstanding | `shares_outstanding` | see Inputs | no current share count |
| Period label | `period_label` | e.g. `Q4 FY2025` for the latest quarter | no quarterly series |

## Screener display, sector and score inputs

- **Universe.** The screener covers the listed US common-stock universe
  (5,515 companies in the Dec 18, 2026 snapshot in
  `scripts/universe/all_listed.json`; ETFs, warrants, preferreds and OTC
  excluded). It is not limited to the S&P 500 + Nasdaq-100.
- **Sector.** Sector tags exist only for the 517 S&P 500 + Nasdaq-100
  members. Every other company shows Sector **N/A** in the table and
  exports; no sector is guessed. The five-factor score ranks a tagged
  company's inputs within its sector when 5+ sector peers have the
  input, and ranks every other input against the whole listed universe
  (see `docs/scoring-methodology.md`; each score tooltip states its
  basis, factors, weights, inputs used/missing, confidence and vintage).
- **Score inputs** are the metrics defined above: ROE, ROCE, revenue
  growth (TTM), P/E (TTM), price / book (snapshot price / book value
  per share, only when book value is positive), price change today
  (summary snapshot) and debt / equity, at default weights
  25 / 20 / 25 / 15 / 15. A missing factor is left out and the composite
  rescaled; confidence is the share of total weight with data.
- **Default columns** are Company (pinned while scrolling), Price,
  Market cap, P/E, Revenue growth, ROE, ROCE, Debt / equity, FCF yield,
  Score and Sector. All other columns, the advanced AND/OR filters and
  custom formulas remain available unchanged. Header tooltips give each
  column's formula, source and period; the table footer names the
  summary snapshot vintage. Live refresh updates visible-row price and
  1D change only, never the fundamentals or scores beside them.
- **N/A, never zero.** In the screener table a missing value shows
  `N/A` (exports keep the cell empty); a reported zero still shows as
  zero. Profile and statement tables keep the dash convention below.

## Conventions

- **Liquidity basis (Phase 11).** Quick/current ratios use the latest
  quarterly balance sheet in both `lib/edgar.metrics()` and
  `scripts/regen_fundamentals.py`. They previously diverged (annual vs
  quarterly) and disagreed on 379/422 stored tickers; stored files
  still carry the old basis until the next rebuild, which
  `scripts/validate_data.py` reports as the `cross_current_ratio` /
  `cross_quick_ratio` diagnostics.
- **Implausible shares/revenue are dropped, never rescaled.** A share
  count that is thousands-scaled or a placeholder against the filer's
  own history (e.g. 59,388 against ~60m neighbours, or 100 shares
  before a spin-off) and a revenue figure with the wrong-concept shape
  (COGS over 10x revenue while revenue is under 1% of assets) become
  unknown (dash), not a multiplied guess.
- **Never zero for missing; zero is a real figure.** A missing input
  makes the metric `None`, shown as N/A in the screener table and a dash in profile/statement tables. A reported zero (zero TTM
  income, zero dividends, zero equity in book value) computes as zero
  where the denominator allows, never as unknown.
- **Freshness schema.** Financials carry `asOf`/`generatedAt` stamped
  when statements+metrics were built (rebuilds restamp, never preserve
  the old date); fundamentals and summary rows carry
  `generatedAt`/`asOf` plus `currency` and `periodLabel`. The summary
  builder recomputes price-derived figures (cap, P/E, EV, P/S, P/FCF,
  FCF yield, EV/EBITDA, dividend yield, PEG scaled by P/E) from the
  freshest quote price, or nulls them when an input is missing, so
  fast-mode prices never sit beside stale caps. The screener labels
  the summary by its data build stamp, falling back to the file date
  labelled as a file date.
- **Regen parity.** `scripts/regen_fundamentals.py` computes the full
  `metrics()` shape from stored statements, including the Phase 4
  block; a shape-parity test pins regen keys against `metrics()` keys
  so a regen can never wipe a field again. EPS/share CAGRs from stored
  rows are unknown across a >40% share jump (unadjusted split).
- **Peer vintage.** Live peers and build-time static peers are
  labelled (`vintage`, `peer_vintage_mixed`); the UI states the mix
  instead of implying one snapshot.
- **Negative earnings.** EPS is reported (negative is a real number);
  P/E is `None` for EPS ≤ 0, never negative.
- **Restatements.** The latest filing wins per year-end; quarterly
  series use the latest restated vintage.
- **Fiscal years.** All figures follow the filer's own fiscal year;
  "latest year" is the filer's latest 10-K year, not a calendar year.
- **Share-class guard.** If P/E < 0.1, the share count and the price do
  not belong to the same share class: cap, P/E, EPS, book value, EV,
  EV/EBITDA, P/S, P/FCF, FCF yield and PEG are all `None` on that path,
  while the non-share figures (ROE, ROCE, ROIC, growth, margins,
  ratios, CAGRs, dilution, SBC) still compute.

## Not computed (needs a new source or verification)

- **Forward P/E**: needs analyst estimates (paid provider).
- **Short interest**: no parsed source in the pipeline yet.
- **Revenue per employee**: no standard XBRL headcount tag exists in
  EDGAR companyfacts. Measured across all 517 index tickers, only 34
  (6.6%) report any employee-count concept (`EntityNumberOfEmployees`
  on 33, `NumberOfEmployees` on 1) — a cover-page figure with no
  annual series, far too sparse to build a metric on. Skipped
  honestly; it stays unavailable rather than approximated.
- **Working-capital formulas**: the day-count ratios (debtor days,
  inventory days, payable days, working capital days, cash conversion
  cycle) are defined in `docs/phase4-financial-intelligence-notes.md`
  and in the profile's working-capital view; they are statement-table
  ratios, not `metrics()` keys, so they live outside this document.

## Peer comparison (Phase 7, Dec 13, 2026)

The advanced peer comparison panel (`peer-compare.js`) reads each
company's stored reported financials; it computes nothing new except
EPS growth and price performance:

- **EPS growth**: latest fiscal-year diluted EPS / prior fiscal-year
  EPS − 1, from the annual series. Prior-year EPS ≤ 0 makes growth
  not meaningful: shown as a dash with a note naming both fiscal
  years, never a percentage. A swing into loss keeps its real
  negative value.
- **Price change 1Y/3Y/5Y**: close-to-close from stored chart points,
  first point within 45 days of the target start date; shorter
  history than the window is a dash, not a shorter-window return.
  Price only — dividends excluded, so it is not total return.
- **Rebased chart**: each series divided by its first close in the
  window × 100. A peer whose history starts inside the window starts
  at its own first point, stated in the panel note.
- All other columns are the stored `metrics()` values defined above
  (revenue growth TTM, margins TTM, ROIC, ROE, FCF margin, debt/equity,
  net debt, P/E, EV/EBITDA, price/sales, price/FCF), period labelled
  per company. Missing stays missing.

## Research answers (Phase 8, Dec 13, 2026)

`research.js` computes deterministic answers to eight research
questions from the stored reported financials. No AI/LLM API is
involved; the panel is labelled "Research answers, computed from
reported data". Every answer cites figures and periods; judgement
words carry their stated rule (growth slowdown = latest FY growth
more than 2 points below the prior shown years' average; SBC high =
above 10% of revenue or 25% of operating cash flow; risk flags:
net debt/EBITDA above 3x, debt/equity above 2x, current ratio below
1x, interest cover below 3x, operating margin down over 5 points in
three years, negative FCF, revenue decline). Segment causes,
buyback spending and non-financial risks are not stored fields and
the answers say so. No recommendation language is generated; a test
pins that. Valuation ranking reuses the Phase 5 midrank percentile
against year-end multiples.
