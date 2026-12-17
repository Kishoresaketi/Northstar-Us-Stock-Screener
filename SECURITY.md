# Security policy

## Reporting a vulnerability

Northstar is a static front end plus a handful of read-only serverless
functions. If you find a vulnerability, please report it privately via a
GitHub Security Advisory on this repository (Security tab > Report a
vulnerability) rather than opening a public issue. Include what you found,
where, and how to reproduce it. Reports are handled privately and fixed
before any public disclosure.

## What the app does and does not do

- No accounts, no logins, no passwords, no user data stored on a server.
  Watchlists and portfolio entries live in the visitor's own browser
  (localStorage) and never leave it.
- No API keys: market data comes from public Yahoo Finance and SEC EDGAR
  endpoints, and no credentials are shipped in the client or the repo.
- The serverless functions are read-only proxies: they fetch public data
  and return it. They accept a ticker list (at most 25 symbols, validated
  against `^[A-Z0-9.^-]{1,12}$`) and a search query (at most 50
  characters); anything else is rejected with HTTP 400.
- Rate limits: every API endpoint allows a budget of 60 units per
  minute per client IP (HTTP 429 with `Retry-After`, never cached).
  Requests are cost-weighted by the upstream work they cause: search
  and chart cost 1, financials costs 2 (it fans out to peers), quotes
  cost 1 per 5 symbols, and fundamentals cost 1 per 2 symbols, so a
  25-symbol batch cannot do 25x the work of a single-symbol request
  for the same budget. The client identity is the first
  `X-Forwarded-For` entry only when it is a syntactically valid IP
  address; anything else falls back to the socket peer (or one shared
  bucket), so rotating garbage header values cannot mint fresh
  budgets. The buckets are in-memory and per serverless instance, so
  this is best-effort per instance: Vercel's platform limits are the
  real shared control, and configuring a platform-level (shared,
  cross-instance) rate limit is an accepted, deferred item -- it
  cannot be set from this repo. The local server applies the same
  cost weights with a generous single-user budget.
- Only successful API responses are cacheable; every error (400, 404,
  429, 503) is `Cache-Control: no-store`, and error messages are fixed
  strings that never reflect exception text or request input.
- Upstream responses are size-capped (bounded reads, with a separate
  decompressed cap for EDGAR), so a broken or hostile upstream cannot
  exhaust memory; an oversize body becomes the same clean 503 (or
  static fallback) as any other upstream failure.
- Responses carry `Content-Security-Policy` (no `unsafe-inline`),
  `Strict-Transport-Security`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Resource-Policy: same-origin`,
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and
  `Referrer-Policy` headers, on Vercel (vercel.json) and on the local
  server (server.py). The local server also pins its static root to
  the repo directory, serves only the runtime surface (index, JS/CSS,
  vendor, data JSON -- no dotfiles, backups, tests, docs or sources,
  no directory listings), and rejects non-loopback `Host` headers.
- Saved browser data (watchlists, alerts, portfolio, screens,
  notifications) is validated and normalized on load and on import:
  malformed entries are dropped, ids are regenerated unless they are
  plain tokens, counts are capped, and import files over 2 MB are
  rejected before parsing. CSV exports neutralize spreadsheet
  formula injection in text cells.

## Known limits

- Prices are delayed and come from a free public feed; they are not
  suitable for trading decisions.
- Figures are derived from SEC filings as reported; the app shows what
  the filing says and flags what is missing rather than estimating it.
