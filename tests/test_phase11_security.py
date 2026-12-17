#!/usr/bin/env python3
"""Phase 11 security fixes (current code only; NS-09 not run).

Pins: validated rate-limit identity + cost weighting + bucket eviction,
error responses never cacheable, fixed 404 messages (no exception
reflection), bounded upstream reads, bounded EDGAR price cache,
security headers (vercel.json + server.py), local-server static
allowlist / Host guard / pinned directory, and the .vercelignore
deployment surface.

Run:  python3 tests/test_phase11_security.py
"""
import gzip
import http.client
import io
import json
import os
import sys
import threading
import unittest
import urllib.error
import urllib.request
from collections import deque
from http.server import HTTPServer, ThreadingHTTPServer
from unittest.mock import patch

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)

import lib.edgar as edgar
import lib.validate as validate
import server
import api.financials as financials
import api.fundamentals as fundamentals
import api.quotes as quotes
import api.search as search


class FakeHandler:
    def __init__(self, headers=None, client_address=("203.0.113.9", 1234)):
        self.headers = headers or {}
        self.client_address = client_address


class ClientIpTests(unittest.TestCase):
    def test_valid_forwarded_ip_used_and_normalized(self):
        h = FakeHandler({"X-Forwarded-For": "198.51.100.7, 10.0.0.1"})
        self.assertEqual(validate.client_ip(h), "198.51.100.7")
        h = FakeHandler({"X-Forwarded-For": "2001:0db8:0000::1"})
        self.assertEqual(validate.client_ip(h), "2001:db8::1")

    def test_garbage_forwarded_falls_back_to_peer(self):
        for bad in ("not-an-ip", "<script>", "a" * 500, "1.2.3.4.5",
                    "example.com", ""):
            h = FakeHandler({"X-Forwarded-For": bad})
            self.assertEqual(validate.client_ip(h), "203.0.113.9", bad)

    def test_no_identity_is_shared_unknown_bucket(self):
        self.assertEqual(validate.client_ip(FakeHandler({}, None)), "unknown")
        h = FakeHandler({"X-Forwarded-For": "junk"}, ("junk", 1))
        self.assertEqual(validate.client_ip(h), "unknown")


class RateLimitTests(unittest.TestCase):
    def test_cost_weighting(self):
        buckets = {}
        h = FakeHandler()
        self.assertFalse(validate.rate_limited(buckets, h, 60, 60, cost=25, now=1000))
        self.assertFalse(validate.rate_limited(buckets, h, 60, 60, cost=25, now=1000))
        self.assertTrue(validate.rate_limited(buckets, h, 60, 60, cost=25, now=1000))
        self.assertFalse(validate.rate_limited(buckets, h, 60, 60, cost=10, now=1000))
        self.assertTrue(validate.rate_limited(buckets, h, 60, 60, cost=1, now=1000))
        # Window slides: after 61s the budget is back.
        self.assertFalse(validate.rate_limited(buckets, h, 60, 60, cost=60, now=1061))

    def test_batch_cost(self):
        self.assertEqual(validate.batch_cost(0, 5), 1)
        self.assertEqual(validate.batch_cost(1, 5), 1)
        self.assertEqual(validate.batch_cost(15, 5), 3)
        self.assertEqual(validate.batch_cost(25, 5), 5)
        self.assertEqual(validate.batch_cost(25, 2), 13)

    def test_eviction_is_expiry_then_oldest_never_clear_all(self):
        buckets = {}
        with patch.object(validate, "MAX_RATE_BUCKETS", 3):
            for i, ip in enumerate(("10.0.0.1", "10.0.0.2", "10.0.0.3")):
                h = FakeHandler({"X-Forwarded-For": ip})
                validate.rate_limited(buckets, h, 60, 60, now=1000 + i)
            # A fourth identity evicts only the oldest bucket.
            h = FakeHandler({"X-Forwarded-For": "10.0.0.4"})
            validate.rate_limited(buckets, h, 60, 60, now=1010)
            self.assertEqual(set(buckets), {"10.0.0.2", "10.0.0.3", "10.0.0.4"})
            # Expired buckets go first.
            h = FakeHandler({"X-Forwarded-For": "10.0.0.5"})
            validate.rate_limited(buckets, h, 60, 60, now=2000)
            self.assertEqual(set(buckets), {"10.0.0.5"})

    def test_garbage_forwarded_cannot_mint_buckets(self):
        buckets = {}
        for i in range(50):
            h = FakeHandler({"X-Forwarded-For": f"junk-{i}"})
            validate.rate_limited(buckets, h, 60, 60, now=1000)
        self.assertEqual(set(buckets), {"203.0.113.9"})


class BoundedReadTests(unittest.TestCase):
    def test_read_bounded(self):
        self.assertEqual(validate.read_bounded(io.BytesIO(b"abc"), 3), b"abc")
        with self.assertRaises(ValueError):
            validate.read_bounded(io.BytesIO(b"abcd"), 3)

    def test_read_json_bounded(self):
        self.assertEqual(validate.read_json_bounded(io.BytesIO(b'{"a":1}'), 100),
                         {"a": 1})
        with self.assertRaises(ValueError):
            validate.read_json_bounded(io.BytesIO(b'{"a":"' + b"x" * 200 + b'"}'), 100)

    def test_gzip_bomb_capped_on_decompressed_size(self):
        class Resp(io.BytesIO):
            headers = {"Content-Encoding": "gzip"}
        bomb = gzip.compress(b"x" * 1_000_000)
        self.assertLess(len(bomb), 5000)
        with self.assertRaises(ValueError):
            validate.read_maybe_gzip_bounded(Resp(bomb), 100_000, 10_000)
        ok = gzip.compress(b"hello" * 100)
        self.assertEqual(
            validate.read_maybe_gzip_bounded(Resp(ok), 100_000, 10_000),
            b"hello" * 100)

    def test_identity_body_capped(self):
        class Resp(io.BytesIO):
            headers = {}
        with self.assertRaises(ValueError):
            validate.read_maybe_gzip_bounded(Resp(b"x" * 100), 1000, 50)


class EdgarBoundTests(unittest.TestCase):
    def test_oversize_facts_raise_value_error_without_retry(self):
        calls = []

        class Resp(io.BytesIO):
            headers = {"Content-Encoding": "gzip"}
            def __enter__(self):
                return self
            def __exit__(self, *a):
                return None

        def fake_urlopen(request, timeout=None):
            calls.append(request.full_url)
            return Resp(gzip.compress(b"x" * 200_000_000))

        with patch.object(edgar.urllib.request, "urlopen", fake_urlopen), \
                patch.object(edgar.time, "sleep", lambda s: None):
            with self.assertRaises(ValueError):
                edgar._get_json("https://example.invalid/facts.json")
        self.assertEqual(len(calls), 1)

    def test_price_cache_bounded_fifo(self):
        payload = json.dumps({"chart": {"result": [{"meta": {
            "regularMarketPrice": 10.0, "chartPreviousClose": 9.0}}]}}).encode()

        class Resp(io.BytesIO):
            def __enter__(self):
                return self
            def __exit__(self, *a):
                return None

        edgar._price_cache.clear()
        try:
            with patch.object(edgar.urllib.request, "urlopen",
                              lambda request, timeout=None: Resp(payload)):
                for i in range(600):
                    edgar.live_price(f"S{i}")
            self.assertLessEqual(len(edgar._price_cache), 512)
            self.assertNotIn("S0", edgar._price_cache)  # oldest evicted
            self.assertIn("S599", edgar._price_cache)
        finally:
            edgar._price_cache.clear()


class HandlerCase(unittest.TestCase):
    module = None

    def setUp(self):
        self.module._rate_buckets.clear()
        self.server = HTTPServer(("127.0.0.1", 0), self.module.handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(
            target=lambda: self.server.serve_forever(poll_interval=0.05),
            daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    def get(self, path, headers=None):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, resp.headers, json.load(resp)
        except urllib.error.HTTPError as exc:
            return exc.code, exc.headers, json.load(exc)


class SearchCacheTests(HandlerCase):
    module = search

    def test_success_cacheable_errors_no_store(self):
        with patch.object(search, "search_companies", return_value=[]):
            status, headers, _ = self.get("/?q=apple")
        self.assertEqual((status, headers.get("Cache-Control")),
                         (200, "max-age=3600"))
        status, headers, _ = self.get("/?q=%3Cscript%3E")
        self.assertEqual((status, headers.get("Cache-Control")),
                         (400, "no-store"))
        with patch.object(search, "search_companies",
                          side_effect=TimeoutError("secret upstream detail")):
            status, headers, body = self.get("/?q=apple")
        self.assertEqual((status, headers.get("Cache-Control")),
                         (503, "no-store"))
        self.assertNotIn("secret", body["error"])

    def test_429_no_store(self):
        with patch.object(search, "search_companies", return_value=[]):
            for _ in range(search.RATE_LIMIT_MAX):
                self.get("/?q=apple")
            status, headers, _ = self.get("/?q=apple")
        self.assertEqual(status, 429)
        self.assertEqual(headers.get("Cache-Control"), "no-store")
        self.assertEqual(headers.get("Retry-After"), "60")


class FinancialsCacheTests(HandlerCase):
    module = financials

    def test_404_fixed_message_no_reflection_no_store(self):
        with patch.object(financials, "get_financials",
                          side_effect=ValueError("No SEC filings for NOPE; "
                                                 "internal path /srv/x")):
            status, headers, body = self.get("/?symbol=NOPE")
        self.assertEqual(status, 404)
        self.assertEqual(body, {"error": "No SEC filings for that ticker"})
        self.assertEqual(headers.get("Cache-Control"), "no-store")

    def test_success_cacheable_and_cost_two(self):
        with patch.object(financials, "get_financials",
                          return_value={"symbol": "AAPL"}):
            status, headers, _ = self.get("/?symbol=AAPL")
            self.assertEqual((status, headers.get("Cache-Control")),
                             (200, "max-age=3600"))
            # Cost 2 per call: 30 calls fit the 60/min budget.
            for _ in range(29):
                status, _, _ = self.get("/?symbol=AAPL")
                self.assertEqual(status, 200)
            status, headers, _ = self.get("/?symbol=AAPL")
        self.assertEqual(status, 429)
        self.assertEqual(headers.get("Cache-Control"), "no-store")


class BatchCostHandlerTests(HandlerCase):
    module = quotes

    def test_quotes_25_symbols_cost_five(self):
        symbols = ",".join(f"S{i}" for i in range(25))
        ok = ([{"symbol": "S0", "price": 1.0, "changePercent": 0.0}], [], 0, False)
        with patch.object(quotes, "get_quotes", return_value=ok):
            for _ in range(12):  # 12 x cost 5 = 60
                status, _, _ = self.get(f"/?symbols={symbols}")
                self.assertEqual(status, 200)
            status, headers, _ = self.get(f"/?symbols={symbols}")
        self.assertEqual(status, 429)
        self.assertEqual(headers.get("Cache-Control"), "no-store")


class FundamentalsCostTests(HandlerCase):
    module = fundamentals

    def test_fundamentals_cost_by_symbols(self):
        symbols = ",".join(f"S{i}" for i in range(25))  # cost 13
        ok = {"fundamentals": {}, "failed": [], "partial": False, "updatedAt": 0}
        with patch.object(fundamentals, "get_fundamentals", return_value=ok):
            for _ in range(4):  # 4 x 13 = 52
                status, _, _ = self.get(f"/?symbols={symbols}")
                self.assertEqual(status, 200)
            status, _, _ = self.get(f"/?symbols={symbols}")  # 52+13 > 60
        self.assertEqual(status, 429)


class QuietServer(server.Server):
    def log_message(self, *args):
        pass


class LocalServerTests(unittest.TestCase):
    def setUp(self):
        server._rate_buckets.clear()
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

    def get(self, path, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.request("GET", path, headers=headers or {})
        resp = conn.getresponse()
        body = resp.read()
        conn.close()
        return resp.status, dict(resp.getheaders()), body

    def test_security_headers(self):
        status, headers, _ = self.get("/")
        self.assertEqual(status, 200)
        self.assertIn("max-age=31536000", headers.get("Strict-Transport-Security", ""))
        self.assertIn("camera=()", headers.get("Permissions-Policy", ""))
        self.assertEqual(headers.get("Cross-Origin-Opener-Policy"), "same-origin")
        self.assertEqual(headers.get("Cross-Origin-Resource-Policy"), "same-origin")
        self.assertIn("default-src 'self'", headers.get("Content-Security-Policy", ""))
        self.assertNotIn("unsafe-inline", headers.get("Content-Security-Policy", ""))

    def test_non_runtime_paths_denied(self):
        for path in ("/.vercelignore", "/.git/config", "/backups/phase2-20261129-1830/app.js",
                     "/tests/test_server.py", "/docs/phase12-performance-notes.md",
                     "/server.py", "/api/quotes.py", "/lib/edgar.py",
                     "/scripts/build_static_data.py",
                     "/scripts/universe/all_listed.json",
                     "/data/", "/data/financials/", "/vendor/", "/SECURITY.md",
                     "/README.md", "/vercel.json", "/app.js~",
                     "/data/../server.py", "/%2e%2e/server.py"):
            status, headers, body = self.get(path)
            self.assertEqual(status, 404, path)
            self.assertEqual(headers.get("Cache-Control"), "no-store", path)
            self.assertEqual(json.loads(body), {"error": "Not found"}, path)

    def test_runtime_paths_allowed(self):
        for path in ("/", "/index.html", "/app.js?v=21", "/styles.css",
                     "/vendor/lucide.min.js", "/data/search-index.json"):
            status, _, _ = self.get(path)
            self.assertEqual(status, 200, path)

    def test_directory_pinned_not_cwd(self):
        old = os.getcwd()
        os.chdir("/tmp")
        try:
            status, _, body = self.get("/index.html")
        finally:
            os.chdir(old)
        self.assertEqual(status, 200)
        self.assertIn(b"Northstar", body)

    def test_non_loopback_host_rejected(self):
        status, _, body = self.get("/", headers={"Host": "evil.example.com"})
        self.assertEqual(status, 403)
        self.assertEqual(json.loads(body), {"error": "Forbidden"})
        status, _, _ = self.get("/", headers={"Host": "localhost:%d" % self.port})
        self.assertEqual(status, 200)

    def test_financials_404_fixed_no_reflection(self):
        with patch.object(server, "get_financials",
                          side_effect=ValueError("secret /srv/path detail")):
            status, headers, body = self.get("/api/financials?symbol=NOPE")
        self.assertEqual(status, 404)
        self.assertEqual(json.loads(body),
                         {"error": "No SEC filings for that ticker"})
        self.assertEqual(headers.get("Cache-Control"), "no-store")
        self.assertNotIn(b"secret", body)


class DeploymentSurfaceTests(unittest.TestCase):
    def test_vercel_json_headers_and_cache_rules_preserved(self):
        with open(os.path.join(ROOT, "vercel.json")) as fh:
            cfg = json.load(fh)
        headers = {h["key"]: h["value"] for h in cfg["headers"][0]["headers"]}
        self.assertIn("max-age=31536000", headers["Strict-Transport-Security"])
        self.assertIn("camera=()", headers["Permissions-Policy"])
        self.assertEqual(headers["Cross-Origin-Opener-Policy"], "same-origin")
        self.assertEqual(headers["Cross-Origin-Resource-Policy"], "same-origin")
        self.assertNotIn("unsafe-inline", headers["Content-Security-Policy"])
        # Phase 12 cache rules exactly as before.
        self.assertEqual(cfg["headers"][1], {
            "has": [{"key": "v", "type": "query"}],
            "headers": [{"key": "Cache-Control",
                         "value": "public, max-age=31536000, immutable"}],
            "source": "/(.*)\\.(js|css)"})
        self.assertEqual(cfg["headers"][2], {
            "headers": [{"key": "Cache-Control",
                         "value": "public, max-age=300, stale-while-revalidate=3600"}],
            "source": "/data/(fundamentals-summary|search-index)\\.json"})

    def test_vercelignore_surface(self):
        with open(os.path.join(ROOT, ".vercelignore")) as fh:
            lines = fh.read().splitlines()
        for excluded in ("backups/", "tests/", "docs/", "server.py",
                         "scripts/*", "data/quotes", "data/fundamentals",
                         "data/chart", "data/financials/*"):
            self.assertIn(excluded, lines)
        for kept in ("!scripts/universe/all_listed.json",
                     "!scripts/universe/universe.json"):
            self.assertIn(kept, lines)
        # Runtime surface is never excluded.
        for runtime in ("api/", "lib/", "index.html", "app.js", "vendor/"):
            self.assertNotIn(runtime, lines)
        # Financials selection still present (first-full-build contract).
        kept_financials = [l for l in lines if l.startswith("!data/financials/")]
        self.assertGreaterEqual(len(kept_financials), 517)
        # Generator carries the same exclusions.
        with open(os.path.join(ROOT, "scripts", "build_static_data.py")) as fh:
            generator = fh.read()
        for excluded in ("backups/", "tests/", "docs/", "scripts/*",
                         "!scripts/universe/all_listed.json"):
            self.assertIn(f'"{excluded}"', generator)

    def test_no_inline_style_attributes_in_generated_markup(self):
        for name in ("app.js", "profile.js"):
            with open(os.path.join(ROOT, name)) as fh:
                self.assertNotIn('style="', fh.read(), name)


if __name__ == "__main__":
    unittest.main()
