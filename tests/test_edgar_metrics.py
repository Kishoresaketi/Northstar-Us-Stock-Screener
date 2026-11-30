#!/usr/bin/env python3
"""Regression tests for lib/edgar.py metrics(): every formula in the
screener's fundamental columns, plus the strict trailing-twelve-month
windows (Phase 3) and the reporting-period label.

Run:  python3 tests/test_edgar_metrics.py
  or: python3 -m unittest discover -s tests -v

No network access: metrics() runs against a synthetic companyfacts
fixture via a monkeypatched edgar.facts, with an explicit price.
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.edgar as edgar


def facts_for(points_by_concept, shares=100):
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
        facts["facts"]["us-gaap"][concept] = {"units": {"USD": units}}
    # Cover-page share count, recent enough to count as current.
    facts["facts"]["dei"] = {"EntityCommonStockSharesOutstanding": {
        "units": {"shares": [{"end": "2025-09-30", "val": shares,
                              "form": "10-Q", "fp": "Q3",
                              "filed": "2025-01-01", "accn": "x"}]}}}
    return facts


def q10(end, fp, val, frame):
    return {"end": end, "form": "10-Q", "fp": fp, "val": val, "frame": frame}


def k10(end, val):
    return {"end": end, "form": "10-K", "fp": "FY", "val": val}


def fixture():
    # Calendar fiscal year. FY2023-2025 annuals + Q1-Q3; Q4 values are
    # derived by the pipeline (flows: FY minus the first three quarters).
    pts = {
        "Revenues": [
            k10("2023-12-31", 800), k10("2024-12-31", 900), k10("2025-12-31", 1000),
            q10("2023-03-31", "Q1", 190, "CY2023Q1"),
            q10("2023-06-30", "Q2", 200, "CY2023Q2"),
            q10("2023-09-30", "Q3", 210, "CY2023Q3"),
            q10("2024-03-31", "Q1", 210, "CY2024Q1"),
            q10("2024-06-30", "Q2", 220, "CY2024Q2"),
            q10("2024-09-30", "Q3", 230, "CY2024Q3"),
            q10("2025-03-31", "Q1", 240, "CY2025Q1"),
            q10("2025-06-30", "Q2", 250, "CY2025Q2"),
            q10("2025-09-30", "Q3", 260, "CY2025Q3"),
        ],
        "NetIncomeLoss": [
            k10("2024-12-31", 135), k10("2025-12-31", 150),
            q10("2024-03-31", "Q1", 31, "CY2024Q1"),
            q10("2024-06-30", "Q2", 33, "CY2024Q2"),
            q10("2024-09-30", "Q3", 35, "CY2024Q3"),
            q10("2025-03-31", "Q1", 37, "CY2025Q1"),
            q10("2025-06-30", "Q2", 39, "CY2025Q2"),
            q10("2025-09-30", "Q3", 41, "CY2025Q3"),
        ],
        "OperatingIncomeLoss": [
            k10("2024-12-31", 180), k10("2025-12-31", 200),
            q10("2024-03-31", "Q1", 42, "CY2024Q1"),
            q10("2024-06-30", "Q2", 44, "CY2024Q2"),
            q10("2024-09-30", "Q3", 46, "CY2024Q3"),
            q10("2025-03-31", "Q1", 48, "CY2025Q1"),
            q10("2025-06-30", "Q2", 50, "CY2025Q2"),
            q10("2025-09-30", "Q3", 52, "CY2025Q3"),
        ],
        "StockholdersEquity": [k10("2024-12-31", 900), k10("2025-12-31", 1000)],
        "Debt": [k10("2024-12-31", 450), k10("2025-12-31", 500)],
        "PaymentsOfDividends": [k10("2024-12-31", 10), k10("2025-12-31", 12)],
        "NetCashProvidedByOperatingActivities": [
            k10("2024-12-31", 260), k10("2025-12-31", 300),
            q10("2024-03-31", "Q1", 60, "CY2024Q1"),
            q10("2024-06-30", "Q2", 65, "CY2024Q2"),
            q10("2024-09-30", "Q3", 65, "CY2024Q3"),
            q10("2025-03-31", "Q1", 70, "CY2025Q1"),
            q10("2025-06-30", "Q2", 75, "CY2025Q2"),
            q10("2025-09-30", "Q3", 80, "CY2025Q3"),
        ],
        "PaymentsToAcquirePropertyPlantAndEquipment": [
            k10("2024-12-31", 90), k10("2025-12-31", 100),
            q10("2024-03-31", "Q1", 20, "CY2024Q1"),
            q10("2024-06-30", "Q2", 20, "CY2024Q2"),
            q10("2024-09-30", "Q3", 25, "CY2024Q3"),
            q10("2025-03-31", "Q1", 20, "CY2025Q1"),
            q10("2025-06-30", "Q2", 25, "CY2025Q2"),
            q10("2025-09-30", "Q3", 25, "CY2025Q3"),
        ],
        "CashAndCashEquivalentsAtCarryingValue": [k10("2024-12-31", 150), k10("2025-12-31", 200)],
    }
    return facts_for(pts)


class TestMetricsFormulas(unittest.TestCase):
    def setUp(self):
        self._orig_facts = edgar.facts

    def tearDown(self):
        edgar.facts = self._orig_facts

    def metrics(self, facts=None):
        edgar.facts = lambda symbol: facts if facts is not None else fixture()
        return edgar.metrics("TEST", price=30)

    def test_market_cap_pe_eps(self):
        # Latest quarter is the derived Q4 FY2025 (FY minus Q1-Q3), so
        # TTM income is the full fiscal year: 37+39+41+33 = 150.
        m = self.metrics()
        self.assertEqual(m["cap"], 3000)
        self.assertAlmostEqual(m["eps_ttm"], 150 / 100)
        self.assertAlmostEqual(m["pe"], 30 / (150 / 100))

    def test_roe_roce_debt_equity_book_value(self):
        m = self.metrics()
        self.assertAlmostEqual(m["roe"], 150 / 1000)
        # TTM EBIT is the full fiscal year: 48+50+52+50 = 200.
        self.assertAlmostEqual(m["roce"], 200 / 1500)
        self.assertAlmostEqual(m["debt_equity"], 500 / 1000)
        self.assertAlmostEqual(m["book_value_per_share"], 1000 / 100)

    def test_growth_uses_consecutive_prior_year(self):
        # TTM revenue is the full FY2025 (1000); prior TTM is FY2024 (900).
        m = self.metrics()
        self.assertAlmostEqual(m["growth"], 1000 / 900 - 1)

    def test_dividend_yield_and_period_label(self):
        m = self.metrics()
        self.assertAlmostEqual(m["dividend_per_share"], 12 / 100)
        self.assertAlmostEqual(m["dividend_yield"], (12 / 100) / 30)
        self.assertEqual(m["period_label"], "Q4 FY2025")

    def test_gap_quarter_makes_trailing_figures_unknown(self):
        # Drop the Q2 FY2025 revenue quarter: the last 4 revenue quarters
        # are no longer consecutive, so TTM revenue and growth are unknown
        # instead of a sum that spans five quarters. Income is complete,
        # so P/E still computes.
        f = fixture()
        rev = f["facts"]["us-gaap"]["Revenues"]["units"]["USD"]
        f["facts"]["us-gaap"]["Revenues"]["units"]["USD"] = [
            p for p in rev if not (p["end"] == "2025-06-30")]
        m = self.metrics(f)
        self.assertIsNone(m["growth"])
        self.assertAlmostEqual(m["pe"], 30 / (150 / 100))

    def test_gap_income_quarter_nulls_earnings_figures(self):
        f = fixture()
        inc = f["facts"]["us-gaap"]["NetIncomeLoss"]["units"]["USD"]
        f["facts"]["us-gaap"]["NetIncomeLoss"]["units"]["USD"] = [
            p for p in inc if not (p["end"] == "2025-06-30")]
        m = self.metrics(f)
        self.assertIsNone(m["eps_ttm"])
        self.assertIsNone(m["pe"])
        self.assertIsNone(m["roe"])

    def test_fcf_ttm_shares_net_debt(self):
        # TTM CFO is the full FY2025: 70+75+80+75 (derived Q4) = 300.
        # TTM capex is the full FY2025: 20+25+25+30 (derived Q4) = 100.
        m = self.metrics()
        self.assertAlmostEqual(m["fcf_ttm"], 200)
        self.assertEqual(m["shares_outstanding"], 100)
        # Net debt is latest debt minus latest cash: 500 - 200.
        self.assertAlmostEqual(m["net_debt"], 300)

    def test_gap_cfo_quarter_nulls_fcf(self):
        f = fixture()
        cfo = f["facts"]["us-gaap"]["NetCashProvidedByOperatingActivities"]["units"]["USD"]
        f["facts"]["us-gaap"]["NetCashProvidedByOperatingActivities"]["units"]["USD"] = [
            p for p in cfo if not (p["end"] == "2025-06-30")]
        m = self.metrics(f)
        self.assertIsNone(m["fcf_ttm"])

    def test_negative_earnings_gives_no_pe(self):
        f = fixture()
        inc = f["facts"]["us-gaap"]["NetIncomeLoss"]["units"]["USD"]
        for p in inc:
            if p["form"] == "10-Q":
                p["val"] = -p["val"]
        for p in inc:
            if p["form"] == "10-K":
                p["val"] = -abs(p["val"])
        m = self.metrics(f)
        # Negative EPS is a real number and is reported; P/E is meaningless
        # for it, so it renders as unknown rather than a negative P/E.
        self.assertAlmostEqual(m["eps_ttm"], -150 / 100)
        self.assertIsNone(m["pe"])


if __name__ == "__main__":
    unittest.main()
