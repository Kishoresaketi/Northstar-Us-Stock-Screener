# Northstar | US Stock Screener

Find quality companies at the right price. A web-based US stock screener with a
live screener table, watchlists, a discover section, ticker search, and a stock
profile view with price history.

## Two versions

The app runs in two places:

- **GitHub Pages (static):** https://kishoresaketi.github.io/Northstar-Us-Stock-Screener/ . The full 5,515-ticker dataset is built into the site, so the screener, profiles and 13F shareholding all work from stored data.
- **Vercel (live API):** https://northstarusstockscreener.vercel.app/ . The same app with a live API, so search finds any US ticker, not just the 5,515. Shareholding and a few other built datasets still only cover the 517 index members there.

## What the app does now

- **Landing page:** search-first home view with the popular-stocks chips
  (NVDA, MSFT, AMZN, META, AMD, TSLA, AVGO, PLTR, HOOD, MU) and three
  feature cards. No accounts, no login.
- **Screener:** market cap, P/E, ROE, ROCE, debt/equity, revenue growth,
  dividend yield and a five-factor **score** (quality, growth, valuation,
  momentum, risk — percentile ranks within sector for the 517 tagged
  index members when 5+ sector peers have the input, against the whole
  listed universe otherwise, with the basis, factor weights, inputs
  used/missing and confidence on every score; configurable weights,
  methodology in `docs/scoring-methodology.md`). Default columns:
  Company (pinned), Price, Market cap, P/E, Revenue growth, ROE, ROCE,
  Debt / equity, FCF yield, Score, Sector (N/A where untagged); all
  other columns stay in Configure columns, advanced filters and custom
  formulas unchanged, and missing values show N/A, never 0. Filters for
  each, plus a **data coverage** group that says plainly which figures
  are available and which are not (forward P/E — no analyst estimates;
  PEG and EV/EBITDA are trailing-figure columns).
  A **market breadth strip** shows advancing / declining / unchanged counts
  from the daily snapshot. Rows hidden only because a needed value is
  missing are counted and reported, never silently dropped.
- **Portfolio:** holdings with cost basis, stored only in this browser,
  with CSV import/download, delete, and a concentration line (largest
  holding and sector split as shares of total value).
- **Company profiles:** peer comparison, quarterly results, ten years of
  financials and ratios, **earnings quality** (cash conversion, accruals
  ratio), **risk measures** (debt/equity trend, interest coverage, net
  debt / free cash flow), **dividends** (payout ratios), **technical
  indicators** (RSI 14, MACD 12/26/9 from the last year of daily closes),
  a **valuation** section (DCF intrinsic value with bear/base/bull
  scenarios, editable base assumptions, reverse DCF implied growth, peer
  median P/E), **ownership** from SEC Form 13F filings (top institutions
  and insiders, Q2 2026), and a **Follow** button that stars the company
  into the watchlist.
- **Look:** the Figma Northstar 2.0 design tokens — Inter, page #f3f6fb,
  violet accent #5d56fa. Forward P/E and login buttons are deliberately
  absent: no estimates data and no accounts.

## Universe

The screener covers **all listed US common stocks — 5,515 unique tickers**
(snapshot in `scripts/universe/all_listed.json`, fetched by
`scripts/universe/fetch_universe.py` from the NASDAQ Trader symbol
directory). Every one of them gets the full profile: price
history in all seven ranges, peer comparison, quarterly results, ten years of
financials and ratios, and data-driven pros & cons. Peer comparison is
fullest for the 517 S&P 500 + Nasdaq-100 members, whose sector and
sub-industry are known; other tickers get peers only where sector data
exists.

## Live data

Prices, daily changes, and charts come from Yahoo Finance's public chart API
(`query1.finance.yahoo.com/v8/finance/chart`) — no API key needed. The
screener table refreshes live once a minute; market-index values in the header
strip (S&P 500, NASDAQ, Dow Jones, VIX) refresh the same way. While a company
profile is open, its price refreshes every minute and its chart reloads every
minute in live mode.

Fundamentals come from the US Securities and Exchange Commission's EDGAR
database (`data.sec.gov/api/xbrl/companyfacts`) — free, no API key, straight
from the company's own 10-K and 10-Q filings:

- The screener table's market cap, P/E, ROE, and revenue growth are computed
  live from filings plus the current price (trailing twelve months for P/E,
  ROE, and growth). A dash means the filings do not support that figure.
- The profile page shows peer comparison, quarterly results (last 12
  quarters), profit & loss, balance sheet, cash flow, and ratios for the last
  ten reported financial years, all from the filings. The P&L also shows
  **advertising expense** (us-gaap AdvertisingExpense from the 10-K) and the
  ratios table shows **ad spend / revenue**, for the 165 of the 517 index
  members that break advertising out in their filings (Amazon $23.5B in FY2025, 3.3% of
  revenue; Microsoft $2.7B in FY2026; Walmart $5.4B in FY2026). Filers that
  do not report it — Google and JPMorgan among them — show "—" for those
  years, never an estimate.
- **Live endpoint resilience:** `GET /api/financials` fetches live EDGAR
  facts + metrics for the company and its top 7 peers in parallel (the
  peer map is cap-sorted, so the top 7 are the largest peers; the rest of
  the peer table uses their pre-built static metrics). If the live fetch
  fails — EDGAR slow or unreachable — the endpoint serves the pre-built
  `data/financials/{ticker}.json` (same shape) instead of a 503; an unknown
  ticker still returns 404. This keeps the profile loading (ROE,
  debt/equity, EPS) even when the live source is having a bad minute.
- **Filters & sort:** the Market cap, ROE, and revenue-growth dropdowns
  filter the full 5,515-row universe, and the Sort control (or clicking a
  column header) sorts by market cap, P/E, ROE, revenue growth, price, or
  1D change, ascending or descending, on numeric values. Filtering and
  sorting read `data/fundamentals-summary.json` (one compact file with the
  numeric cap, P/E, ROE, growth, price, and daily change for all 5,515
  tickers, rebuilt with the static data), because the table only fetches
  live fundamentals for its visible page. A row missing the value a filter
  needs is excluded, never guessed; missing values always sort last.
  Reset clears every filter and the sort back to the default (market cap,
  descending) and re-renders.
- **Peers:** the eight seeded stocks (AAPL, MSFT, NVDA, GOOGL, LLY, JPM, XOM,
  VST) use curated peer lists of 10–12 same-industry names. Every other
  ticker gets peers from `data/peer-map.json`, built from the universe:
  same sub-industry first, then same sector, ranked by market cap (10 peers).
- **Pros & cons** are computed from the filing data (`lib/edgar.py`
  `pros_cons`): ROE, ROCE, margins, revenue growth, free-cash-flow trend,
  leverage, dividends, and valuation versus the peer median. Each item cites
  its figure; anything the data cannot support is left out, and the section
  says so when nothing stands out either way.
- **Search** (`GET /api/search?q=...`) matches ticker or company name across
  the universe first, then any SEC-listed ticker. On the Pages site the
  search index covers the 5,515 built tickers; the live deployment searches
  any US ticker on demand.
- The shareholding pattern comes from SEC Form 13F filings
  (`data/top-holders.json`, Q2 2026): institutional and insider ownership
  percentages and the top holders per company. A second 13F quarter is
  needed before ownership *changes* can be shown; until then only the
  current quarter's levels are displayed, never invented movement.

Prices may be delayed by the public data source. This is a research tool, not
investment advice.

## Run locally

Requires Python 3 (standard library only, no packages to install).

```sh
python3 server.py
```

Then open <http://127.0.0.1:4175>. The local server serves the site and the
`/api/quotes`, `/api/chart`, `/api/financials`, `/api/fundamentals`, and
`/api/search` endpoints used by the front end.

## Tests

Python (standard library only; no network access — network calls are
monkeypatched):

```sh
python3 -m unittest discover -s tests -v
```

JavaScript (plain `node`, no dependencies — each suite extracts the pure
functions it tests from the front-end files):

```sh
for f in tests/test_*.js; do node "$f"; done
```

## Deploy (Vercel)

The site is static plus five Python serverless functions in `api/`:

- `api/quotes.py` — `GET /api/quotes?symbols=AAPL,MSFT` returns live price and
  daily change per symbol (15-second server cache).
- `api/chart.py` — `GET /api/chart?symbol=AAPL&range=1y` returns closing
  points for the profile chart (`1mo`, `6mo`, `1y`, `3y`, `5y`, `10y`, `max`),
  plus the 52-week high and low. Points are compact `[timestamp, close]`
  pairs; the 5y/10y ranges are weekly sampled (a 10-year daily series is
  ~2,500 points on a 1,000px chart, so weekly looks identical).
- `api/financials.py` — `GET /api/financials?symbol=AAPL` returns the full
  profile payload: live metrics, ten years of annuals, twelve quarters, ten
  years of ratios, peer comparison, and data-driven pros & cons, all from
  SEC EDGAR filings.
- `api/fundamentals.py` — `GET /api/fundamentals?symbols=AAPL,MSFT` returns
  live metrics (market cap, P/E, ROE, growth) for the screener table.
- `api/search.py` — `GET /api/search?q=apple` returns up to 10 ticker/name
  matches, universe first, then any SEC-listed ticker.

1. Import `KishoreSaketi/Northstar-Us-Stock-Screener` from the Vercel dashboard.
2. Use the repository root, the **Other** framework preset, no build command,
   and `.` as the output directory. `vercel.json` carries the security
   headers (a strict Content Security Policy); Vercel serves the static
   files and the `api/` functions automatically.
3. The front end calls the same-origin `/api/*` paths, so nothing else needs
   configuring. This is the fully live deployment: prices and charts refresh
   every minute and financials are computed on demand for any ticker.

## Deploy (GitHub Pages)

GitHub Pages cannot run the Python backend, so the Pages site reads pre-built
data files instead. `scripts/build_static_data.py` fetches the same live data
the `/api/*` endpoints use and writes it to `data/*.json` for all 5,515
universe tickers plus the four market indices (~55,000 files). A GitHub Action
(`.github/workflows/refresh-data.yml`) keeps them fresh:

- **Hourly:** quotes only (`--mode fast`). Prices move every hour.
- **Daily at 02:07 UTC:** full rebuild (`--mode full`) — peer map, search
  index, fundamentals, financials, all chart ranges. Filings only change on
  new 10-K/10-Q releases and charts only gain a new daily close, so daily is
  the honest refresh rate for those files. A full rebuild every hour would
  hammer the free Yahoo/EDGAR sources and churn the git history for nothing.

The workflow file cannot be pushed by automation (GitHub blocks workflow
files from app tokens), so it must be added through the GitHub web UI:
repository → Actions → New workflow → paste
`.github/workflows/refresh-data.yml` from this repo.

1. In the repository, go to Settings → Pages → Build and deployment → Source:
   **Deploy from a branch**, Branch: **main**, Folder: **/(root)**.
2. The site is live at
   `https://kishoresaketi.github.io/Northstar-Us-Stock-Screener/`.
3. The front end (`api-client.js`) detects the `*.github.io` hostname and
   reads `data/*.json` instead of `/api/*`; nothing else changes.

Trade-off versus Vercel: on Pages the data is as fresh as the last rebuild
(quotes hourly, everything else daily), and search covers the 5,515 built
tickers rather than any ticker. The live deployment has no such limits.

## Endpoints (local and deployed)

| Endpoint | Purpose |
| --- | --- |
| `GET /api/quotes?symbols=AAPL,MSFT` | Live price + daily change % per symbol. Also accepts index symbols (`^GSPC`, `^IXIC`, `^DJI`, `^VIX`). |
| `GET /api/chart?symbol=AAPL&range=1y` | Closing points for the profile chart, plus 52-week high/low. |
| `GET /api/financials?symbol=AAPL` | Live metrics, 10 years of annuals, 12 quarters, 10 years of ratios, peers, and pros & cons, from SEC EDGAR filings. Returns 404 when the ticker has no SEC filings. |
| `GET /api/fundamentals?symbols=AAPL,MSFT` | Live metrics (market cap, P/E, ROE, growth) per symbol for the screener table. |
| `GET /api/search?q=apple` | Up to 10 ticker/name matches, universe first, then any SEC-listed ticker. |

## Notes

- Yahoo Finance's chart API is unofficial and may rate-limit; the UI falls back
  to the last shown values and reports "Quote feed unavailable" when the feed
  is down.
- `server.py` is only for local development. Vercel deployments use `api/`.
- EDGAR data is only as complete as the company's own filings. Exxon Mobil's
  current SEC filer is a newer entity with no 10-K annual history yet, so its
  profile shows quarterly data only and some metrics are blank; foreign
  issuers such as Novo Nordisk and ASML file under a different reporting
  regime and may show blank peer figures. Where a figure cannot be derived
  from the filings, the UI shows a dash rather than an estimate.
- Share counts come from the filings two ways: the cover-page figure when
  it is current, otherwise the weighted-average shares from the latest 10-K
  (the EPS denominator — the consistent choice for P/E). A cover-page count
  older than two years is ignored, since mixing a stale count with today's
  price produces nonsense (Berkshire showed P/E 0.007 that way). Six
  tickers have no usable share count in EDGAR at all — mostly dual-class
  filers (Berkshire Hathaway, Visa, Erie Indemnity, Constellation Brands,
  Tyson Foods) and foreign filer Thomson Reuters — so their market cap and
  P/E show as dashes while ROE, growth, and leverage still render. No free
  source was found for those share counts; nothing is estimated.
- SpaceX (SPCX) appeared as a bad row in the Wikipedia Nasdaq-100 list
  (a private company with no public ticker) and is explicitly excluded
  from the universe in `scripts/universe/fetch_universe.py`.

## Looks: Classic and V2 Premium

Northstar ships two looks over the same app, data and calculations.
Switching changes presentation only; it never changes data, scoring,
valuation, routing or saved watchlists/portfolio.

### 1. Classic look (default)

The original interface, exactly as before. It is the default for every
visitor who has not chosen otherwise.

- Switch to it: click **Classic** in the top bar, or open any page with
  `?look=classic` (for example `/#profile-AAOI?look=classic` is not needed;
  use `/?look=classic#profile-AAOI`).
- The choice is saved in your browser (`localStorage` key
  `northstar.look`), so Classic stays until you switch.

### 2. V2 Premium look (new)

A premium institutional redesign layered on top of Classic: midnight
navy glass surfaces, emerald/red/cyan analytics colours, a Northstar
Intelligence Score panel, metric cards, bull/bear panels and a valuation
compass on company profiles, and the same design system across home,
screener, search, watchlists, portfolio, statements, technicals,
ownership, SEC filings and research.

- Switch to it: click **V2 Premium** in the top bar, or open
  `/?look=v2#profile-AAOI`.
- Switch back any time with **Classic**; nothing is lost.
- Implementation: `v2-boot.js` (saved-choice boot), `v2.css` (every rule
  scoped to `html[data-look="v2"]`) and `v2.js` (switch + profile panel
  reading values Classic already computed). Removing those three files
  and their two tags in `index.html` returns the app to Classic alone.
- Screener (V2 only): `v2-screener.css` + `v2-screener.js` layer the
  premium screener workspace on the same Classic controls: compact
  header with market strip, collapsible filter categories with active
  counts and summaries, active-filter chips, institutional results table
  with V2 default columns (All columns reveals the rest; Configure
  Columns adds search, grouping, keyboard reorder and Restore V2
  defaults), breadth/coverage strip, and WCAG 2.2 AA targeting
  (contrast, visible focus, keyboard sorting, live result count,
  reduced motion). Classic screener is unchanged; removing the two
  screener files and their tags returns V2 to the earlier look.


## Performance, SEO and accessibility (Dec 17, 2026)

- Home no longer downloads the screener universe: `search-index.json`,
  the 1.35MiB `fundamentals-summary.json` and `top-holders.json` load
  only when a data view (screener, watchlists, portfolio, discover) is
  opened, and ownership only when an ownership filter is used. Summary
  processing is chunked with yields so it is not one long task.
- Only `styles.css` + `fixes.css` block first paint. Fonts, search,
  profile and V2 stylesheets preload async and swap in via
  `v2-boot.js` (V2 sheets stay blocking for V2 users, so no Classic
  flash). Home cards/hero/chips, top actions, filter toggles and the
  table footer reserve their dimensions (CLS), with a metric-matched
  Arial fallback for Inter.
- Icons: `vendor/lucide-subset.js` (24 icons, ~4.9KB) replaces the
  511KB full Lucide bundle on the page; same `createIcons()` contract.
- SEO/agents: meta description, canonical, Open Graph, `robots.txt`,
  `sitemap.xml`, `llms.txt`, `/.well-known/agent.json`, and guarded
  WebMCP tools (`open_screener`, `open_company_profile`) where
  `navigator.modelContext` exists.
- Headers (Vercel): CSP with `frame-ancestors 'none'` and HSTS are
  response headers in `vercel.json` (the meta CSP no longer carries
  the ignored `frame-ancestors`). Trusted Types enforcement is
  deferred: the app renders with `innerHTML` throughout, so
  `require-trusted-types-for 'script'` would break rendering until
  those sinks are migrated.
- Table headers carry `scope="col"` and managed `aria-sort`; hidden
  columns get `aria-hidden`. The nerd bob animation is transform-only.

## Readability / high contrast (Dec 17, 2026)
`readability.css` loads last. High-Contrast Dark Slate (V2): canvas #0b1220, elevated #121c2e, card #16233a, table header #1b2a44, row #121c2e, alt #17253d, hover #213354, selected #27436e, border #5b7296, primary #ffffff, secondary #d7e0ec, muted/status #b9c6d8, positive #5ed6a5, negative #fca5a5, warning #fcd34d, info #7dd3fc. High-Contrast Daylight (Classic): canvas #f4f7fb, elevated/card #ffffff, table header #e3ebf5, row #ffffff, alt #f1f5fa, hover #e2ecf8, selected #d3e3f5, border #64748b, primary #0f1b2d, secondary #2f4259, muted/status #42576e, positive #046c4e, negative #9b1c1c, warning #92400e, info #1d4ed8. Empty-state/status and N/A text uses the status token, never near-invisible grey. Audited by `node tests/test_readability.js` (49 pairs, WCAG AA). Remove the `readability.css` link to revert this layer alone.

## Home story + screener presets (Dec 17, 2026)
Home opens with the promise, three entry paths (Screen / Research a ticker / Ask the nerd), the delayed market strip, a real AAOI assets answer computed from fetched SEC fundamentals by the nerd model, and trust signals (5,530 coverage, SEC filings, delayed Yahoo prices, scoring methodology link). Featured presets Quality compounders, Cheap and profitable, and Dividend growers set existing filters only, with conditions on the cards and in active chips; Reset all clears them. Dividend growers proxies growth with revenue CAGR because dividend growth history is not in the data yet, and it refuses to run if dividend yield is absent from a data build. Existing predefined screens are preserved in the Screen dropdown.

## Legal, SEO, mobile (Dec 17, 2026)
Privacy (/privacy.html), Terms (/terms.html), custom 404, cookie/storage banner (essential-only and accept, remembered, no analytics or ad cookies), sitemap.xml, robots.txt, OG/Twitter image (og-image.svg), favicon.svg, per-route title/meta, HTTPS redirect plus HSTS, mobile guards in legal.css, form validation and spam guard in legal.js. Analytics hook is disabled and sends nothing; enabling needs a provider chosen by the owner plus privacy/banner update. Remove legal.css/legal.js links and the footer legal links to revert this layer.

## Market-cap buckets and universe refresh (Dec 18, 2026)

Size buckets everywhere: Mega cap $200B+, Large $10B-$200B, Mid $2B-$10B,
Small $300M-$2B, Micro under $300M, Size N/A when no market cap is in the
fetched data. Screener filter chips with counts, home "Browse by size"
cards, a Size table column, a profile badge, and chatbot bucket answers
all use the one definition in `app.js` (`CAP_BUCKETS`).

Universe audit: the screener already covers every US-listed common stock
from the Nasdaq Trader Symbol Directory (ETFs, warrants, preferreds and
OTC are excluded by design; SEC fundamentals do not fit them). The
snapshot was refreshed Dec 18, 2026: 5,530 -> 5,515 common stocks,
25 new listings added, 40 delisted names removed. The new names appear
after the next daily full data rebuild (02:07 UTC) or a manual full run.

## Russell indices (Dec 18, 2026)

Russell 1000, 2000 and 3000 membership in `data/russell.json`, built by
`scripts/fetch_russell.py` from iShares IWB/IWM ETF holdings as
republished by CompaniesMarketCap (iShares' own CSV endpoint returns an
HTML shell to non-browser clients). ETF holdings are a proxy for FTSE
Russell membership and are labelled as such in the app with the as-of
date. Russell 3000 is the union of the 1000 and 2000 (the IWV fund
samples ~2,580 names, so it is not used directly). The refresh workflow
re-runs the fetch weekly at most (`--if-stale`, continue-on-error).
Screener filter chips with counts, home "Browse by index" cards, profile
badges and chatbot membership answers all read the one file.

## Quiet volume spikes, US + India (Dec 18, 2026)

The Extra Add-on tab (`#extra-addon`, `#volume` alias) tracks accumulation-shaped days: volume at
least 3x the prior 20-day average (2x vs 60-day) while the price barely
moves that day (<=3.5%), stays in a tight cluster range (<=8%), and is
still within 5.5% five sessions later. Direction (breakout, breakdown,
still flat, pending) comes from session +20; the 0-100 score ranks spike
size, flatness and persistence and is not a buy signal. Worked example on
the page: BSE Ltd (BSE.NS), 29 Sep 2026, 7.0x volume at Rs 3,200 inside
its base, breakout by session +20.

Data: `data/volume-spikes.json`, rebuilt in the daily full build. US
events read the 1y chart files (they carry daily volumes now), so the
full listed universe is scanned with no extra fetches. India coverage is
the seed list in `scripts/universe/india_seed.json` (106 large liquid
NSE names, `.NS`); it is not the full NSE/BSE list, and coverage plus
failed symbols are stated in the file and on the page. Any US, `.NS` or
`.BO` symbol can be scanned live in the view through
`/api/volume_scan?symbols=BSE.NS,AAOI` (max 25, Yahoo delayed bars).
Rows expand to a price/volume chart with the spike day highlighted;
Watch stars US names into Watchlists and saves India symbols to the
device scan list; Alert +5% creates a US price alert or stores an India
breakout watch on the device. US profiles with quiet spikes show them
under the price chart. Detector: `lib/volume_scan.py`, build:
`scripts/build_volume_spikes.py`, tests: `tests/test_volume_spike.js`
and `tests/test_volume_scan.py`.

### Probability column (Dec 18, 2026)

Thesis: huge volume with no price travel is absorption. Candle colour
alone is a weak tell (BSE green spike ran up; Kotak Mahindra's
1 Oct 2026 red-candle spike, 5.8x volume, also rose +9.6% by session
+20). `lib/predictability.py` fits a regularised multinomial logistic
regression on 1,294 historical spike events (India seed + every-10th
Russell 3000 sample, 2 years, detected without the follow5-flat filter
so outcomes are not conditioned on the future). Features: spike size,
day move, red candle, close location in range, flatness, prior
20/60-session trend, price vs 60-day mean, distance below 60-day high,
cluster length, market, and in the persist variant volume over the
next 3 sessions (events younger than that use the base variant and are
labelled provisional). Outcomes: up/flat/down at +5 sessions (±2.5%)
and +20 sessions (±5%). Time-split validation (train first 70%, test
last 30% from 28 May 2026): +20 persist accuracy 44.7% on n=376 vs
base rates up 27.7% / flat 38.6% / down 33.8%; probabilities are
shrunk 30% toward base rates for calibration. Confidence is low to
moderate and the edge over base rates is small. Model file:
`data/volume-model.json`, rebuild with
`python3 scripts/build_predictability.py`, tests:
`tests/test_predictability.py`. Probabilities only, never a
guarantee, not financial advice.
