# V2 audit C — profile navigation + DCF audit

Local only, in `v2-audit-c`. Not pushed.

## Profile navigation: five groups over the existing subsections

Tabs (in order): Overview, Financials, Valuation, Ownership,
Performance. No subsection, id, period switch, chart range, holder
group or other control was moved or removed; a tab only shows/hides
whole sections and their sub-nav links (`PROFILE_GROUPS` in
`profile.js`, `data-profile-group` in `index.html`, pinned equal by
`tests/test_profile_groups_dcf_audit.js`).

| Group | Subsections |
|---|---|
| Overview | overview, insights, research, documents |
| Financials | quarterly, earnings, profit, segments, balance, cashflow, earnings-quality, dividends, ratios, working-capital, risks |
| Valuation | comparison, valuation (DCF), histval, valmultiples |
| Ownership | shareholding, insiders |
| Performance | growth, technicals |

All 23 subsections are now in the sub-nav; valuation,
earnings-quality, dividends, working-capital, risks and technicals
previously had no nav link. `openProfile(symbol, section)` activates
the containing group before scrolling; a plain open resets to
Overview. Sub-nav clicks are handled in JS so the URL stays
`#profile-TICKER` (a bare `#profit` hash loses the ticker on reload).
Tabs use `role=tab`, `aria-selected`, roving tabindex and
ArrowLeft/Right/Home/End.

## DCF audit findings and fixes

Formulas (verified against closed forms in `tests/test_dcf.js`):

- FCF DCF: `EV = Σ_{t=1..5} FCF(1+g)^t/(1+r)^t + [FCF(1+g)^5(1+tg)/(r−tg)]/(1+r)^5`;
  per share `= (EV − netDebt)/shares`. No mid-year discounting.
- Calculator: `FCF_t = Rev_t·margin·(1−tax) + Rev_t·dep% − Rev_t·capex% − WC%·(Rev_t−Rev_{t−1})`,
  discounted at WACC, terminal year built the same way at terminal
  growth, `TV = FCF_6/(WACC−tg)`.
- Terminal share `= PV(TV)/EV`, from the same breakdown that sums to
  the headline EV (`explicitPv + terminalPv = EV`); null when EV ≤ 0.
  Warning bands: ≥50% watch, ≥75% high, ≥90% or >100% dominant,
  negative terminal value flagged. Shown for FCF bear/base/bull and
  for the calculator base case.

Fixes: (1) editing the FCF base discount to/below terminal growth
previously produced a null base that `renderValuation` dereferenced
(crash); it now renders undefined with the reason named, bear/bull
still compute. (2) "(value−price)/price" was labelled margin of
safety; it is upside vs price and now labelled "Vs current price"
(`upsideVsPrice`; `marginOfSafety` kept as a deprecated alias).
(3) FCF DCF had no sensitivity grid and no terminal share; both
added (discount × terminal growth, centre = base, undefined pairs
blank). (4) Calculator note always claimed the result "leans
heavily" on terminal assumptions; wording now follows the actual
share. (5) FCF inputs had no source labels; base growth now states
the reported revenue growth and any 0–15% cap, discount/terminal are
labelled pure assumptions, and the fixed bear/bull assumption sets
plus the edited-base ordering caveat are stated. (6) Negative
terminal growth (>−100%) is accepted in the FCF model, matching the
calculator; growth ≤−100% and discount ≤0 are undefined.

## Limitations

- Bear/bull (FCF) and the calculator shifts are fixed assumption
  sets, not forecasts or confidence intervals; editing the base can
  break bear < base < bull ordering (stated in the UI).
- Single constant growth/margin/tax/capex/depreciation/WC rates for
  five years; no fade, no mid-year discounting, no scenario
  probabilities, no cost-of-capital derivation (WACC/discount is a
  pure assumption), shares/net debt are point-in-time reported
  figures applied to a TTM base.
- Terminal share is a sensitivity diagnostic, not a quality score:
  a high share is normal for long-duration cash flows.
- Not live-browser verified (subagent has no live browser); needs a
  click-through of the five tabs, a deep section open, and DCF edits
  at desktop and mobile widths before merge.
