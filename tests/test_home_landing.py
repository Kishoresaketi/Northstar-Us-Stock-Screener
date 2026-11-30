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

    def test_tagline_is_us_not_india(self):
        self.assertIn("for investors in the US", self.html)
        self.assertNotIn("for investors in India", self.html)

    def test_no_account_links(self):
        # Northstar has no accounts: no login or signup calls to action.
        self.assertNotIn("GET FREE ACCOUNT", self.html)
        self.assertNotIn(">LOGIN<", self.html)


if __name__ == "__main__":
    unittest.main()
