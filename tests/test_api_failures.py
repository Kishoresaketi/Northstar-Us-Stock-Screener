#!/usr/bin/env python3
"""Phase 12: API failure handling for every api/*.py handler.

Upstream timeouts, connection errors and malformed payloads must
become a clean JSON error (503, or the documented static fallback for
financials) — never a stack trace, a hung request or a wrong shape.
Injection-shaped symbols and queries are rejected before any upstream
call. No network: upstreams are monkeypatched and handlers run on an
ephemeral local port, same pattern as test_api_quotes.py.

Run:  python3 tests/test_api_failures.py
  or: python3 -m unittest discover -s tests -v
"""
import io
import json
import os
import sys
import threading
import unittest
import urllib.error
import urllib.request
from http.server import HTTPServer
from unittest.mock import patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import api.chart as chart
import api.financials as financials
import api.fundamentals as fundamentals
import api.quotes as quotes
import api.search as search


class HandlerCase(unittest.TestCase):
    module = None

    def setUp(self):
        self.module._rate_buckets.clear()
        self.server = HTTPServer(("127.0.0.1", 0), self.module.handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=lambda: self.server.serve_forever(poll_interval=0.05),
                                       daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    def get(self, path):
        """(status, headers, body) for 200s and HTTP errors alike."""
        try:
            with urllib.request.urlopen(
                    f"http://127.0.0.1:{self.port}{path}", timeout=10) as resp:
                return resp.status, resp.headers, json.load(resp)
        except urllib.error.HTTPError as exc:
            return exc.code, exc.headers, json.load(exc)

    def assert_clean_error(self, status, body, want_status):
        self.assertEqual(status, want_status)
        self.assertEqual(set(body), {"error"})
        self.assertIsInstance(body["error"], str)
        self.assertNotIn("Traceback", body["error"])


class ChartFailureTests(HandlerCase):
    module = chart

    def test_upstream_timeout_is_503(self):
        with patch.object(chart, "get_chart", side_effect=TimeoutError("slow")):
            status, headers, body = self.get("/?symbol=AAPL&range=1y")
        self.assert_clean_error(status, body, 503)
        self.assertEqual(headers.get("Cache-Control"), "no-store")

    def test_upstream_connection_error_is_503(self):
        with patch.object(chart, "get_chart",
                          side_effect=urllib.error.URLError("down")):
            status, _, body = self.get("/?symbol=AAPL&range=1y")
        self.assert_clean_error(status, body, 503)

    def _fake_upstream(self, payload_bytes):
        fake = io.BytesIO(payload_bytes)
        fake.__enter__ = lambda s: s
        fake.__exit__ = lambda s, *a: None
        return fake

    def test_malformed_upstream_payload_raises_for_handler_503(self):
        # Yahoo shape drift: result missing entirely. get_chart raises;
        # the handler's blanket except turns it into the 503 above.
        # (Direct call: patching urllib.request.urlopen would also
        # patch this test's own HTTP client.)
        payload = json.dumps({"chart": {"result": None}}).encode()
        with patch.object(chart.urllib.request, "urlopen",
                          return_value=self._fake_upstream(payload)):
            with self.assertRaises((TypeError, KeyError, IndexError)):
                chart.get_chart("AAPL", "1y")

    def test_non_json_upstream_raises_for_handler_503(self):
        with patch.object(chart.urllib.request, "urlopen",
                          return_value=self._fake_upstream(
                              b"<html>rate limited</html>")):
            with self.assertRaises(ValueError):
                chart.get_chart("AAPL", "1y")

    def test_injection_shaped_symbol_rejected_before_upstream(self):
        with patch.object(chart, "get_chart") as upstream:
            for path in ("/?symbol=AAPL%26range%3Dmax&range=1y",
                         "/?symbol=..%2F..%2Fetc&range=1y",
                         "/?symbol=%3Cscript%3E&range=1y",
                         "/?symbol=AAPL&range=1y%3BDROP"):
                status, _, body = self.get(path)
                self.assert_clean_error(status, body, 400)
        upstream.assert_not_called()

    def test_missing_symbol_and_bad_range_are_400(self):
        for path in ("/?range=1y", "/?symbol=AAPL&range=99y", "/"):
            status, _, body = self.get(path)
            self.assert_clean_error(status, body, 400)

    def test_rate_limit_is_429_with_retry_after(self):
        body_ok = {"symbol": "AAPL", "range": "1y", "points": []}
        with patch.object(chart, "get_chart", return_value=body_ok):
            for _ in range(chart.RATE_LIMIT_MAX):
                status, _, _ = self.get("/?symbol=AAPL&range=1y")
                self.assertEqual(status, 200)
            status, headers, body = self.get("/?symbol=AAPL&range=1y")
        self.assert_clean_error(status, body, 429)
        self.assertEqual(headers.get("Retry-After"), "60")


class QuotesFailureTests(HandlerCase):
    module = quotes

    def setUp(self):
        super().setUp()
        quotes._cache.update({"timestamp": 0, "symbols": "", "quotes": [],
                              "failed": []})

    def test_all_upstream_timeouts_are_503(self):
        with patch.object(quotes, "get_quote",
                          side_effect=TimeoutError("slow")):
            status, headers, body = self.get("/?symbols=AAPL,MSFT")
        self.assert_clean_error(status, body, 503)
        self.assertEqual(headers.get("Cache-Control"), "no-store")

    def test_zero_previous_close_fails_one_symbol_not_the_batch(self):
        def fake_quote(symbol):
            if symbol == "ZERO":
                # previousClose 0: division by zero in get_quote.
                raise ZeroDivisionError("float division by zero")
            return {"symbol": symbol, "price": 10.0, "changePercent": 1.0}
        with patch.object(quotes, "get_quote", side_effect=fake_quote):
            status, _, body = self.get("/?symbols=AAPL,ZERO")
        self.assertEqual(status, 200)
        self.assertEqual(body["failed"], ["ZERO"])
        self.assertTrue(body["partial"])

    def test_malformed_symbols_dropped_never_fetched(self):
        fetched = []
        def fake_quote(symbol):
            fetched.append(symbol)
            return {"symbol": symbol, "price": 1.0, "changePercent": 0.0}
        with patch.object(quotes, "get_quote", side_effect=fake_quote):
            status, _, body = self.get(
                "/?symbols=AAPL,%3Cscript%3E,BRK.B,../../etc")
        self.assertEqual(status, 200)
        self.assertEqual(sorted(fetched), ["AAPL", "BRK.B"])

    def test_no_valid_symbols_is_400(self):
        status, _, body = self.get("/?symbols=%3C%3E,%2F%2F")
        self.assert_clean_error(status, body, 400)

    def test_too_many_symbols_is_400(self):
        symbols = ",".join(f"S{i}" for i in range(26))
        status, _, body = self.get(f"/?symbols={symbols}")
        self.assert_clean_error(status, body, 400)


class FundamentalsFailureTests(HandlerCase):
    module = fundamentals

    def test_all_fail_is_503(self):
        with patch.object(fundamentals, "_one",
                          side_effect=TimeoutError("edgar slow")):
            status, _, body = self.get("/?symbols=AAPL")
        self.assert_clean_error(status, body, 503)

    def test_partial_failure_reported(self):
        def fake_one(symbol):
            if symbol == "FAIL":
                raise ValueError("no filings")
            return {"symbol": symbol, "cap": 1}
        with patch.object(fundamentals, "_one", side_effect=fake_one):
            status, _, body = self.get("/?symbols=AAPL,FAIL")
        self.assertEqual(status, 200)
        self.assertEqual(body["failed"], ["FAIL"])
        self.assertTrue(body["partial"])
        self.assertIn("AAPL", body["fundamentals"])


class FinancialsFailureTests(HandlerCase):
    module = financials

    def test_unknown_ticker_is_404(self):
        with patch.object(financials, "get_financials",
                          side_effect=ValueError("Unknown ticker: NOPE")):
            status, _, body = self.get("/?symbol=NOPE")
        self.assert_clean_error(status, body, 404)

    def test_transient_failure_without_static_is_503(self):
        with patch.object(financials, "get_financials",
                          side_effect=TimeoutError("slow")):
            status, _, body = self.get("/?symbol=AAPL")
        self.assert_clean_error(status, body, 503)

    def test_transient_failure_serves_static_fallback(self):
        static = {"symbol": "AAPL", "metrics": {"cap": 1}}
        with patch.object(financials, "_get_financials_live",
                          side_effect=urllib.error.URLError("down")), \
             patch.object(financials, "_static_financials",
                          return_value=dict(static)):
            status, _, body = self.get("/?symbol=AAPL")
        self.assertEqual(status, 200)
        self.assertIn("Static build", body["source"])

    def test_unknown_ticker_never_serves_static(self):
        with patch.object(financials, "_get_financials_live",
                          side_effect=ValueError("Unknown ticker")), \
             patch.object(financials, "_static_financials") as static:
            status, _, body = self.get("/?symbol=NOPE")
        self.assert_clean_error(status, body, 404)
        static.assert_not_called()

    def test_injection_shaped_symbol_is_400(self):
        with patch.object(financials, "get_financials") as upstream:
            status, _, body = self.get("/?symbol=AAPL%27OR%271%27%3D%271")
        self.assert_clean_error(status, body, 400)
        upstream.assert_not_called()


class SearchFailureTests(HandlerCase):
    module = search

    def test_upstream_failure_is_503(self):
        with patch.object(search, "search_companies",
                          side_effect=TimeoutError("sec slow")):
            status, _, body = self.get("/?q=apple")
        self.assert_clean_error(status, body, 503)

    def test_injection_shaped_query_is_400(self):
        with patch.object(search, "search_companies") as upstream:
            for path in ("/?q=%3Cscript%3E", "/?q=a%3BDROP%20TABLE",
                         "/?q=" + "a" * 51, "/?q="):
                status, _, body = self.get(path)
                self.assert_clean_error(status, body, 400)
        upstream.assert_not_called()

    def test_real_company_punctuation_accepted(self):
        with patch.object(search, "search_companies",
                          return_value=[{"symbol": "T", "name": "AT&T"}]):
            status, _, body = self.get("/?q=AT%26T")
        self.assertEqual(status, 200)
        self.assertEqual(body["results"][0]["symbol"], "T")


if __name__ == "__main__":
    unittest.main()
