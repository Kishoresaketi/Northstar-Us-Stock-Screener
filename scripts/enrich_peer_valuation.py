#!/usr/bin/env python3
"""Enrich the peer entries in data/financials/*.json with the valuation
multiples the Phase 5 peer valuation table needs (batch 5a).

The static peer entries were trimmed to 12 keys (symbol, name, price,
cap, pe, eps_ttm, roe, roce, growth, debt_equity, book_value_per_share,
changePercent) by an older build; EV/EBITDA, price/FCF and price/sales
were never among them. The live /api/financials endpoint already returns
full peer metrics dicts (verified Dec 7, 2026: _get_financials_live
returns ev_ebitda, pfcf and ps per peer), so the next daily full rebuild
produces a superset of this enrichment and the fields survive it; and
scripts/rebuild_financials.py preserves peers from the old file, so a
targeted rebuild keeps them too.

This script copies the three multiples from each peer's own stored
metrics block into the peer entries that name it — no network, no
EDGAR refetch, no new values invented: a multiple that is None in the
peer's own file stays None (shown as a dash on the profile). Peer
multiples are build-time values, same as the peer P/E already stored.

Usage:
    python3 scripts/enrich_peer_valuation.py [--backup DIR]
    python3 scripts/enrich_peer_valuation.py --validate-only [--backup DIR]

The backup lives under ~/workspace/northstar-screener (not /tmp, which
gets cleaned). The validation pass writes
scripts/peer-valuation-enrichment-2026-12-07.json with coverage counts.
"""
import argparse
import json
import os
import shutil
import sys

ROOT = os.path.join(os.path.dirname(__file__), "..")
DATA = os.path.join(ROOT, "data", "financials")
REPORT = os.path.join(os.path.dirname(__file__),
                      "peer-valuation-enrichment-2026-12-07.json")
DEFAULT_BACKUP = os.path.expanduser(
    "~/workspace/northstar-screener/peer-valuation-backup-2026-12-07")

# The valuation multiples the peer table shows. Only these three are
# added; every other peer key is left exactly as it was.
ENRICH_KEYS = ("ev_ebitda", "pfcf", "ps")


def enrich_peer_entries(peers, metrics_by_symbol):
    """Return (new_peers, changed_entries): each peer entry gains the
    valuation multiples from that peer's own stored metrics block.
    A peer with no stored file, or a multiple that is None there, keeps
    None for that multiple — never a fabricated value."""
    new_peers = []
    changed = 0
    for peer in peers or []:
        entry = dict(peer)
        own = metrics_by_symbol.get(peer.get("symbol"), {}) or {}
        touched = False
        for key in ENRICH_KEYS:
            # The key is always written, even when the value is None: the
            # stored entry then matches the live endpoint's shape (full
            # metrics dicts, missing multiples present as null) instead of
            # leaving the reader to guess whether the script ran.
            value = own.get(key)
            if key not in entry or entry[key] != value:
                entry[key] = value
                touched = True
        if touched:
            changed += 1
        new_peers.append(entry)
    return new_peers, changed


def load(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--backup", default=DEFAULT_BACKUP)
    parser.add_argument("--validate-only", action="store_true")
    args = parser.parse_args()

    files = sorted(f for f in os.listdir(DATA) if f.endswith(".json"))
    report = {"tickers": 0, "files_changed": 0, "peer_entries": 0,
              "entries_enriched": 0, "coverage": {}, "unchanged": []}
    if args.validate_only:
        print("validate-only: no files written")
    else:
        os.makedirs(args.backup, exist_ok=True)
        backed_up = 0
        for f in files:
            # Never overwrite an existing backup: the first run's copy is
            # the pristine pre-enrichment state, and a re-run must keep it.
            dest = os.path.join(args.backup, f)
            if not os.path.exists(dest):
                shutil.copy2(os.path.join(DATA, f), dest)
                backed_up += 1
        print(f"backup: {backed_up} new files -> {args.backup}")

    docs = {}
    for f in files:
        docs[f[:-5]] = load(os.path.join(DATA, f))
    metrics_by_symbol = {sym: (doc.get("metrics") or {})
                         for sym, doc in docs.items()}
    for key in ENRICH_KEYS:
        report["coverage"][key] = sum(
            1 for m in metrics_by_symbol.values() if m.get(key) is not None)

    for symbol, doc in sorted(docs.items()):
        report["tickers"] += 1
        peers = doc.get("peers") or []
        report["peer_entries"] += len(peers)
        new_peers, changed = enrich_peer_entries(peers, metrics_by_symbol)
        report["entries_enriched"] += changed
        if not changed:
            report["unchanged"].append(symbol)
            continue
        report["files_changed"] += 1
        if args.validate_only:
            continue
        new_doc = dict(doc)
        new_doc["peers"] = new_peers
        tmp = os.path.join(DATA, symbol + ".json.tmp")
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(new_doc, fh)
        os.replace(tmp, os.path.join(DATA, symbol + ".json"))

    # Coverage after the run: peer entries carrying each multiple.
    for key in ENRICH_KEYS:
        report["coverage"]["peer_entries_with_" + key] = sum(
            1 for doc in docs.values()
            for p in (doc.get("peers") or [])
            if (metrics_by_symbol.get(p.get("symbol"), {}) or {}).get(key)
            is not None)
    with open(REPORT, "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=1)
    print(f"tickers: {report['tickers']}, files changed: "
          f"{report['files_changed']}, peer entries: "
          f"{report['peer_entries']}, enriched: "
          f"{report['entries_enriched']}")
    print(f"coverage: {report['coverage']}")
    print(f"report: {REPORT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
