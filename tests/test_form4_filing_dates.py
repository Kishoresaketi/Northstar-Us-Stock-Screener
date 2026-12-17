#!/usr/bin/env python3
"""Phase 6 batch 6a: Form 4 filing dates in the pipeline.

The Form 4 XML carries transaction dates only; the filing date lives
in the EDGAR filing index (efts file_date). These tests cover the
fixture-level plumbing: parse_form4_transactions stamping
filing_date/accession, filing_index_from_hits, the build script's
filing-index loading, and a temp-cache build with and without an
index. No network: enumerate_filing_index is exercised with
enumerate_filings monkeypatched.

Run:  python3 tests/test_form4_filing_dates.py
  or: python3 -m unittest discover -s tests -v
"""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.form4 as form4
import scripts.build_insider_transactions as build_tx

FIXTURE_XML = """<?xml version="1.0"?>
<ownershipDocument xmlns="http://www.sec.gov/edgar/document/four">
  <issuer>
    <issuerCik>320193</issuerCik>
    <issuerName>APPLE INC</issuerName>
    <issuerTradingSymbol>AAPL</issuerTradingSymbol>
  </issuer>
  <reportingOwner>
    <reportingOwnerId><rptOwnerCik>1214156</rptOwnerCik><rptOwnerName>COOK TIMOTHY D</rptOwnerName></reportingOwnerId>
  </reportingOwner>
  <nonDerivativeTable>
    <nonDerivativeTransaction>
      <securityTitle><value>Common Stock</value></securityTitle>
      <transactionDate><value>2026-10-02</value></transactionDate>
      <transactionCoding><transactionFormType>4</transactionFormType><transactionCode>S</transactionCode></transactionCoding>
      <transactionAmounts>
        <transactionShares><value>23143</value></transactionShares>
        <transactionPricePerShare><value>331.44</value></transactionPricePerShare>
        <transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode>
      </transactionAmounts>
      <postTransactionAmounts><sharesOwnedFollowingTransaction><value>3215700</value></sharesOwnedFollowingTransaction></postTransactionAmounts>
    </nonDerivativeTransaction>
  </nonDerivativeTable>
</ownershipDocument>
"""
ACCESSION = "0001140361-26-044773"


class TestParseFilingDate(unittest.TestCase):
    def test_filing_date_stamped_separately(self):
        txs = form4.parse_form4_transactions(
            FIXTURE_XML.encode(), "AAPL",
            filing_date="2026-10-06", accession=ACCESSION)
        self.assertEqual(len(txs), 1)
        # Transaction date and filing date are different dates, kept apart.
        self.assertEqual(txs[0]["date"], "2026-10-02")
        self.assertEqual(txs[0]["filing_date"], "2026-10-06")
        self.assertEqual(txs[0]["accession"], ACCESSION)

    def test_unknown_filing_date_stays_none(self):
        txs = form4.parse_form4_transactions(FIXTURE_XML.encode(), "AAPL")
        self.assertIsNone(txs[0]["filing_date"])
        self.assertIsNone(txs[0]["accession"])
        # Never inferred from the transaction date.
        self.assertNotEqual(txs[0]["filing_date"], txs[0]["date"])


class TestFilingIndexFromHits(unittest.TestCase):
    def test_folds_per_owner_hits(self):
        hits = [
            {"owner_cik": "1", "adsh": ACCESSION, "file_date": "2026-10-06"},
            {"owner_cik": "2", "adsh": ACCESSION, "file_date": "2026-10-06"},
            {"owner_cik": "1", "adsh": "0000000000-26-000002",
             "file_date": "2026-09-01"},
        ]
        self.assertEqual(form4.filing_index_from_hits(hits),
                         {ACCESSION: "2026-10-06",
                          "0000000000-26-000002": "2026-09-01"})

    def test_missing_dates_skipped(self):
        hits = [{"adsh": "a", "file_date": ""}, {"adsh": "b"},
                {"file_date": "2026-01-01"}, {}]
        self.assertEqual(form4.filing_index_from_hits(hits), {})
        self.assertEqual(form4.filing_index_from_hits(None), {})


class TestBuildWithFilingIndex(unittest.TestCase):
    def _run_build(self, tmp, filing_index):
        cache = os.path.join(tmp, "form4-cache")
        os.makedirs(cache)
        with open(os.path.join(cache, ACCESSION + ".xml"), "wb") as fh:
            fh.write(FIXTURE_XML.encode())
        cik_path = os.path.join(tmp, "cik-map.json")
        with open(cik_path, "w", encoding="utf-8") as fh:
            json.dump({"AAPL": {"cik": "320193", "name": "Apple Inc."}}, fh)
        saved = (build_tx.CACHE_DIR, build_tx.CIK_MAP_PATH, build_tx.OUT_PATH)
        build_tx.CACHE_DIR = cache
        build_tx.CIK_MAP_PATH = cik_path
        build_tx.OUT_PATH = os.path.join(tmp, "out.json")
        try:
            return build_tx.build(filing_index=filing_index)
        finally:
            (build_tx.CACHE_DIR, build_tx.CIK_MAP_PATH,
             build_tx.OUT_PATH) = saved

    def test_build_stamps_filing_date_from_index(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, stats = self._run_build(tmp, {ACCESSION: "2026-10-06"})
            tx = out["entries"]["AAPL"]["transactions"][0]
            self.assertEqual(tx["date"], "2026-10-02")
            self.assertEqual(tx["filing_date"], "2026-10-06")
            self.assertEqual(tx["accession"], ACCESSION)
            self.assertEqual(stats["filing_dates_known"], 1)

    def test_build_without_index_keeps_null(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, stats = self._run_build(tmp, None)
            tx = out["entries"]["AAPL"]["transactions"][0]
            self.assertIsNone(tx["filing_date"])
            self.assertEqual(tx["accession"], ACCESSION)
            self.assertEqual(stats["filing_dates_known"], 0)

    def test_load_filing_index_shapes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "index.json")
            with open(path, "w", encoding="utf-8") as fh:
                json.dump({ACCESSION: "2026-10-06",
                           "b": {"filing_date": "2026-09-01"},
                           "c": {"filing_date": None},
                           "d": ""}, fh)
            self.assertEqual(build_tx.load_filing_index(path),
                             {ACCESSION: "2026-10-06", "b": "2026-09-01"})

    def test_enumerate_filing_index_monkeypatched(self):
        calls = []

        def fake_enumerate(cik, start=None, end=None):
            calls.append(cik)
            return [{"owner_cik": "1", "adsh": ACCESSION,
                     "file_date": "2026-10-06"}]

        original = form4.enumerate_filings
        form4.enumerate_filings = fake_enumerate
        try:
            # GOOG/GOOGL share a CIK: enumerated once.
            index = build_tx.enumerate_filing_index(
                {"AAPL": {"cik": "320193"}, "GOOG": {"cik": "1652044"},
                 "GOOGL": {"cik": "1652044"}})
        finally:
            form4.enumerate_filings = original
        self.assertEqual(index, {ACCESSION: "2026-10-06"})
        self.assertEqual(sorted(calls), ["1652044", "320193"])


if __name__ == "__main__":
    unittest.main()
