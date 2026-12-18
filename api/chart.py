"""Vercel serverless function: price history via Yahoo Finance chart API (no key)."""

import json
import os
import sys
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.validate as validate  # NS-05: shared ticker validator

VALID_RANGES = {"1d", "1mo", "6mo", "1y", "3y", "5y", "10y", "max"}

# NS-03: per-IP rate limit (60 requests/minute), same pattern as
# api/quotes.py. In-memory and per-process: on Vercel each serverless
# instance keeps its own buckets, so this is best-effort per instance;
# Vercel's platform limits are the real control. It still blunts one
# client hammering a warm instance.
RATE_LIMIT_MAX = 60
RATE_LIMIT_WINDOW = 60  # seconds
_rate_buckets = {}  # client IP -> deque of request timestamps (seconds)


def get_chart(symbol, period):
    """Price history as compact [timestamp, close] pairs.

    The 1d range is intraday (5-minute points for the latest session);
    every longer range is daily. Long ranges are weekly sampled: a 10-year daily series is ~2,500 points
    on a 1,000px chart, so weekly points look identical and keep the static
    data files small enough for a ~500-ticker build. Yahoo already returns
    the max range coarsely (~170 points), so it is left as-is.
    """
    interval = "5m" if period == "1d" else "1d"
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?range={urllib.parse.quote(period)}&interval={interval}"
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Northstar Screener)"})
    with urllib.request.urlopen(request, timeout=10) as response:
        payload = validate.read_json_bounded(response, 4_000_000)
    result = payload["chart"]["result"][0]
    quote = result.get("indicators", {}).get("quote", [{}])[0]
    closes = quote.get("close", [])
    volumes_raw = quote.get("volume", [])
    pairs = [(stamp, close, volumes_raw[i] if i < len(volumes_raw) else None)
             for i, (stamp, close) in enumerate(zip(result.get("timestamp", []), closes))
             if close is not None]
    points = [[stamp, close] for stamp, close, _ in pairs]
    volumes = [volume for _, _, volume in pairs]
    if period in {"5y", "10y"} and len(points) > 300:
        # One point per calendar week (the last close of the week).
        from datetime import datetime, timezone
        weekly = []
        last_week = None
        for stamp, close in points:
            week = datetime.fromtimestamp(stamp, tz=timezone.utc).isocalendar()[:2]
            if week != last_week:
                weekly.append([stamp, close])
                last_week = week
            else:
                weekly[-1] = [stamp, close]
        points = weekly
        volumes = []
    meta = result.get("meta", {})
    body = {"symbol": symbol, "range": period, "interval": interval, "points": points, "price": meta.get("regularMarketPrice"),
            "fiftyTwoWeekHigh": meta.get("fiftyTwoWeekHigh"), "fiftyTwoWeekLow": meta.get("fiftyTwoWeekLow")}
    # Daily volumes aligned with points (1y range feeds the quiet
    # volume-spike scan in the daily build; the chart UI ignores it).
    if volumes and len(volumes) == len(points):
        body["volumes"] = volumes
    return body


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
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        symbol = query.get("symbol", [""])[0].upper()
        period = query.get("range", ["1y"])[0]
        if not validate.is_valid_symbol(symbol) or period not in VALID_RANGES:
            self._send(400, {"error": "Invalid chart request"})
            return
        try:
            body = get_chart(symbol, period)
        except Exception:
            self._send(503, {"error": "Chart service temporarily unavailable"})
            return
        self._send(200, body)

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
