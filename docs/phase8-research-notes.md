# Phase 8 — research answers (Dec 13, 2026)

Builds the master plan's Phase 8 questions as a deterministic,
data-grounded panel. There is no approved AI/LLM API for Northstar
(no paid APIs without Kishore's approval, no hardcoded secrets), so
this is deliberately not a chatbot: `research.js` computes each
answer from the stored reported financials, cites figures, periods
and source, states the rule behind any judgement word, and says
plainly when stored data cannot answer. A true LLM chat remains
deferred until Kishore approves an API and its cost.

## What was built

- New profile section "Research answers, computed from reported
  data" (nav: Research answers), eight expandable questions:
  revenue-growth slowdown, real cash, SBC, dilution, debt, peer
  comparison, valuation vs own history, biggest financial risks.
- Pure module `research.js`; rendering in `profile.js`
  (`renderResearch`), state cleared on ticker navigation. The
  valuation answer loads the 10-year chart history async with the
  navigation-token guard, like the Phase 5 percentile table.
- Honesty rules: segment causes are not stored and are never named;
  buyback spending is not a stored field (net share-count change is
  shown instead); risks are computed flags only, non-financial risks
  pointed to the 10-K; missing data is stated, never zero-filled;
  no buy/sell/recommendation language (pinned by test).

## Coverage on the stored 517 (measured Dec 13, 2026)

Answerable from stored data: growth 495, cash 507, SBC 496,
dilution 470, debt 466, peers 507, risks 507. Valuation also needs
the 10-year price history at view time; 494 tickers have at least
one current multiple to rank. The rest get the plain
cannot-answer statement (mostly foreign filers with no stored
annual series).

## Verification

- `tests/test_research.js`: 194 checks (fixtures per question,
  missing-data honesty, thresholds, percentile wording, banned
  recommendation language, wiring/cache-bust pins).
- Full Python and Node suites pass; local server + DOM-stub check
  on NVDA and a thin-data ticker. No real-browser check is possible
  locally (headless Chrome blocked); a live preview check is owed
  after push.
