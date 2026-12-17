# Phase 11 security notes

Current-code hardening pass (baseline: branch head cb4c29e5, Python
280/280, Node 26/26). Scope was the code as it stands today. NS-09
(historical secret exposure / git-history scan) was explicitly NOT
run and remains pending the owner's decision; nothing here speaks to
history. No data files, workflow files, or deployment settings
outside this repo were touched.

## Findings fixed

1. **Imported/stored alert and portfolio injection.** Imported
   fundamental-alert ids are now always regenerated in
   `watchlist.js` (`validateWatchlistImport`), watchlist ids are
   validated as plain tokens (regenerated otherwise), and alert
   id/side plus portfolio shares are escaped at render in `app.js`
   as defense in depth. New normalizers in `watchlist.js`
   (`normalizePriceAlerts`, `normalizeFundAlerts`,
   `normalizePortfolio`, `normalizeNotifications`,
   `normalizeScreens`) run on every load in `app.js`, so corrupt
   localStorage is dropped/coerced instead of injecting markup or
   crashing renders (`price.toFixed` on a string, a non-array store,
   a deeply nested saved-screen filter tree). Valid existing data
   passes through in the same shape and order.
2. **API error caching and leakage.** `api/search.py` and
   `api/financials.py` cache only HTTP 200; all errors (including
   429) are `Cache-Control: no-store`. The financials 404 is a fixed
   message ("No SEC filings for that ticker") in both the API and
   `server.py`; exception text is never reflected, and local-server
   errors are fixed JSON with no request-line reflection.
3. **Rate limiting.** Shared implementation in `lib/validate.py`:
   the `X-Forwarded-For` identity is accepted only when it is a
   syntactically valid IP (length-capped), else the socket peer,
   else one shared `unknown` bucket, so garbage header rotation
   cannot mint buckets. Bucket eviction is expiry-first then
   least-recently-active, never clear-all. Cost weighting within the
   existing 60 units/minute/IP budget: search/chart 1, financials 2,
   quotes 1 per 5 symbols, fundamentals 1 per 2 symbols. Normal app
   use (15-symbol page refresh, index strip, profile quote, the
   watchlist view's 25-company financials fan-out) stays well inside
   the budget, and the Phase 12 429 behavior/tests are unchanged.
   The local server pins its directory to the repo root, serves a
   static allowlist only (index, root JS/CSS, vendor JS, data JSON;
   dotfiles, `backups/`, `tests/`, `docs/`, sources and directory
   listings are 404), rejects non-loopback `Host` headers
   (DNS-rebinding guard), and applies the same cost weights with a
   generous single-user budget (600 units/minute).
4. **Upstream size caps.** Bounded reads everywhere Yahoo/EDGAR JSON
   is fetched at request time (`api/quotes.py`, `api/chart.py`,
   `server.py`, `lib/edgar.py` live price), and EDGAR company facts
   get a compressed cap plus a separate decompressed cap (32 MB /
   96 MB, generous for large filers) so a gzip bomb cannot expand
   without limit. Oversize raises `ValueError`, which the handlers
   already turn into the clean 503 / static fallback. The EDGAR
   price cache is bounded (512 entries, expired-first then FIFO,
   60 s TTL unchanged).
5. **Headers/CSP.** `vercel.json` and `server.py` now send HSTS,
   `Permissions-Policy`, and COOP/CORP `same-origin` in addition to
   the existing CSP/nosniff/frame/referrer headers. The two places
   that generated inline `style="..."` attributes (breadth bars in
   `app.js`, peer legend swatches in `profile.js`) now set styles
   via CSSOM, so the CSP keeps no `unsafe-inline`. Phase 12 cache
   rules in `vercel.json` are byte-identical.
6. **localStorage/import.** Clear-all now also removes
   `northstar.v1.peerGroups` (it is in `LS_KEYS`). Watchlist JSON
   and portfolio CSV imports over 2 MB are rejected before parsing,
   and entry counts are capped (100 lists, 500 alerts, 1,000
   holdings, 100 screens, 50 notifications) with truncation notes.
   Watchlist live quote refresh is capped at the first 100 tickers
   (4 batch requests) and the table note says so when a list is
   longer.
7. **CSV formula injection + Wikipedia links.** Text cells starting
   with `=`, `+`, `-`, `@` (or tab/CR/space before one) are prefixed
   with an apostrophe in both `app.js` (`csvCell`, also used by the
   portfolio download) and `peer-compare.js` (`peerCsvCell`);
   numeric cells stay numeric, including negatives. The company
   description attribution link renders only for an `https:` URL on
   a `wikipedia.org` host with no credentials or non-standard port;
   anything else yields no link.
8. **Deployment surface.** The `.vercelignore` generator in
   `scripts/build_static_data.py` and the generated `.vercelignore`
   now exclude `backups/`, `tests/`, `docs/`, `README.md`,
   `SECURITY.md`, `server.py`, `__pycache__/`, and `scripts/*`
   except the runtime universe JSON (`scripts/universe/all_listed.json`,
   `scripts/universe/universe.json`, read by `lib/edgar.py` at
   request time). `api/`, `lib/`, frontend assets, aggregate data,
   and the `data/financials` selection (517 files today, growing to
   1,500 at the first full build) are retained exactly as before;
   the generator is stable (re-running it with the same selection
   is a no-op).

Tests: `tests/test_phase11_security.py` (28 tests) and
`tests/test_phase11_security.js` (88 checks) pin each fix. Cache
busts bumped for changed assets: `app.js?v=20`, `watchlist.js?v=2`,
`peer-compare.js?v=2`, `profile.js?v=34`, with the version pins in
the existing Node suites updated to match.

## Accepted risks / deferred

- **Public unauthenticated API.** The `/api/*` endpoints are open
  read-only proxies of public data with no accounts or keys. Anyone
  can call them; the mitigations are input validation, cost-weighted
  per-instance rate limits, upstream caps, and Vercel's platform
  limits. A shared cross-instance (platform-level) rate limit
  cannot be configured from this repo and is deferred to the
  platform account owner.
- **No CORS.** The API sends no `Access-Control-Allow-Origin`, so
  browsers block cross-origin reads; non-browser clients are
  unaffected. This is intentional for a same-origin app.
- **localStorage plaintext.** Watchlists, portfolio holdings,
  alerts, screens and notes live unencrypted in the visitor's
  browser and never leave it. Anyone with access to that browser
  profile can read them; there is no account system to protect them
  with. Clear-all removes every Northstar key, including peer
  groups.
- **Trusted upstreams.** Yahoo Finance and SEC EDGAR responses are
  trusted for content (prices, filings, company names) within the
  size caps and the client's HTML escaping. A compromised or
  incorrect upstream can still serve wrong figures; the app labels
  sources and as-of times rather than verifying values.
- **Build-time XML parsing.** The 13F/Form 4 builders
  (`lib/thirteenf.py`, `lib/form4.py`) parse SEC XML at build time
  with the standard library. They run in the scheduled build, not
  at request time, and their inputs are SEC filing documents; the
  request-time surface does not parse XML. Their upstream reads
  remain unbounded by design of this pass (build-time only, same
  trusted SEC source); capping them is a possible follow-up if the
  build environment's memory becomes a concern.
- **Vendored Lucide v1.84.0.** `vendor/lucide.min.js` is a pinned
  copy with no checksum recorded and no automated update cadence.
  It is served same-origin under the CSP (`script-src 'self'`), so
  the risk is a stale or tampered vendored file going unnoticed;
  updates are manual and should be reviewed as code changes.
- **Python standard library only.** No third-party dependencies in
  the API, local server, or build scripts, so there is no dependency
  supply chain to audit; the trade-off is hand-rolled HTTP handling,
  which the validation/rate-limit/error tests cover.
- **No environment variables or API keys in current code.** Market
  data comes from public Yahoo/EDGAR endpoints; no credentials are
  read from the environment or shipped in the client in the current
  tree. (Historical exposure is NS-09, not run -- see above.)
