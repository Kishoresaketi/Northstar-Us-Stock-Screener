#!/usr/bin/env python3
"""Regression tests for Form 4 transaction parsing (Phase 3) and the
insider-transactions build script.

Run:  python3 tests/test_insider_transactions.py
  or: python3 -m unittest discover -s tests -v

No network access: the parser runs against a fixture Form 4 XML; the
build runs against a temporary insiders staging file, cache dir and
CIK map.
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
    <nonDerivativeTransaction>
      <securityTitle><value>Common Stock</value></securityTitle>
      <transactionDate><value>2026-09-15</value></transactionDate>
      <transactionCoding><transactionFormType>4</transactionFormType><transactionCode>P</transactionCode></transactionCoding>
      <transactionAmounts>
        <transactionShares><value>5000</value></transactionShares>
        <transactionPricePerShare><value>300.10</value></transactionPricePerShare>
        <transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode>
      </transactionAmounts>
      <postTransactionAmounts><sharesOwnedFollowingTransaction><value>3238843</value></sharesOwnedFollowingTransaction></postTransactionAmounts>
    </nonDerivativeTransaction>
    <nonDerivativeTransaction>
      <securityTitle><value>Common Stock</value></securityTitle>
      <transactionDate><value>2026-09-01</value></transactionDate>
      <transactionCoding><transactionFormType>4</transactionFormType><transactionCode>G</transactionCode></transactionCoding>
      <transactionAmounts>
        <transactionShares><value>1000</value></transactionShares>
        <transactionPricePerShare><value>0</value></transactionPricePerShare>
        <transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode>
      </transactionAmounts>
      <postTransactionAmounts><sharesOwnedFollowingTransaction><value>3233843</value></sharesOwnedFollowingTransaction></postTransactionAmounts>
    </nonDerivativeTransaction>
    <nonDerivativeTransaction>
      <securityTitle><value>Restricted Stock Units</value></securityTitle>
      <transactionDate><value>2026-08-01</value></transactionDate>
      <transactionCoding><transactionFormType>4</transactionFormType><transactionCode>A</transactionCode></transactionCoding>
      <transactionAmounts>
        <transactionShares><value>99999</value></transactionShares>
        <transactionPricePerShare><value>0</value></transactionPricePerShare>
        <transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode>
      </transactionAmounts>
    </nonDerivativeTransaction>
    <nonDerivativeHolding>
      <securityTitle><value>Common Stock</value></securityTitle>
      <postTransactionAmounts><sharesOwnedFollowingTransaction><value>3215700</value></sharesOwnedFollowingTransaction></postTransactionAmounts>
    </nonDerivativeHolding>
  </nonDerivativeTable>
  <derivativeTable>
    <derivativeTransaction>
      <securityTitle><value>Employee Stock Option</value></securityTitle>
      <transactionDate><value>2026-07-01</value></transactionDate>
      <transactionCoding><transactionFormType>4</transactionFormType><transactionCode>M</transactionCode></transactionCoding>
      <transactionAmounts>
        <transactionShares><value>88888</value></transactionShares>
        <transactionPricePerShare><value>50.00</value></transactionPricePerShare>
        <transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode>
      </transactionAmounts>
    </derivativeTransaction>
  </derivativeTable>
</ownershipDocument>
"""


class TestParseForm4Transactions(unittest.TestCase):
    def test_only_common_stock_transactions(self):
        txs = form4.parse_form4_transactions(FIXTURE_XML.encode(), "AAPL")
        self.assertEqual(len(txs), 3)
        # RSU rows and derivative-table rows never appear.
        self.assertNotIn(99999, [t["shares"] for t in txs])
        self.assertNotIn(88888, [t["shares"] for t in txs])

    def test_sale_row(self):
        txs = form4.parse_form4_transactions(FIXTURE_XML.encode(), "AAPL")
        sale = txs[0]
        self.assertEqual(sale["date"], "2026-10-02")
        self.assertEqual(sale["code"], "S")
        self.assertEqual(sale["label"], "Open-market sale")
        self.assertEqual(sale["side"], "sell")
        self.assertEqual(sale["shares"], 23143)
        self.assertAlmostEqual(sale["price"], 331.44)
        self.assertAlmostEqual(sale["value"], 23143 * 331.44)
        self.assertEqual(sale["shares_after"], 3215700)

    def test_purchase_row(self):
        txs = form4.parse_form4_transactions(FIXTURE_XML.encode(), "AAPL")
        buy = txs[1]
        self.assertEqual(buy["code"], "P")
        self.assertEqual(buy["label"], "Open-market purchase")
        self.assertEqual(buy["side"], "buy")
        self.assertEqual(buy["shares"], 5000)

    def test_gift_has_no_price(self):
        txs = form4.parse_form4_transactions(FIXTURE_XML.encode(), "AAPL")
        gift = txs[2]
        self.assertEqual(gift["code"], "G")
        self.assertEqual(gift["side"], "sell")
        # A zero price means no price was reported: never a $0 value.
        self.assertIsNone(gift["price"])
        self.assertIsNone(gift["value"])

    def test_bad_xml_returns_empty(self):
        self.assertEqual(form4.parse_form4_transactions(b"<not xml", "AAPL"), [])


class TestBuildInsiderTransactions(unittest.TestCase):
    def test_build_from_temp_staging(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = os.path.join(tmp, "form4-cache")
            os.makedirs(cache)
            accession = "0001140361-26-044773"
            with open(os.path.join(cache, accession + ".xml"), "wb") as fh:
                fh.write(FIXTURE_XML.encode())
            insiders = {
                "quarter": "2026-06-30",
                "entries": {
                    "AAPL": {
                        "top": [{
                            "name": "COOK TIMOTHY D", "cik": "1214156",
                            "shares": 3215700, "filing_date": "2026-10-05",
                            "accession": accession,
                        }],
                    },
                    "MSFT": {"top": []},
                },
            }
            insiders_path = os.path.join(tmp, "insiders.json")
            with open(insiders_path, "w", encoding="utf-8") as fh:
                json.dump(insiders, fh)
            cik_path = os.path.join(tmp, "cik-map.json")
            with open(cik_path, "w", encoding="utf-8") as fh:
                json.dump({"AAPL": {"cik": "320193", "name": "Apple Inc."}}, fh)
            out_path = os.path.join(tmp, "out.json")
            build_tx.INSIDERS_PATH = insiders_path
            build_tx.CACHE_DIR = cache
            build_tx.CIK_MAP_PATH = cik_path
            build_tx.OUT_PATH = out_path
            out, stats = build_tx.build()
            self.assertEqual(stats["transactions"], 3)
            self.assertEqual(stats["cache_miss"], 0)
            self.assertEqual(stats["issuer_mismatch"], 0)
            entry = out["entries"]["AAPL"]
            self.assertEqual(entry["count"], 3)
            # Newest first, with the owner attached.
            self.assertEqual(entry["transactions"][0]["date"], "2026-10-02")
            self.assertEqual(entry["transactions"][0]["owner"], "COOK TIMOTHY D")
            self.assertEqual(entry["transactions"][0]["code"], "S")
            # The ticker with no top owners gets no entry.
            self.assertNotIn("MSFT", out["entries"])
            self.assertTrue(os.path.exists(out_path))


if __name__ == "__main__":
    unittest.main()
