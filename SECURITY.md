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
- Rate limits: the quotes endpoint allows 60 requests per minute per IP
  (HTTP 429 with `Retry-After`); the other endpoints are capped by the
  same shared validator and the platform's own limits.
- Responses carry `Content-Security-Policy`, `X-Content-Type-Options:
  nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy` headers, on
  Vercel (vercel.json) and on the local server (server.py).

## Known limits

- Prices are delayed and come from a free public feed; they are not
  suitable for trading decisions.
- Figures are derived from SEC filings as reported; the app shows what
  the filing says and flags what is missing rather than estimating it.
