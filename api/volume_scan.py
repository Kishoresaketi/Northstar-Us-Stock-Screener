"""Vercel serverless function: live quiet volume-spike scan (Yahoo, no key).

GET /api/volume_scan?symbols=BSE.NS,AAOI&series=1
At most 25 symbols per request (NS-02), per-IP rate limited like the
other endpoints. India symbols keep their .NS/.BO suffix. A symbol that
cannot be fetched is listed in "failed", never silently dropped.
"""

import json
import os
import sys
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.validate as validate
from lib.volume_scan import is_valid_scan_symbol, scan_symbol

RATE_LIMIT_MAX = 30
RATE_LIMIT_WINDOW = 60
_rate_buckets = {}


def parse_scan_symbols(raw):
    seen, symbols = set(), []
    for part in (raw or "").split(","):
        symbol = part.strip().upper()
        if is_valid_scan_symbol(symbol) and symbol not in seen:
            seen.add(symbol)
            symbols.append(symbol)
    return symbols[:validate.MAX_SYMBOLS]


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        raw = query.get("symbols", [""])[0]
        symbols = parse_scan_symbols(raw) if len(raw) <= validate.MAX_QUERY_CHARS else []
        # Cost-weighted like quotes/fundamentals: one symbol is one
        # upstream Yahoo fetch, so a 25-symbol batch must not cost the
        # same budget as a single-symbol scan.
        if validate.rate_limited(_rate_buckets, self, RATE_LIMIT_MAX,
                                 RATE_LIMIT_WINDOW,
                                 cost=validate.batch_cost(len(symbols), 5)):
            self._send(429, {"error": "Too many requests, try again shortly"},
                       extra_headers={"Retry-After": "60"})
            return
        if len(raw) > validate.MAX_QUERY_CHARS:
            self._send(400, {"error": "Symbol list too long"})
            return
        # parse_scan_symbols truncates at MAX_SYMBOLS for its other
        # callers; the API rejects an over-long list instead of
        # silently scanning a subset the caller did not ask about.
        requested = {part.strip().upper() for part in raw.split(",") if part.strip()}
        if len(requested) > validate.MAX_SYMBOLS:
            self._send(400, {"error": "At most 25 symbols per request"})
            return
        if not symbols:
            self._send(400, {"error": "Give symbols, e.g. ?symbols=BSE.NS,AAOI"})
            return
        with_series = query.get("series", ["0"])[0] == "1" and len(symbols) <= 5
        results, failed = [], []
        with ThreadPoolExecutor(max_workers=5) as pool:
            futures = {pool.submit(scan_symbol, s, "1y", None, with_series): s
                       for s in symbols}
            for future in as_completed(futures):
                try:
                    results.append(future.result())
                except Exception:
                    failed.append(futures[future])
        if not results:
            self._send(503, {"error": "Scan service temporarily unavailable",
                             "failed": sorted(failed)})
            return
        results.sort(key=lambda r: symbols.index(r["symbol"]))
        self._send(200, {"results": results, "failed": sorted(failed),
                         "source": "Yahoo Finance delayed daily bars"})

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
