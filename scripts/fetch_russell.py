#!/usr/bin/env python3
"""Fetch Russell 1000 / 2000 membership and write data/russell.json.

Source: iShares Russell 1000 (IWB) and Russell 2000 (IWM) ETF holdings,
as republished daily by CompaniesMarketCap (iShares' own CSV endpoint
returns an HTML shell to non-browser clients). ETF holdings are a proxy
for index membership, labelled as such in the app; nothing is invented.
Russell 3000 is the union of the 1000 and 2000 (the IWV fund samples,
holding only ~2,580 names, so it is not used directly).

Usage: python3 scripts/fetch_russell.py [--if-stale]
--if-stale exits quietly when data/russell.json is under 7 days old, so
the hourly refresh workflow can call it every run. A failed fetch keeps
the previous file and exits non-zero only without --if-stale.
"""
import json
import re
import sys
import urllib.request
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "russell.json"
SOURCES = {
    "russell1000": ("IWB", "https://companiesmarketcap.com/ishares-russell-1000-etf/holdings/"),
    "russell2000": ("IWM", "https://companiesmarketcap.com/ishares-russell-2000-etf/holdings/"),
}
# Cash, futures and other non-equity lines that appear in fund holdings.
JUNK = {"USD", "XTSLA", "MSFUT", "SGAFT", "CAD", "EUR", "GBP"}
TICKER_RE = re.compile(r"^[A-Z][A-Z0-9.\-]{0,9}$")
FUTURE_RE = re.compile(r"^[A-Z]{2,4}[FGHJKMNQUVXZ]\d$")


def parse_holdings(html):
    """Return (as_of_date_str, [tickers]) from a holdings page."""
    m = re.search(r"holdings as of\s*(?:<[^>]+>\s*)*([A-Z][a-z]+ \d{1,2}, \d{4})", html)
    as_of = None
    if m:
        as_of = datetime.strptime(m.group(1), "%B %d, %Y").date().isoformat()
    tickers = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", html, re.S):
        cells = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", c)).strip()
                 for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        cells = [c for c in cells if c]
        # weight, name, ticker, isin, shares
        if len(cells) >= 3 and TICKER_RE.match(cells[2]):
            t = cells[2].replace(".", "-")  # BRK.B -> BRK-B, app convention
            if t not in JUNK and not FUTURE_RE.match(t):
                tickers.append(t)
    return as_of, sorted(set(tickers))


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Northstar data refresh"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "ignore")


def stale():
    if not OUT.exists():
        return True
    try:
        as_of = json.loads(OUT.read_text()).get("asOf")
        return (date.today() - date.fromisoformat(as_of)).days >= 7
    except Exception:
        return True


def main():
    if "--if-stale" in sys.argv and not stale():
        print("russell.json is fresh, skipping")
        return 0
    indices, dates = {}, []
    for key, (etf, url) in SOURCES.items():
        as_of, tickers = parse_holdings(fetch(url))
        if len(tickers) < 500:
            raise SystemExit(f"{etf}: only {len(tickers)} tickers parsed, refusing to write")
        indices[key] = tickers
        if as_of:
            dates.append(as_of)
        print(key, etf, len(tickers), "as of", as_of)
    indices["russell3000"] = sorted(set(indices["russell1000"]) | set(indices["russell2000"]))
    payload = {
        "asOf": min(dates) if dates else date.today().isoformat(),
        "source": "iShares IWB/IWM ETF holdings via CompaniesMarketCap; "
                  "Russell 3000 is the union of the 1000 and 2000",
        "indices": indices,
        "counts": {k: len(v) for k, v in indices.items()},
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, separators=(",", ":")) + "\n")
    print("wrote", OUT, payload["counts"], "asOf", payload["asOf"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
