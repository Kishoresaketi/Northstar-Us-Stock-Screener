#!/usr/bin/env python3
"""P0 audit A: api/chat.py hardening, api/volume_scan.py cost/count
validation, server.py local parity (/api/chat, /api/volume_scan,
static allowlist). No network: upstreams monkeypatched, handlers on
ephemeral ports. Run: python3 -m unittest tests.test_p0_audit_a
"""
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

import api.chat as chat
import api.volume_scan as volume_scan
import server as local_server


class ServerCase(unittest.TestCase):
    handler = None

    def setUp(self):
        self.server = HTTPServer(("127.0.0.1", 0), self.handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(
            target=lambda: self.server.serve_forever(poll_interval=0.05),
            daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    def request(self, path, body=None, headers=None, method=None):
        data = body.encode() if isinstance(body, str) else body
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", data=data,
            headers=headers or {}, method=method)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, resp.headers, json.load(resp)
        except urllib.error.HTTPError as exc:
            return exc.code, exc.headers, json.load(exc)


class ChatHandlerTests(ServerCase):
    handler = chat.handler

    def setUp(self):
        chat._rate_buckets.clear()
        super().setUp()

    def post(self, body, headers=None):
        merged = {"Content-Type": "application/json"}
        merged.update(headers or {})
        return self.request("/", body=body, headers=merged, method="POST")

    def test_deterministic_without_key(self):
        with patch.dict(os.environ, {"NORTHSTAR_LLM_API_KEY": ""}):
            status, headers, body = self.post(
                json.dumps({"question": "why?", "answer": "cited [AAOI]"}))
        self.assertEqual(status, 200)
        self.assertEqual(body, {"mode": "deterministic", "answer": "cited [AAOI]"})
        self.assertEqual(headers.get("Cache-Control"), "no-store")

    def test_bad_bodies_are_clean_4xx(self):
        cases = [
            ("not json", 400),
            (json.dumps(["list"]), 400),
            (json.dumps({"question": 5, "answer": "x"}), 400),
            (json.dumps({"question": "x" * 2001, "answer": "x"}), 413),
            (json.dumps({"question": "x", "answer": "x" * 20001}), 413),
            ("x" * (chat.MAX_BODY_BYTES + 1), 413),
        ]
        for body, want in cases:
            chat._rate_buckets.clear()
            status, _, payload = self.post(body)
            self.assertEqual(status, want, body[:40])
            self.assertIn("error", payload)
            self.assertNotIn("Traceback", payload["error"])

    def test_non_json_content_type_rejected(self):
        # A cross-site form/text POST must not trigger a paid LLM call.
        status, _, _ = self.request("/", body="question=x",
                                    headers={"Content-Type": "text/plain"},
                                    method="POST")
        self.assertEqual(status, 415)

    def test_cross_origin_rejected(self):
        status, _, _ = self.post(json.dumps({"question": "q", "answer": "a"}),
                                 headers={"Origin": "https://evil.example"})
        self.assertEqual(status, 403)

    def test_rate_limited(self):
        with patch.dict(os.environ, {"NORTHSTAR_LLM_API_KEY": ""}):
            for _ in range(chat.RATE_LIMIT_MAX):
                status, _, _ = self.post(json.dumps({"question": "q", "answer": "a"}))
                self.assertEqual(status, 200)
            status, headers, _ = self.post(json.dumps({"question": "q", "answer": "a"}))
        self.assertEqual(status, 429)
        self.assertEqual(headers.get("Retry-After"), "60")

    def test_key_never_sent_over_http(self):
        env = {"NORTHSTAR_LLM_API_KEY": "test-key",
               "NORTHSTAR_LLM_URL": "http://evil.example/v1"}
        with patch.dict(os.environ, env), \
                patch.object(chat.urllib.request, "urlopen") as upstream:
            out = chat.rephrase("q", "cited")
        upstream.assert_not_called()
        self.assertEqual(out["mode"], "deterministic")


class VolumeScanHandlerTests(ServerCase):
    handler = volume_scan.handler

    def setUp(self):
        volume_scan._rate_buckets.clear()
        super().setUp()

    def test_over_25_symbols_rejected_not_truncated(self):
        symbols = ",".join(f"S{i}" for i in range(26))
        status, _, body = self.request(f"/?symbols={symbols}")
        self.assertEqual(status, 400)
        self.assertIn("25", body["error"])

    def test_overlong_list_rejected(self):
        status, _, _ = self.request("/?symbols=" + "A" * 600)
        self.assertEqual(status, 400)

    def test_batch_cost_weights_rate_limit(self):
        # 25 symbols cost 5, so 6 batches exhaust the 30/min budget.
        symbols = ",".join(f"S{i}" for i in range(25))
        with patch.object(volume_scan, "scan_symbol",
                          return_value={"symbol": "S0", "events": []}):
            for _ in range(6):
                status, _, _ = self.request(f"/?symbols={symbols}")
                self.assertEqual(status, 200)
            status, headers, _ = self.request(f"/?symbols={symbols}")
        self.assertEqual(status, 429)
        self.assertEqual(headers.get("Retry-After"), "60")


class LocalServerParityTests(ServerCase):
    handler = local_server.Server

    def setUp(self):
        local_server._rate_buckets.clear()
        super().setUp()

    def test_static_allowlist_covers_linked_pages_only(self):
        for path in ("/privacy.html", "/terms.html", "/favicon.svg", "/index.html"):
            req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}")
            with urllib.request.urlopen(req, timeout=10) as resp:
                self.assertEqual(resp.status, 200, path)
        for path in ("/server.py", "/api/chat.py", "/tests/test_server.py",
                     "/.env", "/backups/x/index.html"):
            status, _, _ = self.request(path)
            self.assertEqual(status, 404, path)

    def test_chat_post_guards(self):
        with patch.dict(os.environ, {"NORTHSTAR_LLM_API_KEY": ""}):
            status, _, body = self.request(
                "/api/chat", body=json.dumps({"question": "q", "answer": "a"}),
                headers={"Content-Type": "application/json"}, method="POST")
            self.assertEqual((status, body["mode"]), (200, "deterministic"))
            status, _, _ = self.request(
                "/api/chat", body="x" * (chat.MAX_BODY_BYTES + 1),
                headers={"Content-Type": "application/json"}, method="POST")
            self.assertEqual(status, 400)
            status, _, _ = self.request("/api/nope", body="{}",
                                        headers={"Content-Type": "application/json"},
                                        method="POST")
            self.assertEqual(status, 404)

    def test_volume_scan_local(self):
        fake = {"symbol": "AAOI", "events": []}
        with patch.object(local_server, "scan_symbol", return_value=fake):
            status, _, body = self.request("/api/volume_scan?symbols=AAOI")
        self.assertEqual(status, 200)
        self.assertEqual(body["results"], [fake])
        symbols = ",".join(f"S{i}" for i in range(26))
        status, _, _ = self.request(f"/api/volume_scan?symbols={symbols}")
        self.assertEqual(status, 400)


if __name__ == "__main__":
    unittest.main()
