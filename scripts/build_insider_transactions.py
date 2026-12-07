#!/usr/bin/env python3
"""Build insider transactions per ticker from ALL cached Form 4 XMLs.

Supersedes the batch-3a build (scripts/build_insider_transactions.py
v1), which parsed only each top owner's most recent Form 4. This
version enumerates every Form 4 XML in the shared cache
(~/workspace/northstar-screener/form4-cache/, the filings enumerated
by scripts/build_insiders.py via EDGAR full-text search over
2016-01-01 to 2026-11-22) and writes data/insider-transactions.json:
the most recent 20 transactions per ticker, newest first.

Scope, stated plainly: the cache holds the filings the holdings
build downloaded — one filing per reporting owner per ticker in the
main, plus the extra filings tried when a latest filing carried no
holding — so this is the full transaction history *on file*, not
every Form 4 ever filed. A filing with no transaction rows
(holdings-only) contributes nothing. Joint filings are attributed to
the first reporting owner, the same caveat as the holdings build.
Filings whose issuer is outside the 517-ticker universe are skipped
(a filing where our issuer is only a reporting owner must not count
for our ticker), as are filings by the excluded spoof owners
(lib/form4.EXCLUDED_OWNER_CIKS). The cache carries no filing dates,
so rows sort by transaction date only. A zero reported price (gifts,
some grants) is stored as no price, never as a $0 value.

Usage:
    python3 scripts/build_insider_transactions.py [--limit 5]
    python3 scripts/build_insider_transactions.py --tickers AAPL,MSFT
    python3 scripts/build_insider_transactions.py --max-per-ticker 30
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
CACHE_DIR = os.path.join(WORKSPACE, "form4-cache")
OUT_PATH = os.path.join(ROOT, "data", "insider-transactions.json")
CIK_MAP_PATH = os.path.join(ROOT, "data", "cik-map.json")

MAX_TX_PER_TICKER = 20

METHOD = (
    "Recent insider transactions. Per ticker, the nonDerivativeTransaction "
    "rows of every Form 4 XML in the shared cache (filings enumerated by "
    "scripts/build_insiders.py via EDGAR full-text search over 2016-01-01 "
    "to 2026-11-22; one filing per reporting owner in the main, plus the "
    "extra filings tried when a latest filing carried no holding). Only "
    "rows whose security title names the ticker's common stock are kept "
    "(lib/form4.title_matches); derivative rows are never parsed. Direction "
    "comes from the acquired/disposed code. Most recent 20 transactions "
    "per ticker, newest first, sorted by transaction date (the cache "
    "carries no filing dates). Joint filings are attributed to the first "
    "reporting owner. A zero reported price is stored as no price."
)


def build(limit=None, only=None, max_per_ticker=MAX_TX_PER_TICKER):
    with open(CIK_MAP_PATH, encoding="utf-8") as fh:
        cik_map = json.load(fh)
    # cik-map.json: {ticker: cik} or {"entries": {...}} — accept both.
    cik_by_ticker = cik_map.get("entries", cik_map) if isinstance(cik_map, dict) else {}
    # One CIK can carry several class tickers (FOX/FOXA, GOOG/GOOGL,
    # NWS/NWSA): the transactions belong to every class, and the
    # title match inside parse_form4_transactions filters by class.
    tickers_by_cik = {}
    for sym, entry in cik_by_ticker.items():
        cik = entry.get("cik") if isinstance(entry, dict) else entry
        if cik:
            tickers_by_cik.setdefault(str(cik).lstrip("0"), []).append(sym)
    for syms in tickers_by_cik.values():
        syms.sort()

    files = sorted(f for f in os.listdir(CACHE_DIR) if f.endswith(".xml"))
    per_ticker = {}
    stats = {"files": len(files), "parse_error": 0, "unmapped_issuer": 0,
             "excluded_owner": 0, "filings_with_tx": 0,
             "filings_without_tx": 0, "tickers": 0, "transactions": 0,
             "date_min": None, "date_max": None}
    for fn in files:
        path = os.path.join(CACHE_DIR, fn)
        try:
            with open(path, "rb") as fh:
                xml_bytes = fh.read()
        except OSError:
            stats["parse_error"] += 1
            continue
        try:
            parsed = form4.parse_form4_xml(xml_bytes, "")
        except Exception:
            stats["parse_error"] += 1
            continue
        if parsed.get("parse_error"):
            stats["parse_error"] += 1
            continue
        issuer_cik = (parsed.get("issuer_cik") or "").lstrip("0")
        symbols = tickers_by_cik.get(issuer_cik)
        if not symbols:
            # Issuer outside our universe (our CIK only a reporting
            # owner on this filing): must not count for our ticker.
            stats["unmapped_issuer"] += 1
            continue
        owners = parsed.get("owners") or []
        if not owners:
            stats["filings_without_tx"] += 1
            continue
        first = owners[0]
        if str(first.get("cik", "")).lstrip("0") in form4.EXCLUDED_OWNER_CIKS:
            stats["excluded_owner"] += 1
            continue
        any_rows = False
        for symbol in symbols:
            try:
                rows = form4.parse_form4_transactions(xml_bytes, symbol)
            except Exception:
                stats["parse_error"] += 1
                continue
            if not rows:
                continue
            any_rows = True
            bucket = per_ticker.setdefault(symbol, [])
            for row in rows:
                bucket.append({
                    "date": row["date"],
                    "owner": first.get("name") or "—",
                    "owner_cik": first.get("cik") or "",
                    "code": row["code"],
                    "label": row["label"],
                    "side": row["side"],
                    "shares": row["shares"],
                    "price": row["price"],
                    "value": row["value"],
                    "shares_after": row["shares_after"],
                })
                d = row["date"]
                if d:
                    if stats["date_min"] is None or d < stats["date_min"]:
                        stats["date_min"] = d
                    if stats["date_max"] is None or d > stats["date_max"]:
                        stats["date_max"] = d
        if any_rows:
            stats["filings_with_tx"] += 1
        else:
            stats["filings_without_tx"] += 1

    symbols = sorted(per_ticker)
    if only:
        wanted = {s.strip().upper() for s in only.split(",") if s.strip()}
        symbols = [s for s in symbols if s in wanted]
    if limit:
        symbols = symbols[:limit]
    entries = {}
    for symbol in symbols:
        txs = sorted(per_ticker[symbol], key=lambda t: t["date"] or "",
                     reverse=True)[:max_per_ticker]
        stats["tickers"] += 1
        if txs:
            entries[symbol] = {"transactions": txs, "count": len(txs)}
            stats["transactions"] += len(txs)
    out = {
        "quarter": "2026-06-30",
        "built": date.today().isoformat(),
        "method": METHOD,
        "max_per_ticker": max_per_ticker,
        "entries": entries,
    }
    with open(OUT_PATH, "w", encoding="utf-8") as fh:
        json.dump(out, fh)
    return out, stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--tickers", default=None)
    parser.add_argument("--max-per-ticker", type=int, default=MAX_TX_PER_TICKER)
    args = parser.parse_args()
    _out, stats = build(limit=args.limit, only=args.tickers,
                        max_per_ticker=args.max_per_ticker)
    print(f"files: {stats['files']}, parse errors: {stats['parse_error']}, "
          f"unmapped issuers: {stats['unmapped_issuer']}, excluded owners: "
          f"{stats['excluded_owner']}")
    print(f"filings with tx: {stats['filings_with_tx']}, without: "
          f"{stats['filings_without_tx']}")
    print(f"tickers: {stats['tickers']}, transactions: {stats['transactions']}, "
          f"date range: {stats['date_min']} to {stats['date_max']}")
    print(f"wrote {OUT_PATH}")


if __name__ == "__main__":
    main()
