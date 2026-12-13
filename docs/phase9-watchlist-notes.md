# Phase 9: watchlists + portfolio upgrades

Watchlists grow from "starred companies" into multiple named lists
with per-list columns, thesis notes, fundamental alerts and
equal-weight price performance. The portfolio gains allocation,
an optional purchase date and value-weighted price performance.
Everything stays local to the browser; nothing is sent anywhere.
Vercel is the deployment target (no GitHub Pages work).

## What was built

- `watchlist.js` (new, `?v=1`): pure logic only, no DOM, storage
  or network. Loaded before `app.js`. Holds the metric catalogue
  (`WL_METRICS`, 23 stored metrics), state normalization/migration,
  list CRUD, fundamental-alert evaluation, metric changes from
  reported annual financials, price-performance math
  (`seriesReturn`, `equalWeightPerformance`,
  `portfolioPerformance`, `portfolioAllocations`) and
  export/import validation. Covered by `tests/test_watchlist.js`.
- `app.js` (`?v=18`): storage, fetching and rendering for the
  watchlists view (tabs, create/rename/delete, add ticker, column
  picker, thesis-note editing via `prompt()`, metric-changes line
  per company, 1Y/3Y/5Y performance panel, price + fundamental
  alerts panel, JSON export/import) and the portfolio upgrades.
- `index.html`: containers for the above; `styles.css` (`?v=10`)
  carries the watchlist/portfolio styles.
- `profile.js` (`?v=32`): a "Your thesis notes" block in the
  profile overview when the ticker has notes in any list, read
  directly from local storage; the Follow button now also mirrors
  into the starred list.

## Storage and migration

- New keys: `northstar.v2.watchlists` (list state) and
  `northstar.v1.fundAlerts` (fundamental alerts). Existing keys
  (favorites, price alerts, portfolio, ...) are unchanged.
- With no stored watchlist state, the old starred favorites
  migrate into a list with id `starred` named "Starred".
  Corrupt stored state is repaired the same way: invalid lists,
  tickers, columns and notes are dropped, duplicates merged.
- The `starred` list always exists and always contains at least
  the favorites (union on load, so a star is never lost). It
  mirrors the screener stars both ways: starring adds to it,
  unstarring removes from it, and adding/removing inside the
  watchlists view updates the stars. It cannot be deleted;
  other lists can, after a confirm.
- Thesis notes are per list per ticker, capped at 2,000
  characters, and are removed when the ticker leaves the list.
- "Clear all saved data" clears the new keys too and resets the
  in-memory watchlist state.

## Alerts, honestly

Price alerts are unchanged (checked against delayed quotes on
refresh). Fundamental alerts check a stored summary metric
against a threshold the user types in display units (15 means
15% for ROE; the one percent-points field, 1D change, is already
in percent units). They are evaluated when the summary loads, on
the minute refresh while the page is open, and when the
watchlists view renders. The UI states this plainly: in-app
alerts, not real-time monitoring, no email/push. An alert whose
stock or metric value is not stored is not triggered and is
shown as "not evaluated yet: no stored value" rather than
guessed. Triggered alerts land in the same notifications list
and badge as price alerts, with the metric, threshold, actual
value and the summary period label.

There is no earnings calendar. Northstar has no approved
earnings-date source, so the watchlists view says so instead of
showing guessed dates.

## Metric changes and performance: methodology and limits

- Metric changes compare the latest reported fiscal year with
  the prior one from the stored financials: operating/net margin
  change in percentage points, revenue growth and EPS change as
  percents. A figure that cannot be computed (missing values,
  zero prior revenue/EPS) is a dash. EPS change uses |prior EPS|
  as the denominator so an improvement from a loss reads
  positive.
- Performance is price-only, from stored 5Y chart points:
  equal-weight average per list, current-value-weighted for the
  portfolio. Dividends, fees and taxes are excluded, and the UI
  says so. Portfolio weights are today's values, not the weights
  held over the window; the cost-basis gain is shown separately.
- A series shorter than the requested window still produces a
  return from its earliest point, flagged partial, and the panel
  states how many companies/holdings have shorter history.
  Tickers with no usable history are excluded and named, never
  counted as zero.
- Fetch caps: metric changes and performance cover at most the
  first 25 tickers of a list (or first 25 holdings), one
  financials/chart fetch each, cached in memory for the session.
  The UI states the cap when a list is longer.

## Portfolio upgrades

Allocation % column (share of total value; dash when a holding
has no price), optional purchase date (form only, stored and
shown as YYYY-MM-DD; CSV import/export stays
`ticker,shares,cost`), a price as-of label ("Summary <date> ·
delayed snapshot prices; may be stale"), 1Y/3Y/5Y value-weighted
price performance, and the disclaimer: "Local tracker stored in
this browser only. Not a brokerage record or investment advice."
Adding a ticker already held replaces the holding, which is how
editing works, and the form now says so. Delete-all-holdings
asks for confirmation first.

## Export / import

Export downloads one JSON file (`version: 1`) with watchlists
(including notes), portfolio holdings and fundamental alerts.
Import validates before touching anything: unknown tickers,
malformed holdings/alerts and bad dates are dropped with an
error note each, the user confirms the replace with counts, and
the result message lists what was skipped. Corrupt files import
nothing and say why.

## Deferred

- A real-browser check is still owed (tabs, column picker, note
  prompt, alert form, import file picker, mobile stacking). This
  phase was verified with Node suites and a DOM-stub render only.
- No earnings calendar until an approved earnings-date source
  exists. No email/push alerts; in-app only by design.
