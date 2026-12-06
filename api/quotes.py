"""Vercel serverless function: live quotes via Yahoo Finance chart API (no key)."""

import json
import os
import sys
import time
import urllib.parse
import urllib.request
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.validate as validate  # NS-05: shared ticker validator

CACHE_SECONDS = 15
# NS-02/NS-03 limits live in lib.validate now (MAX_SYMBOLS, MAX_QUERY_CHARS).
# NS-03: per-IP rate limit on this batch endpoint (60 requests/minute).
# In-memory and per-process: on Vercel each serverless instance keeps its
# own buckets, so this is best-effort per instance; Vercel's platform
# limits are the real control. It still blunts one client hammering a warm
# instance.
RATE_LIMIT_MAX = 60
RATE_LIMIT_WINDOW = 60  # seconds
_rate_buckets = {}  # client IP -> deque of request timestamps (seconds)
_cache = {"timestamp": 0, "symbols": "", "quotes": []}


def get_quote(symbol):
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?range=1d&interval=1m"
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Northstar Screener)"})
    with urllib.request.urlopen(request, timeout=8) as response:
        payload = json.load(response)
    meta = payload["chart"]["result"][0]["meta"]
    price = meta.get("regularMarketPrice", meta.get("previousClose"))
    previous = meta.get("chartPreviousClose", meta.get("previousClose"))
    if price is None or previous is None:
        raise ValueError("No quote data returned")
    return {"symbol": symbol, "price": price, "changePercent": ((price - previous) / previous) * 100}


def get_quotes(symbols):
    """(quotes, failed, updated_at, cached). A symbol whose quote cannot
    be read is listed in `failed` — mirroring api/fundamentals.py — so the
    caller shows it as unknown instead of silently dropping it (L3)."""
    now = time.time()
    key = ",".join(symbols)
    if _cache["symbols"] == key and now - _cache["timestamp"] < CACHE_SECONDS:
        return _cache["quotes"], _cache.get("failed", []), _cache["timestamp"], True
    quotes = []
    failed = []
    with ThreadPoolExecutor(max_workers=4) as executor:
        futures = {executor.submit(get_quote, symbol): symbol for symbol in symbols}
        for future in as_completed(futures):
            try:
                quotes.append(future.result())
            except Exception:
                failed.append(futures[future])
    if not quotes:
        raise RuntimeError("Quote service temporarily unavailable")
    _cache.update({"timestamp": now, "symbols": key, "quotes": quotes,
                   "failed": failed})
    return quotes, failed, now, False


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


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if _rate_limited(self):
            self._send(429, {"error": "Too many requests, try again shortly"},
                       extra_headers={"Retry-After": "60"})
            return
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
            quotes, failed, updated_at, cached = get_quotes(symbols)
        except Exception:
            self._send(503, {"error": "Quote service temporarily unavailable"})
            return
        self._send(200, {"quotes": quotes, "failed": sorted(failed),
                         "partial": bool(failed),
                         "updatedAt": int(updated_at), "cached": cached})

    def _send(self, status, obj, extra_headers=None):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        for name, value in (extra_headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass
