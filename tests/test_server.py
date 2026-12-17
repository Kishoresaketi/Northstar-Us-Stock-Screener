#!/usr/bin/env python3
"""Integration tests for server.py (audit L2).

Exercises the real local server on an ephemeral port: shared validation
(lib/validate.py) on every endpoint, security headers on API and static
responses, and failed/partial reporting on /api/quotes.

No network access to Yahoo: server.get_quote / get_chart are
monkeypatched. /api/search reads the local data/search-index.json.

Run:  python3 tests/test_server.py
  or: python3 -m unittest discover -s tests -v
"""
import json
import os
import sys
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest.mock import patch

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)

import server


class QuietServer(server.Server):
    def log_message(self, *args):
        pass


def fake_quote(symbol):
    if symbol == "FAIL":
        raise ValueError("No quote data returned")
    return {"symbol": symbol, "price": 100.0, "changePercent": 1.0}


class ServerTests(unittest.TestCase):
    def setUp(self):
        self._old_cwd = os.getcwd()
        os.chdir(ROOT)
        server.quote_cache.update({"timestamp": 0, "symbols": "",
                                   "quotes": [], "failed": []})
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), QuietServer)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever,
                                       daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)
        os.chdir(self._old_cwd)

    def _get(self, path):
        url = f"http://127.0.0.1:{self.port}{path}"
        try:
            with urllib.request.urlopen(url, timeout=10) as resp:
                return resp.status, dict(resp.headers), resp.read()
        except urllib.error.HTTPError as exc:
            return exc.code, dict(exc.headers), exc.read()

    def test_search_valid_query(self):
        status, headers, body = self._get("/api/search?q=apple")
        self.assertEqual(status, 200)
        self.assertIn("results", json.loads(body))
        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(headers.get("X-Frame-Options"), "DENY")

    def test_search_rejects_empty_and_overlong(self):
        status, _h, _b = self._get("/api/search?q=")
        self.assertEqual(status, 400)
        status, _h, _b = self._get("/api/search?q=" + "x" * 51)
        self.assertEqual(status, 400)

    def test_financials_rejects_invalid_symbol(self):
        status, _h, _b = self._get("/api/financials?symbol=AAPL!")
        self.assertEqual(status, 400)

    def test_fundamentals_rejects_too_many_symbols(self):
        symbols = ",".join(f"S{i}" for i in range(26))
        status, _h, _b = self._get(f"/api/fundamentals?symbols={symbols}")
        self.assertEqual(status, 400)

    def test_chart_accepts_dotted_symbol(self):
        with patch.object(server, "get_chart", return_value=[[1, 2.0]]):
            status, _h, body = self._get(
                "/api/chart?symbol=BRK.B&range=1y")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), [[1, 2.0]])

    def test_chart_accepts_1d_range(self):
        with patch.object(server, "get_chart", return_value={"points": [[1, 2.0], [301, 2.1]]}):
            status, _h, body = self._get("/api/chart?symbol=AMZN&range=1d")
        self.assertEqual(status, 200)
        self.assertEqual(len(json.loads(body)["points"]), 2)

    def test_chart_1d_uses_intraday_interval(self):
        # Both get_chart copies (api/chart.py for Vercel, server.py for
        # local) must ask Yahoo for 5-minute points on 1d and daily
        # points on longer ranges; the old code forced interval=1d,
        # so a 1-day chart could never render intraday.
        import io
        from api import chart as chart_api
        payload = {"chart": {"result": [{
            "timestamp": [1000, 1300],
            "indicators": {"quote": [{"close": [260.0, 261.0]}]},
            "meta": {"regularMarketPrice": 261.0},
        }]}}
        for module in (chart_api, server):
            for period, interval in (("1d", "interval=5m"), ("1y", "interval=1d")):
                seen = {}
                def fake_urlopen(request, timeout=None):
                    seen["url"] = request.full_url
                    return io.BytesIO(json.dumps(payload).encode())
                with patch.object(module.urllib.request, "urlopen", fake_urlopen):
                    out = module.get_chart("AMZN", period)
                self.assertIn(f"range={period}", seen["url"])
                self.assertIn(interval, seen["url"])
                self.assertEqual(out["points"], [[1000, 260.0], [1300, 261.0]])
                self.assertEqual(out["interval"], interval.split("=")[1])

    def test_quotes_reports_failed(self):
        with patch.object(server, "get_quote", side_effect=fake_quote):
            status, _h, body = self._get("/api/quotes?symbols=AAPL,FAIL")
        self.assertEqual(status, 200)
        data = json.loads(body)
        self.assertEqual([q["symbol"] for q in data["quotes"]], ["AAPL"])
        self.assertEqual(data["failed"], ["FAIL"])
        self.assertTrue(data["partial"])

    def test_static_file_has_security_headers(self):
        status, headers, _b = self._get("/")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(headers.get("X-Frame-Options"), "DENY")
        self.assertIn("Content-Security-Policy", headers)
        self.assertIn("default-src 'self'", headers["Content-Security-Policy"])


if __name__ == "__main__":
    unittest.main()
