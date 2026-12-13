# Phase 5 batch 5a — profile valuation section (Dec 7, 2026)

Builds the dedicated valuation section from the Phase 5 audit: the
current P/E, EV/EBITDA, price/FCF and price/sales ranked against the
company's own year-end history, plus a peer valuation table with the
same four multiples and the peer median. The customizable DCF
calculator is batch 5b, documented at the end of this file — the
existing bear/base/bull DCF in the Intrinsic value section (labelled
"Phase 7" in the code) is untouched by both batches.

## Audit table (confirmed)

| Phase 5 item | Audit status | Batch 5a outcome |
|---|---|---|
| Historical P/E | Exists (batch 3a `#histval` table) | Reused as the percentile history |
| Forward P/E | VERIFIED UNBUILDABLE | Stays unbuilt — no free source for analyst earnings estimates (already documented in `docs/metric-formulas.md`); same for earnings estimates/surprise and short interest |
| EV/EBITDA (current) | Exists (`metrics()`, 4a) | Shown in the percentile rows and the peer table |
| EV/EBITDA (historical) | GENUINE GAP (`histValRows` had P/E, P/S, P/B only) | Built: year-end EV/EBITDA per fiscal year |
| Price/sales | Exists (current + historical) | Shown in the percentile rows and the peer table |
| Price/FCF (current) | Exists (`metrics()`) | Shown in the percentile rows and the peer table |
| Price/FCF (historical) | GENUINE GAP | Built: year-end P/FCF per fiscal year |
| PEG | Exists (current, `metrics()`) | Not in this section: PEG has no meaningful year-end history (it needs EPS growth per year) and no peer history; it stays on the screener and in `metrics()` |
| FCF yield | Exists (current, `metrics()`) | Not in this section: a yield is not a multiple to rank against year-ends or peers in the same way; it stays on the screener and in `metrics()` |
| Historical valuation percentiles | GENUINE GAP | Built: `valuationPercentile()` + plain-language sentence per multiple |
| Peer valuation comparison | Partial: `#comparison` shows P/E only, no median row | Built: dedicated peer valuation table (four multiples, company highlighted, peer median) |
| DCF calculator | Exists in basic form (bear/base/bull + implied growth); sensitivity analysis is the 5b scope | Built in batch 5b (below); the basic form stays as it was |

## Formulas

All formulas are written down in `docs/metric-formulas.md` under
"Historical valuation (Phase 5)"; the short version:

- **Year-end EV/EBITDA**: (year-end close × shares + debt − cash) /
  (operating income + depreciation), per fiscal year. `None` when any
  input is missing or EBITDA ≤ 0.
- **Year-end P/FCF**: year-end close / (FCF / shares). `None` when
  close, FCF or shares are missing, or FCF per share ≤ 0 — the same
  rule as the current `pfcf` (a P/FCF for cash-burning years is not a
  valuation signal).
- **Year-end close**: closest trading close to Dec 31 of the fiscal
  year (within 14 days, else that year is blank) — the existing
  `histValRows` rule, unchanged. The 10-year chart covers about ten
  years, so early annual years (before the chart window) are blank
  for every multiple; that is why AAPL ranks over 10 year-ends, not 15.
- **Valuation percentile**: midrank — 100 × (below + 0.5 × equal) / n,
  rounded to a whole percent. A rank needs at least three past
  year-ends. The sentence reads "Cheaper than X% of the last N
  year-ends" (percentile < 40), "Pricier than X% …" (percentile > 60),
  or "Around the middle …" (40–60). The current multiple uses the
  live price and TTM figures; the history uses reported fiscal-year
  figures — close cousins, not twins, and the section note says so.
- **Peer median**: peers only, per multiple, over the peers with a
  reported value for that multiple. A peer missing a multiple shows a
  dash.

## Peer enrichment (static files)

The static peer entries were trimmed to 12 keys by an older build
(`ev_ebitda`, `pfcf`, `ps` absent from all 5,172 peer entries). The
live `/api/financials` endpoint already returns full peer metrics
dicts (verified Dec 7, 2026), so the next daily full rebuild produces
a superset of this enrichment, and `scripts/rebuild_financials.py`
preserves peers from the old file — the enrichment survives both.

- Script: `scripts/enrich_peer_valuation.py` (idempotent; second run
  changes 0 files). Backup:
  `~/workspace/northstar-screener/peer-valuation-backup-2026-12-07/`
  (all 517 files, 17 MB). Validation report:
  `scripts/peer-valuation-enrichment-2026-12-07.json`.
- Run Dec 7, 2026: 517/517 files changed, 4,958/5,172 peer entries
  gained at least one multiple. Peer entries carrying each multiple:
  EV/EBITDA 1,947 (37.6%), price/FCF 3,857 (74.6%), price/sales
  4,895 (94.6%), P/E 4,863 (94.0%). EV/EBITDA is the sparsest because
  only 196/517 tickers report a TTM EBITDA at all (4a measurement);
  the peer table shows dashes for the rest, never a fabricated value.
- Peer multiples are build-time values, like the peer P/E already
  stored — the profile's live quote refresh corrects the company's
  own price, not peer multiples.

## Coverage measured before building (all 517 index tickers)

Annual-side usable years (≥ 3 year-ends with a computable multiple;
the chart-side year-end close filter can only remove years, so these
are upper bounds): P/E 447/517 (86%), price/sales 448 (87%),
price/FCF 399 (77%), EV/EBITDA 308 (60%). EV/EBITDA is the weakest —
it needs debt, cash and EBITDA in the same year — but still a
majority, so it is built with honest blanks for the rest.

## Worked example (AAPL, real data, Dec 7, 2026)

- Percentiles over the last 10 year-ends: P/E 38.8x — pricier than
  80%; EV/EBITDA 30.2x — pricier than 100%; price/FCF 37.7x —
  pricier than 90%; price/sales 10.7x — pricier than 100%.
- Peer median (12 peers): P/E 20.7x, EV/EBITDA 18.3x, price/FCF
  25.2x, price/sales 5.8x — Apple is above the peer median on all
  four multiples.

## Files changed (batch 5a)

- `profile.js` — `histValRows` gains `evEbitda` + `pfcf`; new pure
  helpers `valuationPercentile`, `valuationPercentileSentence`,
  `median`, `peerValuationRows`; new `renderValMultiples` wired into
  `renderFinancials`; new tables/notes added to the 3c clear lists.
- `index.html` — new `#valmultiples` section after `#histval`, nav
  link, cache busts profile.js v=25 → v=26, profile.css v=8 → v=9.
- `profile.css` — company-row and peer-median-row highlighting for
  `#peerValTable`.
- `scripts/enrich_peer_valuation.py` (new) +
  `scripts/peer-valuation-enrichment-2026-12-07.json` (new) — peer
  enrichment + validation report.
- `data/financials/*.json` (all 517) — peer entries gain `ev_ebitda`,
  `pfcf`, `ps` from each peer's own stored metrics.
- `docs/metric-formulas.md` — "Historical valuation (Phase 5)".
- `docs/phase5-valuation-notes.md` (this file, new).
- `tests/test_profile_valuation.js` (new) +
  `tests/test_peer_valuation_enrichment.py` (new).
- `tests/test_chart_axes.js`, `tests/test_phase3_company.js`,
  `tests/test_price_history.js`, `tests/test_profile_topholders.js` —
  version pins only (v=26 / v=9).

## Live check still owed

A live-browser check on the Vercel preview once this is pushed:
open AAPL, read the four percentile lines in the new Valuation
multiples section and confirm the wording and values; check the peer
table (company row highlighted, peer median row at the bottom,
dashes where a peer lacks a multiple); switch tickers (e.g. AAPL →
GE → a small ticker with thin history) and confirm the values change
and the thin-history ticker shows honest "not enough history" lines
instead of a rank; confirm the At a glance card, working-capital
section, chart axes, price/date line and refresh-restore behaviour
are all unchanged.

# Phase 5 batch 5b — customizable DCF calculator (Dec 13, 2026)

Built locally on the branch snapshot (`universe-expansion` head
`35fb1cd5`); **not pushed** — the push to `universe-expansion`
(code/test/doc files only, no `data/` changes) awaits Kishore's
approval, as does the merge itself. The existing bear/base/bull FCF
DCF and reverse-DCF implied growth are untouched and keep working
beside the new panel.

## What was built

A "Customizable DCF calculator" panel in the Intrinsic value section
(`#valuation`), under the existing FCF DCF. Eight assumption inputs —
revenue growth, operating margin, tax rate, capital expenditure
(% of revenue), depreciation (% of revenue), working capital
(% of revenue), WACC, terminal growth — each with a source label
under it, an "Assumptions, not reported data" badge on the panel, and
edited inputs highlighted with "Edited: this is now your assumption."
Outputs: enterprise value, equity value, estimated value per share
(with the gap to the current price), bear/base/bull cases, and two
sensitivity grids (value per share across WACC × terminal growth and
revenue growth × operating margin, base cell highlighted, cells
coloured against the current price).

## Formulas

Written down in `docs/metric-formulas.md` under "DCF valuation
(Phase 5 batch 5b)"; the short version:

- **Model** (`dcfModel` in `dcf.js`): five projection years. Free
  cash flow each year is revenue × operating margin × (1 − tax rate)
  + depreciation − capital expenditure − working-capital build, where
  depreciation/capex are fractions of revenue and the build is the
  working-capital share of revenue times the year's revenue increase.
  Discounted at WACC, plus a terminal value from the first
  post-projection year at terminal growth. Equity value is enterprise
  value minus reported net debt; per share divides by reported shares.
- **Bear/base/bull**: base is the entered assumptions; bear and bull
  shift them by fixed, shown amounts (growth and margin ∓5 points,
  WACC ±2 points, terminal growth ∓0.5 points). A shift that puts
  WACC at or below terminal growth shows as undefined, never clamped.
- **Guards**: WACC ≤ terminal growth shows an explanation and no
  value; missing assumptions are named and the model waits; missing
  net debt or shares leaves equity/per-share/sensitivity unavailable
  rather than assuming zero debt; no reported revenue means no model.

## Defaults and labelling

Defaults start from reported figures where they exist, each labelled
with its source and period (for example "Starts at the FY2026
effective tax rate of 15.1% (tax / profit before tax)"). Revenue
growth uses the reported growth capped at 0–15%, with the cap stated
when it bites. WACC (10%) and terminal growth (2.5%) are labelled
pure assumptions — no reported figure exists for either. An input
with no reported figure starts empty, marked "not reported", and the
model names it and waits for the user's own assumption; nothing is
fabricated. Working capital is the most recent quarter's receivables
+ inventory − payables as a share of base revenue, with inventory
excluded and stated when a company does not report it. An effective
tax rate outside 0–60% is shown in the label but not used as a
default.

## Coverage measured on the stored 517 profiles (Dec 13, 2026)

Defaults derivable from reported figures: revenue growth 495/517,
operating margin 410/517, tax rate 443/517, capital expenditure
420/517, depreciation 418/517, working capital 263/517. All six
reported defaults present for 183/517; a revenue base for 495/517;
revenue + shares + net debt (so a per-share value can be derived)
for 373/517. The rest show honest unavailable states until the user
enters their own assumptions. These counts describe the stored
517-ticker data and will change after the first full 5,530-ticker
build.

## Worked example (NVDA, stored data, Dec 13, 2026)

Defaults: growth 15.00% (reported 83.4%, capped), operating margin
65.21%, tax 15.12%, capex 2.80%, depreciation 1.32%, working capital
26.27%, WACC 10%, terminal growth 2.5%. Base value $150.56 per share
against a stored price of $156.14; bear $85.73, bull $298.41.
Sensitivity (WACC rows 8–12%, terminal growth columns 1.5–3.5%)
runs from $108.58 to $248.20, monotonic in both directions.

## Files changed (batch 5b)

- `dcf.js` — new pure functions `dcfModel`,
  `dcfCalculatorScenarios`, `dcfSensitivity`,
  `dcfCalculatorDefaults`; existing functions untouched.
- `profile.js` — `DCF_FIELDS` + `dcfDefaults` state, new
  `renderDcfCalculator` wired into `renderFinancials`, calculator
  state blanked in `clearProfileExtras` (batch 3c stale-content
  rule), input/reset listeners.
- `index.html` — calculator panel inside `#valuation`; cache busts
  profile.js v=26 → v=27, profile.css v=9 → v=10, and `dcf.js` gains
  `?v=1` (it had no version query).
- `profile.css` — calculator panel, assumption badge, edited-input
  marking, sensitivity tables, mobile stacking.
- `tests/test_dcf.js` — 51 new checks (known-input model, guards,
  sensitivity correctness, defaults derivation, missing-data
  handling): 38 → 89 checks.
- `tests/test_profile_valuation.js` — calculator wiring pins,
  version pins.
- `tests/test_phase3_company.js` — DCF fields in the clear-state
  harness and assertions; version pins.
- `tests/test_chart_axes.js`, `tests/test_price_history.js`,
  `tests/test_profile_topholders.js` — version pins only.
- `docs/metric-formulas.md` — "DCF valuation (Phase 5 batch 5b)".
- `docs/phase5-valuation-notes.md` — this entry; the two "deferred
  to 5b" statements updated.
- No `data/` files touched.

## Verification (Dec 13, 2026, local)

- Python suite: 248/248 pass. Node suites: 21/21 pass, each checked
  by exit code and output (the documented loop does not stop on
  failure). `test_dcf.js` 89 checks, `test_profile_valuation.js` 92,
  `test_phase3_company.js` 88 + 139 batch-3c checks.
- Local live check: the app served by `server.py` (index and stored
  financials return 200), and the real `renderValuation` +
  `renderDcfCalculator` run against stored NVDA, ABT and XOM data
  through a DOM stub — 25 assertions passed: existing bear/base/bull
  and reverse-DCF still render; defaults and source labels correct;
  editing WACC changes outputs, marks the field edited and recentres
  the sensitivity grid; the WACC ≤ terminal-growth guard clears
  outputs with an explanation; reset restores defaults; ABT's
  unreported working capital starts empty and the model waits, then
  runs on the user's figure; XOM (no annual data stored) shows the
  honest unavailable state.
- Not verified in a real browser: no headless browser is available
  in this environment (`/opt/meta-chromium/chrome` refuses headless
  startup on a WebGL domain policy), so console errors, profile
  visibility at the top after navigation, and the mobile-width
  layout rest on code inspection (the calculator adds no view
  switching; `showView` still hides every other view and scrolls to
  top; grids stack at ≤800px and tables scroll inside their wraps).
  A live-browser check on the Vercel preview is still owed after
  the push, alongside the batch 5a check above.
