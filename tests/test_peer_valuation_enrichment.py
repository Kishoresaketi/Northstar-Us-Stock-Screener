#!/usr/bin/env python3
"""Tests for scripts/enrich_peer_valuation.py (Phase 5 batch 5a): the
peer entries in the static financials files gain EV/EBITDA, price/FCF
and price/sales from each peer's own stored metrics block — nothing
invented, nothing else touched.

Run:  python3 tests/test_peer_valuation_enrichment.py
  or: python3 -m unittest discover -s tests -v

No network access and no writes to data/: only the pure
enrich_peer_entries() function is exercised here.
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

from enrich_peer_valuation import enrich_peer_entries, ENRICH_KEYS


class TestEnrichPeerEntries(unittest.TestCase):
    def setUp(self):
        self.metrics = {
            "MSFT": {"pe": 27.0, "ev_ebitda": 19.2, "pfcf": 64.2, "ps": 11.1},
            "NVDA": {"pe": 19.5, "ev_ebitda": None, "pfcf": 30.0, "ps": 8.0},
            "LOSS": {"pe": None, "ev_ebitda": None, "pfcf": None, "ps": 2.5},
        }

    def test_adds_the_three_multiples(self):
        peers = [{"symbol": "MSFT", "name": "MICROSOFT CORP", "pe": 27.0}]
        new_peers, changed = enrich_peer_entries(peers, self.metrics)
        self.assertEqual(changed, 1)
        self.assertEqual(new_peers[0]["ev_ebitda"], 19.2)
        self.assertEqual(new_peers[0]["pfcf"], 64.2)
        self.assertEqual(new_peers[0]["ps"], 11.1)

    def test_missing_multiple_stays_none(self):
        peers = [{"symbol": "NVDA", "name": "NVIDIA CORP", "pe": 19.5}]
        new_peers, changed = enrich_peer_entries(peers, self.metrics)
        self.assertEqual(changed, 1)
        self.assertIsNone(new_peers[0]["ev_ebitda"])
        self.assertEqual(new_peers[0]["pfcf"], 30.0)

    def test_peer_with_no_stored_file_gets_nones(self):
        peers = [{"symbol": "XXXX", "name": "Unknown Co", "pe": 12.0}]
        new_peers, changed = enrich_peer_entries(peers, self.metrics)
        self.assertEqual(changed, 1)
        for key in ENRICH_KEYS:
            self.assertIsNone(new_peers[0][key])

    def test_other_keys_untouched(self):
        peers = [{"symbol": "MSFT", "name": "MICROSOFT CORP", "pe": 27.0,
                  "roe": 0.32, "cap": 1000}]
        new_peers, _ = enrich_peer_entries(peers, self.metrics)
        self.assertEqual(new_peers[0]["pe"], 27.0)
        self.assertEqual(new_peers[0]["roe"], 0.32)
        self.assertEqual(new_peers[0]["cap"], 1000)
        self.assertEqual(new_peers[0]["name"], "MICROSOFT CORP")

    def test_idempotent_second_run(self):
        peers = [{"symbol": "MSFT", "pe": 27.0},
                 {"symbol": "NVDA", "pe": 19.5}]
        once, changed_once = enrich_peer_entries(peers, self.metrics)
        twice, changed_twice = enrich_peer_entries(once, self.metrics)
        self.assertEqual(changed_twice, 0)
        self.assertEqual(once, twice)

    def test_empty_peer_list(self):
        new_peers, changed = enrich_peer_entries([], self.metrics)
        self.assertEqual(new_peers, [])
        self.assertEqual(changed, 0)

    def test_all_three_keys_are_the_enrichment(self):
        self.assertEqual(ENRICH_KEYS, ("ev_ebitda", "pfcf", "ps"))


if __name__ == "__main__":
    unittest.main()
