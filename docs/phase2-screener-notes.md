# Phase 2 screener notes — batch 2b (Dec 5, 2026)

Frontend for the batch-2a metrics (17 new ratios plus FCF TTM and net debt).
All 19 summary fields are now filterable, sortable, shown as opt-in
columns, and included in CSV export.

## What was built

- **15 new filter dropdowns** (app.js `passesFilters`, index.html):
  Valuation: PEG (< 1, < 2; < 5, < 10, < 20 added in batch 2l), P/S (< 2, < 5), P/FCF (< 15, < 25),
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
  sort dropdown (35 sort keys total after Phase 4 batch 4a). Missing values still sort last.
- **19 new result columns** (EV, P/S, P/FCF, FCF yield, PEG, ROA, gross,
  operating and net margin, quick and current ratio, interest coverage,
  revenue CAGR 3Y/5Y, EPS CAGR 3Y/5Y, FCF growth, FCF TTM, net debt).
  They are **opt-in**: hidden by default in Configure columns, so the
  table does not widen for everyone the day the metrics land. The
  `COLS` / `data-col` / `data-sort` / sort-option sets are all 35 and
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
  of the 38 numeric fields (every CSV column except ticker/name/sector),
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
  the advanced field picker listing 38 real stock fields.
- Python suite: 160 tests OK. All 14 Node suites pass.

## Batch 2d — custom formulas and custom ratios (Dec 6, 2026)

- **Formula engine** (pure `parseFormula` / `evalFormulaAst` in app.js):
  tokenizer plus recursive-descent parser for `+ - * / ( )`, unary
  minus, decimal numbers and field references (any of the 38 numeric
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
  sheet "Screen". Same 41 columns and values as the CSV export; numbers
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
  vector, column letters (A/Z/AA/AZ/BA/ZZ/AAA, 41 columns end at AO),
  XML escaping, ZIP signature and all 7 parts present, sheet named
  Screen, bold header style, shared strings, number cells, missing
  values leave no cell, header-only dimension for an empty export.
- Python suite: 160 tests OK. All 14 Node suites pass.

## Batch 2g — formulas in the Advanced builder and in exports (Dec 6, 2026)

- **Formulas as filter fields**: the Advanced filter builder's field
  picker now lists every valid custom formula after the 38 summary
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

- `tests/test_screener_filters.js` now 642 checks: picker lists 38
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

## Batch 2j — live preview fixes (Dec 6, 2026)

Fixes the 12 defects found by the live check of the Vercel preview
for universe-expansion (Dec 6, 10:42-10:53 CST). All verified by the
new tests below unless marked "live check owed".

- **1. New metrics 0/517 coverage (headline)**: root cause was the
  stale static summary (built Nov 17, 6 keys per ticker), not missing
  source data — `data/financials/*.json` carry full annual (10 yrs) +
  quarterly (12 qtrs) statements. New script
  `scripts/regen_fundamentals.py` regenerates per-ticker
  fundamentals + the summary from the on-disk financials + fresh
  live Yahoo prices (no fresh 517-ticker EDGAR rebuild; the full
  build now covers 5,530 tickers and must never be hand-run). It
  mirrors `lib/edgar.metrics()` formulas exactly (strict 4-quarter
  TTM windows, same guards incl. the pe<0.1 share-class guard),
  recovers shares as old cap / old price, recomputes old fields with
  a >2% drift self-check, and live-refreshes the 35 tickers whose
  quarterly arrays are stale/empty (statements() anchors quarterly
  rows on the revenue series, so when a filer's revenue concept stops
  the whole array goes stale). Liquidity ratios use the latest
  quarterly balance sheet (annual rows never carry curr_assets /
  inventory / curr_liab; 424/517 have them at the latest quarter) —
  a documented divergence from metrics(), which uses the latest
  annual balance sheet. Quarterly capex is null for 153/517 (incl.
  NVDA), so P/FCF, FCF yield, FCF growth stay null for those — a
  statements() quarterly-parsing gap, not fixable from on-disk data;
  the workflow rebuild may do better. Third run (after the fix-7
  fields below): 517/517 live prices OK, 35 live-refreshed, drift
  warnings 42 (all corrections of run-1's wrong stale-window values,
  e.g. AKAM pe 77.7→40.46, HAL pe 267→13.09). Coverage now: ev 342,
  ps 471, pfcf 328, fcf_yield 364, peg 281, roa 417, gross_margin 277,
  op_margin 368, net_margin 416, quick_ratio 288, current_ratio 430,
  interest_coverage 280, rev_cagr_3y 492, rev_cagr_5y 467,
  eps_cagr_3y 388, eps_cagr_5y 334, fcf_growth 319, fcf_ttm 368,
  net_debt 344, revenueTtm 475, shares 511. NVDA in the new summary:
  cap $3.345T, pe 17.34, op margin 65.2%, net margin 63.7%, interest
  coverage 426.7x — the screener/profile market-cap and P/E
  disagreement is fixed by the same data. Data files changed:
  `data/fundamentals/*.json` (517), `data/quotes/*.json` (517),
  `data/fundamentals-summary.json` (1) = 1,035 files, ~2.5 MB.
  `scripts/regen_fundamentals.py` has `--limit`, `--tickers`,
  `--no-price-refresh`, `--dry-run`; a partial run never rebuilds
  the summary (it would shrink it).
- **2. Configure columns never opens**: the document-level click
  handler closed the popover when the click target was not inside it
  and had no `[data-popover-opener]` ancestor. The button handler
  sets that attribute on the button, but openPopover calls
  lucide.createIcons(), which replaces the icon-only button's `<i>`
  with an `<svg>`, detaching the click target before the bubble-phase
  document handler runs — closest() returns null, so the popover
  opened and instantly closed in the same click. Fix: a
  suppress-once flag set in openPopover, honored by the document
  handler for that one click, cleared on a 0 ms timer so a later
  click still closes. Verified by `tests/test_popover.js` (stub-DOM
  test of the open/close sequence).
- **3. Empty rule behaves as a "has a value" filter**: evalRule
  checked `v == null` (missing value → false) before
  `rule.value == null` (inert → true). Reordered so empty-value
  rules return true first, top-level, inside groups, and under OR
  (between with a null value2 too). missingAdvancedCounts already
  filters to rules with value != null, so it stays consistent.
- **4. Percentage rules are fractions with no label**: percent
  fields (ROE, ROA, ROCE, growth, FCF yield, dividend yield,
  margins, CAGRs, FCF growth, 1D change, ownership) store fractions
  but the input took the number as typed. New pure helpers
  `isPercentField`, `ruleValueForDisplay`, `ruleValueFromInput`,
  `convertRuleValueForField` (PERCENT_FIELD_KEYS): the input now
  takes percentages (50 means 50%), stores the fraction, displays
  the stored value × 100 with a "%" placeholder/label, and converts
  the stored value when the field changes so the displayed number
  stays stable. Saved screens store fractions, so old screens keep
  working.
- **5. Advanced pill clear is flaky**: renderRows() calls
  renderPills(), so every refilter replaces the pills' innerHTML.
  A pill click right after editing a rule value lost the race: the
  input's blur fires 'change' → immediate refilter → pills
  re-rendered between mousedown and click, so the click target
  became the container. Fix: the advanced value/value2 'change'
  handlers and the peMin/peMax 'change' handler now use the
  debounced 300 ms refilter instead of an immediate one, so the
  re-render lands after the click. (The peMin/peMax input debounce
  already scheduled the refilter; the change handler only resets the
  preset select now.)
- **6. Nested group box overflows the filter panel**: the panel is a
  grid, so every level needs min-width:0. Added to styles.css:
  `#advancedFilters{min-width:0}`, `.adv-group{min-width:0;
  max-width:100%}`, `.adv-group-head{flex-wrap:wrap}`, head and
  rule selects max-width:100%.
- **7. Formula field names are internal only**: parseFormula now
  runs the expression through `normalizeFormulaExpr`, which maps 41
  friendly aliases to internal keys (longest first, case-insensitive,
  word-boundary — "Revenue CAGR 3Y" beats "Revenue", "FCF yield"
  beats "FCF", and internal keys like pegNum are never rewritten
  because there is no word boundary inside them). New summary fields
  `revenueTtm` + `shares` (build_static_data
  .build_fundamentals_summary, regen compute_metrics, and
  lib/edgar.metrics() return — so the workflow rebuild stays
  canonical) feed loadSummary's `revenueTtmNum`/`sharesNum`;
  validFormulaFields() adds those two plus `epsNum`/`bvNum` (real
  stock fields, populated from the summary, used by the P/B
  predefined screen — but not columns). The formula-only fields stay
  out of CSV_COLUMNS on purpose: adding them would grow the sort
  menu and the column list past the 35-key contract. The formula UI
  has a field picker (every friendly name) + Insert button, and the
  note now says friendly names work. Live check owed: type
  "Revenue / Shares" in the preview.
- **8. Empty white box top-right on every page**: fixes.css
  `.popover{...display:grid...}` overrode the `hidden` attribute
  (author display beats UA display:none), so the emptied popover
  (closePopover sets innerHTML='' + hidden=true) rendered as a white
  box at top:72px right:20px — the exact observed box. Added
  `.popover[hidden]{display:none}` and `.toast[hidden]{display:none}`
  (same pattern as the existing `.chart-loading[hidden]` rule).
- **9. Reload always returns to Home**: showView now writes the view
  to the URL via history.replaceState ('' for home, '#screener' etc.
  for the 5 main views); openProfile sets '#profile-TICKER' after
  showView('profile'); the profile back button now calls
  showView('screener') instead of toggling hidden directly; a pure
  `viewFromHash` parser + `restoreViewFromHash()` (called at the end
  of profile.js, which loads after app.js) + a hashchange listener
  restore the view on load. Filter-state persistence is NOT done
  (bonus, not required). Live check owed: reload on #screener and on
  a #profile-TICKER URL.
- **10. Applying a predefined screen resets the sort**: applyPreset
  passed `sort: preset.sort` into applyScreenState. It now passes the
  current sort (`${sortKey}-${sortDir}`) and the sort field was
  removed from all 6 preset definitions. Presets change filters, not
  sort.
- **11. Ownership "Loading…" stuck**: loadOwnership only ran when an
  ownership filter changed or a saved screen applied one — on a plain
  profile visit it never started. It is now called eagerly once the
  summary loads, and its fetch has a 15 s AbortController timeout so
  a hung fetch reaches the existing catch (error text) instead of
  sitting on "Loading…". profile.js loadShareholding's two fetches
  (shareholding.json, top-holders.json) got the same 15 s timeout.
- **12. "Loading price history…" lingers on the chart**: loadChart
  showed the loader at the start of every call including the 60 s
  interval refresh (live mode only), so a background refetch
  overlaid the loader on the already-rendered chart. loadChart now
  takes `{ silent }`: the interval calls it silent (no loader, errors
  swallowed, old chart kept); the initial load and range-switch
  clicks keep the loader. The chart fetch also races a 20 s timeout
  so a hung initial fetch shows the error text instead of "Loading…"
  forever.
- **Mobile (code-verify only)**: #mobileFiltersBtn (index.html:191,
  aria-controls="filtersPanel") toggles .open on #filtersPanel +
  #scrim with aria-expanded (app.js:1327-1344); scrim click, Escape,
  resize > 800px, filter apply (scrolls to results), and every
  showView call all close the drawer; .mobile-nav buttons carry
  data-view home/screener/watchlists/portfolio/discover and call
  showView (app.js:2345), which toggles .active and hides ALL other
  views. The button has text ("Filters") as well as an icon, so the
  fix-2 detachment issue does not apply to it. Live phone check
  still owed (cloud browser cannot narrow to ~390px).
- **Cache busts**: app.js v=15, profile.js v=17, styles.css v=8,
  fixes.css v=3. test_profile_topholders.js pinned version updated
  to v=17 (it was the only suite failing after the bump; the failure
  was the stale pin, not a regression).

## Tests

- `tests/test_screener_filters.js` now **557 checks** (was 468):
  fix 3 (empty rule inert top-level / in AND group / in OR group /
  between with null value2; valued rule still excludes), fix 4
  (percent field detection, input→fraction, display→percent,
  field-switch conversion, ROE > 50 end to end), fix 7 (alias
  mapping incl. longest-first, case-insensitivity, internal keys
  untouched, "Revenue / Shares" evaluates, 41 aliases each mapping
  to a real field), fix 8 (fixes.css hides hidden popover/toast),
  fix 9 (viewFromHash for all views + profile tickers + empty/
  unknown hashes), fix 10 (no preset carries a sort key). The old
  preset-sort check was removed (presets no longer carry sort).
- New `tests/test_popover.js` — **14 checks**: stub-DOM test of the
  fix-2 open/close sequence (opening click does not close, later
  outside click closes, inside/opener clicks do not close) and the
  fix-5 debounce (debounced set does not refilter synchronously,
  immediate set does, plus the change-handler wiring pins).
- New `tests/test_regen_fundamentals.py` — **8 tests**: NVDA fixture
  margins (~0.652 / ~0.637 / ~0.747), CAGRs (~1.0005 / ~0.4123),
  interest coverage (~426.7), revenue_ttm > $100B and shares > 10B,
  old fields recomputed within 5% of the pre-regen values, shares
  recovered as old cap / old price, quarter sort + dedupe, BF_B/BRK_B
  ticker mapping.
- Python suite: **185 tests OK** (was 177). All 15 Node suites pass
  (the 14 from batch 2i plus test_popover.js); test_screener_filters
  557, test_profile_topholders 4679 (after the v=17 pin fix).

### Refresh-restore follow-up (Dec 7, 2026)

User report (Dec 7, 09:16): refreshing while viewing the NVDA profile
went to Home instead of staying on NVDA. Investigation found the
branch mechanism (fix 9 above) is present and working, and the report
is explained by the deployment the user was on, not by the branch code.

- **Branch verified working.** A jsdom reproduction loading the real
  index.html + scripts with `#profile-NVDA` in the URL (working fetch,
  so loadUniverse / loadSummary / refreshQuotes all run): the profile
  view is visible at load and still visible after 5.5 s of async data
  loads, the hash stays `#profile-NVDA`, no errors; an open-then-reload
  round trip keeps the profile too. (One jsdom run mid-investigation
  threw `clearChartAxes is not defined` — an artifact of the file being
  rewritten by a concurrent edit while the page fetched it, not a real
  defect: clearChartAxes is a hoisted top-level declaration in
  profile.js.)
- **Root cause of the report: production has no restore code at all.**
  Main-branch app.js / profile.js contain no `viewFromHash`,
  `restoreViewFromHash` or `hashchange` listener (verified via the
  GitHub API and by fetching the live production profile.js, which is
  the old 8-company version). Fix 9 lives only on universe-expansion;
  the merge to main is the user's call, so until it happens a refresh
  on any profile (or #screener etc., same mechanism) on production or
  GitHub Pages always lands on Home. A secondary suspect on the
  preview is a stale phone cache: vercel.json sets no Cache-Control,
  so a browser that cached a pre-2j index.html + versioned JS keeps
  serving the old files. Recommendation (not done here): add
  `Cache-Control: no-cache` for index.html, and confirm which
  deployment URL he was on.
- **Tests.** New `tests/test_profile_refresh_restore.js` — **34
  checks**: viewFromHash cases (profile tickers incl. lowercase and
  dotted, all four main views, empty / `#home` / unknown / malformed
  hashes), a stub-DOM restoreViewFromHash dispatch test (profile hash
  re-opens the ticker, view hash shows the view, no/unknown hash opens
  nothing so Home stays), and wiring pins (restore call sits after the
  openProfile definition in profile.js, openProfile writes
  `#profile-TICKER`, app.js loads before profile.js, profile view
  hidden by default). The parser cases overlap
  test_screener_filters.js:606-614; the new value is the dispatch and
  wiring coverage. Python suite **241 OK**; all **19 Node suites**
  pass (18 existing + this one).
- **No frontend files changed by this work**, so no cache-bust bump
  (app.js v=17, profile.js v=25, profile.css v=8, styles.css v=9).
- **Live check still owed:** reload on `#profile-NVDA` on the Vercel
  preview in a real browser — jsdom cannot replace it, and the 2j
  "live check owed" line above is closed only by that check.

## Batch 2k — chart price history (Dec 6, 2026)

Kishore asked for ticker prices for 1 day and 1 week, the dates the
stock traded at that price, below the chart — then added that moving
along the chart should show the date at that particular price too.

- **(a) Price-history section below the chart** (profile.js
  `renderPriceHistory`, markup in index.html `#priceHistory`): from
  the series the chart just drew (no extra fetch). Two rows — "1
  trading day ago" and "1 week ago" (last close on or before 7
  calendar days before the latest close), each with the date, the
  close and the move vs the latest close — then a table of the past
  closes within 0.5% of the latest close, most recent first (10
  shown, total stated). The band is labelled in the note ("Within
  0.5% means a past close within 0.5% of the latest close ($X)"),
  and zero matches say so honestly instead of an empty table.
  Weekly ranges (5y/10y) have no daily close, so the 1-day row
  says so instead of showing the previous weekly point as a day.
  Pure helper `priceHistorySummary` (normalizes `[ts, close]` or
  `{timestamp, close}` shapes, drops null closes, sorts ascending);
  `fmtChartDate` formats in America/New_York, since Yahoo daily
  stamps sit at 09:30 ET and formatting in the viewer's timezone
  could land on the wrong day.
- **(b) Chart hover/scrub**: no hover interaction existed. A
  crosshair line + dot on the price line and a dark tooltip with the
  trading date and the close, following the pointer
  (`pointermove`/`pointerdown` on `.price-chart`, `pointerleave` /
  `pointercancel` hide, `pointerup` hides only for touch). The
  overlays are HTML siblings of the SVG, positioned by percentage,
  so `preserveAspectRatio="none"` scaling cannot skew them; the
  tooltip centre is clamped to 10–90% so it stays inside the chart.
  `touch-action: pan-y` on `.price-chart` lets horizontal drags
  reach the handlers while vertical scrolling still works.
  `loadChart` hides the hover on redraw and stores the drawn series
  (`chartHoverPoints`/`chartHoverMin`/`chartHoverSpan`) so a stale
  tooltip never sits on a new chart. `nearestChartIndex` inverts
  the chart's x mapping (point i at x = i / (n - 1) * 1000).
- Real-data spot check (no browser here): NVDA 1y — latest Nov 13,
  2026 $162.85, 1 day ago Nov 12 $166.19, 1 week ago Nov 6 $186.64,
  0 near matches (the sharp drop left no close within 0.5%); AAPL
  1y — latest Nov 13 $356.27, 1 day ago Nov 12 $354.88, 1 week ago
  Nov 6 $342.37, 2 near matches. NVDA 5y (weekly) — 1-day row
  null, 1-week row Nov 6, as designed.
- **Cache busts**: profile.js v=18, profile.css v=4 (index.html
  updated); test_profile_topholders.js pinned version updated to
  v=18.
- **Direction note (Dec 6, from Kishore)**: focus on the Vercel
  version; GitHub Pages is PAUSED until he says otherwise. This
  batch changes only shared frontend files, so it works on both,
  but live checks target the Vercel preview.

## Tests

- New `tests/test_price_history.js` — **74 checks**: fmtChartDate
  (market-timezone dates), normalizeChartPoints (both shapes, nulls
  dropped, sorted), priceHistorySummary on a 12-day fixture (1-day
  and 1-week lookups, 5 in-band matches most-recent-first, the
  0.49%-in / 0.51%-out boundary, the 10-match cap with total 14,
  zero matches, weekly series with no 1-day row, <2 points, custom
  1% band), nearestChartIndex (ends, middle, clamping, empty),
  chartHoverLabel (date + price), chartRangeLabel, and wiring pins
  (markup, CSS, loadChart hookup, pointer handlers, the 0.5% band
  label, the honest empty-matches message).
- Python suite: **185 tests OK**. All 16 Node suites pass (the 15
  from batch 2j plus test_price_history.js); test_screener_filters
  557, test_profile_topholders 4679 (after the v=18 pin fix).

## Batch 2l — two small gaps from the live check (Dec 6, 2026)

Fixes the two remaining gaps from the live Vercel preview check of
batches 2j + 2k (Dec 6, 12:26-12:29 CST). Live re-verification owed
after the push.

- **Gap 1 — PEG dropdown had no "Under 20"**: the Valuation group
  offered only Under 1 / Under 2, both strict deep-value cutoffs.
  The dropdown now offers Under 1, 2, 5, 10 and 20. The filter logic
  is hardcoded per value (batch 2b pattern), so the change touches
  three places: the options in index.html, the `passesFilters`
  branches in app.js, and the pill labels. Real-data check on the
  regenerated summary (281 tickers carry PEG): Under 2 returns 204,
  Under 5 returns 253, Under 10 returns 266, Under 20 returns 274 —
  Under 20 returns substantially more than Under 2, as asked. Audit
  of the other new-metric bands: every other dropdown already offers
  two sensible cutoffs (P/S 2/5, P/FCF 15/25, FCF yield 3/5%,
  ROA 10/15%, margins, ratios, CAGRs); PEG was the only plainly
  too-narrow one, so no other band changed.
- **Gap 2 — percentage rule input showed no % label**: batch 2j made
  the input take percentages (50 means 50%) and set a "Value %"
  placeholder at render time, but a rule starts on P/E (not a
  percent field), and the field-change handler only patched the
  input values — so switching the field to ROE left the placeholder
  as "Value" and no % anywhere, which is exactly what the live
  check saw. Fix: a persistent `<span class="adv-pct-suffix">%</span>`
  after each value input (value and value2), shown for percent
  fields and hidden otherwise, plus the placeholder "e.g. 50%" for
  percent fields. New pure helper `syncAdvancedRulePctUI(row, rule)`
  updates the placeholder, aria-label and suffix visibility, and the
  field-change handler calls it after converting the stored values.
  A placeholder alone is not enough — it disappears once the user
  types — so the suffix stays visible. The stored value is still a
  fraction (50 in, 0.5 stored), as 2j established. CSS:
  `.adv-pct-suffix{flex:0 0 auto}` in styles.css.
- **Within-0.5% list verified on real data**: the live check only
  saw NVDA, whose sharp drop left zero matches, so the dated
  entries were never verified on any ticker. The AAPL 1y history
  has two: Nov 11 $355.63 and Nov 12 $354.88 against a Nov 13
  close of $356.27. A new test reads the on-disk
  `data/chart/AAPL-1y.json` and asserts both dated entries (most
  recent first) plus the 1-day-ago (Nov 12) and 1-week-ago (Nov 6,
  $342.37) rows, so the feature is proven to render matches when
  they exist.
- **Cache busts**: app.js v=16, styles.css v=9 (index.html updated);
  profile.js v=18 unchanged.

## Tests

- `tests/test_screener_filters.js` now **593 checks** (was 557):
  PEG bands (pass/fail per band, strict boundary at 20, missing
  excluded), pill labels and dropdown options as wiring pins,
  real-data counts from the regenerated summary (PEG 281, Under 2
  = 204, Under 20 = 274), rendered rule HTML (percent field shows
  the e.g. 50% placeholder and a visible % suffix; plain field
  keeps the Value placeholder and a hidden suffix; between shows
  both suffixes), and `syncAdvancedRulePctUI` on a stub row
  (field switch to a percent field sets placeholder, aria-label
  and unhides both suffixes; switching back reverses it). One
  test failure during the batch caught a real markup bug: the
  conditional `hidden` left a stray space before `>`, so the
  suffix markup did not match — fixed by putting the space inside
  the conditional (`${pct ? '' : ' hidden'}`).
- `tests/test_price_history.js` now **83 checks** (was 74): the
  AAPL real-data section above.
- Python suite: **185 tests OK**. All 16 Node suites pass.

## Chart summary line above the chart (Dec 6, 2026)

Kishore asked for the price and dates of every stock to come first
in Price Performance, and picked the "latest price and date line
above the chart" option (not a price-history list above the chart).

- A `<p class="chart-summary" id="chartSummary">` line now sits
  inside the chart panel, between the section header (title +
  range switch) and the chart. It reads, for example:
  "Latest close: **$356.27 on Nov 13, 2026** · 1 year:
  Nov 17, 2025 – Nov 13, 2026". The latest close is bold; the
  range part uses the same label as the price-history note
  ("1 year", "1 month", "full history").
- It uses the series the chart just drew — pure helper
  `chartSummaryLine(points, range)` in profile.js (first and last
  points of the normalized series, formatted with the existing
  `fmtDollars` / `fmtChartDate`), rendered by
  `renderChartSummary(points, range)` from `loadChart` right after
  `renderPriceHistory`. No new fetch, no new endpoint, no invented
  dates: a series under two points shows the honest "Price history
  unavailable right now." line.
- It updates on every range-switch click (the handler calls
  `loadChart`, which re-renders it) and on the silent 60 s refetch
  (same ticker, so the update is safe). A failed non-silent load
  sets the same honest error line; a failed silent refetch leaves
  the good line alone.
- Navigation (batch 3c rules): `setChartSummaryMessage('Loading…')`
  is called from `clearProfileForNavigation`, and the error state
  in `renderFinancialsUnavailable` writes its message into the
  line too. The render itself sits behind loadChart's navigation
  token check, so a late load cannot show the previous ticker's
  price and dates.
- Mobile: the line is two flex spans with `flex-wrap:wrap`, so on
  a ~390px phone it stacks into two short lines instead of
  overflowing.
- **Cache busts**: profile.js v=22, profile.css v=7 (index.html
  updated).

## Tests

- `tests/test_price_history.js` now **110 checks** (was 83):
  `chartSummaryLine` on the fixture (latest $100.00 on Dec 4,
  2026; 1 year: Nov 19 – Dec 4, 2026; relabelling on 1M/MAX;
  weekly series start/end; single point and null give no line),
  real AAPL 1y data (latest $356.27 on Nov 13, 2026; range
  Nov 17, 2025 – Nov 13, 2026), and wiring pins (element order:
  below the range switch, above the chart; v=22/v=7 pins;
  `.chart-summary` with `flex-wrap:wrap`; loadChart hookup;
  navigation-clear and error-path pins).
- `tests/test_phase3_company.js` 3c section now **105 checks**
  (was 103): the stale-seed now includes the summary line, and
  the navigation clear and the error path are both asserted to
  write into it. This caught a real bug during the build: the
  extracted `clearProfileForNavigation` called
  `setChartSummaryMessage`, which was not in the test's extracted
  function list — fixed by adding it to `fns3c`. The version pins
  in `test_phase3_company.js` and
  `tests/test_profile_topholders.js` were also bumped to v=22/v=7.
- Python suite: **220 tests OK** (unchanged — no Python touched).
  All 17 Node suites pass.

## Chart axis labels — Y price ticks and X date ticks (Dec 7, 2026)

- The user reported the profile chart showed a price line with no
  scale at all: no price ticks on the Y axis, no date ticks on the
  X axis. Root cause: the hand-drawn SVG never drew any axis
  labels (a grep for yAxis/xAxis/axis across profile.js, app.js and
  index.html found nothing).
- Y axis: 3–5 "nice" round price ticks covering the visible range
  (1 / 2 / 2.5 / 5 / 10 times a power of ten), formatted like
  prices elsewhere ($300, $325 — whole dollars when the step is
  coarse, one decimal under $10, two under $1). Each tick doubles
  as a light horizontal gridline in the SVG. AAPL 1y reads
  $250 / $300 / $350.
- X axis: five evenly spaced date ticks across the loaded series.
  Short ranges (1M/6M/1Y) label month + day ("Nov 17"); long
  ranges (3Y/5Y/10Y/MAX) label month + year ("Dec 2026") so five
  ticks fit a ~390px phone without overlapping. The first label
  starts at the plot's left edge and the last ends at its right
  edge instead of overflowing.
- Implementation: the plot now starts at `CHART_PLOT_LEFT = 120`
  viewBox units, leaving a gutter for the Y labels. Y labels are
  HTML overlays inside `.price-chart` (SVG text would be skewed by
  `preserveAspectRatio="none"`, the same reason the hover tooltip
  is HTML); X labels live in a new `#chartAxisDates` strip below
  the chart, positioned by the same plot fraction. Pure helpers
  `chartAxisTicks(points, min, max, range)`, `fmtAxisPrice`,
  `fmtAxisDate` and `niceAxisStep` compute the ticks, so the Node
  suites test them directly; `renderChartAxes` writes them into
  the DOM from `loadChart` after every draw, and `clearChartAxes`
  removes them when a fresh load clears the chart — so labels
  update on range switches and ticker changes and never show a
  stale ticker's scale. The old repeating-gradient background
  lines on `.price-chart` were removed (they would have doubled
  with the tick gridlines).
- Hover/scrub (batch 2k) is unchanged in behaviour but its math
  moved into plot coordinates: the pointer x is mapped past the
  120-unit gutter before finding the nearest point, and the
  crosshair/dot left position comes from `chartPlotX`, so the
  tooltip still lands on the price line.
- **Cache busts**: profile.js v=25, profile.css v=8 (index.html
  updated). The version pins in `tests/test_price_history.js`,
  `tests/test_phase3_company.js` and
  `tests/test_profile_topholders.js` were bumped to v=25/v=8 —
  they were already stale at v=23 from the batch 4a push.
- Live verification (browser): still owed — see the parent task.
  Check on the preview: open AAPL, confirm $250/$300/$350 on the
  left and Nov 17 … Nov 13 along the bottom; switch 1Y → 5Y and
  confirm the X labels switch to month + year; open NVDA/GE and
  confirm their labels match their own price ranges.

## Tests

- New `tests/test_chart_axes.js`, **57 checks**: `fmtAxisPrice`
  and `niceAxisStep` units; `chartPlotX` gutter geometry; tick
  counts, labels and positions on a rising 250-point fixture;
  no-overlap spacing at phone width; range relabelling (1Y vs
  5Y); short, flat and single-point series; real AAPL 1y data
  (Y ticks $250/$300/$350, X ticks Nov 17 … Nov 13); wiring pins
  (date strip order, v=25/v=8 pins, `.chart-axis-label` /
  `.chart-axis-dates` / `line.grid` styles, loadChart and hover
  hookup).
- Full suites: Python **241 tests OK**; all **19 Node suites**
  pass (18 previous + test_chart_axes.js).
