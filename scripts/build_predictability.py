#!/usr/bin/env python3
"""Build data/volume-model.json: backtested spike probability model.

Training events are detected over 2 years of Yahoo daily bars WITHOUT
the follow5-flat filter (that filter would condition on the future),
for the India seed list plus a deterministic every-10th sample of the
Russell 3000 file. Validation is a time split inside lib/predictability.
Run: python3 scripts/build_predictability.py [--limit N]
"""

import argparse
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)

from lib.predictability import build_models, predict_event  # noqa: E402
from lib.volume_scan import fetch_daily, detect_events  # noqa: E402

OPTS = {"lookback_days": 730, "max_follow5_pct": None}


def symbols(limit=None):
    with open(os.path.join(ROOT, "scripts/universe/india_seed.json"),
              encoding="utf-8") as fh:
        india = json.load(fh)["symbols"]
    us = []
    russell_path = os.path.join(ROOT, "data/russell.json")
    if os.path.exists(russell_path):
        with open(russell_path, encoding="utf-8") as fh:
            data = json.load(fh)
        indices = data.get("indices", data)
        members = sorted(set(indices.get("russell1000", []))
                         | set(indices.get("russell2000", [])))
        us = members[::10]
    picked = india + us
    return picked[:limit] if limit else picked


def fetch_events(symbol):
    bars, meta = fetch_daily(symbol, "2y")
    return detect_events(symbol, bars, meta["name"], meta["currency"], OPTS)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int)
    parser.add_argument("--out")
    args = parser.parse_args()
    picked = symbols(args.limit)
    events, failed = [], []
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(fetch_events, s): s for s in picked}
        for future in as_completed(futures):
            try:
                events.extend(future.result())
            except Exception:
                failed.append(futures[future])
    # One event per symbol per cluster start; cap per symbol so a few
    # hyperactive names cannot dominate the fit.
    events.sort(key=lambda e: e["date"])
    per_symbol, kept = {}, []
    for event in events:
        count = per_symbol.get(event["symbol"], 0)
        if count < 8:
            kept.append(event)
            per_symbol[event["symbol"]] = count + 1
    models = build_models(kept)
    payload = {
        "generatedAt": int(time.time()),
        "source": "Yahoo Finance delayed daily bars, 2 years",
        "method": ("Regularised multinomial logistic regression on quiet "
                   "volume-spike events detected without the follow5-flat "
                   "filter; time-split validation (first 70% train, last "
                   "30% test). Probabilities only, not financial advice."),
        "trainingSymbols": len(picked),
        "failedSymbols": sorted(failed),
        "eventsByMarket": {
            "IN": sum(1 for e in kept if e["market"] == "IN"),
            "US": sum(1 for e in kept if e["market"] == "US")},
        **models,
    }
    out = args.out or os.path.join(ROOT, "data/volume-model.json")
    with open(out + ".tmp", "w", encoding="utf-8") as fh:
        json.dump(payload, fh)
    os.replace(out + ".tmp", out)
    print(f"model: {len(kept)} events from {len(picked)} symbols "
          f"({len(failed)} failed) -> {out}")
    for name, model in payload["models"].items():
        print(name, "n=", model["sampleSize"], "split", model["splitDate"],
              "test", model["test"])
    for symbol in ("BSE.NS", "KOTAKBANK.NS"):
        for event in kept:
            if event["symbol"] == symbol and event["date"] >= "2026-09-01":
                print(symbol, event["date"], event["candleColor"],
                      "follow20", event["follow20Pct"],
                      predict_event(payload, event))


if __name__ == "__main__":
    main()
