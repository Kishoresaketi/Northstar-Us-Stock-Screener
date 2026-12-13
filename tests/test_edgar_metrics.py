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
        unit = "shares" if "Shares" in concept else "USD"
        facts["facts"]["us-gaap"][concept] = {"units": {unit: units}}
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
    # Calendar fiscal year. FY2020-2025 annuals (the 2020/2022 endpoints
    # feed the 5Y/3Y CAGRs) + Q1-Q3; Q4 values are derived by the pipeline
    # (flows: FY minus the first three quarters).
    pts = {
        "Revenues": [
            k10("2020-12-31", 500), k10("2022-12-31", 700),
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
            k10("2020-12-31", 70), k10("2022-12-31", 100),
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
        # Cash-flow 10-Q points are YEAR-TO-DATE cumulative figures
        # (no frame), as in real filings: FY2024 quarters are
        # 60/65/65/70 (YTD 60/125/190, FY 260) and FY2025 quarters
        # are 70/75/80/75 (YTD 70/145/225, FY 300). Framed 3-month
        # points here previously masked the TTM FCF YTD bug.
        "NetCashProvidedByOperatingActivities": [
            k10("2024-12-31", 260), k10("2025-12-31", 300),
            q10("2024-03-31", "Q1", 60, ""),
            q10("2024-06-30", "Q2", 125, ""),
            q10("2024-09-30", "Q3", 190, ""),
            q10("2025-03-31", "Q1", 70, ""),
            q10("2025-06-30", "Q2", 145, ""),
            q10("2025-09-30", "Q3", 225, ""),
        ],
        # Capex YTD likewise: FY2024 quarters 20/20/25/25 (YTD
        # 20/40/65, FY 90); FY2025 quarters 20/25/25/30 (YTD
        # 20/45/70, FY 100).
        "PaymentsToAcquirePropertyPlantAndEquipment": [
            k10("2024-12-31", 90), k10("2025-12-31", 100),
            q10("2024-03-31", "Q1", 20, ""),
            q10("2024-06-30", "Q2", 40, ""),
            q10("2024-09-30", "Q3", 65, ""),
            q10("2025-03-31", "Q1", 20, ""),
            q10("2025-06-30", "Q2", 45, ""),
            q10("2025-09-30", "Q3", 70, ""),
        ],
        "CashAndCashEquivalentsAtCarryingValue": [k10("2024-12-31", 150), k10("2025-12-31", 200)],
        # Phase 2 ratios: balance-sheet stocks, TTM cost/interest, and the
        # per-year weighted shares behind the EPS CAGRs.
        "Assets": [k10("2024-12-31", 2000), k10("2025-12-31", 2200)],
        "AssetsCurrent": [k10("2024-12-31", 400), k10("2025-12-31", 500)],
        "InventoryNet": [k10("2024-12-31", 100), k10("2025-12-31", 120)],
        "LiabilitiesCurrent": [k10("2024-12-31", 250), k10("2025-12-31", 300)],
        "WeightedAverageNumberOfSharesOutstandingBasic": [
            k10("2020-12-31", 100), k10("2021-12-31", 100), k10("2022-12-31", 100),
            k10("2023-12-31", 100), k10("2024-12-31", 100), k10("2025-12-31", 100),
        ],
        "CostOfRevenue": [
            k10("2024-12-31", 520), k10("2025-12-31", 560),
            q10("2024-03-31", "Q1", 120, "CY2024Q1"),
            q10("2024-06-30", "Q2", 125, "CY2024Q2"),
            q10("2024-09-30", "Q3", 130, "CY2024Q3"),
            q10("2025-03-31", "Q1", 130, "CY2025Q1"),
            q10("2025-06-30", "Q2", 135, "CY2025Q2"),
            q10("2025-09-30", "Q3", 140, "CY2025Q3"),
        ],
        "InterestExpense": [
            k10("2024-12-31", 40), k10("2025-12-31", 50),
            q10("2024-03-31", "Q1", 10, "CY2024Q1"),
            q10("2024-06-30", "Q2", 10, "CY2024Q2"),
            q10("2024-09-30", "Q3", 10, "CY2024Q3"),
            q10("2025-03-31", "Q1", 12, "CY2025Q1"),
            q10("2025-06-30", "Q2", 12, "CY2025Q2"),
            q10("2025-09-30", "Q3", 12, "CY2025Q3"),
        ],
        # Phase 4: PBT and tax are annual-only here (ROIC is a
        # latest-annual figure); depreciation is a cash-flow YTD
        # series, so its 10-Q points are cumulative; SBC is annual.
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest": [
            k10("2024-12-31", 170), k10("2025-12-31", 190),
        ],
        "IncomeTaxExpenseBenefit": [
            k10("2024-12-31", 34), k10("2025-12-31", 38),
        ],
        "DepreciationDepletionAndAmortization": [
            k10("2024-12-31", 55), k10("2025-12-31", 60),
            q10("2024-03-31", "Q1", 12, ""),
            q10("2024-06-30", "Q2", 26, ""),
            q10("2024-09-30", "Q3", 41, ""),
            q10("2025-03-31", "Q1", 13, ""),
            q10("2025-06-30", "Q2", 27, ""),
            q10("2025-09-30", "Q3", 43, ""),
        ],
        "ShareBasedCompensation": [
            k10("2024-12-31", 25), k10("2025-12-31", 30),
        ],
    }
    return facts_for(pts)


class TestMetricsFormulas(unittest.TestCase):
    def setUp(self):
        self._orig_facts = edgar.facts

    def tearDown(self):
        edgar.facts = self._orig_facts

    def metrics(self, facts=None, price=30):
        edgar.facts = lambda symbol: facts if facts is not None else fixture()
        return edgar.metrics("TEST", price=price)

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

    def test_ev_price_sales_price_fcf_fcf_yield(self):
        # Cap 3000, net debt 300, TTM revenue 1000, TTM FCF 200.
        m = self.metrics()
        self.assertAlmostEqual(m["ev"], 3300)
        self.assertAlmostEqual(m["ps"], 3.0)
        self.assertAlmostEqual(m["pfcf"], 15.0)
        self.assertAlmostEqual(m["fcf_yield"], 200 / 3000)

    def test_peg_uses_trailing_eps_growth(self):
        # P/E 20; EPS growth is TTM income 150 vs prior TTM 135.
        m = self.metrics()
        self.assertAlmostEqual(m["peg"], 20 / ((150 / 135 - 1) * 100))

    def test_peg_none_when_eps_shrinks(self):
        f = fixture()
        inc = f["facts"]["us-gaap"]["NetIncomeLoss"]["units"]["USD"]
        for p in inc:
            if p["form"] == "10-Q" and p["end"].startswith("2025"):
                p["val"] = 25
            if p["form"] == "10-K" and p["end"] == "2025-12-31":
                p["val"] = 100
        m = self.metrics(f)
        # TTM income falls to 100 (below the prior 135): P/E still
        # computes, but a PEG for shrinking earnings is not a signal.
        self.assertAlmostEqual(m["pe"], 30.0)
        self.assertIsNone(m["peg"])

    def test_roa_and_trailing_margins(self):
        # TTM income 150, assets 2200; TTM revenue 1000, COGS 560,
        # EBIT 200.
        m = self.metrics()
        self.assertAlmostEqual(m["roa"], 150 / 2200)
        self.assertAlmostEqual(m["gross_margin"], 0.44)
        self.assertAlmostEqual(m["op_margin"], 0.20)
        self.assertAlmostEqual(m["net_margin"], 0.15)

    def test_quick_current_interest_coverage(self):
        # Current assets 500, inventory 120, current liabilities 300;
        # TTM EBIT 200 over TTM interest 50.
        m = self.metrics()
        self.assertAlmostEqual(m["quick_ratio"], (500 - 120) / 300)
        self.assertAlmostEqual(m["current_ratio"], 500 / 300)
        self.assertAlmostEqual(m["interest_coverage"], 4.0)

    def test_liquidity_uses_latest_quarterly_balance_sheet(self):
        # Phase 11 alignment: a Q1 FY2026 balance sheet (CA 900,
        # inventory 300, CL 300) beats the FY2025 annual (500/120/300),
        # matching regen_fundamentals' latest-quarter basis.
        f = fixture()
        for concept, val in (("AssetsCurrent", 900), ("InventoryNet", 300),
                             ("LiabilitiesCurrent", 300)):
            f["facts"]["us-gaap"][concept]["units"]["USD"].append(
                {"end": "2026-03-31", "form": "10-Q", "fp": "Q1",
                 "val": val, "frame": "", "filed": "2026-05-01",
                 "accn": "x"})
        m = self.metrics(f)
        self.assertAlmostEqual(m["current_ratio"], 3.0)
        self.assertAlmostEqual(m["quick_ratio"], 2.0)

    def test_cagrs(self):
        # Revenue 1000 vs 700 (3Y) and 500 (5Y); EPS 1.50 vs 1.00 (3Y)
        # and 0.70 (5Y); FCF 200 vs prior TTM 170.
        m = self.metrics()
        self.assertAlmostEqual(m["rev_cagr_3y"], (1000 / 700) ** (1 / 3) - 1)
        self.assertAlmostEqual(m["rev_cagr_5y"], (1000 / 500) ** (1 / 5) - 1)
        self.assertAlmostEqual(m["eps_cagr_3y"], (1.5 / 1.0) ** (1 / 3) - 1)
        self.assertAlmostEqual(m["eps_cagr_5y"], (1.5 / 0.7) ** (1 / 5) - 1)
        self.assertAlmostEqual(m["fcf_growth"], 200 / 170 - 1)

    def test_cagr_none_when_endpoint_missing(self):
        f = fixture()
        for concept in ("Revenues", "NetIncomeLoss"):
            pts = f["facts"]["us-gaap"][concept]["units"]["USD"]
            f["facts"]["us-gaap"][concept]["units"]["USD"] = [
                p for p in pts if p["end"] != "2020-12-31"]
        m = self.metrics(f)
        self.assertIsNone(m["rev_cagr_5y"])
        self.assertIsNone(m["eps_cagr_5y"])
        self.assertAlmostEqual(m["rev_cagr_3y"], (1000 / 700) ** (1 / 3) - 1)
        self.assertAlmostEqual(m["eps_cagr_3y"], (1.5 / 1.0) ** (1 / 3) - 1)

    def test_negative_fcf_gives_no_price_fcf(self):
        f = fixture()
        capex = f["facts"]["us-gaap"]["PaymentsToAcquirePropertyPlantAndEquipment"]["units"]["USD"]
        for p in capex:
            if p["form"] == "10-K" and p["end"] == "2025-12-31":
                p["val"] = 400
        m = self.metrics(f)
        # TTM capex rises to 400, so FCF is -100: no P/FCF, and the
        # (negative) FCF yield is reported as-is, not hidden.
        self.assertAlmostEqual(m["fcf_ttm"], -100)
        self.assertIsNone(m["pfcf"])
        self.assertAlmostEqual(m["fcf_yield"], -100 / 3000)

    # --- Phase 4 financial intelligence ---

    def test_phase4_fcf_margin_and_cash_conversion(self):
        # TTM FCF 200 over TTM revenue 1000; TTM CFO 300 over TTM
        # income 150.
        m = self.metrics()
        self.assertAlmostEqual(m["fcf_margin"], 0.20)
        self.assertAlmostEqual(m["cash_conversion_ttm"], 2.0)

    def test_phase4_ebitda_and_leverage(self):
        # TTM depreciation is the full FY2025 (13+14+16+17 = 60), so
        # EBITDA is TTM EBIT 200 + 60 = 260; net debt 300, EV 3300.
        m = self.metrics()
        self.assertAlmostEqual(m["ebitda_ttm"], 260)
        self.assertAlmostEqual(m["net_debt_ebitda"], 300 / 260)
        self.assertAlmostEqual(m["ev_ebitda"], 3300 / 260)

    def test_phase4_roic(self):
        # FY2025: NOPAT is 200 x (1 - 38/190) = 160; invested capital
        # is equity 1000 + debt 500 = 1500.
        m = self.metrics()
        self.assertAlmostEqual(m["roic"], 160 / 1500)

    def test_phase4_sbc_pct_revenue(self):
        # Latest annual SBC 30 over revenue 1000.
        m = self.metrics()
        self.assertAlmostEqual(m["sbc_pct_revenue"], 0.03)

    def test_phase4_no_dilution_when_shares_flat(self):
        m = self.metrics()
        self.assertAlmostEqual(m["shares_growth_1y"], 0.0)
        self.assertAlmostEqual(m["shares_cagr_3y"], 0.0)
        self.assertAlmostEqual(m["shares_cagr_5y"], 0.0)

    def test_phase4_share_dilution_growth(self):
        f = fixture()
        wsh = f["facts"]["us-gaap"]["WeightedAverageNumberOfSharesOutstandingBasic"]["units"]["shares"]
        for p in wsh:
            if p["end"] == "2020-12-31":
                p["val"] = 80
            if p["end"] == "2022-12-31":
                p["val"] = 90
            if p["end"] == "2025-12-31":
                p["val"] = 110
        m = self.metrics(f)
        self.assertAlmostEqual(m["shares_growth_1y"], 110 / 100 - 1)
        self.assertAlmostEqual(m["shares_cagr_3y"], (110 / 90) ** (1 / 3) - 1)
        self.assertAlmostEqual(m["shares_cagr_5y"], (110 / 80) ** (1 / 5) - 1)

    def test_phase4_negative_earnings_nulls_cash_conversion(self):
        f = fixture()
        inc = f["facts"]["us-gaap"]["NetIncomeLoss"]["units"]["USD"]
        for p in inc:
            if p["form"] == "10-Q":
                p["val"] = -p["val"]
        for p in inc:
            if p["form"] == "10-K":
                p["val"] = -abs(p["val"])
        m = self.metrics(f)
        # A conversion ratio on a loss year is not a quality signal,
        # but the FCF margin still computes (FCF 200 over revenue 1000).
        self.assertIsNone(m["cash_conversion_ttm"])
        self.assertAlmostEqual(m["fcf_margin"], 0.20)

    def test_phase4_gap_depreciation_nulls_ebitda(self):
        f = fixture()
        depr = f["facts"]["us-gaap"]["DepreciationDepletionAndAmortization"]["units"]["USD"]
        f["facts"]["us-gaap"]["DepreciationDepletionAndAmortization"]["units"]["USD"] = [
            p for p in depr if not (p["end"] == "2025-06-30")]
        m = self.metrics(f)
        # With the Q2 YTD point gone, the Q2 and Q3 quarters cannot be
        # differenced, so the strict TTM window has a hole and EBITDA
        # renders as unknown instead of a sum over the wrong quarters.
        # The FCF margin does not depend on depreciation.
        self.assertIsNone(m["ebitda_ttm"])
        self.assertIsNone(m["net_debt_ebitda"])
        self.assertIsNone(m["ev_ebitda"])
        self.assertAlmostEqual(m["fcf_margin"], 0.20)

    def test_phase4_roic_none_when_pbt_nonpositive(self):
        f = fixture()
        pbt = f["facts"]["us-gaap"]["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest"]["units"]["USD"]
        for p in pbt:
            if p["form"] == "10-K" and p["end"] == "2025-12-31":
                p["val"] = -10
        m = self.metrics(f)
        # A tax rate on a loss year is not a rate on operating profit.
        self.assertIsNone(m["roic"])

    def test_phase4_roic_uses_latest_complete_year(self):
        f = fixture()
        tax = f["facts"]["us-gaap"]["IncomeTaxExpenseBenefit"]["units"]["USD"]
        f["facts"]["us-gaap"]["IncomeTaxExpenseBenefit"]["units"]["USD"] = [
            p for p in tax if p["end"] != "2025-12-31"]
        m = self.metrics(f)
        # With no FY2025 tax figure, the latest year with every ROIC
        # input is FY2024: NOPAT 180 x (1 - 34/170) = 144 over
        # invested capital 900 + 450 = 1350.
        self.assertAlmostEqual(m["roic"], 144 / 1350)

    def test_phase4_share_class_guard_keeps_non_share_metrics(self):
        # A price far below EPS trips the P/E < 0.1 guard: the
        # share-derived figures go unknown, but the Phase 4 ratios that
        # do not depend on the share count still compute.
        m = self.metrics(price=0.1)
        self.assertIsNone(m["cap"])
        self.assertIsNone(m["ev_ebitda"])
        self.assertAlmostEqual(m["roic"], 160 / 1500)
        self.assertAlmostEqual(m["fcf_margin"], 0.20)
        self.assertAlmostEqual(m["cash_conversion_ttm"], 2.0)
        self.assertAlmostEqual(m["ebitda_ttm"], 260)
        self.assertAlmostEqual(m["net_debt_ebitda"], 300 / 260)
        self.assertAlmostEqual(m["sbc_pct_revenue"], 0.03)
        self.assertAlmostEqual(m["shares_growth_1y"], 0.0)


class TestRoicHelpers(unittest.TestCase):
    def test_nopat_and_roic(self):
        self.assertAlmostEqual(edgar._nopat(200, 190, 38), 160)
        self.assertAlmostEqual(edgar._roic(200, 190, 38, 1000, 500), 160 / 1500)

    def test_nopat_none_cases(self):
        self.assertIsNone(edgar._nopat(None, 190, 38))
        self.assertIsNone(edgar._nopat(200, None, 38))
        self.assertIsNone(edgar._nopat(200, 190, None))
        self.assertIsNone(edgar._nopat(200, 0, 38))
        self.assertIsNone(edgar._nopat(200, -10, 38))

    def test_roic_none_cases(self):
        # Missing or zero equity, missing debt, or invested capital
        # at or below zero: no return on a meaningless denominator.
        self.assertIsNone(edgar._roic(200, 190, 38, None, 500))
        self.assertIsNone(edgar._roic(200, 190, 38, 0, 500))
        self.assertIsNone(edgar._roic(200, 190, 38, 1000, None))
        self.assertIsNone(edgar._roic(200, 190, 38, -600, 500))
        self.assertIsNone(edgar._roic(200, 190, 38, 1000, -1000))
        # Negative operating profit gives a negative ROIC, reported
        # as-is like a negative ROE.
        self.assertAlmostEqual(edgar._roic(-100, 190, 38, 1000, 500), -80 / 1500)


class DataGuardTest(unittest.TestCase):
    """Phase 11 build guards: implausible shares/revenue drop to
    unknown, never rescale."""

    def test_thousands_scaled_shares_dropped(self):
        out = edgar._sanitize_shares_by_year(
            {2023: 60_000_000, 2024: 59_388, 2025: 61_000_000})
        self.assertEqual(out, {2023: 60_000_000, 2025: 61_000_000})

    def test_spinoff_placeholder_and_zero_dropped(self):
        out = edgar._sanitize_shares_by_year(
            {2020: 100, 2021: 1_200_000_000, 2022: 0})
        self.assertEqual(out, {2021: 1_200_000_000})

    def test_trillions_scaled_shares_dropped(self):
        out = edgar._sanitize_shares_by_year(
            {2016: 367_005_511_000_000, 2017: 336_993_674,
             2018: 340_000_000})
        self.assertNotIn(2016, out)
        self.assertIn(2017, out)

    def test_genuinely_small_float_kept(self):
        out = edgar._sanitize_shares_by_year({2024: 80_000, 2025: 85_000})
        self.assertEqual(out, {2024: 80_000, 2025: 85_000})

    def test_wrong_concept_revenue_flagged(self):
        # CPT shape.
        self.assertTrue(edgar._revenue_is_implausible(
            5_188_000, 498_081_000, 12_000_000_000))
        # Zero revenue with real COGS/assets (VRT shape).
        self.assertTrue(edgar._revenue_is_implausible(0, 10, 1000))

    def test_real_gross_loss_not_flagged(self):
        # MRNA shape: COGS 2.5x revenue is a real gross-loss quarter.
        self.assertFalse(edgar._revenue_is_implausible(
            389_000_000, 955_000_000, 20_000_000_000))
        self.assertFalse(edgar._revenue_is_implausible(
            1_000_000_000, 600_000_000, 2_000_000_000))
        self.assertFalse(edgar._revenue_is_implausible(None, 1, 1))


if __name__ == "__main__":
    unittest.main()
