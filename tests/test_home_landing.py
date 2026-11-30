#!/usr/bin/env python3
"""Regression tests for the home landing page (Phase 11): the first page
is a company search, and a company opens its profile only when picked.
Verifies the markup, the default view, and that every "Or analyse" chip
is a real company in the S&P 500 / Nasdaq-100 universe.

Run:  python3 tests/test_home_landing.py
  or: python3 -m unittest discover -s tests -v
"""
import json
import os
import re
import sys
import unittest

ROOT = os.path.join(os.path.dirname(__file__), "..")


class TestHomeLanding(unittest.TestCase):
    def setUp(self):
        with open(os.path.join(ROOT, "index.html"), encoding="utf-8") as fh:
            self.html = fh.read()
        with open(os.path.join(ROOT, "data", "search-index.json"), encoding="utf-8") as fh:
            self.universe = {entry["symbol"] for entry in json.load(fh)}

    def test_home_view_is_the_default(self):
        self.assertIn('id="homeView"', self.html)
        # The screener is hidden until the user navigates to it.
        self.assertRegex(self.html, r'<main id="screenerMain" hidden>')
        self.assertIn('id="navHome"', self.html)
        self.assertIn('<a class="active" href="#home" id="navHome">Home</a>', self.html)

    def test_home_search_elements_exist(self):
        for element in ["homeSearchForm", "homeSearchInput", "homeSearchResults",
                        "homeSearchMessage", "homeChips"]:
            self.assertIn(f'id="{element}"', self.html, element)

    def test_chips_are_real_universe_companies(self):
        chips = re.findall(r'data-symbol="([A-Z0-9.\-]+)"', self.html)
        home_chips = chips[:10]
        self.assertEqual(len(home_chips), 10)
        for symbol in home_chips:
            self.assertIn(symbol, self.universe, f"chip {symbol} is not in the universe")
        # The chip set is the Figma Northstar 2.0 set, except SOFI: SoFi
        # is in neither the S&P 500 nor the Nasdaq-100, so it has no data
        # in this app and its chip would open nothing. HOOD (Robinhood)
        # takes its place — same retail-fintech popularity, in universe.
        self.assertEqual(set(home_chips),
                         {"NVDA", "MSFT", "AMZN", "META", "AMD",
                          "TSLA", "AVGO", "PLTR", "HOOD", "MU"})

    def test_figma_hero_copy(self):
        # The Figma Northstar 2.0 hero copy, adopted Nov 29.
        self.assertIn("US EQUITY RESEARCH, WITHOUT THE NOISE", self.html)
        self.assertIn("Find your next great investment.", self.html)
        self.assertIn("Screen thousands of US stocks", self.html)
        self.assertIn("Popular US stocks", self.html)
        self.assertNotIn("for investors in India", self.html)

    def test_no_account_links(self):
        # Northstar has no accounts: no login or signup calls to action.
        self.assertNotIn("GET FREE ACCOUNT", self.html)
        self.assertNotIn(">LOGIN<", self.html)


if __name__ == "__main__":
    unittest.main()
