#!/usr/bin/env python3
"""Regression tests for api/quotes.py failed/partial reporting (audit L3).

No network access: api.quotes.get_quote is monkeypatched, and the
handler is exercised through a real HTTP server on an ephemeral port.

Run:  python3 tests/test_api_quotes.py
  or: python3 -m unittest discover -s tests -v
"""
import json
import os
import sys
import threading
import unittest
import urllib.request
from http.server import HTTPServer
from unittest.mock import patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import api.quotes as quotes


def fake_quote(symbol):
    if symbol == "FAIL":
        raise ValueError("No quote data returned")
    return {"symbol": symbol, "price": 100.0, "changePercent": 1.0}


class GetQuotesTests(unittest.TestCase):
    def setUp(self):
        quotes._cache.update({"timestamp": 0, "symbols": "", "quotes": [],
                              "failed": []})

    def test_failed_symbol_listed_not_dropped(self):
        with patch.object(quotes, "get_quote", side_effect=fake_quote):
            result, failed, _updated, cached = quotes.get_quotes(
                ["AAPL", "FAIL"])
        self.assertEqual([q["symbol"] for q in result], ["AAPL"])
        self.assertEqual(failed, ["FAIL"])
        self.assertFalse(cached)

    def test_all_fail_raises(self):
        with patch.object(quotes, "get_quote", side_effect=fake_quote):
            with self.assertRaises(RuntimeError):
                quotes.get_quotes(["FAIL"])

    def test_cache_hit_returns_failed_too(self):
        with patch.object(quotes, "get_quote", side_effect=fake_quote):
            quotes.get_quotes(["AAPL", "FAIL"])
            result, failed, _updated, cached = quotes.get_quotes(
                ["AAPL", "FAIL"])
        self.assertTrue(cached)
        self.assertEqual(failed, ["FAIL"])
        self.assertEqual([q["symbol"] for q in result], ["AAPL"])


class HandlerTests(unittest.TestCase):
    def setUp(self):
        quotes._cache.update({"timestamp": 0, "symbols": "", "quotes": [],
                              "failed": []})
        self.server = HTTPServer(("127.0.0.1", 0), quotes.handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever,
                                       daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    def _get(self, path):
        with urllib.request.urlopen(
                f"http://127.0.0.1:{self.port}{path}", timeout=10) as resp:
            return resp.status, json.load(resp)

    def test_handler_reports_partial(self):
        with patch.object(quotes, "get_quote", side_effect=fake_quote):
            status, body = self._get("/?symbols=AAPL,FAIL")
        self.assertEqual(status, 200)
        self.assertEqual([q["symbol"] for q in body["quotes"]], ["AAPL"])
        self.assertEqual(body["failed"], ["FAIL"])
        self.assertTrue(body["partial"])

    def test_handler_rejects_too_many_symbols(self):
        symbols = ",".join(f"S{i}" for i in range(26))
        try:
            self._get(f"/?symbols={symbols}")
        except urllib.error.HTTPError as exc:
            self.assertEqual(exc.code, 400)
        else:
            self.fail("expected HTTP 400")


if __name__ == "__main__":
    unittest.main()
