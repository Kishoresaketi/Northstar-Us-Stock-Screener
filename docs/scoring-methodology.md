# Five-factor scoring methodology

Northstar scores every company in the S&P 500 + Nasdaq-100 universe on
five factors, each 0–100, and combines them into one composite score,
also 0–100. The score is a ranking aid, not a recommendation.

## Factors and weights (defaults)

| Factor | Weight | Inputs | Better when |
| --- | --- | --- | --- |
| Business Quality | 25 | ROE, ROCE | higher |
| Growth | 20 | Revenue growth (TTM vs prior year) | higher |
| Valuation | 25 | P/E, price / book value | lower |
| Momentum | 15 | Price change today | higher |
| Risk | 15 | Debt / equity | lower |

Weights are configurable in the app (Scoring weights) and saved on the
device. The composite is the weighted average of the factors that have
data, rescaled over those factors' weights.

## Sector-relative ranking

Each input is turned into a percentile rank (0–100) against the other
companies **in the same sector**. A company at the 80th percentile of
its sector on ROE scores 80 on that input. Lower-is-better inputs
(P/E, price/book, debt/equity) are inverted: the cheapest company in
its sector scores near 100 on valuation.

When a sector has fewer than 5 companies with values for an input, the
rank is taken against the whole universe instead, so a small sector
does not produce a meaningless rank.

## Missing data

A factor whose inputs are all missing is **unknown, never zero**. The
composite is rescaled over the factors that do have data, so a missing
value never counts as a zero. Each score carries two honesty markers:

- **Confidence**: the share of the total weight the score rests on.
  A company scored on Quality and Growth only has 45% confidence
  (25 + 20 of 100).
- **Inputs**: how many of the 7 factor inputs had a value, e.g.
  "5 of 7 inputs".

Hover a score in the table to see its five factor scores, its input
count, and its confidence.

## Data

Scores are computed from the daily fundamentals summary built from SEC
filings (TTM figures) and delayed quotes — the same snapshot the
screener filters use. Live price refreshes do not recompute scores.

## Limitations, stated plainly

- **Growth, Momentum and Risk are single-input factors today.**
  Growth uses revenue growth only (no EPS growth series in the
  pipeline). Momentum uses today's price move only (no moving-average
  or RSI series). Risk uses debt/equity only (no beta or volatility).
  A single input makes those factors noisier than the two-input ones.
- **No estimates.** Forward P/E, PEG and EV/EBITDA need analyst
  estimates and enterprise-value data, which are not in the pipeline,
  so they are not scored.
- **P/E is missing for companies with no positive TTM earnings**,
  and price/book is missing when book value is not positive. Those
  companies simply have less valuation data behind their score.
- **Sector ranks are only as good as the sector grouping.** Sectors
  follow the universe's own sector tags.
- **A high score is not a buy signal.** It says a company ranks well
  on these five factors against its sector peers, nothing more.
