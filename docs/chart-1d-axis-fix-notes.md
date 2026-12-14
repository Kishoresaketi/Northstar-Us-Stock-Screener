# Chart 1D and axis fix — production hotfix, Dec 13, 2026

Kishore reported on production that checking AMZN showed no 1-day
chart, no date below the chart, and no stock price on the right side.

Root cause: no 1D timeframe existed anywhere (range switch started at
1M, chart API rejected `range=1d`, fetchers forced daily interval, no
intraday files stored), and production predated the branch axis work.

Fix ported onto main's chart code (not branch files wholesale):

- `index.html`: 1D button first; chart summary, hover crosshair/tooltip,
  date strip below the chart; cache busts bumped from main's versions.
- `api/chart.py` / `server.py`: `1d` valid, Yahoo asked for
  `range=1d&interval=5m`; longer ranges stay daily. Responses carry
  `range` and `interval`.
- `api-client.js`: intraday fetched live even in static mode; purely
  static hosts fall back to stored-file lookup, then honest empty state.
- `profile.js`: right-hand price gutter, price labels on the right,
  date/time labels below (ET session times for 1D), summary and hover
  carry date + time for 1D, missing intraday data shows an explicit
  unavailable message instead of a blank chart, intraday points do not
  feed day-based moving averages.
- `profile.css`: axis, summary, and hover styles.

No `data/` files changed and no price data invented.
