# Phase 10 — UI/UX consistency pass

Consistency pass, not a rebrand. The Figma look was already applied;
this pass only removes drift between the screener, profile,
watchlist/portfolio, and the newer panels (DCF calculator, ownership,
peer compare, research answers) that were built at different times.
No data, computation, or feature behaviour changed. No wording
changed, so every honesty label (assumptions not reported data,
delayed not real-time, price-only, in-app alerts, dash = not
reported) keeps its exact meaning.

## Inconsistencies found and fixed

### Design tokens
- Only 9 custom properties existed; the same colours were hard-coded
  across all four stylesheets (e.g. `#fff` 45 times, `#536059` and
  `#647069` 6 times each in profile.css alone). Added tokens in
  `styles.css` `:root`: `--muted-2`, `--body-2`, `--surface`,
  `--th-bg`, `--row-line`, `--hover`, `--good-bg`, `--bad-bg`,
  `--warn-bg/line/ink/accent`, `--amber`, `--placeholder`,
  `--radius-sm/--radius/--radius-lg/--radius-pill`, `--font`, `--mono`,
  and pointed the repeated literals at them (exact same values).
- Near-duplicate greys for the same role were unified:
  `#64716a` (search/fixes) vs `#647069` (profile) → `--muted-2`;
  chart gridline `#edf1ee` vs row line `#edf0ed` → `--row-line`.

### Contrast (muted text below 4.5:1 on white)
- Table headers / company ticker `#7b8780` (3.7:1), eyebrows
  `#718078` (4.2:1), table footer and data-state `#78837d` (3.9:1),
  DCF source labels `#8a958e` (3.1:1), peer-compare small text
  `#98a39c` (2.6:1), chart axis/legend `#6e7b74` (4.4:1), key-metric
  labels `#738078`, insight text `#65716a`, placeholders
  `#94a39a`/`#91a09a` (2.6–2.7:1). All now use `--muted` (5.5:1),
  `--muted-2` (5.2:1), or `--placeholder` `#7d8a81`.

### Tables
- No `font-variant-numeric` anywhere: numeric columns could jitter
  as values updated. Added `tabular-nums` for table cells, market
  strip, profile quote, key metrics, holder percentages, chart axis.
- Header row now sticks within its scroll wrap
  (`.data-table-wrap`/`.table-wrap thead th`, corner cell above both
  sticky axes). Numeric right alignment and the sticky first column
  were already consistent and are pinned by test.
- Missing values already used one presentation (em dash, 183 uses)
  with the meaning stated in copy; left as is.

### Controls and focus
- Focus colour drifted three ways: lime in filters/popovers, green
  in watchlist/portfolio, browser default elsewhere, and search
  inputs removed the outline with no replacement. One
  `:focus-visible` accent ring everywhere, plus `:focus-within`
  borders on the three search boxes. Search popover/company search
  also gained the radius the rest of the UI uses (they were square).
- Delete actions ("Delete active list", "Delete all holdings") were
  styled as quiet buttons. Added `.button-danger` and applied it.
- Mobile touch targets: icon buttons 32px, chips/tabs/range buttons
  27–29px, pager 26px. At ≤800px they are now 36–40px; desktop
  density unchanged. Mobile inputs go to 16px so iOS Safari does
  not auto-zoom on focus.

### Section headers and navigation
- Watchlist/portfolio panel titles were 15px against 18px profile
  section headings and 19px screener results heading; panel titles
  now match the 18px section-heading style.
- Profile anchor jumps had no scroll offset; added
  `scroll-margin-top: 16px` on `.profile-section`.
- Verified in code: `showView` hides all six views
  (home/screener/watchlists/portfolio/discover/profile), updates
  top and mobile nav highlighting, and scrolls to top;
  `openProfile` goes through `showView('profile')`. Pinned by test.

### Empty / loading / error states
- Each panel styled its own empty state. They now share one muted
  12px/1.6 style (`.view-empty`, `.research-empty`, `.peer-cmp-empty`,
  `.peer-cmp-saved-empty`, `.peer-cmp-no-peers`, `.dcf-sens-empty`,
  `.chart-loading`). Wording untouched.

### Responsive
- One breakpoint (800px) was already used everywhere; pinned by
  test so a second one cannot drift in unnoticed.
- Market strip clipped its last items on mobile (`overflow:hidden`)
  → now scrolls horizontally.
- Profile head squeezed identity and quote into two columns on
  mobile → stacks, quote left-aligned.
- Chart axis labels shrink to 9px on mobile instead of colliding;
  date stays below and price stays right at all widths.
- Results tools and workspace heading wrap instead of overflowing.

### Accessibility basics
- Unlabelled inputs got `aria-label`s: stock search, filter search,
  portfolio ticker/shares/cost. Icon-only configure-columns and
  account buttons got `aria-label`s (title alone is not a name).
  Inputs already wrapped in `<label>` (DCF, valuation, formula)
  were left alone.

## Deliberately left alone
- Sticky table headers only engage inside a height-constrained
  scroll wrap; the wraps have no max-height, so adding one would
  trap page scroll on mobile. The sticky rules are in place and
  harmless; a max-height decision is a UX call for Kishore.
- Input/button heights still vary by context (28px statement/DCF
  inputs, 30px filter inputs, 32px peer search, 35px primary
  buttons/forms). They form a density hierarchy per panel;
  flattening them would change layout everywhere for no defect.
- Radii 3/5/8px remain a three-step scale (inputs/buttons/cards);
  now tokenised rather than flattened.
- `#a5aea8` star outline and other decorative icon colours: not
  text, no contrast requirement.
- JS-rendered empty/error wording: already follows one pattern
  ("No X reported for this company…", "X unavailable right now")
  and carries honesty labels; no change.
- No JS changed at all in this pass, so no JS cache-bust bumps.

## Cache busts
styles.css v10→v11, search.css v2→v3, profile.css v14→v15,
fixes.css v3→v4. Version-pin tests updated; new
`tests/test_phase10_ui.js` (81 checks) pins tokens, contrast
removals, focus, tabular numbers, sticky header, anchor offset,
danger buttons, touch targets, single breakpoint, labels, honesty
wording, and cache busts.

## Visual live-check checklist owed
No real-browser check was possible locally and the Vercel preview
is behind deployment protection. On the preview (desktop + a
narrow/mobile width), check:
1. Home, screener, watchlists, portfolio, discover, profile each
   open with only that view visible, scrolled to top, nav highlighted.
2. Keyboard-tab through screener filters, search, watchlist and
   profile: one accent focus ring, never invisible.
3. Screener and profile tables: numbers right-aligned and stable,
   header/first column behaviour while scrolling sideways.
4. Profile company-nav anchor jumps land with the section title
   visible, not tucked under the top.
5. Mobile: market strip scrolls; profile head stacks; chart date
   below + price right with no label collisions; chips, tabs,
   range switch and pager are comfortably tappable; tapping an
   input does not zoom the page.
6. Watchlist "Delete active list" and portfolio "Delete all
   holdings" read as danger (red outline), hover fills pale red.
7. Empty states (empty watchlist, no peer chart, research empty)
   look like one family; DCF badge still reads "Assumptions, not
   reported data".
8. Muted text (table headers, eyebrows, DCF source labels, chart
   axis) is readable at arm's length on mobile.
