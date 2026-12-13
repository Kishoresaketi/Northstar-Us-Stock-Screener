# Phase 12 — Performance and testing hardening

Measured first, fixed only what measurement proved. Stored data is
still 517 tickers; 5,530-row numbers come from a synthetic fixture
(the 517 stored rows tiled with deterministic jitter, same sector mix
and null pattern) run through the real pure functions extracted from
`app.js` in Node. No `data/` files were touched. Vercel only.

## Measurements before changes

### Initial payload (raw / gzip)

| Asset | Raw | Gzip |
| --- | ---: | ---: |
| index.html | 61,251 | 13,102 |
| vendor/lucide.min.js | 511,518 | 121,201 |
| 4 CSS files | 44,236 | 11,468 |
| api-client + watchlist + app.js | 214,205 | 56,910 |
| dcf + peer-compare + research + profile.js | 248,185 | 68,035 |
| **Total HTML+CSS+JS** | **1,079,395** | **270,716** |
| data/search-index.json (517) | 37,896 | 6,667 |
| data/fundamentals-summary.json (517) | 447,564 | 133,959 |

Render-blocking set before: lucide (511 KB raw in `<head>`, no
defer/async, unversioned) plus the 4 CSS files and the Google Fonts
stylesheet. The other scripts sat at the end of `<body>`, so they
blocked the end of parsing and first interaction, and the four
profile-only modules (248 KB raw / 68 KB gzip) loaded on every visit
whether or not a profile was ever opened.

### Screener / scoring timings (Node, real functions)

| Operation | 517 rows | 5,530 synthetic |
| --- | ---: | ---: |
| filter + sort, no filters | 0.37 ms | 6.0 ms |
| filter + sort, 6 dropdown filters | 0.29 ms | 2.8 ms |
| filter + sort, advanced OR group | 0.75 ms | 7.8 ms |
| missingFilterCounts, 6 active | 0.20 ms | 2.0 ms |
| missingAdvancedCounts, 3 fields | 0.77 ms | 6.8 ms |
| computeCoverage | 0.73 ms | 8.4 ms |
| **computeScores** | **10.7 ms** | **247.7 ms** |
| page slice + 15-row HTML | 0.03 ms | 0.02 ms |
| JSON.parse search-index / summary | 0.23 / 1.83 ms | — |
| chart coords+path, 756 pts (3Y daily) | 0.41 ms | — |
| chart coords+path, 2,520 pts (10Y daily) | 1.25 ms | — |

`computeScores` was the one real hotspot: every stock was ranked by
scanning its whole sector list for each of 7 inputs, so the work was
quadratic in universe size. It runs on summary load and on every
score-weight change. Everything else is single-digit milliseconds
even at 5,530 rows. Pagination already caps rendering at 15 rows.
The chart is already decimated server-side (`api/chart.py` weekly-
samples 5Y/10Y; max range is ~170 points), so the longest series the
browser draws is ~756 daily points at 0.41 ms of path building.

API handlers (`api/*.py`): upstream calls already carry 8–10 s
timeouts, every handler converts upstream failure to a clean 503
(financials falls back to the static build), and quotes/fundamentals
report per-symbol `failed`/`partial`. Local `server.py` static and
validation responses measured ~1 ms; live API latency is upstream-
bound, not handler-bound.

## Optimizations applied (before → after)

1. **Scoring ranks: binary search + flattened plan** (`app.js`).
   Sector lists are sorted once and ranked with
   `percentileRankSorted` (exact same `(below + equal/2) / length`
   semantics, ties included); the universe list is only built when a
   sector is too small to rank within; the per-stock loop uses a
   precomputed plan instead of `Object.entries` and key lookups.
   computeScores: **247.7 → ~55–65 ms at 5,530 rows** (run-to-run
   variance; ~4×), **10.7 → 8.5 ms at 517**. Equivalence is pinned by
   tests against a reference implementation of the old algorithm,
   including small-sector universe fallback, nulls and negatives.
2. **All scripts deferred** (`index.html`). Lucide and the three
   eager scripts carry `defer`: they download in parallel with
   parsing and execute in document order after the document is
   parsed, before DOMContentLoaded. Render-blocking JS goes from
   511,518 raw bytes to **zero** (CSS and fonts still block, as they
   should). No inline scripts and no DOMContentLoaded listeners
   existed to break; icon rendering (`lucide.createIcons()` in
   app.js) still runs after lucide because defer preserves order.
   Lucide also gained `?v=1` so it can be cached immutably.
3. **Profile modules lazy-loaded** (`app.js`, `profile.js`,
   `index.html`). dcf/peer-compare/research/profile (248,430 raw /
   68,139 gzip after the version bumps) load on the first
   `openProfile` call, in the original order, via a loader that
   shares one promise across concurrent clicks, never re-inserts a
   loaded script (peer-compare declares consts), and resets on
   failure so the next click retries from the failed script.
   `restoreViewFromHash()` moved to app.js startup so `#screener`
   etc. restore without the profile modules; profile.js guards its
   own restore so a lazy open never double-opens. Initial
   HTML+CSS+JS: **270,716 → 204,185 gzip bytes (−24.6%)**,
   1,079,395 → 835,273 raw. First profile open now pays the
   68 KB gzip fetch+parse instead — the trade is deliberate and
   stated, not hidden.
4. **Cache-Control on Vercel** (`vercel.json`). JS/CSS referenced
   with `?v=` (the standing cache-bust convention, bumped on every
   change) get `public, max-age=31536000, immutable`, matched only
   when the `v` query is present, so the HTML shell and unversioned
   assets keep platform revalidation and a deploy is never masked.
   The two JSON files fetched on every load
   (fundamentals-summary, search-index) get
   `public, max-age=300, stale-while-revalidate=3600`. `/api/*` is
   untouched: handlers keep their `no-store` headers, so API
   freshness and deployment protection are unchanged. Security
   headers are unchanged.
5. **api-client symbol encoding** (`api-client.js`). Chart,
   financials and fundamentals URLs now `encodeURIComponent` the
   symbol(s), as quotes already did, so an injection-shaped ticker
   can never splice extra query parameters. Server-side validation
   already rejected these; this is defence in depth, pinned by test.

Cache-bust bumps: `app.js?v=19`, `profile.js?v=33` (in the loader
list), `api-client.js?v=3`, `vendor/lucide.min.js?v=1` (new).
Version-pin tests updated to match, including the pins that moved
from index.html to the app.js loader list.

## Measured and deliberately left alone

- **Memoizing filter/sort**: 6.0 ms at 5,530 rows, called 2–3 times
  per interaction (render + page-data refresh). A cache key would
  have to cover filter DOM state, sort, sector, query, advanced
  tree, ownership, formulas, scores and live-quote mutations; one
  missed invalidation is a stale table. ~12 ms saved per click is
  not worth that risk. Revisit only if a real 5,530 build shows
  jank.
- **Chart decimation**: 0.41 ms at the longest real series; the API
  already weekly-samples long ranges. Decimating in the browser
  would risk hover/axis fidelity for no measured gain.
- **Pagination render caps**: already 15 rows/page; row HTML build
  is 0.02 ms.
- **computeCoverage single-pass rewrite**: measured 8.4 → 8.0 ms at
  5,530 (noise) and slightly worse at 517. Reverted; the per-field
  reduce stays.
- **missingFilterCounts / missingAdvancedCounts**: 2.0 + 6.8 ms at
  5,530 only when those filters are active. Exact-semantics rewrite
  risk outweighs the gain today.
- **Lucide subsetting**: defer + immutable caching removes it from
  the render path and from repeat loads. Rebuilding the vendor
  bundle to the used icon set is a bigger change with dynamic icon
  names to audit; deferred.
- **Lazy profile.css**: 4.6 KB gzip; loading it late risks a flash
  of unstyled profile. Not worth it.
- **Summary payload shape**: at 866 bytes/ticker the summary
  projects to ~4.8 MB raw (~1.4 MB gzip at the current ratio) at
  5,530 tickers, plus a ~0.4 MB search index. Shrinking it (field
  pruning, columnar encoding, splitting) is a data-build change and
  was out of scope here (no `data/` changes). This is the largest
  remaining initial-load cost and the first thing to revisit after
  the full build.
- **api-client fetch timeout**: the chart already races a 20 s
  timeout in profile.js and handlers time out upstream at 8–10 s.
  A blanket client timeout could kill slow-but-valid financials
  loads; failure shapes are now tested instead.

## Tests added

- `tests/test_phase12_perf.js` (655 checks): percentile-rank
  equivalence (ties/negatives/empty/null), computeScores equivalence
  vs the old algorithm, pagination label edges (1…369 pages, no
  duplicates, compact), sorting nulls-last/ties/negatives/NaN,
  negative + missing values in dropdown and advanced conditions,
  XSS escaping of thesis notes, watchlist names, search results and
  saved screens, lazy-loader order/dedupe/retry/concurrency,
  defer + lazy wiring pins, vercel.json cache/security pins,
  responsive pins (800px breakpoints, table scroll wraps, mobile
  nav/drawer, viewport, no fixed width >800px), and api-client
  failure shapes (503 status, malformed JSON, network rejection,
  symbol encoding, static-mode partial/total failure, static search
  cap). AND/OR logic and financial calculations were already
  covered and were not duplicated.
- `tests/test_api_failures.py` (22 tests): every handler's upstream
  timeout/connection/malformed-payload → clean 503 (financials
  static fallback + 404 rules), injection-shaped symbols/queries
  rejected with 400 before any upstream call, partial-failure
  reporting, rate-limit 429 with Retry-After, `no-store` preserved.

Suites after Phase 12: Python 280 tests (258 + 22), Node 26 suites
(25 + 1), all green.

## Remaining risks only the first full 5,530 build can prove

- Summary + search-index download/parse on a real connection
  (~1.4 MB gzip projected) and whether the 5-minute SWR window is
  the right freshness trade once rebuilds are hourly at that size.
- computeScores ~60 ms once per load at 5,530 on a low-end phone
  (Node desktop numbers here); weight-slider changes re-run it.
- Worst-case render stack at 5,530 with advanced filters:
  filter/sort ~8 ms + missing counts ~9 ms + DOM, before paint.
- Ownership / top-holders / per-ticker static files at 5,530
  (file count and sizes are build outputs, not measurable from the
  517 snapshot).
- Vercel header patterns (`has` query + extension regex) and the
  defer/lazy first-open experience need a live preview check;
  deployment protection meant no live check was possible locally.
  Local verification was `server.py` (all assets 200, validation
  400s) plus DOM-stub/Node harnesses — no real-browser check.
