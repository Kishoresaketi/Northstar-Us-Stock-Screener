# Northstar audit D — portfolio/CSV, accessibility, performance, storage disclosure

Scope: `v2-audit-d` only. Classic/V2 preserved (shared fixes, no look-specific
restyle). No push. Cache busts: app.js v32, watchlist.js v3,
readability.css v10, peer-compare.js v3.

## Headline bug fixed: portfolio P/L invented a loss

`portfolioRows` computed `totalGain = totalValue - totalCost`, where
totalValue summed only priced holdings but totalCost summed all of them.
An unpriced holding's full cost was charged against a value excluding it.
Example from the old test fixture: priced value $2,500, priced cost $2,100,
unpriced cost $1,200 — old code reported **-$800**, correct P/L is **+$400**.
Now: `valuedCost`/`unvaluedCost` are separate, gain and gain % cover priced
holdings only and say so, and with no priced holdings no gain figure is shown
at all. NaN/negative snapshot prices are "no price" instead of poisoning
totals. Allocations and value-weighted performance got the same finite-value
guards; duplicate holdings no longer double-weight performance.

## Portfolio analytics (existing data only)

- Market value, priced cost, P/L $ and % (above), allocation per row (existed).
- Concentration: largest holding, **top-3 share**, sector split (existed),
  **effective positions (1/HHI)**, best/worst position by %.
- **1D change $** backed out of snapshot `changeNum`, with coverage count.
- **Value-weighted dividend yield** from snapshot `divYieldNum`, with coverage.
- Position performance: per-row gain $/% (existed) plus best/worst summary;
  value-weighted 1/3/5Y price performance (existed, price-only, partial and
  excluded holdings disclosed).
- **Benchmark: deliberately not added.** No index/ETF series exists in the
  stored data (universe is common stocks; SPY is not in it, and the chart
  endpoint for an out-of-universe symbol is unverified). Inventing a benchmark
  from an untested source would break the honesty rule. Revisit if a stored
  index series is added to the data build.

## CSV import/export + formula injection

Import (`parsePortfolioCsv`) rewritten with a real CSV tokenizer:
- Header row supported and mapped (ticker/symbol, shares/quantity,
  cost/cost-per-share/avg-cost/purchase-price, optional date). A bare
  `price` column is **never** treated as cost (broker exports use it for
  current price); an unmappable header aborts the import instead of guessing.
- Quoted fields, `$`, thousands separators, UTF-8 BOM, CRLF, optional
  4th date column. Real calendar dates only (2024-02-31 rejected).
- Duplicates: last row wins, reported (previously both rows were saved and
  silently collapsed on next load, with the import count overstated).
- Caps enforced on holdings considered; merged result capped at
  WL_MAX_HOLDINGS. Hex (`0x10`), blank, Infinity and overflow basis
  (1e308 x 1e308) rejected via `wlValidHoldingNumbers`.
- Handler: input reset before validation (re-picking the same file refires —
  previously a failed import could not be retried with the same file),
  read errors caught, universe-loading guard, errors truncated to 5 + count,
  save failure surfaced.
Export: portfolio CSV now has `ticker,shares,cost,date` header (date
round-trips; previously dropped), BOM + CRLF for Excel, empty portfolio
explains instead of downloading an empty file. Screener CSV gets a BOM.
Formula injection: `csvCell`/`peerCsvCell` already neutralized `= + - @`
with tab/CR/space prefixes; extended to BOM, other control chars and `|`.
Numeric negatives stay numeric. XLSX writer now strips XML-invalid control
characters from shared strings (corrupt-workbook guard); string cells were
already non-formula (`t="s"`).

JSON import/storage: impossible purchase dates and overflow holdings are
dropped in `validateWatchlistImport` and `normalizePortfolio` too.

## Accessibility (WCAG 2.2 AA, practical pass)

Text contrast was already strong in both looks (measured: Classic muted
7.0:1, placeholder 6.4:1; V2 muted 9.6:1, positive/negative on selected row
5.5/5.2:1 — full table in tests/test_audit_d.js, computed not eyeballed).
Fixed:
- **Keyboard could not import at all**: file inputs were `hidden`. Now
  visually-hidden-but-focusable with a focus ring on the label.
- Skip link to the visible view's heading.
- Input/select borders: `--line` was 1.28:1 (Classic) / 2.48:1 (V2) vs the
  3:1 non-text minimum; now `--hc-border` (4.76:1 / 3.49:1).
- Star toggle: `aria-pressed` + Save/Remove label (state was glyph+colour only).
- Nav `aria-current`; range/perf switches keep `aria-pressed` in sync with
  `.selected` (MutationObserver covers profile.js programmatic resets).
- Watchlist "tabs" were a half-implemented tab pattern; now a button group
  with `aria-pressed`.
- Live regions: portfolio message/totals/risk/performance, watchlist
  performance, chart summary, toast. Price chart SVG gets `role="img"` named
  by title + summary.
- Popover: Escape closes, focus returns to opener, `role="dialog"`.
- 24px minimum targets (2.5.8) for row actions/note buttons; scrollable
  table regions focusable with labels; `th scope="col"` in dynamic tables.
- Mobile: portfolio/watchlist forms wrap full-width under 640px.
Not done / residual: full tab-pattern keyboard model (avoided by design
above), popover focus trap (non-modal panel, Escape+return implemented),
profile statement tables' `th` scope (generated in profile.js, other
workstream), chart data-table alternative (summary text + price-history
table exist). Live-browser verification still required before merge
(keyboard import, skip link, both looks) — not available to this subagent.

## Performance

- Bundle (gzip): index 16.2K, app.js 54.7K, watchlist 9.4K, chatbot 12.9K,
  volume-spike 9.3K, v2+v2-screener 8.8K, CSS ~24K total. Everything is
  `defer`; profile modules already lazy. Biggest remaining win would be
  lazy-loading chatbot.js/volume-spike.js on first use (not done: nav/chat
  wiring risk across workstreams; recommend as a follow-up).
- Duplicate/expensive work removed: ticker index (`stockByTicker`) replaces
  O(universe) `stocks.find` per watchlist row/alert/quote; known-ticker set
  cached; portfolio performance switch re-renders only its panel instead of
  rebuilding the table; `lucide.createIcons()` whole-DOM scans removed from
  portfolio/watchlist renders (generated markup has no lucide icons).
- Chart/financials fetches were already promise-cached and capped at 25;
  quote refresh capped at 100 with an in-flight guard. No change needed.
- Residual: watchlist/portfolio tables render all rows (up to 5,530/1,000);
  a display cap would change UX, so left for a product decision.

## Local-storage disclosure

Privacy page now enumerates every stored item (incl. thesis notes,
notifications, column order, peer groups, volume-scanner keys), warns that
local storage is unencrypted and visible to anyone with the browser profile,
that exports are unencrypted, and that clear-all keeps look/cookie choice.
Same warning in the portfolio view, watchlist export panel and account
popover. Clear-all now actually removes the volume-scanner keys it omitted.
`lsSet` failures (quota/private mode) now warn once instead of silently
claiming a save; portfolio add/import messages report unsaved state.

## Tests

- New `tests/test_audit_d.js` (45 checks: computed contrast, keyboard/labels,
  perf and disclosure pins).
- `test_portfolio.js` 33 -> 71 checks; `test_watchlist.js` 194 checks.
- Stale cache-bust pins updated across 11 test files (they were failing
  before this workstream on old version numbers).
- Full JS suite: remaining failures are pre-existing and untouched
  (chart_axes/phase3/price_history/profile_* ENOENT fixtures, chatbot,
  legal_seo, phase12_perf/screener_filters capBucketOf extraction,
  profile_refresh_restore, research, russell, v2_live_fixes, v2_screener).
  This workstream fixed home_presets, phase11_audit_followup, phase11_data,
  phase11_security, popover, portfolio, v2_live_fixes_3, volume_spike and
  watchlist suites.
