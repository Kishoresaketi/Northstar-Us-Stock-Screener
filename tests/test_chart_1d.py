#!/usr/bin/env python3
"""Production-main chart hotfix tests: 1d range + interval in both copies."""
import io
import json
import os
import sys
import unittest
from unittest.mock import patch

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)

# server.py imports sibling api modules at import time; stub only the
# unrelated financials/fundamentals/search modules if this test is run
# in a partial tree. In the full repo the real modules import normally.
import types
for name, attrs in {
    "api.financials": {"get_financials": lambda symbol: {}},
    "api.fundamentals": {"get_fundamentals": lambda symbols: {}},
    "api.search": {"search_companies": lambda query: []},
}.items():
    try:
        __import__(name)
    except Exception:
        module = types.ModuleType(name)
        for key, value in attrs.items():
            setattr(module, key, value)
        sys.modules[name] = module

import server
try:
    from api import chart as chart_api
except ModuleNotFoundError:
    # Partial-tree fallback only; full repo has lib/validate.py.
    lib = types.ModuleType("lib"); validate = types.ModuleType("lib.validate")
    validate.is_valid_symbol = lambda symbol: bool(symbol)
    lib.validate = validate; sys.modules["lib"] = lib; sys.modules["lib.validate"] = validate
    from api import chart as chart_api


class ChartOneDayTests(unittest.TestCase):
    def test_both_copies_use_5m_for_1d_and_daily_for_longer(self):
        payload = {"chart": {"result": [{
            "timestamp": [1000, 1300],
            "indicators": {"quote": [{"close": [260.0, 261.0]}]},
            "meta": {"regularMarketPrice": 261.0,
                     "fiftyTwoWeekHigh": 300.0,
                     "fiftyTwoWeekLow": 200.0},
        }]}}
        for module in (chart_api, server):
            for period, interval in (("1d", "5m"), ("1y", "1d")):
                seen = {}
                def fake_urlopen(request, timeout=None):
                    seen["url"] = request.full_url
                    return io.BytesIO(json.dumps(payload).encode())
                with patch.object(module.urllib.request, "urlopen", fake_urlopen):
                    out = module.get_chart("AMZN", period)
                self.assertIn(f"range={period}", seen["url"])
                self.assertIn(f"interval={interval}", seen["url"])
                self.assertEqual(out["range"], period)
                self.assertEqual(out["interval"], interval)
                self.assertEqual(out["points"], [[1000, 260.0], [1300, 261.0]])

    def test_api_accepts_1d_range(self):
        self.assertIn("1d", chart_api.VALID_RANGES)


if __name__ == "__main__":
    unittest.main()
