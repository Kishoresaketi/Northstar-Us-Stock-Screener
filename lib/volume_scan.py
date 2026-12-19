"""Volume-spike / flat-price detection (accumulation scanner).

Pure detection over daily OHLCV bars plus a Yahoo Finance chart fetch
(no key, same delayed pipeline as api/chart.py). A "quiet spike" event is
a day (or short cluster) where traded volume jumps to a multiple of its
own 20/60-day average while the price barely moves on the day, stays in
a tight range through the cluster, and is still flat five sessions
later. What happened by session +20 is reported as breakout, breakdown,
still flat, or pending when the future bars do not exist yet. Nothing is
estimated: a symbol without enough bars or volume data yields no events.
"""

import json
import re
import urllib.parse
import urllib.request
from datetime import datetime, timezone

# US tickers plus India listings (RELIANCE.NS, BSE.BO, BAJAJ-AUTO.NS, M&M.NS).
SYMBOL_RE = re.compile(r"^[A-Z0-9&.\-]{1,20}$")

DEFAULTS = {
    "min_multiple_20": 3.0,   # spike day volume >= 3x prior 20-day average
    "min_multiple_60": 2.0,   # and >= 2x prior 60-day average
    "max_day_change_pct": 3.5,
    "max_window_range_pct": 8.0,
    "max_follow5_pct": 5.5,
    "cluster_gap": 3,         # merge spike days <=3 sessions apart
    "lookback_days": 180,     # only report events starting in this window
}


def is_valid_scan_symbol(symbol):
    return bool(symbol) and SYMBOL_RE.match(symbol) is not None


def market_of(symbol):
    if symbol.endswith(".NS") or symbol.endswith(".BO"):
        return "IN"
    return "US"


def fetch_daily(symbol, period="1y"):
    """Daily bars from Yahoo chart API: [{t, o, h, l, c, v}], plus meta.

    Raises on any failure; callers list the symbol as failed rather than
    guessing. Null bars are dropped, never interpolated.
    """
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/"
           f"{urllib.parse.quote(symbol)}?range={period}&interval=1d")
    request = urllib.request.Request(
        url, headers={"User-Agent": "Mozilla/5.0 (Northstar Screener)"})
    with urllib.request.urlopen(request, timeout=12) as response:
        # Bounded read: read(4_000_000) silently truncated an
        # over-cap body into a JSON error; raise past the cap instead.
        from lib.validate import read_json_bounded
        payload = read_json_bounded(response, 4_000_000)
    result = payload["chart"]["result"][0]
    quote = result.get("indicators", {}).get("quote", [{}])[0]
    bars = []
    for i, stamp in enumerate(result.get("timestamp", [])):
        def at(key):
            series = quote.get(key) or []
            return series[i] if i < len(series) else None
        close, volume = at("close"), at("volume")
        if close is None or volume is None:
            continue
        bars.append({"t": stamp, "o": at("open"), "h": at("high"),
                     "l": at("low"), "c": close, "v": volume})
    meta = result.get("meta", {})
    return bars, {
        "name": meta.get("longName") or meta.get("shortName"),
        "currency": meta.get("currency"),
        "exchange": meta.get("exchangeName"),
    }


def _mean(values):
    return sum(values) / len(values) if values else None


def _pct(new, old):
    if new is None or old in (None, 0):
        return None
    return (new / old - 1.0) * 100.0


def _date(stamp):
    return datetime.fromtimestamp(stamp, tz=timezone.utc).strftime("%Y-%m-%d")


def detect_events(symbol, bars, name=None, currency=None, opts=None):
    """Quiet-spike events for one symbol, newest first."""
    cfg = dict(DEFAULTS)
    if opts:
        cfg.update(opts)
    bars = [b for b in bars if b.get("c") and b.get("v") is not None]
    if len(bars) < 80:
        return []
    cutoff = bars[-1]["t"] - cfg["lookback_days"] * 86400
    spikes = []
    for i in range(60, len(bars)):
        if bars[i]["t"] < cutoff:
            continue
        avg20 = _mean([b["v"] for b in bars[i - 20:i]])
        avg60 = _mean([b["v"] for b in bars[i - 60:i]])
        if not avg20 or not avg60:
            continue
        mult20 = bars[i]["v"] / avg20
        mult60 = bars[i]["v"] / avg60
        if mult20 < cfg["min_multiple_20"] or mult60 < cfg["min_multiple_60"]:
            continue
        day_change = _pct(bars[i]["c"], bars[i - 1]["c"])
        if day_change is None or abs(day_change) > cfg["max_day_change_pct"]:
            continue
        spikes.append({"i": i, "mult20": mult20, "mult60": mult60,
                       "avg20": avg20, "day_change": day_change})
    # Cluster spike days that sit close together into one event.
    clusters = []
    for spike in spikes:
        if clusters and spike["i"] - clusters[-1][-1]["i"] <= cfg["cluster_gap"]:
            clusters[-1].append(spike)
        else:
            clusters.append([spike])
    events = []
    for cluster in clusters:
        start, end = cluster[0]["i"], cluster[-1]["i"]
        window = bars[start:end + 1]
        closes = [b["c"] for b in window]
        mean_close = _mean(closes)
        window_range = (max(closes) - min(closes)) / mean_close * 100.0
        if window_range > cfg["max_window_range_pct"]:
            continue
        follow5 = (_pct(bars[end + 5]["c"], bars[end]["c"])
                   if end + 5 < len(bars) else None)
        if (follow5 is not None and cfg["max_follow5_pct"] is not None
                and abs(follow5) > cfg["max_follow5_pct"]):
            continue
        follow20 = (_pct(bars[end + 20]["c"], bars[end]["c"])
                    if end + 20 < len(bars) else None)
        if follow20 is None:
            direction = "pending"
        elif follow20 >= 5.0:
            direction = "breakout"
        elif follow20 <= -5.0:
            direction = "breakdown"
        else:
            direction = "flat"
        peak = max(cluster, key=lambda s: s["mult20"])
        peak_bar = bars[peak["i"]]
        prior_close = bars[peak["i"] - 1]["c"] if peak["i"] else None
        close_vs_open = _pct(peak_bar["c"], peak_bar.get("o"))
        day_color = ("green" if peak["day_change"] > 0 else
                     "red" if peak["day_change"] < 0 else "flat")
        # Predictability features, all known at cluster end except
        # vol_persist3 (next 3 sessions; None while pending).
        hi, lo = peak_bar.get("h"), peak_bar.get("l")
        close_loc = ((peak_bar["c"] - lo) / (hi - lo) * 100.0
                     if hi is not None and lo is not None and hi > lo else None)
        candle_color = ("green" if close_vs_open is not None and close_vs_open > 0
                        else "red" if close_vs_open is not None and close_vs_open < 0
                        else "flat" if close_vs_open is not None else None)
        prior20 = _pct(bars[end]["c"], bars[start - 20]["c"]) if start >= 20 else None
        prior60 = _pct(bars[end]["c"], bars[start - 60]["c"]) if start >= 60 else None
        base60 = bars[max(0, start - 60):start]
        mean60 = _mean([b["c"] for b in base60]) if base60 else None
        high60 = max([b.get("h") or b["c"] for b in base60]) if base60 else None
        vs_mean60 = _pct(bars[end]["c"], mean60)
        dist_high60 = _pct(bars[end]["c"], high60)
        persist = None
        if end + 3 < len(bars) and peak["avg20"]:
            persist = _mean([b["v"] for b in bars[end + 1:end + 4]]) / peak["avg20"]
        # Accumulation score 0-100: spike size, flatness, persistence.
        score = (
            min(peak["mult20"], 10.0) / 10.0 * 45.0
            + max(0.0, 1.0 - window_range / cfg["max_window_range_pct"]) * 25.0
            + max(0.0, 1.0 - abs(peak["day_change"]) / cfg["max_day_change_pct"]) * 15.0
            + min(len(cluster), 5) / 5.0 * 15.0
        )
        events.append({
            "symbol": symbol,
            "name": name,
            "market": market_of(symbol),
            "currency": currency or ("INR" if market_of(symbol) == "IN" else "USD"),
            "date": _date(bars[start]["t"]),
            "endDate": _date(bars[end]["t"]),
            "spikeDays": len(cluster),
            "volume": int(bars[peak["i"]]["v"]),
            "avgVolume20": int(peak["avg20"]),
            "multiple20": round(peak["mult20"], 2),
            "multiple60": round(peak["mult60"], 2),
            "price": round(bars[end]["c"], 2),
            "dayChangePct": round(peak["day_change"], 2),
            "dayColor": day_color,
            "spikeDate": _date(peak_bar["t"]),
            "spikeOpen": None if peak_bar.get("o") is None else round(peak_bar["o"], 2),
            "spikeClose": round(peak_bar["c"], 2),
            "priorClose": None if prior_close is None else round(prior_close, 2),
            "closeVsOpenPct": None if close_vs_open is None else round(close_vs_open, 2),
            "candleColor": candle_color,
            "closeLocationPct": None if close_loc is None else round(close_loc, 1),
            "priorTrend20Pct": None if prior20 is None else round(prior20, 2),
            "priorTrend60Pct": None if prior60 is None else round(prior60, 2),
            "priceVs60MeanPct": None if vs_mean60 is None else round(vs_mean60, 2),
            "distFrom60HighPct": None if dist_high60 is None else round(dist_high60, 2),
            "volPersist3": None if persist is None else round(persist, 2),
            "sessionsSinceEnd": len(bars) - 1 - end,
            "windowRangePct": round(window_range, 2),
            "follow5Pct": None if follow5 is None else round(follow5, 2),
            "follow20Pct": None if follow20 is None else round(follow20, 2),
            "direction": direction,
            "score": round(score, 1),
            "latestPrice": round(bars[-1]["c"], 2),
            "sincePct": round(_pct(bars[-1]["c"], bars[end]["c"]) or 0.0, 2),
        })
    return sorted(events, key=lambda e: e["date"], reverse=True)


def scan_symbol(symbol, period="1y", opts=None, with_series=False):
    bars, meta = fetch_daily(symbol, period)
    out = {
        "symbol": symbol,
        "name": meta["name"],
        "market": market_of(symbol),
        "currency": meta["currency"],
        "bars": len(bars),
        "events": detect_events(symbol, bars, meta["name"], meta["currency"], opts),
    }
    if with_series:
        out["series"] = [[b["t"], b["c"], int(b["v"])] for b in bars]
    return out
