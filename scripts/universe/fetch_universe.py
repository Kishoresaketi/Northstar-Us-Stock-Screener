#!/usr/bin/env python3
"""Fetch the screener universe (S&P 500 + Nasdaq-100) from free public lists
and snapshot it into this directory, so the universe is reproducible.

Sources:
- S&P 500: datasets/s-and-p-500-companies on GitHub (Wikipedia-derived CSV)
- Nasdaq-100: Wikipedia "List of NASDAQ-100 companies" via the MediaWiki API
- Full listed universe (maximum-universe expansion, Nov 30 2026): NASDAQ
  Trader Symbol Directory (nasdaqlisted.txt + otherlisted.txt) — the
  authoritative daily list of every security listed on a US exchange.
  NOTE: the old /dynamic/symboldirectory/ path 404s as of Nov 30, 2026;
  /dynamic/SymDir/ is the working path.

Run: python3 scripts/universe/fetch_universe.py
Outputs: sp500.csv, nasdaq100.csv, universe.json, all_listed.csv, all_listed.json
"""

import csv
import json
import os
import re
import urllib.request
from html.parser import HTMLParser

HERE = os.path.dirname(os.path.abspath(__file__))
UA = {"User-Agent": "NorthstarScreener research contact kishore.svjr@gmail.com"}
SP500_URL = "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"
NDX_URL = ("https://en.wikipedia.org/w/api.php?action=parse"
           "&page=List_of_NASDAQ-100_companies&prop=text&format=json&formatversion=2")
NASDAQ_LISTED_URL = "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt"
OTHER_LISTED_URL = "https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt"

# CQS exchange codes in otherlisted.txt -> exchange name. Unmapped codes are
# kept as-is (never guessed). "F" is the Texas Stock Exchange (TXSE), which
# started listing in 2026 — its test tickers literally read "TXSE Test Stk".
ALL_LISTED_EXCHANGES = {
    "N": "NYSE",
    "A": "NYSE American",
    "P": "NYSE Arca",
    "Z": "Cboe BZX",
    "F": "Texas Stock Exchange (TXSE)",
}

# The Trader files list every listed security, not just common stock: ETFs,
# warrants, rights, units, preferreds, notes and debentures are in there too.
# The screener covers common stock only, so rows are kept only when the
# security name reads as common equity. Word-boundary matching matters here:
# a plain substring test for "right" would also catch "Bright" and friends.
# A bare company name with no security-type suffix (e.g. "Visa Inc.") is
# common stock too: NYSE names often carry no suffix, so once the bad markers
# below are ruled out the name is kept. A "%" in the name is a giveaway for
# a coupon-bearing preferred/note, and no common-stock name carries one.
# "Trust" alone is NOT a bad marker: REITs (Camden Property Trust, Digital
# Realty Trust) and Northern Trust are common stock; only "Capital Trust"
# vehicles and trust certificates are debt-like. Likewise "Shares of
# Beneficial Interest" is how REIT common shares are legally described
# (American Homes 4 Rent, COPT Defense Properties, Vivmark Residential),
# so it is excluded only when no REIT/operating marker is present — the
# closed-end funds that use the same phrasing carry none of these markers.
_BAD_NAME_WORDS = (
    r"warrants?", r"rights?", r"units?", r"preferred", r"pfd", r"perp",
    r"notes?", r"debentures?", r"\betf\b", r"\betns?\b", r"\badw\b",
    r"\bzones\b", r"\bctf\b", r"\bauthority\b", r"closed end fund",
    r"capital trust", r"fund", r"limited partner", r"limited liability",
    r"\bstrats\b", r"\bdue\b",
)
# REIT/operating markers that rescue a "Shares of Beneficial Interest" name.
_BI_KEEP_MARKERS = (
    "reit", "properties", "realty", "lodging", "residential", "hotel",
    "hospitality", "healthcare trust", "mortgage", "credit company",
    "income company", "diversified holdings", "holdings", "homes",
)
# Phrases that rescue a bare "... Trust" name with no security-type suffix.
_TRUST_KEEP_PHRASES = (
    "property trust", "realty trust", "mortgage trust",
    "real estate investment trust", "reit",
)
_GOOD_NAME_PHRASES = (
    "common stock", "common shares", "common share",
    "ordinary shares", "ordinary share",
    "american depositary shares", "american depository shares",
    "capital stock", "voting shares",
    "new york registry shares", "ny registry shares", "registered shares",
    "class a shares", "class b shares", "class c shares",
)

# ICB industry (Nasdaq-100 list) -> GICS sector (S&P 500 list) for one sector key.
ICB_TO_GICS = {
    "Technology": "Information Technology",
    "Telecommunications": "Communication Services",
    "Consumer Discretionary": "Consumer Discretionary",
    "Consumer Staples": "Consumer Staples",
    "Health Care": "Health Care",
    "Financials": "Financials",
    "Industrials": "Industrials",
    "Energy": "Energy",
    "Utilities": "Utilities",
    "Real Estate": "Real Estate",
    "Materials": "Materials",
    "Communication Services": "Communication Services",
}


def normalize_symbol(symbol):
    """Yahoo and SEC both use BRK-B style (dash) for share classes."""
    return symbol.strip().upper().replace(".", "-")


# The Wikipedia Nasdaq-100 list uses ICB classifications, which do not line
# up with the S&P 500 list's GICS sectors (e.g. ASML lands in "Industrial
# Machinery", PDD in "Technology"). For the Nasdaq-100-only names — the ones
# with no GICS entry — the sector below was verified against Nasdaq's quote
# summary API and the sub-industry aligned to the GICS name, so peer
# grouping compares like with like. Applied only to tickers that are NOT in
# the S&P 500 (their GICS entry wins).
# Tickers to leave out even if a source lists them: SPCX/SpaceX is a
# private company with no public ticker — it appeared as a bad row in
# the Wikipedia Nasdaq-100 list (Nov 2026) and its EDGAR match is an
# unrelated entity, so including it would publish invented figures.
EXCLUDED_TICKERS = {"SPCX"}

NDX_ONLY_OVERRIDES = {
    "ALAB": ("Information Technology", "Semiconductors"),
    "ALNY": ("Health Care", "Biotechnology"),
    "ARM": ("Information Technology", "Semiconductors"),
    "ASML": ("Information Technology", "Semiconductors"),
    "CCEP": ("Consumer Staples", "Soft Drinks"),
    "CRWV": ("Information Technology", "Application Software"),
    "FER": ("Industrials", "Construction & Engineering"),
    "MELI": ("Consumer Discretionary", "Internet & Direct Marketing Retail"),
    "MSTR": ("Information Technology", "Application Software"),
    "NBIS": ("Information Technology", "Application Software"),
    "PDD": ("Consumer Discretionary", "Internet & Direct Marketing Retail"),
    "RKLB": ("Industrials", "Aerospace & Defense"),
    "SHOP": ("Information Technology", "Application Software"),
    "TRI": ("Industrials", "Professional Services"),
}

# S&P 500 entries the upstream CSV mislabels (verified Nov 16, 2026 — the
# live constituents.csv still lists DD as Industrials). Applied on every
# re-fetch so the error cannot come back.
SP500_OVERRIDES = {
    # DuPont is a chemicals company (Materials / Specialty Chemicals), not
    # an industrial conglomerate — without this, its peers come out as
    # 3M, Honeywell, Caterpillar and the like instead of Sherwin-Williams,
    # Ecolab, PPG, Linde and Dow.
    "DD": ("Materials", "Specialty Chemicals"),
}


def fetch_sp500():
    req = urllib.request.Request(SP500_URL, headers=UA)
    text = urllib.request.urlopen(req, timeout=30).read().decode("utf-8")
    rows = list(csv.DictReader(text.splitlines()))
    out = []
    for r in rows:
        out.append({
            "symbol": normalize_symbol(r["Symbol"]),
            "name": r["Security"].strip(),
            "sector": r["GICS Sector"].strip(),
            "subindustry": r["GICS Sub-Industry"].strip(),
        })
    return out


class _TableParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables = []
        self.cur_table = None
        self.cur_row = None
        self.cur_cell = None
        self.in_table = False

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.cur_table = []
            self.in_table = True
        elif tag == "tr" and self.in_table:
            self.cur_row = []
        elif tag in ("td", "th") and self.cur_row is not None:
            self.cur_cell = ""

    def handle_endtag(self, tag):
        if tag == "table" and self.in_table:
            self.tables.append(self.cur_table)
            self.cur_table = None
            self.in_table = False
        elif tag == "tr" and self.cur_row is not None:
            self.cur_table.append(self.cur_row)
            self.cur_row = None
        elif tag in ("td", "th") and self.cur_cell is not None:
            self.cur_row.append(self.cur_cell.strip())
            self.cur_cell = None

    def handle_data(self, d):
        if self.cur_cell is not None:
            self.cur_cell += d


def fetch_nasdaq100():
    req = urllib.request.Request(NDX_URL, headers=UA)
    data = json.load(urllib.request.urlopen(req, timeout=30))
    parser = _TableParser()
    parser.feed(data["parse"]["text"])
    for table in parser.tables:
        if not table:
            continue
        header = [c.lower() for c in table[0]]
        if "ticker" in header and "company" in header:
            out = []
            for row in table[1:]:
                if len(row) < 5:
                    continue
                out.append({
                    "symbol": normalize_symbol(row[0]),
                    "name": row[1],
                    "sector": ICB_TO_GICS.get(row[3], row[3]),
                    "subindustry": row[4],
                })
            return out
    raise RuntimeError("Nasdaq-100 constituents table not found on Wikipedia")


def fetch_text(url, attempts=3):
    """GET a URL as text, retrying transient failures (the Trader files are
    the one source the full universe cannot be built without)."""
    last = None
    for _ in range(attempts):
        try:
            req = urllib.request.Request(url, headers=UA)
            return urllib.request.urlopen(req, timeout=30).read().decode("utf-8")
        except Exception as exc:  # noqa: BLE001 - retry, then surface the last one
            last = exc
    raise RuntimeError(f"fetch failed after {attempts} attempts: {url}: {last}")


def _is_common_stock(symbol, name, is_etf):
    """True when a Trader-file row reads as listed common equity."""
    if is_etf:
        return False
    # In otherlisted.txt a "$" in the symbol marks a preferred series
    # (BAC$E, USB$H); no common stock carries one.
    if "$" in symbol:
        return False
    lowered = name.lower()
    if "%" in lowered:
        return False
    if any(re.search(r"\b" + word + r"\b", lowered) for word in _BAD_NAME_WORDS):
        return False
    # "Depositary Shares" on their own are preferred depositary shares
    # (EQH$A, MET$E); ADRs are the exception and read as common equity.
    if "depositary" in lowered or "depository" in lowered:
        is_adr = ("american deposit" in lowered
                  or re.search(r"\badrs?\b", lowered) is not None)
        if not is_adr:
            return False
    has_good = any(phrase in lowered for phrase in _GOOD_NAME_PHRASES)
    # "Shares of Beneficial Interest" is REIT common-share language, but the
    # same phrasing is used by closed-end funds; keep only the REIT/operating
    # names, which carry one of the markers above. "Cmn Shs of BI" is the
    # same phrasing abbreviated (Source Capital).
    if ("beneficial interest" in lowered
            or re.search(r"\bof bi\b", lowered) is not None):
        if not any(marker in lowered for marker in _BI_KEEP_MARKERS):
            return False
    # A bare "... Trust" name with no security-type suffix is a closed-end
    # fund (BlackRock Income Trust, Eaton Vance Municipal Income Trust),
    # unless it reads as a REIT (Property/Realty/Mortgage Trust, REIT).
    if re.search(r"\btrust\b", lowered) and not has_good:
        if not any(phrase in lowered for phrase in _TRUST_KEEP_PHRASES):
            return False
    if has_good:
        return True
    # Bare company name (e.g. "Visa Inc."): no security-type marker at all,
    # so this is the plain listed common stock, not a structured product.
    return True


def fetch_all_listed():
    """Every listed US common stock, from the NASDAQ Trader Symbol Directory.

    nasdaqlisted.txt covers NASDAQ-listed securities; otherlisted.txt covers
    NYSE / NYSE American / NYSE Arca / Cboe BZX. Test issues, ETFs and
    non-common-stock securities (warrants, rights, units, preferreds, notes)
    are dropped. Symbols are normalized the same way as the 517 universe
    (BRK.B -> BRK-B) so the two merge cleanly. The Trader files carry no
    sector, so sector/subindustry come from the 517 lists where a ticker is
    in them and are None (unknown, never guessed) everywhere else.
    """
    out = {}
    for url, sym_col, exchange, header in (
        (NASDAQ_LISTED_URL, "Symbol", "NASDAQ", "Symbol|Security Name|"),
        (OTHER_LISTED_URL, "ACT Symbol", None, "ACT Symbol|Security Name|"),
    ):
        text = fetch_text(url)
        # The Trader host sometimes answers with an error/redirect page at
        # HTTP 200 instead of the file. A wrong header means the fetch did
        # not return the directory at all: fail loudly rather than silently
        # writing a partial universe.
        if not text.startswith(header):
            raise RuntimeError(f"unexpected content from {url}: first 120 chars: {text[:120]!r}")
        rows = list(csv.DictReader(text.splitlines(), delimiter="|"))
        for row in rows:
            symbol = (row.get(sym_col) or "").strip()
            name = (row.get("Security Name") or "").strip()
            if not symbol or not name:
                continue  # skips the "File Creation Time" footer row
            if (row.get("Test Issue") or "").strip() == "Y":
                continue
            if not _is_common_stock(symbol, name, (row.get("ETF") or "").strip() == "Y"):
                continue
            normalized = normalize_symbol(symbol)
            if normalized in out:
                continue  # one primary listing per ticker
            if exchange is None:
                code = (row.get("Exchange") or "").strip()
                exchange_name = ALL_LISTED_EXCHANGES.get(code, code)
            else:
                exchange_name = exchange
            out[normalized] = {
                "symbol": normalized,
                "name": name,
                "exchange": exchange_name,
            }
    return [out[symbol] for symbol in sorted(out)]


def main():
    sp500 = [r for r in fetch_sp500() if r["symbol"] not in EXCLUDED_TICKERS]
    ndx = [r for r in fetch_nasdaq100() if r["symbol"] not in EXCLUDED_TICKERS]
    with open(os.path.join(HERE, "sp500.csv"), "w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=["symbol", "name", "sector", "subindustry"])
        writer.writeheader()
        writer.writerows(sp500)
    with open(os.path.join(HERE, "nasdaq100.csv"), "w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=["symbol", "name", "sector", "subindustry"])
        writer.writeheader()
        writer.writerows(ndx)
    universe = {}
    for row in sp500:
        universe[row["symbol"]] = {**row, "indices": ["SP500"]}
    for row in ndx:
        if row["symbol"] in universe:
            universe[row["symbol"]]["indices"].append("NDX")
        else:
            universe[row["symbol"]] = {**row, "indices": ["NDX"]}
    for symbol, (sector, subindustry) in NDX_ONLY_OVERRIDES.items():
        entry = universe.get(symbol)
        if entry and entry["indices"] == ["NDX"]:
            entry["sector"] = sector
            entry["subindustry"] = subindustry
    for symbol, (sector, subindustry) in SP500_OVERRIDES.items():
        entry = universe.get(symbol)
        if entry:
            entry["sector"] = sector
            entry["subindustry"] = subindustry
    with open(os.path.join(HERE, "universe.json"), "w", encoding="utf-8") as fh:
        json.dump(universe, fh, indent=1, sort_keys=True)
    print(f"S&P 500: {len(sp500)}  Nasdaq-100: {len(ndx)}  unique: {len(universe)}")

    # Full listed universe: same tickers as universe.json keep their GICS
    # sector/subindustry and index membership; every other listed name gets
    # sector/subindustry None (unknown, never guessed — sector enrichment is
    # a later step, not part of this source fetch).
    listed = fetch_all_listed()
    all_listed = {}
    for row in listed:
        entry = universe.get(row["symbol"])
        all_listed[row["symbol"]] = {
            "symbol": row["symbol"],
            "name": row["name"],
            "exchange": row["exchange"],
            "sector": entry["sector"] if entry else None,
            "subindustry": entry["subindustry"] if entry else None,
            "indices": entry["indices"] if entry else [],
        }
    with open(os.path.join(HERE, "all_listed.csv"), "w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=["symbol", "name", "exchange", "sector", "subindustry"])
        writer.writeheader()
        writer.writerows([
            {key: ("" if row[key] is None else row[key])
             for key in ("symbol", "name", "exchange", "sector", "subindustry")}
            for row in (all_listed[r["symbol"]] for r in listed)
        ])
    with open(os.path.join(HERE, "all_listed.json"), "w", encoding="utf-8") as fh:
        json.dump(all_listed, fh, indent=1, sort_keys=True)
    missing = [s for s in universe if s not in all_listed]
    print(f"All listed: {len(all_listed)} common stocks "
          f"({sum(1 for r in all_listed.values() if r['sector'] is not None)} with sector)")
    print(f"517 tickers missing from all-listed: {len(missing)} {missing[:10]}")


if __name__ == "__main__":
    main()
