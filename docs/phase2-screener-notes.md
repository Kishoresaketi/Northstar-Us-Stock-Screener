# Phase 2 screener notes — batch 2b (Dec 5, 2026)

Frontend for the batch-2a metrics (17 new ratios plus FCF TTM and net debt).
All 19 summary fields are now filterable, sortable, shown as opt-in
columns, and included in CSV export.

## What was built

- **15 new filter dropdowns** (app.js `passesFilters`, index.html):
  Valuation: PEG (< 1, < 2), P/S (< 2, < 5), P/FCF (< 15, < 25),
  FCF yield (> 3%, > 5%). Profitability: ROA (> 10%, > 15%),
  gross margin (> 40%, > 60%), operating margin (> 15%, > 25%),
  net margin (> 10%, > 20%). Financial health: quick ratio (> 1, > 1.5),
  current ratio (> 1.5, > 2), interest coverage (> 3x, > 5x).
  Growth: revenue CAGR 3Y/5Y, EPS CAGR 3Y/5Y, FCF growth
  (> 10%, > 20% each; 5Y CAGRs also offer > 15%).
  Every filter follows the standing rule: a missing value excludes the
  company, never guesses. Each new select starts disabled and turns on
  only once the summary carries coverage for its field (same pattern as
  ROCE / debt). Missing-data counts, active-filter pills and the coverage
  notes cover the new fields too.
- **Small cap** added to the market-cap filter (under $2B), needed by the
  profitable-small-caps preset.
- **Sort by any metric**: all 19 new fields added to `SORT_NUM` and to the
  sort dropdown (28 sort keys total). Missing values still sort last.
- **19 new result columns** (EV, P/S, P/FCF, FCF yield, PEG, ROA, gross,
  operating and net margin, quick and current ratio, interest coverage,
  revenue CAGR 3Y/5Y, EPS CAGR 3Y/5Y, FCF growth, FCF TTM, net debt).
  They are **opt-in**: hidden by default in Configure columns, so the
  table does not widen for everyone the day the metrics land. The
  `COLS` / `data-col` / `data-sort` / sort-option sets are all 28 and
  equal; the Node test guards this indirectly via `SORT_NUM`.
- **CSV export**: an Export CSV button downloads the full filtered result
  set (not just the visible page) as raw numbers, empty where a value is
  missing, filename `northstar-screen-YYYY-MM-DD.csv`. Pure `rowsToCsv`
  is covered by the Node tests (header, comma/quoting, empty for missing).
- **6 predefined screens** (a select at the top of the filters panel;
  applying one resets every other filter to neutral, so it means exactly
  what its description says): High growth, Undervalued growth,
  High-quality compounders, Profitable small caps, High free cash flow,
  Low debt. Changing any filter by hand returns the select to Custom.
- **Saved screens**: `currentScreenState` / `applyScreenState` now round-trip
  all new filters (previously they would have silently dropped them), and
  each saved screen has a Duplicate button (copies as "<name> copy").
  Applying a saved screen and saving under a new name remains the edit path.

## Left out, and why

- **EV filter**: enterprise value is a sortable, exportable column, but
  there is no EV filter control; the market-cap filter already covers
  size selection. A min/max EV input can be added later if wanted.
- **Improving margins preset**: needs prior-period margins, which are not
  in the summary. Either add prior-TTM margins to `metrics()` or leave
  the preset out. Left out, with the reason shown in the UI note.
- **Insider buying preset**: blocked, no transaction feed (holdings only).
  Needs `build_insiders.py` wired into a pipeline first (audit M8).
- **Institutional accumulation preset**: needs position changes, i.e. a
  second 13F quarter. Blocked until the Q3 2026 13F refresh lands (M1).
- **Forward P/E, EV/EBITDA, short interest, SBC / dilution, dividend
  growth**: no source in the free pipeline (forward P/E and EV/EBITDA
  need analyst estimates / EBITDA; short interest needs a FINRA feed;
  SBC and dilution have no parsed source; dividend growth needs
  multi-year payout history). Recorded in the coverage note on the page;
  they need a licensed/paid provider or a new pipeline, never fabrication.
- **Excel export**: CSV only in this batch; .xlsx (SheetJS or a
  server-side writer) is a later batch.
- **AND/OR nested-group query builder, custom formulas / custom ratios,
  drag-and-drop column ordering**: still to build (the query builder is
  the biggest remaining Phase 2 item).

## Tests

- `tests/test_screener_filters.js` now 190 checks (was ~120): new
  thresholds, missing-value exclusion, small cap, sorting by PEG and
  revenue CAGR 3Y, `SORT_NUM` read from app.js instead of copied (drift
  guard), coverage and missing counts for the new fields, CSV header /
  quoting / empty-for-missing, and preset well-formedness plus a
  pass/fail fixture per preset.
- Python suite: 160 tests OK. All 14 Node suites pass.

## Batch 2c — advanced AND/OR filters with nested groups (Dec 6, 2026)

- **Query builder** ("Advanced filters" group in the panel): rules over any
  of the 31 numeric fields (every CSV column except ticker/name/sector),
  operators `>`, `>=`, `<`, `<=`, `=`, `between` (inclusive, reversed
  bounds accepted). Rules nest in AND/OR groups up to two levels below
  the root; each group has its own ALL/ANY switch. The tree is plain
  JSON (`{ type: 'rule'|'group', ... }`), evaluated by pure
  `evalRule` / `evalFilterGroup` in app.js, and it ANDs with the
  dropdown filters. A rule with no value entered is inert until a value
  is typed; a company missing the value a rule needs is excluded by
  that rule. Unknown operators and malformed groups fail closed.
- **Saved screens and presets round-trip the tree**: `currentScreenState`
  deep-copies it, `applyScreenState` restores and re-renders it, and
  applying a preset clears it. Changing any advanced rule returns the
  preset select to Custom. An "Advanced: N rules" pill clears the tree.
- **Bug fixed from batch 2b**: the pill-clear handler and Reset all only
  knew the pre-2b filter keys, so clicking a pill for PEG, P/S, margins
  or any other new filter did nothing and Reset all left the new selects
  set. Both now go through one `FILTER_RESETS` table covering all 28
  dropdown filters, so they cannot drift out of sync again. The Node
  test asserts every key is covered.
- **Styles**: `.adv-group` / `.adv-rule` / `.adv-actions` rules appended
  to styles.css (bumped to v=4); app.js bumped to v=8.
- **Not built**: missing-data counts do not break out advanced-rule
  exclusions (the note counts only dropdown filters); the builder has no
  drag-and-drop reordering of rules (add/remove only).

## Tests

- `tests/test_screener_filters.js` now 372 checks: rule operators and
  boundaries, between (inclusive, reversed, one-ended inert), inert
  empty rules, missing-value exclusion, unknown operator/field failing
  closed, AND/OR/nested evaluation, rule counting, advanced rules ANDing
  with dropdown filters in `passesFilters`, `FILTER_RESETS` coverage for
  all 28 dropdown filters, preset defaults clearing advanced rules, and
  the advanced field picker listing 31 real stock fields.
- Python suite: 160 tests OK. All 14 Node suites pass.

## Batch 2d — custom formulas and custom ratios (Dec 6, 2026)

- **Formula engine** (pure `parseFormula` / `evalFormulaAst` in app.js):
  tokenizer plus recursive-descent parser for `+ - * / ( )`, unary
  minus, decimal numbers and field references (any of the 31 numeric
  summary fields). Precedence and parentheses behave as expected.
  Unknown fields are rejected at parse time; a missing value or a
  division by zero evaluates to no value, never a guess and never
  Infinity; null propagates through arithmetic.
- **Management UI** ("Custom formulas" group in the panel): name plus
  expression, inline parse errors, one list row per formula with a live
  "N of 5,530 have a value" count and a delete button. Names must be
  unique. Stored on this device only (`northstar.v1.formulas`). A
  formula whose expression no longer parses is kept with its error but
  gets no column, so bad data never breaks the table.
- **Columns and sorting**: each valid formula becomes an opt-in result
  column (Configure columns) and a pair of Sort menu entries, both
  rebuilt whenever formulas change. Values recompute after the summary
  loads and after live quote refreshes (price/change feed formula
  inputs). A custom ratio is just a formula that divides two fields.
- **Note**: during this batch the formula block was first inserted in
  the wrong place (inside the pill-clear handler) by an ambiguous edit;
  it was moved with a script to after the advanced-builder startup call
  and the handler verified restored. Lesson: when an edit target is not
  unique, anchor on a longer unique context instead of a one-liner.
- **Not built**: formulas are not yet fields in the Advanced filter
  builder, and not yet included in CSV export; both are follow-ups.

## Tests

- `tests/test_screener_filters.js` now 395 checks: parser precedence,
  parentheses, unary minus, decimals, division by zero, null
  propagation, unknown field / empty / unbalanced / bad-character /
  trailing-operator errors, case-sensitive field names.
- Python suite: 160 tests OK. All 14 Node suites pass.

## Batch 2e — custom result columns with drag-and-drop ordering (Dec 6, 2026)

- **Ordered rendering**: result rows are now built by iterating an
  ordered column list instead of a fixed template chain, and the table
  header follows the same order (guarded so a no-change render does not
  reshuffle the DOM). Column order is stored on this device only
  (`northstar.v1.columnOrder`); a new column (a batch-2b opt-in or a new
  formula) lands at the end until the user moves it, and a stored order
  that names a removed column ignores the stale entry.
- **Drag-and-drop**: rows in Configure columns are draggable; dropping
  one on another moves it before that row, and the table re-renders in
  the new order immediately. Pure helpers `applyColumnOrder` and
  `moveColumn` carry the logic (dropping a column on itself is a no-op,
  fixed after the first test run caught it).
- **Styles**: grab cursor on draggable rows, dashed accent outline on
  the drop target; styles.css v=6, app.js v=10.
- **Not built**: Excel export — built in batch 2f (below); formulas are not yet
  fields in the Advanced filter builder, and not yet included in CSV
  export.

## Tests

- `tests/test_screener_filters.js` now 405 checks: order application
  (stored order, unknown keys last, stale keys dropped, empty order),
  moves (before target, first-to-last, unknown target to end, self-drop
  no-op, unknown dragged key).
- Python suite: 160 tests OK. All 14 Node suites pass.

## Batch 2f — Excel export (Dec 6, 2026)

- **Real .xlsx**: an "Export Excel" button next to Export CSV downloads
  the full filtered result set as `northstar-screen-YYYY-MM-DD.xlsx`,
  sheet "Screen". Same 34 columns and values as the CSV export; numbers
  are real Excel numbers, a missing value is a blank cell, the header
  row is bold.
- **Dependency-free writer** (pure `xlsxCrc32` / `xlsxZip` /
  `rowsToXlsx` in app.js): a ZIP with stored (uncompressed) entries
  plus the minimal SpreadsheetML parts — content types, rels, workbook,
  one worksheet, shared strings, styles. No SheetJS, no CDN, no build
  step, so the export works offline on both Pages and Vercel. The
  writer was cross-checked with Python's zipfile (all CRCs valid) and
  the sheet XML parsed back: numbers land as numbers, the all-missing
  row keeps only ticker/name/sector cells, special characters survive
  XML escaping.
- **Styles**: app.js v=11 (index.html bumped); no styles.css change.
- **Not built**: formulas are not yet fields in the Advanced filter
  builder, and not yet included in CSV/Excel export; both are the next
  follow-up (batch 2g).

## Tests

- `tests/test_screener_filters.js` now 437 checks: CRC-32 standard
  vector, column letters (A/Z/AA/AZ/BA/ZZ/AAA, 34 columns end at AH),
  XML escaping, ZIP signature and all 7 parts present, sheet named
  Screen, bold header style, shared strings, number cells, missing
  values leave no cell, header-only dimension for an empty export.
- Python suite: 160 tests OK. All 14 Node suites pass.

## Batch 2g — formulas in the Advanced builder and in exports (Dec 6, 2026)

- **Formulas as filter fields**: the Advanced filter builder's field
  picker now lists every valid custom formula after the 31 summary
  fields, so a formula can be filtered on with any operator, including
  between. `evalRule` needed no change: formula values already live on
  the row as `formula:<id>`, so a missing formula value excludes the
  company, same as every other field. The picker re-renders whenever
  formulas change (add/delete), via a `renderAdvancedFilters()` call
  in `refreshFormulas()`. A rule whose formula was deleted shows a
  disabled "Deleted formula" option and fails closed; switching the
  field to a live one restores it. Saved screens round-trip formula
  rules unchanged (plain JSON).
- **Formulas in exports**: `exportColumns(formulaCols)` appends one
  column per valid formula to the CSV set, and both exporters use it,
  so CSV and Excel now carry formula values (empty where missing).
  `rowsToCsv` takes an optional columns argument, defaulting to the
  CSV set, so existing exports are unchanged when no formulas exist.
- **Styles**: app.js v=12 (index.html bumped); no styles.css change.
- **Not built**: missing-data counts still do not break out
  advanced-rule exclusions, and the builder still has no drag-and-drop
  rule reordering (both are batch 2h).

## Tests

- `tests/test_screener_filters.js` now 451 checks: picker lists 31
  fields with no formulas and appends formula fields, formula rules
  pass/fail/missing/between, export column composition, formula values
  in CSV (header, value, missing empty) and in Excel (shared string,
  number cell).
- Python suite: 160 tests OK. All 14 Node suites pass.

## Batch 2h — advanced missing counts + drag-and-drop rule reordering (Dec 6, 2026)

- **Missing-data counts break out advanced rules**: the "Hidden because
  a needed value is missing" note now appends per-field advanced counts,
  e.g. "2 lack P/E (advanced filter)". Pure `missingAdvancedCounts`
  replaces every rule on a field with an always-true group and counts
  stocks that pass with the replacement but fail the full filter set,
  so OR branches stay honest (a stock passing via another branch is
  never blamed on the missing value) and two rules on one field count
  each company once. A dropdown filter on the same field is reset in
  the comparison, so a stock lacking a value needed by both is
  attributed to the advanced bucket, not hidden from both counts.
- **Drag-and-drop rule reordering**: each rule row has a grip handle;
  dragging it onto another rule in the same group moves it before that
  row, and the tree, preset select and results refresh. Drops across
  groups are ignored (paths only make sense within a group). Pure
  `moveChildInGroup` carries the logic (self-drop no-op, unknown target
  to the end).
- **Styles**: grip handle + drop-target outline; styles.css v=7,
  app.js v=13 (index.html bumped).
## Batch 2i — audit small items (Dec 6, 2026)

- **L5 scripts now read the full universe**: `scripts/build_cik_map.py`
  main() and `scripts/rebuild_financials.py:245` both use
  `lib.edgar.universe()` (all_listed.json, 5,530 tickers) instead of the
  old `scripts/universe/universe.json` 517 snapshot. The dead
  `UNIVERSE_PATH` constant is gone from build_cik_map.py.
- **L2 local server hardened**: server.py reuses lib/validate.py on every
  endpoint — /api/search takes the 50-char query check, /api/financials
  and /api/chart take is_valid_symbol (BRK.B now works locally, where
  isalnum() rejected it), /api/fundamentals and /api/quotes take
  parse_symbols with the 25-symbol cap and 400s, mirroring the Vercel
  handlers. The local quotes response now reports `failed`/`partial`
  like api/quotes.py. Security headers (the exact set from vercel.json:
  CSP, nosniff, X-Frame-Options DENY, Referrer-Policy) are added in an
  end_headers override, so they land on API and static responses alike;
  index.html carries no inline scripts, styles, or event handlers, so
  the CSP does not break it.
- **L3 quotes report failures**: api/quotes.py get_quotes now returns
  (quotes, failed, updated_at, cached) and the response carries
  `failed` and `partial`, mirroring api/fundamentals.py. A symbol whose
  quote cannot be read shows as unknown instead of silently dropping.
  The failed list is cached with the quotes, so a cache hit reports it
  too.
- **L4 EDGAR retries**: lib/edgar.py _get_json retries 3 times with
  2**attempt backoff on 429/5xx and transport failures, mirroring
  lib/thirteenf._get; non-retryable errors still raise immediately.
- **L6 docs**: new SECURITY.md (private reporting via GitHub Security
  Advisories; what the app does/does not do; rate limits; headers) and
  a Tests section in README.md (unittest discover + the node loop).
- **L7 neutral placeholders**: index.html no longer ships hardcoded
  Vistra values — resultCount "—", resultRange "Loading…", profile
  name/ticker/price/change "—", "Last updated just now" → "Loading…".
  The live values are set by JS on load.
- **L9 home card 03 fixed**: "Valuation & risk" now opens the NVDA
  profile scrolled to its Valuation section (openProfile takes an
  optional section id and scrolls after the financials render, so the
  position is final) instead of the screener, which never delivered
  what the card promises.
- **L10 short cache**: the four `cache: 'no-store'` fetches
  (api-client.js getJSON, app.js fundamentals-summary, search-index,
  top-holders) now use `cache: 'default'`, so the browser reuses the
  file until the server says it changed (Last-Modified). The static
  data is rebuilt hourly and a few minutes of staleness is fine.
- **L1 already fixed** (verified, no change): test_profile_topholders.js
  expects profile.js?v=15, index.html loads v=15, suite passes.
- **L8 left as-is** (audit: harmless): profile.js companyProfiles map
  (VST/AAPL/MSFT/NVDA/GOOGL/LLY/JPM/XOM) is a pre-load placeholder only;
  real values come from the API.
- **M1 Q3 13F (read-only check)**: the gate says Q3 2026 is due —
  `scripts/refresh_shareholding_if_due.py --dry-run` prints "on disk
  2026-06-30, latest complete 2026-09-30 (Q3 2026)". The local
  data/shareholding.json is still Q2 because the local data/ snapshot
  is stale. Main's head is still 497bd47d (Dec 6, 01:39 UTC) — no commit
  from the 02:07 UTC full run yet, so whether the Q3 refresh landed is
  unknown from here; check the Actions tab. Nothing forced.
- **Cache busts**: app.js v=14, profile.js v=16 (test expectation
  updated), api-client.js v=1 (first versioning; it changed).

## Tests

- `tests/test_screener_filters.js` now 468 checks: rule paths,
  field replacement without mutating the tree, advanced counts
  (basic, OR honesty, dropdown overlap attribution, inert rules,
  two rules on one field), rule moves (before target, last to front,
  self-drop, unknown target, unknown index).
- Python suite: 177 tests OK. All 14 Node suites pass.
