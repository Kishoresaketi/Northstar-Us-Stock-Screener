#!/usr/bin/env python3
"""Regression tests for the quarterly pipeline in lib/edgar.py:
quarterly balance sheet (point-in-time), quarterly cash flow derived
by differencing year-to-date 10-Q figures, quarterly debt (concept
or component sum), and TTM windows with gaps.

Run:  python3 tests/test_edgar_quarterly.py
  or: python3 -m unittest discover -s tests -v

No network access: every test uses synthetic companyfacts fixtures.
Real company data is used by the rebuild validation script, which
checks the same properties against AAPL / MSFT / DOW filings.
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.edgar as edgar


def facts_for(points_by_concept):
    """Minimal companyfacts dict: {concept: [points]}. Each point needs
    end/form/fp/val; frame/filed/accn default sensibly."""
    facts = {"facts": {"us-gaap": {}}}
    for concept, points in points_by_concept.items():
        units = []
        for p in points:
            q = {"end": p["end"], "form": p["form"], "fp": p["fp"],
                 "val": p["val"], "frame": p.get("frame", ""),
                 "filed": p.get("filed", "2025-01-01"), "accn": p.get("accn", "x")}
            units.append(q)
        unit = "shares" if "Shares" in concept else "USD"
        facts["facts"]["us-gaap"][concept] = {"units": {unit: units}}
    return facts


def q10(end, fp, val, **kw):
    d = {"end": end, "form": "10-Q", "fp": fp, "val": val}
    d.update(kw)
    return d


def k10(end, val, **kw):
    d = {"end": end, "form": "10-K", "fp": "FY", "val": val}
    d.update(kw)
    return d


# A fiscal year ending 2025-09-27, quarters ending Dec / Mar / Jun.
CFO = "NetCashProvidedByOperatingActivities"
CAPEX = "PaymentsToAcquirePropertyPlantAndEquipment"


class TestYtdDifferencing(unittest.TestCase):
    def test_quarters_from_ytd(self):
        # YTD: Q1 100, Q2 250, Q3 400, FY 500 -> quarters 100/150/150/100.
        f = facts_for({CFO: [
            q10("2024-12-28", "Q1", 100),
            q10("2025-03-29", "Q2", 250),
            q10("2025-06-28", "Q3", 400),
            k10("2025-09-27", 500),
        ]})
        out = edgar._quarterly_flow_ytd_series(f, [CFO], {2025: 500})
        self.assertEqual(out, {(2025, "Q1"): 100, (2025, "Q2"): 150,
                               (2025, "Q3"): 150, (2025, "Q4"): 100})

    def test_missing_q2_ytd(self):
        # YTD(Q2) missing: Q2 and Q3 cannot be derived, but Q4 still
        # can (FY - YTD(Q3) needs only the 9-month figure).
        f = facts_for({CFO: [
            q10("2024-12-28", "Q1", 100),
            q10("2025-06-28", "Q3", 400),
            k10("2025-09-27", 500),
        ]})
        out = edgar._quarterly_flow_ytd_series(f, [CFO], {2025: 500})
        self.assertEqual(out.get((2025, "Q1")), 100)
        self.assertIsNone(out.get((2025, "Q2")))
        self.assertIsNone(out.get((2025, "Q3")))
        self.assertEqual(out.get((2025, "Q4")), 100)

    def test_missing_q3_ytd_blocks_q4(self):
        # No YTD(Q3): Q4 cannot be derived even though FY is known.
        f = facts_for({CFO: [
            q10("2024-12-28", "Q1", 100),
            q10("2025-03-29", "Q2", 250),
            k10("2025-09-27", 500),
        ]})
        out = edgar._quarterly_flow_ytd_series(f, [CFO], {2025: 500})
        self.assertEqual(out.get((2025, "Q2")), 150)
        self.assertIsNone(out.get((2025, "Q3")))
        self.assertIsNone(out.get((2025, "Q4")))

    def test_negative_capex_from_restatement_is_null(self):
        # A restated YTD that falls below the prior YTD would derive a
        # negative quarter. Payments cannot be negative: null, not a
        # made-up value.
        f = facts_for({CAPEX: [
            q10("2024-12-28", "Q1", 100),
            q10("2025-03-29", "Q2", 90),
            k10("2025-09-27", 300),
        ]})
        out = edgar._quarterly_flow_ytd_series(f, [CAPEX], {2025: 300},
                                               non_negative=True)
        self.assertEqual(out.get((2025, "Q1")), 100)
        self.assertIsNone(out.get((2025, "Q2")))

    def test_negative_operating_cash_flow_is_kept(self):
        # A company can genuinely burn cash in a quarter: a negative
        # derived CFO is real data, not an artefact.
        f = facts_for({CFO: [
            q10("2024-12-28", "Q1", 100),
            q10("2025-03-29", "Q2", 80),
            k10("2025-09-27", 300),
        ]})
        out = edgar._quarterly_flow_ytd_series(f, [CFO], {2025: 300})
        self.assertEqual(out.get((2025, "Q2")), -20)

    def test_quarterly_machinery_would_return_ytd(self):
        # Documents WHY cash flow needs its own builder: the generic
        # _quarterly picker returns the YTD figure as the "quarter"
        # (Q2 reads 250, the 6-month total, not the 150 quarter).
        f = facts_for({CFO: [
            q10("2024-12-28", "Q1", 100),
            q10("2025-03-29", "Q2", 250),
            q10("2025-06-28", "Q3", 400),
        ]})
        pts = {p["fp"]: p["val"] for p in edgar._quarterly(f, CFO)}
        self.assertEqual(pts.get("Q2"), 250)


class TestStockSeries(unittest.TestCase):
    def test_quarter_end_balances_not_summed(self):
        f = facts_for({"Assets": [
            q10("2024-12-28", "Q1", 1000),
            q10("2025-03-29", "Q2", 1100),
            q10("2025-06-28", "Q3", 1200),
            k10("2025-09-27", 1300),
        ]})
        out = edgar._quarterly_stock_series(f, ["Assets"], {2025: 1300})
        self.assertEqual(out, {(2025, "Q1"): 1000, (2025, "Q2"): 1100,
                               (2025, "Q3"): 1200, (2025, "Q4"): 1300})

    def test_comparative_column_lands_as_q4(self):
        # A later 10-Q's comparative column carries the prior year-end
        # balance (end 2025-09-27) under the filing's own fp Q1. Its
        # end is a year-end, so it is Q4 — never Q1 of the next year.
        f = facts_for({"Assets": [
            q10("2024-12-28", "Q1", 1000),
            q10("2025-03-29", "Q2", 1100),
            q10("2025-06-28", "Q3", 1200),
            k10("2025-09-27", 1300),
            q10("2025-09-27", "Q1", 1300, filed="2026-01-30"),
        ]})
        out = edgar._quarterly_stock_series(f, ["Assets"], {2025: 1300})
        self.assertEqual(out.get((2025, "Q4")), 1300)
        self.assertIsNone(out.get((2026, "Q1")))

    def test_later_filing_fp_does_not_rename_the_quarter(self):
        # Real Apple case: the Dec 2024 equity balance is reported by
        # the Q2 FY2026 10-Q (filed 2026-05-01) as fp Q2, although it
        # is the Q1 FY2025 balance. The label comes from the earliest
        # filing (the quarter's own 10-Q, fp Q1); the value comes from
        # the latest filing (a restatement to 67000 wins over 66500).
        f = facts_for({"StockholdersEquity": [
            q10("2024-12-28", "Q1", 66500, filed="2025-01-31"),
            q10("2024-12-28", "Q2", 67000, filed="2026-05-01"),
            q10("2025-03-29", "Q2", 66758, filed="2025-05-02"),
            q10("2025-06-28", "Q3", 65830, filed="2025-08-01"),
            k10("2025-09-27", 73733),
        ]})
        out = edgar._quarterly_stock_series(f, ["StockholdersEquity"], {2025: 73733})
        self.assertEqual(out.get((2025, "Q1")), 67000)
        self.assertEqual(out.get((2025, "Q2")), 66758)
        self.assertEqual(out.get((2025, "Q3")), 65830)
        self.assertEqual(out.get((2025, "Q4")), 73733)

    def test_q4_comes_from_annual_table(self):
        # The annual table's value wins for Q4, so the quarterly Q4
        # always matches the annual figure shown for that year.
        f = facts_for({"Assets": [
            q10("2024-12-28", "Q1", 1000),
            k10("2025-09-27", 1300),
        ]})
        out = edgar._quarterly_stock_series(f, ["Assets"], {2025: 1350})
        self.assertEqual(out.get((2025, "Q4")), 1350)

    def test_trailing_quarters_after_last_annual(self):
        f = facts_for({"Assets": [
            q10("2024-12-28", "Q1", 1000),
            k10("2025-09-27", 1300),
            q10("2025-12-27", "Q1", 1400),
            q10("2026-03-28", "Q2", 1500),
        ]})
        out = edgar._quarterly_stock_series(f, ["Assets"], {2025: 1300})
        self.assertEqual(out.get((2026, "Q1")), 1400)
        self.assertEqual(out.get((2026, "Q2")), 1500)


class TestDebtSeries(unittest.TestCase):
    def test_debt_concept_wins(self):
        f = facts_for({"Debt": [q10("2024-12-28", "Q1", 500),
                                k10("2025-09-27", 600)],
                       "LongTermDebt": [q10("2024-12-28", "Q1", 999)]})
        out = edgar._quarterly_debt_series(f, {2025: 600})
        self.assertEqual(out.get((2025, "Q1")), 500)

    def test_components_summed_when_no_debt_concept(self):
        f = facts_for({"LongTermDebt": [q10("2024-12-28", "Q1", 300),
                                        k10("2025-09-27", 350)],
                       "LongTermDebtCurrent": [q10("2024-12-28", "Q1", 100),
                                               k10("2025-09-27", 100)],
                       "ShortTermBorrowings": [q10("2024-12-28", "Q1", 100),
                                               k10("2025-09-27", 150)]})
        out = edgar._quarterly_debt_series(f, {2025: 600})
        self.assertEqual(out.get((2025, "Q1")), 500)
        self.assertEqual(out.get((2025, "Q4")), 600)


class TestTtm(unittest.TestCase):
    def test_four_consecutive_quarters_sum(self):
        qmap = {(2025, "Q1"): 10, (2025, "Q2"): 20, (2025, "Q3"): 30,
                (2025, "Q4"): 40, (2026, "Q1"): 50}
        self.assertEqual(edgar._ttm_at(qmap, 2026, "Q1"), 140)
        self.assertEqual(edgar._ttm_at(qmap, 2025, "Q4"), 100)

    def test_gap_makes_ttm_unknown(self):
        qmap = {(2025, "Q1"): 10, (2025, "Q3"): 30, (2025, "Q4"): 40,
                (2026, "Q1"): 50}
        self.assertIsNone(edgar._ttm_at(qmap, 2026, "Q1"))

    def test_prev_quarter_wraps_year(self):
        self.assertEqual(edgar._prev_q(2026, "Q1"), (2025, "Q4"))
        self.assertEqual(edgar._prev_q(2026, "Q3"), (2026, "Q2"))


def k10q(end, val, frame, **kw):
    """A 10-K restatement of one quarter: form 10-K, fp FY, and the
    calendar-quarter frame of the quarter's end date."""
    d = {"end": end, "form": "10-K", "fp": "FY", "val": val, "frame": frame}
    d.update(kw)
    return d


NI = "NetIncomeLoss"
NI_PREF = "NetIncomeLossAvailableToCommonStockholdersBasic"
PL = "ProfitLoss"


class TestFiscalQuarterLabels(unittest.TestCase):
    """Batch 3d: a 10-K restatement carries the CALENDAR quarter in its
    frame, which is the fiscal quarter only for December year-ends.
    The fiscal quarter comes from the 10-Q for the same end, else from
    the end's position inside its fiscal year."""

    def test_10k_frame_relabelled_to_fiscal_quarter(self):
        # Accenture-style fiscal year ending Aug 31: the 10-K restates
        # fiscal Q1 (ends Nov 30) with a CY2025Q4 frame, fiscal Q2
        # (ends Feb 28) with CY2026Q1, fiscal Q3 (ends May 31) with
        # CY2026Q2. The restated values win, but the labels stay Q1/Q2/Q3.
        f = facts_for({NI: [
            k10("2025-08-31", 7000, filed="2025-10-15"),
            k10("2026-08-31", 8000, filed="2026-10-16"),
            q10("2025-11-30", "Q1", 2000, filed="2025-12-15"),
            k10q("2025-11-30", 2100, "CY2025Q4", filed="2026-10-16"),
            q10("2026-02-28", "Q2", 1800, filed="2026-03-15"),
            k10q("2026-02-28", 1850, "CY2026Q1", filed="2026-10-16"),
            q10("2026-05-31", "Q3", 2300, filed="2026-06-15"),
            k10q("2026-05-31", 2350, "CY2026Q2", filed="2026-10-16"),
        ]})
        pts = {(p["end"], p["fp"]): p["val"] for p in edgar._quarterly(f, NI)}
        self.assertEqual(pts.get(("2025-11-30", "Q1")), 2100)
        self.assertEqual(pts.get(("2026-02-28", "Q2")), 1850)
        self.assertEqual(pts.get(("2026-05-31", "Q3")), 2350)
        self.assertNotIn(("2025-11-30", "Q4"), pts)
        series = edgar._quarterly_series(f, NI)
        fy26 = [(p["fp"], p["val"], p["derived"]) for p in series if p["fy"] == 2026]
        self.assertEqual(fy26, [("Q1", 2100, False), ("Q2", 1850, False),
                                ("Q3", 2350, False), ("Q4", 1700, True)])
        self.assertEqual(edgar._ttm_strict(series), 8000)

    def test_comparative_column_does_not_rename_quarter(self):
        # Autodesk-style: the Q3 10-Q's comparative column reports the
        # fiscal Q1 figure (ends Apr 30) as fp Q3 with a CY2026Q1 frame.
        # The framed comparative wins on value, but the label comes from
        # the quarter's own 10-Q (earliest filing, fp Q1).
        f = facts_for({NI: [
            k10("2026-01-31", 5000, filed="2026-03-15"),
            k10("2027-01-31", 6000, filed="2027-03-15"),
            q10("2026-04-30", "Q1", 1000, filed="2026-05-29"),
            q10("2026-04-30", "Q2", 1000, filed="2026-08-28"),
            q10("2026-04-30", "Q3", 1000, frame="CY2026Q1", filed="2026-11-25"),
            q10("2026-07-31", "Q2", 1100, filed="2026-08-28"),
            q10("2026-07-31", "Q3", 1100, frame="CY2026Q2", filed="2026-11-25"),
            q10("2026-10-31", "Q3", 1200, filed="2026-11-25"),
            q10("2026-10-31", "Q3", 1200, frame="CY2026Q3", filed="2026-11-25"),
        ]})
        pts = {(p["end"], p["fp"]): p["val"] for p in edgar._quarterly(f, NI)}
        self.assertEqual(pts.get(("2026-04-30", "Q1")), 1000)
        self.assertEqual(pts.get(("2026-07-31", "Q2")), 1100)
        self.assertEqual(pts.get(("2026-10-31", "Q3")), 1200)
        series = edgar._quarterly_series(f, NI)
        self.assertEqual(edgar._ttm_strict(series), 6000)

    def test_annual_figure_restated_as_quarter_is_skipped(self):
        # Oracle-style: a 10-K restates the FY2018 annual revenue
        # ($39.4B full-year) with a CY2018Q2 frame. Its value equals the
        # annual figure for that year-end, so it is the annual figure,
        # not a quarter, and must not displace the real Q4.
        f = facts_for({NI: [
            k10("2025-05-31", 9000, filed="2025-06-20"),
            k10("2026-05-31", 10000, filed="2026-06-20"),
            q10("2025-08-31", "Q1", 2000, filed="2025-09-15"),
            q10("2025-11-30", "Q2", 2500, filed="2025-12-15"),
            q10("2026-02-28", "Q3", 3000, filed="2026-03-15"),
            k10q("2026-05-31", 10000, "CY2026Q2", filed="2026-06-20"),
            k10q("2026-05-31", 2400, "CY2026Q2", filed="2026-06-20", accn="b"),
        ]})
        pts = {p["end"]: (p["fp"], p["val"]) for p in edgar._quarterly(f, NI)}
        # The reported Q4 (2400) survives; the annual figure (10000) does not.
        self.assertEqual(pts.get("2026-05-31"), ("Q4", 2400))
        series = edgar._quarterly_series(f, NI)
        fy26 = [(p["fp"], p["val"], p["derived"]) for p in series if p["fy"] == 2026]
        # Q1-Q3 complete: the derived Q4 wins over the reported one, so
        # the four quarters sum to the annual.
        self.assertEqual(fy26, [("Q1", 2000, False), ("Q2", 2500, False),
                                ("Q3", 3000, False), ("Q4", 2500, True)])

    def test_reported_q4_used_when_q1_q3_incomplete(self):
        # A reported Q4 is a real quarter: with Q3 missing there is no
        # derivation, so the reported Q4 stands (and the TTM stays
        # unknown — a missing quarter is never papered over).
        f = facts_for({NI: [
            k10("2025-12-31", 4000, filed="2026-01-20"),
            k10("2026-12-31", 5000, filed="2027-01-20"),
            q10("2026-03-31", "Q1", 1000, filed="2026-04-20"),
            q10("2026-06-30", "Q2", 1200, filed="2026-07-20"),
            k10q("2026-12-31", 1500, "CY2026Q4", filed="2027-01-20"),
        ]})
        series = edgar._quarterly_series(f, NI)
        fy26 = [(p["fp"], p["val"], p["derived"]) for p in series if p["fy"] == 2026]
        self.assertEqual(fy26, [("Q1", 1000, False), ("Q2", 1200, False),
                                ("Q4", 1500, False)])
        self.assertIsNone(edgar._ttm_strict(series))

    def test_ancient_quarters_not_labelled_as_current_year(self):
        # Oracle-style sparse preferred series: 2011 quarters must not
        # be labelled FY2026 (and must not feed a derived Q4) just
        # because the annual for the intervening years is missing.
        f = facts_for({NI: [
            k10("2024-05-31", 5000, filed="2024-06-20"),
            k10("2026-05-31", 6000, filed="2026-06-20"),
            q10("2011-08-31", "Q1", 100, filed="2011-09-15"),
            q10("2011-11-30", "Q2", 150, filed="2011-12-15"),
            q10("2012-02-29", "Q3", 200, filed="2012-03-15"),
            q10("2025-08-31", "Q1", 1000, filed="2025-09-15"),
            q10("2025-11-30", "Q2", 1100, filed="2025-12-15"),
            q10("2026-02-28", "Q3", 1200, filed="2026-03-15"),
        ]})
        series = edgar._quarterly_series(f, NI)
        self.assertNotIn("2011-08-31", [p["end"] for p in series])
        self.assertNotIn("2011-11-30", [p["end"] for p in series])
        self.assertNotIn("2012-02-29", [p["end"] for p in series])
        fy26 = [(p["fp"], p["val"], p["derived"]) for p in series if p["fy"] == 2026]
        self.assertEqual(fy26, [("Q1", 1000, False), ("Q2", 1100, False),
                                ("Q3", 1200, False), ("Q4", 2700, True)])

    def test_10q_with_wrong_fp_labelled_by_date(self):
        # Arch Capital / PPG pattern: a quarter's own 10-Q can carry the
        # previous quarter's fp (the Sep 2024 quarter tagged fp Q2, the
        # Jun 2023 quarter tagged fp Q1). The end date is the ground
        # truth — Sep 30 is Q3 and Jun 30 is Q2 for a December year-end
        # — so the series keeps all four quarters and the prior TTM.
        f = facts_for({NI: [
            k10("2023-12-31", 6000, filed="2024-02-15"),
            k10("2024-12-31", 7000, filed="2025-02-15"),
            q10("2024-03-31", "Q1", 1500, filed="2024-04-20"),
            q10("2024-06-30", "Q1", 1700, filed="2024-07-21"),
            q10("2024-06-30", "Q2", 1700, frame="CY2024Q2", filed="2025-07-19"),
            q10("2024-09-30", "Q2", 1900, filed="2024-11-07"),
            q10("2024-09-30", "Q3", 1900, frame="CY2024Q3", filed="2025-11-06"),
        ]})
        pts = {(p["end"], p["fp"]): p["val"] for p in edgar._quarterly(f, NI)}
        self.assertEqual(pts.get(("2024-06-30", "Q2")), 1700)
        self.assertEqual(pts.get(("2024-09-30", "Q3")), 1900)
        self.assertNotIn(("2024-09-30", "Q2"), pts)
        series = edgar._quarterly_series(f, NI)
        fy24 = [(p["fp"], p["val"], p["derived"]) for p in series if p["fy"] == 2024]
        self.assertEqual(fy24, [("Q1", 1500, False), ("Q2", 1700, False),
                                ("Q3", 1900, False), ("Q4", 1900, True)])
        self.assertEqual(edgar._ttm_strict(series), 7000)

    def test_fiscal_quarter_from_date(self):
        self.assertEqual(edgar._fiscal_quarter("2026-08-31", ["2026-08-31"]), "Q4")
        self.assertEqual(edgar._fiscal_quarter("2026-02-28", ["2026-08-31"]), "Q2")
        self.assertEqual(edgar._fiscal_quarter("2025-11-30", ["2026-08-31"]), "Q1")
        self.assertIsNone(edgar._fiscal_quarter("2026-02-28", ["2025-08-31"]))
        self.assertIsNone(edgar._fiscal_quarter("2020-01-31", ["2026-08-31"]))


class TestQuarterlyConceptMerge(unittest.TestCase):
    """Batch 3d: _quarterly_concept merges across synonym tags per
    quarter instead of picking one concept wholesale."""

    def test_preferred_concept_hole_filled_from_base(self):
        # Tesla-style: the preferred tag has no Q1 FY2026; the base tag
        # does. The preferred value wins where present; the base fills
        # the hole so the TTM comes back.
        f = facts_for({
            NI: [
                k10("2025-12-31", 2000, filed="2026-01-20"),
                k10("2026-12-31", 2400, filed="2027-01-20"),
                q10("2026-03-31", "Q1", 500, filed="2026-04-20"),
                q10("2026-06-30", "Q2", 600, filed="2026-07-20"),
                q10("2026-09-30", "Q3", 700, filed="2026-10-20"),
            ],
            NI_PREF: [
                k10("2025-12-31", 2000, filed="2026-01-20"),
                k10("2026-12-31", 2400, filed="2027-01-20"),
                q10("2026-06-30", "Q2", 610, filed="2026-07-20"),
                q10("2026-09-30", "Q3", 710, filed="2026-10-20"),
            ],
        })
        series = edgar._quarterly_series(f, NI, (PL, NI_PREF), prefer=NI_PREF)
        fy26 = [(p["fp"], p["val"]) for p in series if p["fy"] == 2026]
        self.assertEqual(fy26, [("Q1", 500), ("Q2", 610), ("Q3", 710),
                                ("Q4", 580)])
        self.assertEqual(edgar._ttm_strict(series), 2400)

    def test_stale_preferred_concept_does_not_win(self):
        # Freeport-style: the base tag is current (latest end Sep 2026)
        # but lacks the Q1s; the preferred tag is stale (latest end Jun
        # 2026) yet has them. The base wins each quarter it has; the
        # preferred fills the Q1 holes.
        f = facts_for({
            NI: [
                k10("2025-12-31", 1800, filed="2026-01-20"),
                k10("2026-12-31", 2400, filed="2027-01-20"),
                q10("2025-06-30", "Q2", 400, filed="2025-07-20"),
                q10("2025-09-30", "Q3", 450, filed="2025-10-20"),
                q10("2026-06-30", "Q2", 600, filed="2026-07-20"),
                q10("2026-09-30", "Q3", 700, filed="2026-10-20"),
            ],
            NI_PREF: [
                k10("2025-12-31", 1800, filed="2026-01-20"),
                k10("2026-12-31", 2400, filed="2027-01-20"),
                q10("2025-03-31", "Q1", 350, filed="2025-04-20"),
                q10("2026-03-31", "Q1", 500, filed="2026-04-20"),
                q10("2026-06-30", "Q2", 610, filed="2026-07-20"),
            ],
        })
        series = edgar._quarterly_series(f, NI, (PL, NI_PREF), prefer=NI_PREF)
        fy26 = [(p["fp"], p["val"]) for p in series if p["fy"] == 2026]
        self.assertEqual(fy26, [("Q1", 500), ("Q2", 600), ("Q3", 700),
                                ("Q4", 600)])
        self.assertEqual(edgar._ttm_strict(series), 2400)


class TestTrailingFiscalYear(unittest.TestCase):
    """Phase 4: quarters past the last 10-K get their fiscal year from
    the (projected) year-end enclosing each quarter end — not
    last_annual_year + 1 for all of them. With annuals stale by more
    than a year, the old labelling put a recent quarter and a much
    older Q4 in the same fiscal year, so a strict TTM window summed
    quarters spanning seven quarters (PPG operating income)."""

    def test_quarterly_series_labels_each_trailing_year(self):
        # Annuals end FY2023; 10-Qs run through Q3 FY2025.
        f = facts_for({"Revenues": [
            k10("2023-12-31", 900),
            q10("2023-03-31", "Q1", 190, frame="CY2023Q1"),
            q10("2023-06-30", "Q2", 200, frame="CY2023Q2"),
            q10("2023-09-30", "Q3", 210, frame="CY2023Q3"),
            q10("2024-03-31", "Q1", 210, frame="CY2024Q1"),
            q10("2024-06-30", "Q2", 220, frame="CY2024Q2"),
            q10("2024-09-30", "Q3", 230, frame="CY2024Q3"),
            q10("2025-03-31", "Q1", 240, frame="CY2025Q1"),
            q10("2025-06-30", "Q2", 250, frame="CY2025Q2"),
            q10("2025-09-30", "Q3", 260, frame="CY2025Q3"),
        ]})
        series = edgar._quarterly_series(f, "Revenues")
        labels = [(p["fy"], p["fp"]) for p in series]
        self.assertEqual(labels, [
            (2023, "Q1"), (2023, "Q2"), (2023, "Q3"), (2023, "Q4"),
            (2024, "Q1"), (2024, "Q2"), (2024, "Q3"),
            (2025, "Q1"), (2025, "Q2"), (2025, "Q3")])
        # The derived Q4 FY2023 is the annual minus Q1-Q3.
        q4 = next(p for p in series if (p["fy"], p["fp"]) == (2023, "Q4"))
        self.assertEqual(q4["val"], 900 - 190 - 200 - 210)
        # No Q4 FY2024 exists (no 10-K to derive it from), so the
        # strict TTM ending at Q3 FY2025 is unknown — the old code
        # returned Q4 FY2023 + Q1-Q3 "FY2024", a seven-quarter span.
        self.assertIsNone(edgar._ttm_strict(series))

    def test_ytd_trailing_groups_by_fiscal_year(self):
        # YTD cash-flow points for two fiscal years past the last 10-K:
        # differencing must stay inside each year.
        f = facts_for({CFO: [
            k10("2023-12-31", 500),
            q10("2024-03-31", "Q1", 60),
            q10("2024-06-30", "Q2", 125),
            q10("2024-09-30", "Q3", 190),
            q10("2025-03-31", "Q1", 70),
            q10("2025-06-30", "Q2", 145),
            q10("2025-09-30", "Q3", 225),
        ]})
        out = edgar._quarterly_flow_ytd_series(f, [CFO], {})
        self.assertEqual(out.get((2024, "Q1")), 60)
        self.assertEqual(out.get((2024, "Q2")), 65)
        self.assertEqual(out.get((2024, "Q3")), 65)
        self.assertEqual(out.get((2025, "Q1")), 70)
        self.assertEqual(out.get((2025, "Q2")), 75)
        self.assertEqual(out.get((2025, "Q3")), 80)
        self.assertNotIn((2024, "Q4"), out)

    def test_stock_trailing_labels_each_year(self):
        f = facts_for({"Assets": [
            k10("2023-12-31", 1000),
            q10("2024-03-31", "Q1", 1100),
            q10("2025-03-31", "Q1", 1200),
            q10("2025-06-30", "Q2", 1300),
        ]})
        out = edgar._quarterly_stock_series(f, ["Assets"], {2023: 1000})
        self.assertEqual(out.get((2024, "Q1")), 1100)
        self.assertEqual(out.get((2025, "Q1")), 1200)
        self.assertEqual(out.get((2025, "Q2")), 1300)


if __name__ == "__main__":
    unittest.main()
