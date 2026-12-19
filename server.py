#!/usr/bin/env python3
"""Small local server with a cached, same-origin quote endpoint."""

import json
import os
import re
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from api.chat import (MAX_ANSWER_CHARS, MAX_BODY_BYTES, MAX_QUESTION_CHARS,
                      rephrase)
from api.financials import get_financials
from api.fundamentals import get_fundamentals
from api.search import search_companies
from api.volume_scan import parse_scan_symbols
from lib.volume_scan import scan_symbol
import lib.validate as validate  # L2: shared ticker/query validator (NS-02)

CACHE_SECONDS = 15
# Phase 11: the static root is pinned to this file's directory, never
# the process working directory, so launching server.py from elsewhere
# cannot expose that directory.
ROOT = os.path.dirname(os.path.abspath(__file__))
# Simple local rate limit for /api/* (single-user preview; generous so
# normal app fan-out never trips it, finite so a hammering client or a
# runaway tab is blunted). Cost weights mirror the api/*.py handlers.
RATE_LIMIT_MAX = 600
RATE_LIMIT_WINDOW = 60
_rate_buckets = {}
quote_cache = {"timestamp": 0, "symbols": "", "quotes": [], "failed": []}


def get_quote(symbol):
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?range=1d&interval=1m"
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Northstar Local Screener)"})
    with urllib.request.urlopen(request, timeout=8) as response:
        payload = validate.read_json_bounded(response, 1_000_000)
    meta = payload["chart"]["result"][0]["meta"]
    price = meta.get("regularMarketPrice", meta.get("previousClose"))
    previous = meta.get("chartPreviousClose", meta.get("previousClose"))
    if price is None or previous is None:
        raise ValueError("No quote data returned")
    return {"symbol": symbol, "price": price, "changePercent": ((price - previous) / previous) * 100}


def get_chart(symbol, period):
    # Same shape as api/chart.py: compact [timestamp, close] pairs, weekly
    # sampled for 5y/10y. Kept in sync with api/chart.py on purpose. The
    # 1d range is intraday (5-minute points); longer ranges are daily.
    interval = "5m" if period == "1d" else "1d"
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?range={urllib.parse.quote(period)}&interval={interval}"
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Northstar Local Screener)"})
    with urllib.request.urlopen(request, timeout=10) as response:
        payload = validate.read_json_bounded(response, 4_000_000)
    result = payload["chart"]["result"][0]
    closes = result.get("indicators", {}).get("quote", [{}])[0].get("close", [])
    points = [[stamp, close] for stamp, close in zip(result.get("timestamp", []), closes) if close is not None]
    if period in {"5y", "10y"} and len(points) > 300:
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
    meta = result.get("meta", {})
    return {"symbol": symbol, "range": period, "interval": interval, "points": points, "price": meta.get("regularMarketPrice"),
            "fiftyTwoWeekHigh": meta.get("fiftyTwoWeekHigh"), "fiftyTwoWeekLow": meta.get("fiftyTwoWeekLow")}


# Static allowlist (Phase 11): only what the page actually loads --
# index, root JS/CSS, vendor JS, data JSON. Everything else (dotfiles,
# backups/, tests/, docs/, scripts/, lib/, api/ sources, *.py, *.md,
# directory listings) is a 404, so the local preview never serves the
# repo's non-runtime surface.
_STATIC_RE = re.compile(
    r"^/(?:(?:index|privacy|terms|404)\.html|favicon\.svg"
    r"|[A-Za-z0-9_-]+\.(?:js|css)"
    r"|vendor/[A-Za-z0-9_.-]+\.js"
    r"|data/(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+\.json)$")


def _static_allowed(path):
    if path == "/":
        return True
    decoded = urllib.parse.unquote(path)
    if "\\" in decoded or "\x00" in decoded:
        return False
    if any(part.startswith(".") for part in decoded.split("/")):
        return False
    return _STATIC_RE.match(decoded) is not None


class Server(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        kwargs["directory"] = ROOT
        super().__init__(*args, **kwargs)

    def list_directory(self, path):
        self.send_error(404)
        return None

    def send_error(self, code, message=None, explain=None):
        # Fixed JSON errors: never reflect exception text or the
        # request line, and errors are never cacheable (Phase 11).
        text = {400: "Bad request", 403: "Forbidden", 404: "Not found",
                429: "Too many requests, try again shortly",
                503: "Service temporarily unavailable"}.get(
                    code, "Request failed")
        # The financials 404 keeps its specific fixed message.
        if message and code == 404 and message.startswith("No SEC filings"):
            text = "No SEC filings for that ticker"
        body = json.dumps({"error": text}).encode()
        if self.command == "POST":
            # Unread POST body must not be parsed as the next request.
            self.close_connection = True
        self.send_response(code)
        if self.command == "POST":
            self.send_header("Connection", "close")
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        if code == 429:
            self.send_header("Retry-After", "60")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    # L2: the same security headers Vercel sends (see vercel.json), so the
    # local preview is not less protected than the deployed site. Added in
    # end_headers so they land on API and static responses alike. The
    # page carries no inline scripts, styles, or event handlers, so the
    # CSP below does not break it (verified: 0 style=/onclick= in
    # index.html).
    def end_headers(self):
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' "
            "https://fonts.googleapis.com; font-src 'self' "
            "https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; "
            "object-src 'none'; base-uri 'self'; form-action 'self'; "
            "frame-ancestors 'none'; upgrade-insecure-requests")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        # Phase 11: same additions as vercel.json. HSTS is ignored by
        # browsers over plain http://localhost; it keeps the header set
        # identical to production. COOP/CORP same-origin are safe here:
        # the page embeds nothing cross-origin and nothing embeds it.
        self.send_header("Strict-Transport-Security",
                         "max-age=31536000; includeSubDomains")
        self.send_header("Permissions-Policy",
                         "camera=(), microphone=(), geolocation=(), "
                         "payment=(), usb=(), interest-cohort=()")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        super().end_headers()

    def do_HEAD(self):
        # Same Host + static-allowlist guards as GET (no API on HEAD).
        host = (self.headers.get("Host") or "").strip().lower()
        hostname = host[1:].split("]")[0] if host.startswith("[") \
            else host.rsplit(":", 1)[0] if host.count(":") == 1 else host
        if hostname not in ("localhost", "127.0.0.1", "::1"):
            self.send_error(403)
            return
        if not _static_allowed(urllib.parse.urlparse(self.path).path):
            self.send_error(404)
            return
        return super().do_HEAD()

    def do_POST(self):
        # Local parity with api/chat.py, same guards: loopback Host,
        # rate limit, JSON only, same-origin, capped body/fields.
        host = (self.headers.get("Host") or "").strip().lower()
        hostname = host[1:].split("]")[0] if host.startswith("[") \
            else host.rsplit(":", 1)[0] if host.count(":") == 1 else host
        if hostname not in ("localhost", "127.0.0.1", "::1"):
            self.send_error(403)
            return
        if urllib.parse.urlparse(self.path).path != "/api/chat":
            self.send_error(404)
            return
        if validate.rate_limited(_rate_buckets, self, RATE_LIMIT_MAX,
                                 RATE_LIMIT_WINDOW, cost=10):
            self.send_error(429)
            return
        content_type = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if content_type != "application/json":
            self.send_error(400, "Content-Type must be application/json")
            return
        origin = self.headers.get("Origin")
        if origin and urllib.parse.urlparse(origin).netloc.lower() != host:
            self.send_error(403)
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except (TypeError, ValueError):
            self.send_error(400, "Invalid Content-Length")
            return
        if length < 0 or length > MAX_BODY_BYTES:
            self.send_error(400, "Request body too large")
            return
        try:
            payload = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            self.send_error(400, "Request body must be valid JSON")
            return
        if not isinstance(payload, dict):
            self.send_error(400, "Request body must be a JSON object")
            return
        question = payload.get("question", "")
        answer = payload.get("answer", "")
        if not isinstance(question, str) or not isinstance(answer, str) \
                or len(question) > MAX_QUESTION_CHARS \
                or len(answer) > MAX_ANSWER_CHARS:
            self.send_error(400, "question and answer must be bounded strings")
            return
        body = json.dumps(rephrase(question, answer)).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        # DNS-rebinding guard: this server binds loopback only, and a
        # request whose Host is not loopback did not come from the
        # local preview (a rebinding site sends its own Host).
        host = (self.headers.get("Host") or "").strip().lower()
        hostname = host[1:].split("]")[0] if host.startswith("[") \
            else host.rsplit(":", 1)[0] if host.count(":") == 1 else host
        if hostname not in ("localhost", "127.0.0.1", "::1"):
            self.send_error(403)
            return
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/"):
            query = urllib.parse.parse_qs(parsed.query)
            raw = query.get("symbols", [""])[0]
            count = len(validate.parse_symbols(raw)) \
                if len(raw) <= validate.MAX_QUERY_CHARS else 0
            if parsed.path == "/api/quotes":
                cost = validate.batch_cost(count, 5)
            elif parsed.path == "/api/fundamentals":
                cost = validate.batch_cost(count, 2)
            elif parsed.path == "/api/volume_scan":
                cost = validate.batch_cost(count, 5)
            elif parsed.path == "/api/financials":
                cost = 2
            else:
                cost = 1
            if validate.rate_limited(_rate_buckets, self, RATE_LIMIT_MAX,
                                     RATE_LIMIT_WINDOW, cost=cost):
                self.send_error(429)
                return
        if parsed.path == "/api/search":
            query = urllib.parse.parse_qs(parsed.query)
            text = query.get("q", [""])[0]
            if not validate.is_valid_search_query(text):
                self.send_error(400, "Invalid search query")
                return
            try:
                body = json.dumps({"results": search_companies(text)}).encode()
            except Exception:
                self.send_error(503, "Search service temporarily unavailable")
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "max-age=3600")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/api/financials":
            query = urllib.parse.parse_qs(parsed.query)
            symbol = query.get("symbol", [""])[0].upper()
            if not validate.is_valid_symbol(symbol):
                self.send_error(400, "Invalid symbol")
                return
            try:
                data = get_financials(symbol)
                status = 200
            except ValueError:
                # Fixed message: never reflect exception text.
                self.send_error(404, "No SEC filings for that ticker")
                return
            except Exception:
                self.send_error(503, "Financials service temporarily unavailable")
                return
            body = json.dumps(data).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "max-age=3600" if status == 200 else "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/api/fundamentals":
            query = urllib.parse.parse_qs(parsed.query)
            raw = query.get("symbols", [""])[0]
            if len(raw) > validate.MAX_QUERY_CHARS:
                self.send_error(400, "Symbol list too long")
                return
            symbols = validate.parse_symbols(raw)
            if not symbols:
                self.send_error(400, "Provide at least one symbol")
                return
            if len(symbols) > validate.MAX_SYMBOLS:
                self.send_error(400, "At most 25 symbols per request")
                return
            try:
                data = get_fundamentals(symbols)
            except Exception:
                self.send_error(503, "Fundamentals service temporarily unavailable")
                return
            body = json.dumps(data).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/api/chart":
            query = urllib.parse.parse_qs(parsed.query)
            symbol = query.get("symbol", [""])[0].upper()
            period = query.get("range", ["1y"])[0]
            if not validate.is_valid_symbol(symbol) or period not in {"1d", "1mo", "6mo", "1y", "3y", "5y", "10y", "max"}:
                self.send_error(400, "Invalid chart request")
                return
            try:
                body = json.dumps(get_chart(symbol, period)).encode()
            except Exception:
                self.send_error(503, "Chart service temporarily unavailable")
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/api/volume_scan":
            # Local parity with api/volume_scan.py: without this the
            # Extra Add-on live scan always failed on the local preview.
            query = urllib.parse.parse_qs(parsed.query)
            raw = query.get("symbols", [""])[0]
            if len(raw) > validate.MAX_QUERY_CHARS:
                self.send_error(400, "Symbol list too long")
                return
            requested = {part.strip().upper()
                         for part in raw.split(",") if part.strip()}
            if len(requested) > validate.MAX_SYMBOLS:
                self.send_error(400, "At most 25 symbols per request")
                return
            symbols = parse_scan_symbols(raw)
            if not symbols:
                self.send_error(400, "Give symbols, e.g. ?symbols=BSE.NS,AAOI")
                return
            with_series = query.get("series", ["0"])[0] == "1" and len(symbols) <= 5
            results, failed = [], []
            with ThreadPoolExecutor(max_workers=5) as pool:
                futures = {pool.submit(scan_symbol, sym, "1y", None,
                                       with_series): sym for sym in symbols}
                for future in as_completed(futures):
                    try:
                        results.append(future.result())
                    except Exception:
                        failed.append(futures[future])
            if not results:
                self.send_error(503, "Scan service temporarily unavailable")
                return
            results.sort(key=lambda r: symbols.index(r["symbol"]))
            body = json.dumps({"results": results, "failed": sorted(failed),
                               "source": "Yahoo Finance delayed daily bars"}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path != "/api/quotes":
            if not _static_allowed(parsed.path):
                self.send_error(404)
                return
            return super().do_GET()

        raw = urllib.parse.parse_qs(parsed.query).get("symbols", [""])[0]
        if len(raw) > validate.MAX_QUERY_CHARS:
            self.send_error(400, "Symbol list too long")
            return
        symbols = validate.parse_symbols(raw)
        if not symbols:
            self.send_error(400, "Provide at least one symbol")
            return
        if len(symbols) > validate.MAX_SYMBOLS:
            self.send_error(400, "At most 25 symbols per request")
            return
        key = ",".join(symbols)

        now = time.time()
        if quote_cache["symbols"] == key and now - quote_cache["timestamp"] < CACHE_SECONDS:
            quotes = quote_cache["quotes"]
            failed = quote_cache.get("failed", [])
            cached = True
        else:
            quotes = []
            failed = []
            with ThreadPoolExecutor(max_workers=3) as executor:
                futures = {executor.submit(get_quote, symbol): symbol for symbol in symbols}
                for future in as_completed(futures):
                    try:
                        quotes.append(future.result())
                    except Exception:
                        failed.append(futures[future])
            if not quotes:
                self.send_error(503, "Quote service temporarily unavailable")
                return
            quote_cache.update({"timestamp": now, "symbols": key, "quotes": quotes,
                                "failed": failed})
            cached = False

        body = json.dumps({"quotes": quotes, "failed": sorted(failed),
                           "partial": bool(failed),
                           "updatedAt": int(quote_cache["timestamp"]),
                           "cached": cached}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    print("Northstar local server: http://localhost:4175")
    ThreadingHTTPServer(("127.0.0.1", 4175), Server).serve_forever()
