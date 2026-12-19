# Five-factor scoring methodology

Northstar scores every company in the listed US common-stock universe
(5,515 companies in the Dec 18, 2026 snapshot; the loaded universe count
wins if it differs) on five factors, each 0–100, and combines them into
one composite score, also 0–100. The score is a ranking aid, not a buy
recommendation.

## Factors and weights (defaults)

| Factor | Weight | Inputs | Better when |
| --- | --- | --- | --- |
| Quality | 25 | ROE (TTM), ROCE (TTM) | higher |
| Growth | 20 | Revenue growth (TTM vs prior TTM) | higher |
| Valuation | 25 | P/E (TTM), price / book value | lower |
| Momentum | 15 | Price change today (summary snapshot) | higher |
| Risk | 15 | Debt / equity | lower |

Weights are configurable in the app (Scoring weights) and saved on the
device. The composite is the weighted average of the factors that have
data, rescaled over those factors' weights. Changing weights is a user
setting; the defaults above are unchanged.

## Ranking basis: sector when tagged, universe otherwise

Each input is turned into a percentile rank (0–100): the share of the
comparison group below the company, with ties at half weight. A company
at the 80th percentile on ROE scores 80 on that input. Lower-is-better
inputs (P/E, price/book, debt/equity) are inverted: the cheapest company
in its comparison group scores near 100 on valuation.

The comparison group depends on sector-tag coverage, and this matters:

- Sector tags exist only for the **517 S&P 500 + Nasdaq-100 members**
  (`scripts/universe/universe.json`). The other ~5,000 listed companies
  have no sector tag in the snapshot and show **Sector N/A** in the
  screener. Their inputs rank against the **whole listed universe**.
- For a tagged company, an input ranks **within its sector** only when
  at least 5 companies in that sector have a value for that input;
  otherwise that input also ranks against the whole universe.
- The basis can therefore differ by input for one company. Every score
  tooltip states how many inputs ranked within sector and how many
  against the universe, so a score is never silently presented as
  sector-relative when it is not.

Audit note (Dec 2026): before this fix, companies with no sector tag
were bucketed under the filter sentinel `all` and ranked against each
other as one pseudo-sector, while the UI and this document claimed
sector-relative ranking for a "S&P 500 + Nasdaq-100 universe". Both the
universe description and the fallback were wrong. The fix ranks
untagged companies against the whole universe, as documented here; it
changes scores for untagged companies (most of the universe) and is
called out rather than silent. Factor definitions and default weights
did not change.

## Missing data

A factor whose inputs are all missing is **unknown, never zero**. The
composite is rescaled over the factors that do have data, so a missing
value never counts as a zero. A company with no usable inputs shows
**N/A**, not 0. Each score carries two honesty markers, shown under the
score in the table:

- **Confidence**: the share of the total weight the score rests on.
  A company scored on Quality and Growth only has 45% confidence
  (25 + 20 of 100).
- **Inputs**: how many of the 7 factor inputs had a value, e.g.
  "5 of 7 inputs".

Hover or focus a score in the table to see its five factor scores with
their weights, its input count and confidence, which inputs were used
and which were missing, the ranking basis (sector vs universe), and the
data vintage.

## Data, period and freshness

Scores are computed from the daily fundamentals summary built from SEC
filings (TTM figures; per-company reporting periods vary) and delayed
quotes — the same snapshot the screener filters use. The screener
footer and each score tooltip name that snapshot's build stamp (or,
for older builds without a stamp, the summary file date, labelled as a
file date). Live price refreshes of visible rows do not recompute
scores, market cap or the other fundamentals; Momentum uses the
snapshot's price change today, not a live tick.

## Screener display

The default screener columns are Company, Price, Market cap, P/E,
Revenue growth, ROE, ROCE, Debt / equity, FCF yield, Score and Sector.
Every other column (1D change, Size, EV, margins, CAGRs, custom
formulas, …) stays available in Configure columns, and the advanced
AND/OR filters and custom formulas are unchanged. The Company column
stays pinned while the table scrolls horizontally. A missing value in
any column shows **N/A** with a tooltip, never 0; column headers carry
formula, source and period tooltips (full definitions in
`docs/metric-formulas.md`).

## Limitations, stated plainly

- **Most scores are universe-relative, not sector-relative.** Only the
  517 tagged index members can rank within a sector, and only on inputs
  with 5+ sector peers. Comparing a tagged company's score with an
  untagged company's score mixes two ranking bases; the tooltip says
  which basis each score used.
- **Growth, Momentum and Risk are single-input factors today.**
  Growth uses revenue growth only (no EPS growth series in the
  pipeline). Momentum uses today's price move only (no moving-average
  or RSI series). Risk uses debt/equity only (no beta or volatility).
  A single input makes those factors noisier than the two-input ones.
- **No estimates.** Forward P/E needs analyst estimates, which are not
  in the pipeline, so it is not scored. (PEG and EV/EBITDA exist as
  screener columns from trailing figures; they are not score inputs.)
- **P/E is missing for companies with no positive TTM earnings**,
  and price/book is missing when book value is not positive. Those
  companies simply have less valuation data behind their score.
- **Sector ranks are only as good as the sector grouping.** Sectors
  follow the index members' sector tags; there is no sector source for
  the rest of the listed universe yet, and none is guessed.
- **A high score is not a buy signal.** It says a company ranks well
  on these five factors against its comparison group, nothing more.
