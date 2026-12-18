#!/usr/bin/env python3
"""Build data/volume-spikes.json: quiet volume-spike events, US + India.

US events come from the per-ticker 1y chart files the daily full build
already fetched (data/chart/*-1y.json, which now carry volumes), so the
scan adds no extra Yahoo traffic for 5,515 tickers. India events come
from live-fetching the seed list in scripts/universe/india_seed.json
(large liquid NSE names; coverage is stated in the output, never
implied to be the full NSE/BSE list).

Run standalone:  python3 scripts/build_volume_spikes.py [--india-only]
                 [--limit N] [--out PATH]
A symbol that fails is listed under "failed"; its events are absent,
never invented. If the US chart files carry no volumes yet (build
predates the volume field), US coverage says so plainly.
"""

import argparse
import glob
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)

from lib.volume_scan import detect_events, scan_symbol  # noqa: E402

MAX_EVENTS = 4000
MAX_PER_SYMBOL = 3


def us_events(data_dir, limit=None):
    files = sorted(glob.glob(os.path.join(data_dir, "chart", "*-1y.json")))
    if limit:
        files = files[:limit]
    events, scanned, no_volume = [], 0, 0
    for path in files:
        try:
            with open(path, encoding="utf-8") as fh:
                chart = json.load(fh)
        except (OSError, ValueError):
            continue
        points, volumes = chart.get("points") or [], chart.get("volumes")
        if not volumes or len(volumes) != len(points):
            no_volume += 1
            continue
        scanned += 1
        bars = [{"t": p[0], "c": p[1], "v": v}
                for p, v in zip(points, volumes) if v is not None]
        found = detect_events(chart.get("symbol") or "", bars)
        events.extend(found[:MAX_PER_SYMBOL])
    coverage = {"scanned": scanned, "chartFiles": len(files),
                "withoutVolume": no_volume}
    return events, coverage


def india_events(limit=None):
    seed_path = os.path.join(ROOT, "scripts", "universe", "india_seed.json")
    with open(seed_path, encoding="utf-8") as fh:
        symbols = json.load(fh)["symbols"]
    if limit:
        symbols = symbols[:limit]
    events, failed = [], []
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(scan_symbol, s): s for s in symbols}
        for future in as_completed(futures):
            symbol = futures[future]
            try:
                events.extend(future.result()["events"][:MAX_PER_SYMBOL])
            except Exception:
                failed.append(symbol)
    return events, {"seed": len(symbols), "failed": sorted(failed)}


def build(data_dir, india_only=False, limit=None):
    events, coverage = [], {}
    if india_only:
        coverage["us"] = {"scanned": 0, "note": "US scan runs in the daily full build"}
    else:
        found, coverage["us"] = us_events(data_dir, limit)
        events.extend(found)
    found, coverage["india"] = india_events(limit)
    events.extend(found)
    events.sort(key=lambda e: (e["score"], e["date"]), reverse=True)
    return {
        "generatedAt": int(time.time()),
        "source": "Yahoo Finance delayed daily bars",
        "method": ("Volume >=3x prior 20-day and >=2x prior 60-day average, "
                   "day move <=3.5%, cluster range <=8%, still within 5.5% "
                   "five sessions later; direction from session +20."),
        "coverage": coverage,
        "events": events[:MAX_EVENTS],
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--india-only", action="store_true")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--data-dir", default=os.path.join(ROOT, "data"))
    parser.add_argument("--out")
    args = parser.parse_args()
    payload = build(args.data_dir, args.india_only, args.limit)
    out = args.out or os.path.join(args.data_dir, "volume-spikes.json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out + ".tmp", "w", encoding="utf-8") as fh:
        json.dump(payload, fh)
    os.replace(out + ".tmp", out)
    print(f"volume spikes: {len(payload['events'])} events, "
          f"coverage {payload['coverage']} -> {out}")


if __name__ == "__main__":
    main()
