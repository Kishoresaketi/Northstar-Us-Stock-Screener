# Chart 1D and axis fix — Dec 13, 2026

Kishore reported on production (`northstarusstockscreener.vercel.app`, main)
that checking AMZN showed no 1-day chart, no date below the chart, and no
stock price on the right side.

## Diagnosis

Both production and the `universe-expansion` branch snapshot carried the
core bug; this was not production-only:

- No 1D timeframe existed anywhere. The range switch started at 1M, the
  chart API rejected `range=1d`, both `get_chart` copies forced Yahoo
  `interval=1d`, and no `data/chart/<TICKER>-1d.json` files are stored.
  AMZN and NVDA stored data were identical in shape (1mo–max daily), so
  this was never an AMZN data problem.
- Batch 4b (Dec 7) had added axis labels on the branch, but the price
  labels sat in a left-hand gutter. Production main predates that fix, so
  production showed no price/date scale at all; the branch showed dates
  below but prices on the left, not the right as asked.
- A too-short or empty series drew a blank SVG with no labels and no
  message (`Math.min(...[])` path), which is how a missing intraday feed
  would have presented even if 1D had been wired up.
- Intraday points would also have been misread as daily closes: the
  median-gap test had no lower bound, so 5-minute points counted as
  "daily" for moving averages and the "1 trading day ago" row.

## Fix (snapshot only, held with batches 5b/6a until the merge window)

- `index.html`: 1D button first in the range switch; cache busts
  `profile.js?v=28`, `profile.css?v=11`, `api-client.js?v=2`.
- `api/chart.py` and `server.py`: `1d` is a valid range; Yahoo is asked
  for `range=1d&interval=5m` (5-minute intraday points), longer ranges
  stay `interval=1d`. Responses now carry `range` and `interval`.
- `api-client.js`: intraday is fetched live even in static mode (it goes
  stale in minutes, so the static build stores no 1d files and the full
  build job count is unchanged); a purely static host falls back to the
  stored-file lookup and then to the honest empty state.
- `profile.js`: plot geometry flipped to a right-hand price gutter
  (`CHART_PLOT_LEFT=0`, `CHART_PLOT_WIDTH=880`); date/time labels below
  the chart (session times in ET for 1D, dates for longer ranges);
  hover and summary carry date + time for 1D; empty/short series show
  "Intraday (1D) price data is unavailable for <TICKER> right now"
  instead of a blank chart; intraday no longer feeds day-based moving
  averages or day/week-ago comparisons — the section below shows the
  session open and range instead.
- `profile.css`: `.chart-axis-label` anchored to the right side.

No `data/` files were modified, and no price data was invented: missing
intraday data is an explicit empty state.

## Verification

- Node suites and Python suite: see the Dec 13 handoff for counts
  (chart axes and price-history suites extended; two new Python tests
  pin the 1d range and interval selection in both `get_chart` copies).
- Local DOM-stub check rendered AMZN and NVDA at 1D and 1Y plus the
  empty-intraday state.
- No real-browser check is possible locally (headless Chrome blocked);
  a live preview check is still owed after push. Production receives
  this fix via the merge, or sooner only if Kishore approves a hotfix.
