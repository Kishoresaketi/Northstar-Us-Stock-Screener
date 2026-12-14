#!/usr/bin/env python3
"""Small local server with a cached, same-origin quote endpoint."""

import json
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from api.financials import get_financials
from api.fundamentals import get_fundamentals
from api.search import search_companies

CACHE_SECONDS = 15
quote_cache = {"timestamp": 0, "symbols": "", "quotes": []}


def get_quote(symbol):
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?range=1d&interval=1m"
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Northstar Local Screener)"})
    with urllib.request.urlopen(request, timeout=8) as response:
        payload = json.load(response)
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
        payload = json.load(response)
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


class Server(SimpleHTTPRequestHandler):
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/search":
            query = urllib.parse.parse_qs(parsed.query)
            text = query.get("q", [""])[0]
            if not text.strip():
                self.send_error(400, "Provide a search query")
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
            if not symbol:
                self.send_error(400, "Provide a symbol")
                return
            try:
                data = get_financials(symbol)
                status = 200
            except ValueError as exc:
                self.send_error(404, str(exc))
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
            symbols = query.get("symbols", [""])[0]
            if not symbols:
                self.send_error(400, "Provide at least one symbol")
                return
            try:
                data = get_fundamentals(symbols.split(","))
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
            if not symbol.isalnum() or period not in {"1d", "1mo", "6mo", "1y", "3y", "5y", "10y", "max"}:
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

        if parsed.path != "/api/quotes":
            return super().do_GET()

        symbols = urllib.parse.parse_qs(parsed.query).get("symbols", [""])[0]
        symbols = ",".join(symbol.upper() for symbol in symbols.split(",") if symbol.isalnum())
        if not symbols:
            self.send_error(400, "Provide at least one symbol")
            return

        now = time.time()
        if quote_cache["symbols"] == symbols and now - quote_cache["timestamp"] < CACHE_SECONDS:
            quotes = quote_cache["quotes"]
            cached = True
        else:
            quotes = []
            with ThreadPoolExecutor(max_workers=3) as executor:
                futures = {executor.submit(get_quote, symbol): symbol for symbol in symbols.split(",")}
                for future in as_completed(futures):
                    try:
                        quotes.append(future.result())
                    except Exception:
                        pass
            if not quotes:
                self.send_error(503, "Quote service temporarily unavailable")
                return
            quote_cache.update({"timestamp": now, "symbols": symbols, "quotes": quotes})
            cached = False

        body = json.dumps({"quotes": quotes, "updatedAt": int(quote_cache["timestamp"]), "cached": cached}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    print("Northstar local server: http://localhost:4175")
    ThreadingHTTPServer(("127.0.0.1", 4175), Server).serve_forever()
