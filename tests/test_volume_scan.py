"""Detector tests: synthetic quiet spike, loud spike rejected, pending."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from lib.volume_scan import detect_events, is_valid_scan_symbol, market_of

DAY = 86400
START = 1700000000


def bars(spike_volume=10_000_000, spike_close=100.0, follow_close=112.0, n=140):
    out = []
    for i in range(n):
        close = 100.0
        volume = 1_000_000
        if i == 100:
            close, volume = spike_close, spike_volume
        elif i > 100:
            # flat for five sessions, then drift to follow_close by +20
            close = 100.5 if i <= 105 else 100.5 + (follow_close - 100.5) * (i - 105) / 15
        out.append({"t": START + i * DAY, "c": close, "v": volume})
    return out


events = detect_events("TEST", bars(), opts={"lookback_days": 3650})
assert len(events) == 1, events
e = events[0]
assert e["multiple20"] == 10.0 and e["direction"] == "breakout", e
assert e["dayColor"] == "flat" and e["closeVsOpenPct"] is None, e
# Green spike day: close above prior close and above open.
green = detect_events("TEST", bars(spike_close=102.0), opts={"lookback_days": 3650})
assert green and green[0]["dayColor"] == "green" and green[0]["dayChangePct"] == 2.0, green
# Red spike day.
red = detect_events("TEST", bars(spike_close=98.0), opts={"lookback_days": 3650})
assert red and red[0]["dayColor"] == "red" and red[0]["dayChangePct"] == -2.0, red
assert e["follow20Pct"] > 5 and 0 < e["score"] <= 100, e

# Loud spike: price jumps 9% on the spike day, not quiet.
assert detect_events("TEST", bars(spike_close=109.0), opts={"lookback_days": 3650}) == []
# Small volume bump is not a spike.
assert detect_events("TEST", bars(spike_volume=1_500_000), opts={"lookback_days": 3650}) == []
# Breakdown direction.
down = detect_events("TEST", bars(follow_close=88.0), opts={"lookback_days": 3650})
assert down and down[0]["direction"] == "breakdown", down
# Too few bars: no events, never guessed.
assert detect_events("TEST", bars()[:50]) == []
assert is_valid_scan_symbol("BSE.NS") and is_valid_scan_symbol("BAJAJ-AUTO.NS")
assert is_valid_scan_symbol("M&M.NS") and not is_valid_scan_symbol("BAD SYMBOL!")
assert market_of("RELIANCE.NS") == "IN" and market_of("AAOI") == "US"
print("test_volume_scan PASS")
