"""Vercel serverless function: search companies by ticker or name.

Matches against the full listed universe first (scripts/universe/
all_listed.json, 5,530 common stocks, so the results always have a known
name; sector is known only for the 517 index members), then falls back to
SEC company_tickers.json for any other US-listed ticker.
"""

import json
import os
import sys
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.edgar as edgar
import lib.validate as validate  # NS-04/NS-05: shared input validation

MAX_RESULTS = 10

# NS-03: per-IP rate limit (60 requests/minute), same pattern as
# api/quotes.py. In-memory and per-process: on Vercel each serverless
# instance keeps its own buckets, so this is best-effort per instance;
# Vercel's platform limits are the real control. It still blunts one
# client hammering a warm instance.
RATE_LIMIT_MAX = 60
RATE_LIMIT_WINDOW = 60  # seconds
_rate_buckets = {}  # client IP -> deque of request timestamps (seconds)


def search_companies(query):
    query = (query or "").strip().upper()
    if not query:
        return []
    results = []
    seen = set()
    universe = edgar.universe()
    for symbol, entry in universe.items():
        if query in symbol or query in entry["name"].upper():
            results.append({"symbol": symbol, "name": entry["name"],
                            "sector": entry.get("sector"), "inUniverse": True})
            seen.add(symbol)
    # Ticker-prefix matches first, then name matches.
    results.sort(key=lambda r: (0 if r["symbol"].startswith(query) else 1, r["symbol"]))
    if len(results) < MAX_RESULTS:
        for symbol, (cik, title) in edgar.tickers().items():
            if symbol in seen:
                continue
            if query in symbol or query in title.upper():
                results.append({"symbol": symbol, "name": title.title(),
                                "sector": None, "inUniverse": False})
                seen.add(symbol)
            if len(results) >= MAX_RESULTS:
                break
    return results[:MAX_RESULTS]


def _client_ip(handler):
    return validate.client_ip(handler)


def _rate_limited(handler, cost=1):
    """True when this client already used its request budget this window.
    Phase 11: shared implementation in lib.validate -- validated client
    IP, expiry/oldest bucket eviction (never clear-all), cost weighting."""
    return validate.rate_limited(_rate_buckets, handler, RATE_LIMIT_MAX,
                                 RATE_LIMIT_WINDOW, cost=cost)


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if _rate_limited(self):
            self._send(429, {"error": "Too many requests, try again shortly"},
                       extra_headers={"Retry-After": "60"})
            return
        import urllib.parse
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        text = query.get("q", [""])[0]
        if not validate.is_valid_search_query(text):
            self._send(400, {"error": "Search query must be 1-50 characters, "
                                      "letters, digits and . & ' / - only"})
            return
        try:
            body = {"results": search_companies(text)}
        except Exception:
            self._send(503, {"error": "Search service temporarily unavailable"})
            return
        self._send(200, body)

    def _send(self, status, obj, extra_headers=None):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        # Phase 11: only success is cacheable; errors (incl. 429) are
        # no-store so a transient failure is never served from cache.
        self.send_header("Cache-Control",
                         "max-age=3600" if status == 200 else "no-store")
        self.send_header("Content-Length", str(len(body)))
        for name, value in (extra_headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass
