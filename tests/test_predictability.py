import json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from lib.predictability import build_models, predict_event, outcome
from lib.volume_scan import detect_events

# Synthetic bars: flat base, one huge-volume red-candle spike, then rise.
bars = []
price = 100.0
for i in range(140):
    bars.append({"t": 1700000000 + i * 86400, "o": price, "h": price + 1,
                 "l": price - 1, "c": price, "v": 1000})
bars[100].update({"o": 102.0, "h": 102.5, "l": 99.5, "c": 100.5, "v": 8000})
for i in range(101, 140):
    bars[i]["c"] = 100.5 + (i - 100) * 0.4
    bars[i]["o"] = bars[i]["c"]; bars[i]["h"] = bars[i]["c"] + 1; bars[i]["l"] = bars[i]["c"] - 1
    bars[i]["v"] = 2500
events = detect_events("TEST.NS", bars, opts={"lookback_days": 10000, "max_follow5_pct": None})
assert events, "spike not detected"
e = events[0]
assert e["candleColor"] == "red", e
assert e["closeLocationPct"] is not None and e["volPersist3"] == 2.5, e
assert outcome({"follow20Pct": 9.56}, "20") == "up"
assert outcome({"follow20Pct": -6.0}, "20") == "down"
assert outcome({"follow5Pct": 1.0}, "5") == "flat"
assert outcome({"follow5Pct": None}, "5") is None

# Shipped model: sane probabilities, validation present, sums to 1.
root = os.path.join(os.path.dirname(__file__), "..")
model = json.load(open(os.path.join(root, "data/volume-model.json")))
assert model["sampleEvents"] >= 500, model["sampleEvents"]
for name in ("h5_base", "h5_persist", "h20_base", "h20_persist"):
    m = model["models"][name]
    assert m["test"] and m["test"]["n"] >= 100 and m["splitDate"], name
    assert 0 <= m["test"]["accuracy"] <= 1
spikes = json.load(open(os.path.join(root, "data/volume-spikes.json")))["events"]
kotak = [x for x in spikes if x["symbol"] == "KOTAKBANK.NS" and x["date"] == "2026-10-01"]
assert kotak and kotak[0]["candleColor"] == "red", kotak
pred = predict_event(model, kotak[0])
for h in ("h5", "h20"):
    total = pred[h]["up"] + pred[h]["flat"] + pred[h]["down"]
    assert abs(total - 1.0) < 0.01, (h, total)
    assert pred[h]["drivers"], h
pending = dict(kotak[0]); pending["volPersist3"] = None
assert predict_event(model, pending)["provisional"] is True
print("test_predictability PASS", model["sampleEvents"], "events",
      "kotak h20", pred["h20"])
