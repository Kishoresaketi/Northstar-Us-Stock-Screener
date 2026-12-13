#!/usr/bin/env python3
"""Tests for scripts/validate_data.py (Phase 11 data validation).

Fixture snapshots in a temp dir: one clean ticker (BF-B, pinning the
BF_B filename mapping), one carrying the known-defect shapes found in
the stored 517 (CPT wrong-concept revenue, WAT thousands-scaled
shares, spin-off 100 shares, stale/missing quarters, annual gaps,
split-shaped chart jump, NCI residual). The stored-data run itself is
NOT asserted here -- defects in stored data must not turn the normal
suite red; --strict is the separate gate.
"""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from datetime import date

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from scripts.validate_data import file_for, main, validate

REF = date(2026, 12, 6)
QUOTE_TS = 1796570000  # 2026-12-06-ish
ASOF_TS = 1794880000   # 2026-11-17-ish


def annual_row(fy, **over):
    row = {
        "fy": fy, "revenue": 1_000_000_000, "cogs": 600_000_000,
        "operating_income": 200_000_000, "net_income": 150_000_000,
        "eps": 1.5, "assets": 2_000_000_000, "equity": 800_000_000,
        "debt": 400_000_000, "cash": 100_000_000, "payables": 50_000_000,
        "expenses": 800_000_000, "shares": 100_000_000,
        "pbt": 190_000_000, "tax": 40_000_000,
        "cfo": 250_000_000, "capex": 50_000_000, "fcf": 200_000_000,
    }
    row.update(over)
    return row


def quarter_row(label, end, **over):
    row = {
        "label": label, "end": end, "revenue": 250_000_000,
        "cogs": 150_000_000, "expenses": 200_000_000,
        "operating_income": 50_000_000, "pbt": 47_500_000,
        "tax": 10_000_000, "net_income": 37_500_000,
        "assets": 2_000_000_000, "equity": 800_000_000,
        "curr_assets": 500_000_000, "curr_liab": 250_000_000,
        "inventory": 100_000_000,
        "cfo": 62_500_000, "capex": 12_500_000, "fcf": 50_000_000,
    }
    row.update(over)
    return row


def clean_financials(symbol):
    annual = [annual_row(2024), annual_row(2025)]
    ratios = [{"fy": r["fy"], "opm": 0.2, "net_margin": 0.15,
               "debt_equity": 0.5, "fcf_margin": 0.2,
               "asset_turnover": 0.5} for r in annual]
    quarterly = [
        quarter_row("Q1 FY2026", "2026-03-31"),
        quarter_row("Q2 FY2026", "2026-06-30"),
        quarter_row("Q3 FY2026", "2026-09-30"),
        quarter_row("Q4 FY2026", "2026-12-31"),
    ]
    return {
        "symbol": symbol, "name": "Clean Co", "price": 100.0,
        "metrics": {"period_label": "Q4 FY2026", "current_ratio": 2.0,
                    "quick_ratio": 1.6, "fcf_ttm": 200_000_000,
                    "currency": "USD", "fcf_margin": 0.2, "roic": 0.1,
                    "cash_conversion_ttm": 1.67, "net_debt_ebitda": 1.25,
                    "ev_ebitda": 42.9, "ebitda_ttm": 240_000_000,
                    "sbc_pct_revenue": 0.01, "shares_growth_1y": 0.0,
                    "shares_cagr_3y": 0.0},
        "annual": annual, "quarterly": quarterly, "ratios": ratios,
        "currency": "USD",
        "asOf": ASOF_TS, "generatedAt": ASOF_TS,
        "source": "SEC EDGAR company facts + Yahoo Finance price",
    }


def clean_fundamentals(symbol):
    return {
        "symbol": symbol, "price": 100.0, "shares_outstanding": 100_000_000,
        "cap": 10_000_000_000, "net_debt": 300_000_000,
        "ev": 10_300_000_000, "revenue_ttm": 1_000_000_000, "ps": 10.0,
        "fcf_ttm": 200_000_000, "pfcf": 50.0, "fcf_yield": 0.02,
        "eps_ttm": 1.5, "pe": 100.0 / 1.5,
        "current_ratio": 2.0, "quick_ratio": 1.6,
        "period_label": "Q4 FY2026", "currency": "USD",
        "generatedAt": ASOF_TS, "asOf": ASOF_TS,
        "fcf_margin": 0.2, "roic": 0.1, "cash_conversion_ttm": 1.67,
        "net_debt_ebitda": 1.25, "ev_ebitda": 42.9,
        "ebitda_ttm": 240_000_000, "sbc_pct_revenue": 0.01,
        "shares_growth_1y": 0.0, "shares_cagr_3y": 0.0,
    }


def write_snapshot(root, tickers):
    """tickers: {symbol: (financials, fundamentals)}; quotes/charts clean."""
    for sub in ("financials", "fundamentals", "quotes", "chart"):
        os.makedirs(os.path.join(root, sub), exist_ok=True)
    search = [{"symbol": s, "name": s, "sector": "Test"} for s in tickers]
    summary = {}
    for symbol, (fin, fund) in tickers.items():
        stem = file_for(symbol)
        if fin is not None:
            with open(os.path.join(root, "financials", stem + ".json"), "w") as fh:
                json.dump(fin, fh)
        if fund is not None:
            with open(os.path.join(root, "fundamentals", stem + ".json"), "w") as fh:
                json.dump(fund, fh)
            summary[symbol] = {
                "price": fund["price"], "shares": fund["shares_outstanding"],
                "cap": fund["cap"], "netDebt": fund["net_debt"],
                "ev": fund["ev"], "revenueTtm": fund["revenue_ttm"],
                "ps": fund["ps"], "fcfTtm": fund["fcf_ttm"],
                "pfcf": fund["pfcf"], "fcfYield": fund["fcf_yield"],
                "epsTtm": fund["eps_ttm"], "pe": fund["pe"],
                "generatedAt": fund.get("generatedAt"),
                "currency": fund.get("currency"),
                "fcfMargin": fund.get("fcf_margin"), "roic": fund.get("roic"),
                "cashConversion": fund.get("cash_conversion_ttm"),
                "netDebtEbitda": fund.get("net_debt_ebitda"),
                "evEbitda": fund.get("ev_ebitda"),
                "ebitdaTtm": fund.get("ebitda_ttm"),
                "sbcPctRevenue": fund.get("sbc_pct_revenue"),
                "sharesGrowth1y": fund.get("shares_growth_1y"),
                "sharesCagr3y": fund.get("shares_cagr_3y"),
            }
        with open(os.path.join(root, "quotes", stem + ".json"), "w") as fh:
            json.dump({"symbol": symbol, "price": 100.0,
                       "changePercent": 0.5, "generatedAt": QUOTE_TS}, fh)
        points = [[1700000000 + i * 604800, 90.0 + i] for i in range(12)]
        with open(os.path.join(root, "chart", stem + "-10y.json"), "w") as fh:
            json.dump({"symbol": symbol, "points": points}, fh)
    with open(os.path.join(root, "search-index.json"), "w") as fh:
        json.dump(search, fh)
    with open(os.path.join(root, "fundamentals-summary.json"), "w") as fh:
        json.dump(summary, fh)


def run_main(argv):
    with contextlib.redirect_stdout(io.StringIO()):
        return main(argv)


def checks_by_id(report):
    return {c["id"]: c for c in report["checks"]}


class CleanSnapshotTest(unittest.TestCase):
    def test_clean_snapshot_has_no_defects(self):
        with tempfile.TemporaryDirectory() as root:
            write_snapshot(root, {"BF-B": (clean_financials("BF-B"),
                                           clean_fundamentals("BF-B"))})
            report = validate(root, REF)
            self.assertEqual(report["symbols"], 1)
            self.assertEqual(report["defect_failures"], 0,
                             [c for c in report["checks"] if c["fail"]])
            by_id = checks_by_id(report)
            # BF-B -> BF_B.json mapping: presence + symbol checks pass.
            self.assertEqual(by_id["files_presence"]["pass"], 1)
            self.assertEqual(by_id["symbol_consistency"]["pass"], 1)
            self.assertEqual(by_id["annual_fcf_identity"]["pass"], 2)
            self.assertEqual(by_id["ttm_fcf_recompute"]["pass"], 1)

    def test_strict_exit_zero_on_clean(self):
        with tempfile.TemporaryDirectory() as root:
            write_snapshot(root, {"AAA": (clean_financials("AAA"),
                                          clean_fundamentals("AAA"))})
            self.assertEqual(
                run_main(["--data-dir", root, "--strict",
                      "--reference-date", "2026-12-06"]), 0)


class DefectShapesTest(unittest.TestCase):
    def defect_financials(self):
        fin = clean_financials("BAD")
        # CPT shape: tiny revenue, COGS 100x, multi-billion assets.
        fin["annual"][0].update(revenue=5_000_000, cogs=500_000_000,
                                expenses=5_000_000 - 200_000_000)
        # WAT shape: thousands-scaled shares -> five-figure EPS.
        fin["annual"][1].update(shares=59_388, eps=150_000_000 / 59_388)
        # Annual gap + stale quarters + missing period label.
        fin["annual"][0]["fy"] = 2019
        fin["ratios"][0]["fy"] = 2019
        fin["quarterly"] = [quarter_row("Q1 FY2014", "2014-03-31"),
                            quarter_row("Q3 FY2023", "2023-09-30")]
        fin["metrics"]["period_label"] = None
        # NCI residual: diagnostic, not a defect.
        fin["annual"][1].update(pbt=10_000_000, tax=0)
        return fin

    def test_known_defect_shapes_are_flagged(self):
        with tempfile.TemporaryDirectory() as root:
            write_snapshot(root, {
                "BAD": (self.defect_financials(), clean_fundamentals("BAD")),
                "GONE": (None, None),
            })
            # Split-shaped chart jump for BAD.
            points = [[1700000000, 100.0], [1700604800, 20.0],
                      [1701209600, 21.0]]
            with open(os.path.join(root, "chart", "BAD-10y.json"), "w") as fh:
                json.dump({"symbol": "BAD", "points": points}, fh)
            report = validate(root, REF)
            by_id = checks_by_id(report)
            self.assertGreater(by_id["files_presence"]["fail"], 0)
            self.assertEqual(by_id["annual_cogs_vs_revenue"]["fail"], 1)
            self.assertIn("BAD 2019",
                          by_id["annual_cogs_vs_revenue"]["worst_offenders"][0])
            self.assertEqual(by_id["annual_shares_magnitude"]["fail"], 1)
            self.assertEqual(by_id["annual_eps_magnitude"]["fail"], 1)
            self.assertEqual(by_id["annual_gaps"]["fail"], 1)
            self.assertEqual(by_id["quarterly_gaps"]["fail"], 1)
            self.assertEqual(by_id["latest_quarter_staleness"]["fail"], 2)
            self.assertEqual(by_id["period_label_coverage"]["fail"], 1)
            self.assertEqual(by_id["chart_split_shaped"]["fail"], 1)
            self.assertEqual(by_id["chart_split_shaped"]["severity"],
                             "diagnostic")
            self.assertGreaterEqual(
                by_id["annual_net_income_residual"]["fail"], 1)
            self.assertEqual(by_id["annual_net_income_residual"]["severity"],
                             "diagnostic")
            self.assertGreater(report["defect_failures"], 0)

    def test_strict_exit_one_on_defects_but_zero_without_strict(self):
        with tempfile.TemporaryDirectory() as root:
            write_snapshot(root, {"BAD": (self.defect_financials(),
                                          clean_fundamentals("BAD"))})
            self.assertEqual(
                run_main(["--data-dir", root,
                      "--reference-date", "2026-12-06"]), 0)
            self.assertEqual(
                run_main(["--data-dir", root, "--strict",
                      "--reference-date", "2026-12-06"]), 1)

    def test_diagnostic_only_snapshot_passes_strict(self):
        # A pure NCI residual + crash-shaped chart must not fail strict.
        fin = clean_financials("NCI")
        fin["annual"][1].update(pbt=10_000_000, tax=0)
        with tempfile.TemporaryDirectory() as root:
            write_snapshot(root, {"NCI": (fin, clean_fundamentals("NCI"))})
            points = [[1700000000, 100.0], [1700604800, 45.0],
                      [1701209600, 50.0]]
            with open(os.path.join(root, "chart", "NCI-10y.json"), "w") as fh:
                json.dump({"symbol": "NCI", "points": points}, fh)
            report = validate(root, REF)
            self.assertEqual(report["defect_failures"], 0)
            self.assertGreater(report["diagnostic_failures"], 0)
            self.assertEqual(
                run_main(["--data-dir", root, "--strict",
                      "--reference-date", "2026-12-06"]), 0)


if __name__ == "__main__":
    unittest.main()
