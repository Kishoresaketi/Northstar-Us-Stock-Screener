#!/usr/bin/env python3
"""Build recent insider transactions per ticker from cached Form 4 XMLs.

Reads the holdings staging file (~/workspace/northstar-screener/
insiders-2026Q2.json, built by scripts/build_insiders.py): for each
ticker, each top owner's most recent Form 4 is already downloaded in
~/workspace/northstar-screener/form4-cache/{accession}.xml. This script
parses the nonDerivativeTransaction rows of those filings
(lib/form4.parse_form4_transactions) and writes
data/insider-transactions.json: the most recent 20 transactions per
ticker, newest first.

Scope, stated plainly: these are the transactions in each top owner's
*latest* filing only — not a full multi-year transaction history per
insider. A filing with no transaction rows (holdings-only) contributes
nothing. Joint filings are attributed to the first reporting owner, the
same caveat as the holdings build. Tickers whose top owners have no
cached XML, or whose filings carry no matching transactions, get no
entry rather than a guess.

Usage:
    python3 scripts/build_insider_transactions.py [--limit 5]
    python3 scripts/build_insider_transactions.py --tickers AAPL,MSFT
"""

import argparse
import json
import os
import sys
from datetime import date

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)

import lib.form4 as form4

WORKSPACE = os.path.join(ROOT, "..")
INSIDERS_PATH = os.path.join(WORKSPACE, "insiders-2026Q2.json")
CACHE_DIR = os.path.join(WORKSPACE, "form4-cache")
OUT_PATH = os.path.join(ROOT, "data", "insider-transactions.json")
CIK_MAP_PATH = os.path.join(ROOT, "data", "cik-map.json")

MAX_OWNERS_PER_TICKER = 10
MAX_TX_PER_TICKER = 20

METHOD = (
    "Recent insider transactions, Q2 2026 label. Per ticker, the "
    "nonDerivativeTransaction rows of each top owner's most recent Form 4 "
    "(the filings already enumerated and downloaded by "
    "scripts/build_insiders.py, cached under form4-cache/). Only rows "
    "whose security title names the ticker's common stock are kept "
    "(lib/form4.title_matches); derivative rows are never parsed. "
    "Direction comes from the acquired/disposed code. Most recent 20 "
    "transactions per ticker, newest first. Joint filings are attributed "
    "to the first reporting owner."
)


def build(limit=None, only=None):
    with open(INSIDERS_PATH, encoding="utf-8") as fh:
        insiders = json.load(fh)
    with open(CIK_MAP_PATH, encoding="utf-8") as fh:
        cik_map = json.load(fh)
    # cik-map.json: {ticker: cik} or {"entries": {...}} — accept both.
    cik_by_ticker = cik_map.get("entries", cik_map) if isinstance(cik_map, dict) else {}

    entries = {}
    stats = {"tickers": 0, "transactions": 0, "cache_miss": 0,
             "parse_error": 0, "issuer_mismatch": 0, "tickers_empty": 0}
    symbols = sorted(insiders.get("entries", {}).keys())
    if only:
        wanted = {s.strip().upper() for s in only.split(",") if s.strip()}
        symbols = [s for s in symbols if s in wanted]
    if limit:
        symbols = symbols[:limit]
    for symbol in symbols:
        entry = insiders["entries"][symbol]
        issuer_cik = None
        cik_entry = cik_by_ticker.get(symbol)
        if isinstance(cik_entry, dict):
            issuer_cik = str(cik_entry.get("cik", "")).lstrip("0") or None
        elif cik_entry:
            issuer_cik = str(cik_entry).lstrip("0") or None
        txs = []
        for owner in (entry.get("top") or [])[:MAX_OWNERS_PER_TICKER]:
            accession = owner.get("accession")
            if not accession:
                continue
            path = os.path.join(CACHE_DIR, accession + ".xml")
            try:
                with open(path, "rb") as fh:
                    xml_bytes = fh.read()
            except OSError:
                stats["cache_miss"] += 1
                continue
            try:
                rows = form4.parse_form4_transactions(xml_bytes, symbol)
            except Exception:
                stats["parse_error"] += 1
                continue
            if not rows:
                continue
            # The holdings build already verified this filing belongs to
            # the issuer; re-check the XML's own issuer block when the
            # CIK map has one, and drop the filing on mismatch.
            if issuer_cik:
                parsed = form4.parse_form4_xml(xml_bytes, symbol)
                if parsed.get("issuer_cik") and parsed["issuer_cik"] != issuer_cik:
                    stats["issuer_mismatch"] += 1
                    continue
            for row in rows:
                txs.append({
                    "date": row["date"],
                    "owner": owner.get("name") or "—",
                    "owner_cik": owner.get("cik") or "",
                    "code": row["code"],
                    "label": row["label"],
                    "side": row["side"],
                    "shares": row["shares"],
                    "price": row["price"],
                    "value": row["value"],
                    "shares_after": row["shares_after"],
                    "filing_date": owner.get("filing_date") or "",
                })
        txs.sort(key=lambda t: (t["date"], t["filing_date"]), reverse=True)
        txs = txs[:MAX_TX_PER_TICKER]
        stats["tickers"] += 1
        if txs:
            entries[symbol] = {"transactions": txs, "count": len(txs)}
            stats["transactions"] += len(txs)
        else:
            stats["tickers_empty"] += 1
    out = {
        "quarter": insiders.get("quarter", "2026-06-30"),
        "built": date.today().isoformat(),
        "method": METHOD,
        "entries": entries,
    }
    with open(OUT_PATH, "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=1)
    return out, stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--tickers", default=None)
    args = parser.parse_args()
    _out, stats = build(limit=args.limit, only=args.tickers)
    print(f"tickers: {stats['tickers']} (empty: {stats['tickers_empty']}), "
          f"transactions: {stats['transactions']}, cache miss: "
          f"{stats['cache_miss']}, parse errors: {stats['parse_error']}, "
          f"issuer mismatch: {stats['issuer_mismatch']}")
    print(f"wrote {OUT_PATH}")


if __name__ == "__main__":
    main()
