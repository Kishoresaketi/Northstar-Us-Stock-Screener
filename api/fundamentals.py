"""Vercel serverless function: batch table metrics for the screener.

Live market cap, P/E, ROE and revenue growth per symbol, computed from SEC
EDGAR filings and the live price. Feeds the screener table's fundamental
columns so they stop being seeded values.
"""

import json
import os
import sys
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.edgar as edgar
import lib.validate as validate  # NS-05: shared ticker validator

# NS-02/NS-03 limits live in lib.validate now (MAX_SYMBOLS, MAX_QUERY_CHARS).
# NS-03: per-IP rate limit on this batch endpoint (60 requests/minute).
# In-memory and per-process: on Vercel each serverless instance keeps its
# own buckets, so this is best-effort per instance; Vercel's platform
# limits are the real control. It still blunts one client hammering a warm
# instance.
RATE_LIMIT_MAX = 60
RATE_LIMIT_WINDOW = 60  # seconds
_rate_buckets = {}  # client IP -> deque of request timestamps (seconds)


def _client_ip(handler):
    forwarded = handler.headers.get("X-Forwarded-For", "") if handler.headers else ""
    if forwarded:
        return forwarded.split(",")[0].strip()
    address = getattr(handler, "client_address", None)
    return address[0] if address else "unknown"


def _rate_limited(handler):
    """True when this client already used its request budget this window."""
    now = time.time()
    ip = _client_ip(handler)
    bucket = _rate_buckets.get(ip)
    if bucket is None:
        if len(_rate_buckets) > 10000:
            _rate_buckets.clear()
        bucket = _rate_buckets[ip] = deque()
    while bucket and bucket[0] <= now - RATE_LIMIT_WINDOW:
        bucket.popleft()
    if len(bucket) >= RATE_LIMIT_MAX:
        return True
    bucket.append(now)
    return False


def _one(symbol):
    price = edgar.live_price(symbol)
    metrics = edgar.metrics(symbol, price["price"])
    metrics["changePercent"] = price["changePercent"]
    return metrics


def get_fundamentals(symbols):
    """Batch metrics. A symbol whose filings or price cannot be read is
    listed in `failed` and the response is marked `partial` — the caller
    shows those tickers as unknown instead of silently dropping them."""
    out = {}
    failed = []
    with ThreadPoolExecutor(max_workers=4) as executor:
        futures = {executor.submit(_one, symbol): symbol for symbol in symbols}
        for future in as_completed(futures):
            try:
                result = future.result()
                out[result["symbol"]] = result
            except Exception:
                failed.append(futures[future])
    if not out:
        raise RuntimeError("Fundamentals service temporarily unavailable")
    return {"fundamentals": out, "failed": sorted(failed),
            "partial": bool(failed), "updatedAt": int(time.time())}


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if _rate_limited(self):
            self._send(429, {"error": "Too many requests, try again shortly"},
                       extra_headers={"Retry-After": "60"})
            return
        import urllib.parse
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        raw = query.get("symbols", [""])[0]
        if len(raw) > validate.MAX_QUERY_CHARS:
            self._send(400, {"error": "Symbol list too long"})
            return
        symbols = validate.parse_symbols(raw)
        if not symbols:
            self._send(400, {"error": "Provide at least one symbol"})
            return
        if len(symbols) > validate.MAX_SYMBOLS:
            self._send(400, {"error": "At most 25 symbols per request"})
            return
        try:
            body = get_fundamentals(symbols)
        except Exception:
            self._send(503, {"error": "Fundamentals service temporarily unavailable"})
            return
        self._send(200, body)

    def _send(self, status, obj, extra_headers=None):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        # No-store: the price inside each metric is live at request time,
        # so an hour of caching would serve a stale price as current.
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        for name, value in (extra_headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass
