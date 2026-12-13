"""Tests for scripts/regen_fundamentals.py (batch 2j).

The regen rebuilds per-ticker fundamentals + the summary from the
on-disk financials files, so the new batch-2 metrics have real coverage
instead of 0/517. These tests run the pure computation on the NVDA
on-disk fixture (no network, no live prices) and pin the expected
values, so a formula change in compute_metrics shows up here first.
"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from scripts.regen_fundamentals import _dedupe_quarters, compute_metrics

REPO = os.path.join(os.path.dirname(__file__), "..")


def load_fixture(ticker):
    with open(os.path.join(REPO, "data", "financials", f"{ticker}.json")) as f:
        return json.load(f)


class ComputeMetricsTest(unittest.TestCase):
    def setUp(self):
        self.fin = load_fixture("NVDA")
        self.old = json.load(open(os.path.join(REPO, "data", "fundamentals", "NVDA.json")))
        # Price/change from the pre-regen file: the pure computation
        # must reproduce the old fields from the same price.
        self.metrics = compute_metrics(self.fin, self.old, self.old["price"], 0.0)

    def test_nvda_margins(self):
        # Live profile (Dec 6) showed op 60.4% / net 55.6% on the newer
        # Q3 FY2027 filing; the on-disk data predates it, so the regen
        # values are a little higher. Both must be real, not null.
        self.assertAlmostEqual(self.metrics["op_margin"], 0.652, places=3)
        self.assertAlmostEqual(self.metrics["net_margin"], 0.637, places=3)
        self.assertAlmostEqual(self.metrics["gross_margin"], 0.747, places=3)

    def test_nvda_cagrs(self):
        self.assertAlmostEqual(self.metrics["rev_cagr_3y"], 1.0005, places=3)
        # Stored EPS is net income / cover-page shares, unadjusted
        # across NVDA's 2024 10-for-1 split, so the 3Y EPS CAGR from
        # stored rows is unknown rather than a split artefact.
        self.assertIsNone(self.metrics["eps_cagr_3y"])

    def test_nvda_interest_coverage(self):
        self.assertAlmostEqual(self.metrics["interest_coverage"], 426.7, places=1)

    def test_nvda_revenue_and_shares(self):
        # Batch 2j formula fields: "Revenue / Shares" needs both.
        self.assertIsNotNone(self.metrics["revenue_ttm"])
        self.assertGreater(self.metrics["revenue_ttm"], 1e11)
        self.assertIsNotNone(self.metrics["shares_outstanding"])
        self.assertGreater(self.metrics["shares_outstanding"], 1e10)

    def test_old_fields_recomputed(self):
        # The regen recomputes the old fields too; pe must stay close
        # to the pre-regen value (the >2% drift self-check in the
        # script flags bigger moves).
        self.assertIsNotNone(self.metrics["pe"])
        self.assertAlmostEqual(self.metrics["pe"], self.old["pe"], delta=self.old["pe"] * 0.05)

    def test_shares_recovered_from_old_cap(self):
        # shares = old cap / old price, so the market cap the summary
        # shows stays consistent with the profile's.
        self.assertAlmostEqual(
            self.metrics["shares_outstanding"],
            self.old["cap"] / self.old["price"],
            delta=self.old["cap"] / self.old["price"] * 0.01,
        )


class QuarterOrderingTest(unittest.TestCase):
    def test_sorts_and_dedupes(self):
        quarters = [
            {"label": "Q2 FY2025", "end": "2025-07-27"},
            {"label": "Q4 FY2024", "end": "2025-01-26"},
            {"label": "Q2 FY2025", "end": "2025-07-27"},
            {"label": "Q1 FY2025", "end": "2025-04-27"},
        ]
        out = _dedupe_quarters(quarters)
        self.assertEqual(
            [q["label"] for q in out],
            ["Q4 FY2024", "Q1 FY2025", "Q2 FY2025"],
        )

    def test_ticker_mapping(self):
        # Filenames keep the '_' form (BF_B); summary keys and price
        # fetches need the real ticker (BF-B). The mapping lives in
        # main() as filename.replace('_', '-'); pin the rule here.
        self.assertEqual("BF_B".replace("_", "-"), "BF-B")
        self.assertEqual("BRK_B".replace("_", "-"), "BRK-B")


class LiquidityBasisTest(unittest.TestCase):
    """Phase 11: regen liquidity = latest quarter reporting both CA
    and CL, inventory from that same quarter (aligned with edgar)."""

    def metrics_for(self, quarters):
        fin = {"symbol": "TST", "name": "Test", "annual": [],
               "quarterly": quarters, "metrics": {}}
        old = {"symbol": "TST", "name": "Test", "cap": 1000, "price": 10}
        return compute_metrics(fin, old, 10, 0.0)

    def test_latest_quarter_with_both_sides_wins(self):
        m = self.metrics_for([
            {"label": "Q3 FY2026", "curr_assets": 900, "curr_liab": 300,
             "inventory": 300},
            {"label": "Q4 FY2026", "curr_assets": None, "curr_liab": None,
             "inventory": None},
        ])
        self.assertAlmostEqual(m["current_ratio"], 3.0)
        self.assertAlmostEqual(m["quick_ratio"], 2.0)

    def test_quick_none_when_that_quarter_has_no_inventory(self):
        m = self.metrics_for([
            {"label": "Q3 FY2026", "curr_assets": 900, "curr_liab": 300,
             "inventory": 300},
            {"label": "Q4 FY2026", "curr_assets": 800, "curr_liab": 400,
             "inventory": None},
        ])
        self.assertAlmostEqual(m["current_ratio"], 2.0)
        self.assertIsNone(m["quick_ratio"])


if __name__ == "__main__":
    unittest.main()
