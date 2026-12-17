#!/usr/bin/env python3
"""Phase 11 audit follow-up regressions.

Covers the major findings the first Phase 11 pass missed: TTM FCF
YTD contamination, Phase 4 regen parity, balance-sheet anchor
staleness, unit/currency contamination, debt double-counting and
missing-as-zero, freshness stamps/fast-mode recompute, and
pros/cons honesty. No network: synthetic EDGAR fixtures and temp
dirs only; stored data is never written.
"""
import copy
import importlib.util
import json
import os
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.edgar as edgar

_spec = importlib.util.spec_from_file_location(
    "metrics_fixture",
    os.path.join(os.path.dirname(__file__), "test_edgar_metrics.py"))
_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_mod)
fixture = _mod.fixture
q10 = _mod.q10
k10 = _mod.k10


def _pts(facts, concept, unit="USD"):
    return facts["facts"]["us-gaap"][concept]["units"][unit]


def _add_2026_quarters(facts, upto="Q3"):
    """Q1-Q3 FY2026 income-statement quarters + YTD cash flows.

    CFO quarters 30/40/50 (YTD 30/70/120); capex quarters 10/15/20
    (YTD 10/25/45). Q4 FY2025 derived: CFO 75, capex 30.
    """
    ends = {"Q1": "2026-03-31", "Q2": "2026-06-30", "Q3": "2026-09-30"}
    frames = {"Q1": "CY2026Q1", "Q2": "CY2026Q2", "Q3": "CY2026Q3"}
    flow = {
        "Revenues": [260, 270, 280],
        "NetIncomeLoss": [40, 42, 44],
        "OperatingIncomeLoss": [52, 54, 56],
        "CostOfRevenue": [145, 150, 155],
        "InterestExpense": [12, 12, 12],
    }
    for concept, vals in flow.items():
        for i, fp in enumerate(("Q1", "Q2", "Q3")):
            if fp <= upto:
                _pts(facts, concept).append(
                    q10(ends[fp], fp, vals[i], frames[fp]))
    ytd = {
        "NetCashProvidedByOperatingActivities": [30, 70, 120],
        "PaymentsToAcquirePropertyPlantAndEquipment": [10, 25, 45],
        "DepreciationDepletionAndAmortization": [14, 29, 45],
    }
    for concept, vals in ytd.items():
        for i, fp in enumerate(("Q1", "Q2", "Q3")):
            if fp <= upto:
                _pts(facts, concept).append(q10(ends[fp], fp, vals[i], ""))
    return facts


class MetricsCase(unittest.TestCase):
    def setUp(self):
        self._orig = edgar.facts

    def tearDown(self):
        edgar.facts = self._orig

    def metrics(self, facts, price=30):
        edgar.facts = lambda symbol: facts
        return edgar.metrics("TEST", price=price)


class TestTtmFcfYtd(MetricsCase):
    def test_q3_latest_ttm_fcf_equals_quarter_sum(self):
        m = self.metrics(_add_2026_quarters(fixture(), "Q3"))
        self.assertEqual(m["period_label"], "Q3 FY2026")
        # CFO TTM 75+30+40+50=195; capex TTM 30+10+15+20=75.
        self.assertAlmostEqual(m["fcf_ttm"], 120)
        self.assertAlmostEqual(m["fcf_margin"], 120 / (250 + 260 + 270 + 280))
        self.assertAlmostEqual(m["pfcf"], 3000 / 120)
        self.assertAlmostEqual(m["fcf_yield"], 120 / 3000)
        self.assertAlmostEqual(m["cash_conversion_ttm"],
                               195 / (33 + 40 + 42 + 44))

    def test_q2_latest_ttm_fcf_equals_quarter_sum(self):
        m = self.metrics(_add_2026_quarters(fixture(), "Q2"))
        self.assertEqual(m["period_label"], "Q2 FY2026")
        # CFO TTM 80+75+30+40=225; capex TTM 25+30+10+15=80.
        self.assertAlmostEqual(m["fcf_ttm"], 145)

    def test_misaligned_cfo_capex_windows_null_fcf(self):
        f = _add_2026_quarters(fixture(), "Q3")
        capex = _pts(f, "PaymentsToAcquirePropertyPlantAndEquipment")
        capex[:] = [p for p in capex if p["end"] != "2026-09-30"]
        m = self.metrics(f)
        self.assertIsNone(m["fcf_ttm"])


class TestBalanceAnchor(MetricsCase):
    def test_stale_equity_nulls_balance_metrics_with_note(self):
        f = fixture()
        for concept in ("StockholdersEquity", "Debt",
                        "CashAndCashEquivalentsAtCarryingValue", "Assets"):
            pts = _pts(f, concept)
            pts[:] = [dict(p, end="2014-12-31") for p in pts[-1:]]
        m = self.metrics(f)
        self.assertEqual(m["balance_sheet_fy"], 2014)
        for key in ("roe", "roce", "debt_equity", "book_value_per_share",
                    "net_debt", "roa", "ev", "net_debt_ebitda"):
            self.assertIsNone(m[key], key)
        self.assertTrue(any("FY2014" in n for n in m["data_notes"]))
        # Flow metrics still compute.
        self.assertAlmostEqual(m["fcf_ttm"], 200)

    def test_nci_equity_variant_rescues_stale_attributable(self):
        f = fixture()
        _pts(f, "StockholdersEquity")[:] = [k10("2014-12-31", 500)]
        f["facts"]["us-gaap"][
            "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"
        ] = {"units": {"USD": [k10("2024-12-31", 1000),
                               k10("2025-12-31", 1100)]}}
        m = self.metrics(f)
        self.assertEqual(m["balance_sheet_fy"], 2025)
        self.assertAlmostEqual(m["roe"], 150 / 1100)
        self.assertAlmostEqual(m["book_value_per_share"], 1100 / 100)


class TestUnitsCurrency(MetricsCase):
    def test_foreign_and_per_share_units_ignored(self):
        f = fixture()
        rev = f["facts"]["us-gaap"]["Revenues"]["units"]
        rev["EUR"] = [{"end": "2025-09-30", "form": "10-Q", "fp": "Q3",
                       "val": 999999, "frame": "CY2025Q3",
                       "filed": "2026-01-01", "accn": "z"}]
        rev["USD/shares"] = [{"end": "2025-09-30", "form": "10-Q",
                              "fp": "Q3", "val": 7, "frame": "CY2025Q3",
                              "filed": "2026-01-02", "accn": "z"}]
        m = self.metrics(f)
        self.assertEqual(m["currency"], "USD")
        self.assertAlmostEqual(m["revenue_ttm"], 1000)

    def test_non_usd_filer_fails_closed(self):
        f = fixture()
        for concept in ("Revenues", "Assets", "NetIncomeLoss"):
            units = f["facts"]["us-gaap"][concept]["units"]
            units["EUR"] = units.pop("USD")
        m = self.metrics(f)
        self.assertIsNone(m["currency"])
        self.assertIsNone(m["revenue_ttm"])
        self.assertTrue(m["data_notes"])


class TestDebtAndZero(MetricsCase):
    def test_debt_total_precedence_no_double_count(self):
        # Comprehensive lease-inclusive concept already includes LT.
        self.assertEqual(edgar._debt_total(400, 100, 550, 50), 600)
        self.assertEqual(edgar._debt_total(400, 100, None, 50), 550)
        self.assertEqual(edgar._debt_total(400, 100, None, None), 500)
        # Missing current portion: unknown, not zero.
        self.assertIsNone(edgar._debt_total(400, None, None, 50))
        self.assertIsNone(edgar._debt_total(-100, 100, None, None))

    def test_zero_income_and_zero_dividends_preserved(self):
        f = fixture()
        for p in _pts(f, "NetIncomeLoss"):
            p["val"] = 0
        for p in _pts(f, "PaymentsOfDividends"):
            p["val"] = 0
        m = self.metrics(f)
        self.assertEqual(m["eps_ttm"], 0)
        self.assertEqual(m["roe"], 0)
        self.assertIsNone(m["pe"])
        self.assertEqual(m["dividend_per_share"], 0)
        self.assertEqual(m["dividend_yield"], 0)

    def test_negative_dividends_unknown_not_negative_yield(self):
        f = fixture()
        for p in _pts(f, "PaymentsOfDividends"):
            p["val"] = -abs(p["val"])
        m = self.metrics(f)
        self.assertIsNone(m["dividend_per_share"])
        self.assertIsNone(m["dividend_yield"])


class TestProsCons(unittest.TestCase):
    def test_negative_equity_de_not_modest(self):
        out = edgar.pros_cons({"debt_equity": -88.4}, [], [], [])
        self.assertFalse(any("Modest leverage" in p for p in out["pros"]))
        self.assertTrue(any("negative" in c for c in out["cons"]))

    def test_revenue_cagr_counts_years_not_rows(self):
        annual = [{"fy": fy, "revenue": rev} for fy, rev in
                  [(2015, 100), (2017, 130), (2019, 170), (2021, 220),
                   (2025, 400)]]
        out = edgar.pros_cons({}, annual, [], [])
        # (400/100)^(1/10)-1 = 14.9% over 10 years, not 4 rows.
        self.assertTrue(any("14.9%" in p and "10 years" in p
                            for p in out["pros"]), out)


def _regen_fixture():
    annual = []
    for fy in range(2022, 2026):
        annual.append({
            "fy": fy, "revenue": 1000, "net_income": 150, "eps": 1.5,
            "operating_income": 200, "pbt": 190, "tax": 38,
            "equity": 1000, "debt": 500, "cash": 200, "assets": 2200,
            "sbc": 30, "shares": 100,
        })
    quarters = []
    for fy in (2025, 2026):
        for q in (1, 2, 3, 4):
            quarters.append({
                "label": f"Q{q} FY{fy}", "revenue": 250,
                "net_income": 37.5, "operating_income": 50,
                "cogs": 150, "interest": 12.5, "depreciation": 15,
                "cfo": 75, "capex": 25, "fcf": 50,
                "curr_assets": 500, "curr_liab": 250, "inventory": 100,
            })
    fin = {"symbol": "TST", "name": "Test", "currency": "USD",
           "annual": annual, "quarterly": quarters,
           "metrics": {"dividend_per_share": 0.12, "currency": "USD"}}
    old = {"symbol": "TST", "name": "Test", "cap": 3000, "price": 30}
    return fin, old


class TestRegenPhase4(unittest.TestCase):
    def test_phase4_computed_from_stored_statements(self):
        from scripts.regen_fundamentals import compute_metrics
        fin, old = _regen_fixture()
        m = compute_metrics(fin, old, 30, 0.0, generated_at=1234567890)
        self.assertAlmostEqual(m["fcf_ttm"], 200)
        self.assertAlmostEqual(m["fcf_margin"], 0.2)
        self.assertAlmostEqual(m["cash_conversion_ttm"], 2.0)
        self.assertAlmostEqual(m["ebitda_ttm"], 260)
        self.assertAlmostEqual(m["net_debt_ebitda"], 300 / 260)
        self.assertAlmostEqual(m["ev_ebitda"], 3300 / 260)
        self.assertAlmostEqual(m["roic"], 160 / 1500)
        self.assertAlmostEqual(m["sbc_pct_revenue"], 0.03)
        self.assertAlmostEqual(m["shares_growth_1y"], 0.0)
        self.assertEqual(m["generatedAt"], 1234567890)
        self.assertEqual(m["currency"], "USD")

    def test_shape_parity_with_metrics(self):
        from scripts.regen_fundamentals import compute_metrics
        fin, old = _regen_fixture()
        regen = compute_metrics(fin, old, 30, 0.0)
        orig = edgar.facts
        try:
            edgar.facts = lambda symbol: fixture()
            live = edgar.metrics("TEST", price=30)
        finally:
            edgar.facts = orig
        # Regen adds changePercent + stamps; every metrics() key must
        # be present so a regen can never wipe a field again.
        self.assertEqual(set(live) - set(regen), set())

    def test_summary_carries_phase4_and_recomputes_cap(self):
        import scripts.build_static_data as build
        from scripts.regen_fundamentals import compute_metrics
        fin, old = _regen_fixture()
        regen = compute_metrics(fin, old, 30, 0.0, generated_at=111)
        with tempfile.TemporaryDirectory() as root:
            orig_data = build.DATA
            build.DATA = root
            try:
                os.makedirs(os.path.join(root, "fundamentals"))
                os.makedirs(os.path.join(root, "quotes"))
                with open(os.path.join(root, "fundamentals", "TST.json"),
                          "w") as fh:
                    json.dump(regen, fh)
                # Fresh quote price 60 (double): cap/P-E/EV/yield must
                # move with it, not lag the fundamentals build price.
                with open(os.path.join(root, "quotes", "TST.json"), "w") as fh:
                    json.dump({"symbol": "TST", "price": 60,
                               "changePercent": 1.0, "generatedAt": 222}, fh)
                summary = build.build_fundamentals_summary(["TST"])
            finally:
                build.DATA = orig_data
        row = summary["TST"]
        self.assertAlmostEqual(row["cap"], 6000)
        self.assertAlmostEqual(row["pe"], 60 / 1.5)
        self.assertAlmostEqual(row["ev"], 6300)
        self.assertAlmostEqual(row["divYield"], 0.12 / 60)
        self.assertAlmostEqual(row["fcfMargin"], 0.2)
        self.assertAlmostEqual(row["roic"], 160 / 1500)
        self.assertAlmostEqual(row["evEbitda"], 6300 / 260)
        self.assertEqual(row["generatedAt"], 111)
        self.assertEqual(row["quoteGeneratedAt"], 222)
        self.assertEqual(row["currency"], "USD")


class TestRebuildStamp(unittest.TestCase):
    def test_rebuild_stamps_fresh_asof_and_currency(self):
        import scripts.rebuild_financials as rebuild
        with tempfile.TemporaryDirectory() as root:
            old = {"symbol": "TST", "price": 30, "asOf": 1000,
                   "peers": [], "pros": ["old"], "cons": [],
                   "metrics": {"changePercent": 0.5}}
            with open(os.path.join(root, "TST.json"), "w") as fh:
                json.dump(old, fh)
            orig = (rebuild.DATA, edgar.statements, edgar.metrics)
            rebuild.DATA = root
            edgar.statements = lambda symbol: {
                "annual": [], "quarterly": [], "ratios": [],
                "quarterly_ratios": [], "currency": "USD"}
            edgar.metrics = lambda symbol, price=None: {
                "symbol": symbol, "currency": "USD", "cap": 1}
            try:
                symbol, err = rebuild.rebuild_one("TST", root)
            finally:
                rebuild.DATA, edgar.statements, edgar.metrics = orig
            self.assertIsNone(err)
            with open(os.path.join(root, "TST.json")) as fh:
                new = json.load(fh)
            self.assertGreater(new["asOf"], 1000)
            self.assertLessEqual(abs(new["asOf"] - int(time.time())), 60)
            self.assertEqual(new["generatedAt"], new["asOf"])
            self.assertEqual(new["currency"], "USD")
            self.assertNotEqual(new["pros"], ["old"])


class TestStatementsShape(unittest.TestCase):
    def test_annual_current_items_currency_negative_dividends(self):
        f = fixture()
        for p in _pts(f, "PaymentsOfDividends"):
            p["val"] = -abs(p["val"])
        orig = edgar.facts
        try:
            edgar.facts = lambda symbol: f
            stmts = edgar.statements("TEST")
        finally:
            edgar.facts = orig
        self.assertEqual(stmts["currency"], "USD")
        last = stmts["annual"][-1]
        self.assertEqual(last["curr_assets"], 500)
        self.assertEqual(last["curr_liab"], 300)
        self.assertEqual(last["inventory"], 120)
        self.assertIn("receivables", last)
        self.assertIsNone(last["dividends"])


if __name__ == "__main__":
    unittest.main()
