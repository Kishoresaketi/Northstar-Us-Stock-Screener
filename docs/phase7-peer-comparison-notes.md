# Phase 7 — advanced peer comparison (Dec 13, 2026)

Builds the master plan's Phase 7 (`master-plan-professional-platform.md`,
Phase 7) into the profile's Peer analysis section: manual competitor
selection, a 17-metric comparison table with custom columns, a
normalized historical comparison chart, downloadable CSV/Excel
reports, and saved peer groups. Code, tests and docs only — no `data/`
files changed, no pipeline run. The existing comparison table and
closest/sector peer-set toggle are untouched; the new panel sits below
them.

## What was built

- **Manual competitor selection** (`peer-compare.js` pure logic,
  wiring in `profile.js`): starts from the automatic closest-peer set
  (peer map), search/add/remove peers up to 10, reset back to closest
  peers. Search runs over the stored search index; a peer is added
  only if stored financials exist for it — otherwise the panel says
  plainly that no stored financials exist for that ticker.
- **Comparison table**: subject row highlighted, then peers. Metrics:
  revenue growth (TTM), EPS growth (latest FY vs prior FY), gross /
  operating / net margin (TTM), ROIC, ROE (TTM), FCF margin (TTM),
  debt/equity and net debt (latest balance sheet), P/E, EV/EBITDA,
  price/sales, price/FCF, and price change 1Y/3Y/5Y (price only, not
  total return — dividends are not included). Every figure comes from
  the stored reported financials for that ticker; the period label is
  shown per company. Missing is a dash, never invented or
  zero-filled. Best/worst shading applies only where direction is
  unambiguous (higher growth/margins/returns/performance shaded best;
  lower debt and valuation multiples shaded best) and the rule is
  stated under the table.
- **EPS growth honesty**: latest fiscal-year EPS vs the prior fiscal
  year. If prior-year EPS was not positive, growth is not meaningful:
  the cell is a dash and a note names both fiscal years instead of
  printing a fake percentage. A swing from profit to loss keeps its
  real negative value.
- **Custom columns**: checkbox per metric, at least one must stay
  visible; the choice is saved with peer groups.
- **Historical comparison chart**: subject + peers rebased to 100 over
  1Y/3Y/5Y from stored chart points, date labels below, value labels
  on the right. A peer with shorter history starts when its data
  starts, and the note says so; a peer with no stored history is
  excluded and named. Empty state is stated, never a blank chart.
- **Downloadable report**: CSV and Excel following the screener export
  pattern, filename `northstar-peers-{SUBJECT}-{YYYY-MM-DD}`. The
  report carries the peer list, generation date, per-company period
  labels, and a sources note (stored reported financials from SEC
  filings via EDGAR; blank = not reported; price change is price-only).
  Percent metrics export as percentages; missing values are blank.
- **Saved peer groups**: name/save/load/delete, stored in
  localStorage under `northstar.v1.peerGroups` (same mechanism as
  saved screens; this browser only). A group stores subject, peers,
  and column choices. Loading a group saved for a different subject
  applies its peers/columns to the current company and says so.
  Peer-selection state clears on ticker navigation; no stale peers
  carry over unless a saved group is explicitly loaded.

## Coverage on the stored 517 (measured Dec 13, 2026)

Tickers with a stored value per metric, from `data/financials/*.json`
and `data/chart/*-5y.json`:

| Metric | Coverage |
|---|---|
| Revenue growth | 479 |
| EPS growth | 438 (32 more not meaningful: prior-year EPS ≤ 0) |
| Gross margin | 320 |
| Operating margin | 402 |
| Net margin | 485 |
| ROIC | 347 |
| ROE | 492 |
| FCF margin | 440 |
| Debt / equity | 413 |
| Net debt | 350 |
| P/E | 470 |
| EV / EBITDA | 196 |
| Price / sales | 480 |
| Price / FCF | 389 |
| Price change 1Y / 3Y / 5Y | 514 / 506 / 502 |

EV/EBITDA is the thinnest because the stored financials carry it only
where the enrichment pass computed it; it fills in with the first full
rebuild. Counts will change after the 5,530-ticker build.

## Files

- `peer-compare.js` (new) — pure metric catalogue, extraction, EPS
  growth, performance/rebasing, best/worst, peer list logic, saved
  group validation, CSV/export-row builders.
- `profile.js`, `index.html`, `profile.css` — panel markup, wiring,
  styles; cache busts `profile.js?v=30`, `profile.css?v=13`,
  `peer-compare.js?v=1`.
- `tests/test_peer_compare.js` (new, 212 checks); version pins updated
  in six existing suites.
- `docs/metric-formulas.md` — peer-comparison definitions section.

## Verification

- Python and Node suites pass (counts in the Dec 13 report).
- Local check via `server.py` + DOM stub: NVDA panel init from
  closest peers, add/remove peer, column toggle, chart with labels,
  CSV/Excel export, saved-group save/load/delete, navigation clearing,
  DCF/ownership/chart sections still render.
- No real-browser check possible locally (headless Chrome blocked);
  live preview check owed after push — the preview sits behind Vercel
  deployment protection.

## Deferred

- Forward P/E, analyst estimates, earnings surprise/calendar and news
  stay absent (no approved free source).
- Total-return performance (with dividends) is not shown; price
  change is labelled price-only.
