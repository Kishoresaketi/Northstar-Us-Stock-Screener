#!/usr/bin/env python3
"""Regression tests for lib/edgar.py _get_json retries (audit L4).

No network access: urllib.request.urlopen is monkeypatched to fail a
controlled number of times, then return a canned JSON body.

Run:  python3 tests/test_edgar_retry.py
  or: python3 -m unittest discover -s tests -v
"""
import io
import json
import os
import sys
import time
import unittest
import urllib.error
from unittest.mock import patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.edgar as edgar


class FakeResponse:
    """Minimal urlopen response: context manager, read(), headers.get()."""

    def __init__(self, body):
        self._body = body
        self.headers = {}

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class GetJsonRetryTests(unittest.TestCase):
    def _patch_urlopen(self, behaviours):
        """behaviours: list of exceptions to raise, then a JSON body dict.

        Returns after the exceptions are exhausted, the body is returned
        as a FakeResponse.
        """
        calls = {"n": 0}

        def fake_urlopen(request, timeout=None):
            calls["n"] += 1
            if calls["n"] <= len(behaviours):
                raise behaviours[calls["n"] - 1]
            return FakeResponse(json.dumps({"ok": True}).encode())

        return patch.object(edgar.urllib.request, "urlopen",
                            side_effect=fake_urlopen)

    def test_success_first_try(self):
        with self._patch_urlopen([]):
            self.assertEqual(edgar._get_json("https://example.com/x"),
                             {"ok": True})

    def test_retries_transport_errors_then_succeeds(self):
        behaviours = [urllib.error.URLError("reset"),
                      urllib.error.URLError("reset")]
        with self._patch_urlopen(behaviours), patch.object(time, "sleep"):
            self.assertEqual(edgar._get_json("https://example.com/x"),
                             {"ok": True})

    def test_retries_503_then_succeeds(self):
        err = urllib.error.HTTPError("https://example.com/x", 503,
                                     "unavailable", {}, io.BytesIO(b""))
        with self._patch_urlopen([err]), patch.object(time, "sleep"):
            self.assertEqual(edgar._get_json("https://example.com/x"),
                             {"ok": True})

    def test_gives_up_after_three_tries(self):
        behaviours = [urllib.error.URLError("reset")] * 3
        with self._patch_urlopen(behaviours), patch.object(time, "sleep"):
            with self.assertRaises(urllib.error.URLError):
                edgar._get_json("https://example.com/x")

    def test_non_retryable_error_raises_immediately(self):
        err = urllib.error.HTTPError("https://example.com/x", 404,
                                     "not found", {}, io.BytesIO(b""))
        with self._patch_urlopen([err]), patch.object(time, "sleep") as slept:
            with self.assertRaises(urllib.error.HTTPError):
                edgar._get_json("https://example.com/x")
            slept.assert_not_called()


if __name__ == "__main__":
    unittest.main()
