#!/usr/bin/env python3
"""Build per-ticker business descriptions from Wikipedia page summaries.

For each of the 517 tickers, the company name comes from
data/financials/<T>.json ("name", the SEC legal name). The article is
resolved with the MediaWiki search API (top hit) and the lead extract
is fetched from the Wikipedia REST summary endpoint — no API key, a
descriptive User-Agent, ~4 requests/second. Output is
data/company-descriptions.json (compact): {ticker: {title,
description, extract, url}} for the tickers with a verified match,
plus an "unmatched" list with a reason per ticker.

Matching guards (a wrong description on the profile is worse than
none, so a miss stays "not available"):
- the hit title must match the company name after normalisation
  (lowercase, punctuation stripped, trailing corporate suffixes
  dropped; equal, one a prefix of the other, or one token set
  containing the other — "Amazon" matches "AMAZON COM INC",
  "DEERE" matches "John Deere");
- the summary page type must be "standard" (disambiguation pages
  are rejected);
- the lead must not be past-tense/defunct: the Wikidata description
  containing "defunct", or a first sentence whose main verb is
  "was/were a/an/the", rejects the article. This is what catches
  "GENERAL ELECTRIC CO" resolving to the defunct British General
  Electric Company (GEC) instead of the American company.

Hand-verified overrides (ticker -> article title) exist only where
the automated match is known wrong: GE's stored name resolves to the
British GEC, so GE maps to "GE Aerospace" directly, and fifteen more
where the article title shares no token with the SEC legal name, the
company renamed itself, or the search misses the article (see the
OVERRIDES comment in the code). Each override target was checked by
hand: its summary extract describes the listed company.

Licensing: Wikipedia text is CC BY-SA 4.0; reuse requires attribution.
The profile renders "Source: Wikipedia (CC BY-SA)" linking to the
article URL stored per ticker.

Usage:
    python3 scripts/build_descriptions.py [--limit 5]
    python3 scripts/build_descriptions.py --tickers AAPL,MSFT,NVDA
"""

import argparse
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import date

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)

FINANCIALS_DIR = os.path.join(ROOT, "data", "financials")
OUT_PATH = os.path.join(ROOT, "data", "company-descriptions.json")

USER_AGENT = "NorthstarScreener/1.0 (research; contact: kishore.svjr@gmail.com)"
SEARCH_URL = ("https://en.wikipedia.org/w/api.php?action=query&list=search"
              "&srlimit=3&format=json&srsearch=")
SUMMARY_URL = "https://en.wikipedia.org/api/rest_v1/page/summary/"
SLEEP_SECONDS = 0.25
EXTRACT_MAX = 800

# Hand-verified overrides: ticker -> Wikipedia article title. Only
# where the automated match is known wrong (GE's stored name
# "GENERAL ELECTRIC CO" resolves to the defunct British GEC).
OVERRIDES = {
    # GE's stored name resolves to the defunct British GEC, so GE maps
    # to "GE Aerospace" directly.
    "GE": "GE Aerospace",
    # The automated match cannot reach these articles: the article
    # title shares no token with the SEC legal name (ADP, BNY, FICO,
    # FIS, MSTR, ON), the company renamed itself (DECK: Deckers
    # Outdoor -> Deckers Brands), the search returns the subsidiary
    # or a renamed form (ERIE, FER, ORLY, PCG, SMCI, WAB), or the
    # search top hits miss the article entirely (KEY, PDD). Each
    # target was hand-verified: the summary extract describes the
    # listed company (KEY's "KeyCorp" redirects to the KeyBank
    # article, PDD's "PDD Holdings" to "Pinduoduo" — both extracts
    # name the parent company and describe its business).
    "ADP": "ADP (company)",
    "BNY": "BNY",
    "DECK": "Deckers Brands",
    "ERIE": "Erie Insurance Group",
    "FER": "Ferrovial",
    "FICO": "FICO",
    "FIS": "FIS (company)",
    "KEY": "KeyCorp",
    "MSTR": "MicroStrategy",
    "ON": "Onsemi",
    "ORLY": "O'Reilly Auto Parts",
    "PCG": "Pacific Gas and Electric Company",
    "PDD": "PDD Holdings",
    "SMCI": "Supermicro",
    "WAB": "Wabtec",
}

SUFFIX_TOKENS = {"inc", "incorporated", "corp", "corporation", "company",
                 "co", "ltd", "limited", "plc", "llc", "lp", "group",
                 "holdings", "partners", "partnership"}

# Mid-name corporate abbreviations canonicalised to their full word
# before the suffix drop, so "PACKAGING CORP OF AMERICA" matches
# "Packaging Corporation of America".
ABBREV = {"corp": "corporation", "co": "company"}

METHOD = (
    "Business descriptions from Wikipedia page summaries (REST API, "
    "no key). Article resolved per ticker by MediaWiki search on the "
    "SEC legal name; the hit title must match the name after "
    "normalisation, the page must be a standard article, and a "
    "past-tense/defunct lead rejects the match. Extract capped at 800 "
    "characters on a sentence boundary. Text is CC BY-SA 4.0; the "
    "profile attributes it with a link to the article. Tickers with "
    "no verified match are listed under unmatched and show no "
    "description."
)


def clean_name(name):
    """SEC legal name -> searchable name (drop /DE-style state suffixes,
    which always trail the name: '/NEW', '/DE/', ' / MA', '\\DE\\')."""
    return (name or "").split("/")[0].split("\\")[0].strip()


def normalize_title(text):
    """Lowercase, punctuation stripped, trailing corporate suffixes
    dropped, leading 'the' dropped — for name/title comparison.
    Apostrophes are removed, not spaced ("McDonald's" -> "mcdonalds"),
    and accented letters are transliterated ("Estée" -> "estee"), so
    the SEC legal name and the Wikipedia title reduce to the same form."""
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode("ascii")
    text = text.lower().replace("&", " and ").replace("u.s.", "us")
    text = text.split("/")[0]
    text = text.replace("'", "")
    text = re.sub(r"[^a-z0-9 ]+", " ", text)
    # "and" is only ever the expansion of "&"; it carries no meaning.
    # "corp"/"co" are canonicalised so a mid-name abbreviation matches
    # the full word ("PACKAGING CORP OF AMERICA" = "Packaging
    # Corporation of America").
    tokens = [ABBREV.get(t, t) for t in text.split() if t and t != "and"]
    while tokens and tokens[-1] in SUFFIX_TOKENS:
        tokens.pop()
    while tokens and tokens[0] == "the":
        tokens.pop(0)
    return " ".join(tokens)


def titles_match(name, title):
    """True when the normalised title matches the normalised name:
    equal, one a prefix of the other, or one token set contains the
    other (word order differs: 'HORTON D R' vs 'D.R. Horton'; 'DEERE'
    vs 'John Deere'). A single-token subset must be at least 4
    characters, so a bare 'FOX' cannot match 'Fox News'."""
    n = normalize_title(name)
    t = normalize_title(title)
    if not n or not t:
        return False
    if n == t or n.startswith(t) or t.startswith(n):
        return True
    n_tokens, t_tokens = set(n.split()), set(t.split())
    if n_tokens <= t_tokens or t_tokens <= n_tokens:
        smaller = n_tokens if len(n_tokens) <= len(t_tokens) else t_tokens
        if len(smaller) >= 2:
            return True
        token = next(iter(smaller))
        if len(token) >= 4 and token not in {"corp", "group", "company", "inc"}:
            return True
    return False


def is_defunct(description, extract):
    """Past-tense/defunct lead: the article is about a company that no
    longer exists (e.g. the British General Electric Company)."""
    if description and "defunct" in description.lower():
        return True
    first = (extract or "").split(". ")[0]
    return re.search(r"\b(was|were) (a|an|the)\b", first) is not None


def cap_extract(extract, limit=EXTRACT_MAX):
    """Cap the lead extract on a sentence boundary; never cut a word
    in half. A single long first sentence is kept whole up to 1200."""
    extract = (extract or "").strip()
    if len(extract) <= limit:
        return extract
    cut = extract.rfind(". ", 200, limit)
    if cut > 200:
        return extract[:cut + 1]
    return extract[:1200] + "…"


def _get_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        try:
            body = exc.read().decode("utf-8", "replace")
            return exc.code, json.loads(body) if body.startswith("{") else {}
        except Exception:
            return exc.code, {}
    except Exception:
        return None, {}


def search_titles(name, search=_get_json):
    status, data = search(SEARCH_URL + urllib.parse.quote(name))
    if status != 200:
        return []
    return [h.get("title", "") for h in
            data.get("query", {}).get("search", []) if h.get("title")]


def fetch_summary(title, fetch=_get_json):
    slug = urllib.parse.quote(title.replace(" ", "_"), safe="")
    status, data = fetch(SUMMARY_URL + slug)
    if status != 200:
        return None
    return data


def resolve(name, search=_get_json, fetch=_get_json):
    """Resolve one company name to a verified summary dict, or
    (None, reason). Tries the top 3 search hits in order."""
    for title in search_titles(name, search=search):
        if not titles_match(name, title):
            continue
        summary = fetch_summary(title, fetch=fetch)
        if not summary:
            continue
        if summary.get("type") != "standard":
            continue
        extract = summary.get("extract") or ""
        if is_defunct(summary.get("description") or "", extract):
            # A defunct first hit must not block a good later hit: the
            # top hit for W. R. Berkley is the (late) founder, while
            # the second hit is the company itself.
            continue
        url = ((summary.get("content_urls") or {}).get("desktop") or {}).get("page")
        if not url or not extract:
            continue
        return {
            "title": summary.get("title") or title,
            "description": summary.get("description") or "",
            "extract": cap_extract(extract),
            "url": url,
        }, None
    return None, "no search hit matched the company name"


def build(limit=None, only=None, search=_get_json, fetch=_get_json,
          sleep=SLEEP_SECONDS):
    names = {}
    for fn in sorted(os.listdir(FINANCIALS_DIR)):
        if not fn.endswith(".json"):
            continue
        sym = fn[:-5]
        try:
            with open(os.path.join(FINANCIALS_DIR, fn), encoding="utf-8") as fh:
                names[sym] = json.load(fh).get("name") or sym
        except (OSError, ValueError):
            names[sym] = sym
    symbols = sorted(names)
    if only:
        wanted = {s.strip().upper() for s in only.split(",") if s.strip()}
        symbols = [s for s in symbols if s in wanted]
    if limit:
        symbols = symbols[:limit]

    entries = {}
    unmatched = []
    for symbol in symbols:
        name = clean_name(names[symbol])
        if symbol in OVERRIDES:
            summary = fetch_summary(OVERRIDES[symbol], fetch=fetch)
            if summary and summary.get("type") == "standard":
                extract = summary.get("extract") or ""
                url = ((summary.get("content_urls") or {}).get("desktop") or {}).get("page")
                if url and extract and not is_defunct(summary.get("description") or "", extract):
                    entries[symbol] = {
                        "title": summary.get("title") or OVERRIDES[symbol],
                        "description": summary.get("description") or "",
                        "extract": cap_extract(extract),
                        "url": url,
                    }
                    time.sleep(sleep)
                    continue
            unmatched.append({"ticker": symbol, "name": name,
                              "reason": f"override {OVERRIDES[symbol]!r} failed verification"})
            time.sleep(sleep)
            continue
        entry, reason = resolve(name, search=search, fetch=fetch)
        if entry:
            entries[symbol] = entry
        else:
            unmatched.append({"ticker": symbol, "name": name, "reason": reason})
        time.sleep(sleep)
    out = {
        "built": date.today().isoformat(),
        "method": METHOD,
        "overrides": OVERRIDES,
        "entries": entries,
        "unmatched": unmatched,
    }
    with open(OUT_PATH, "w", encoding="utf-8") as fh:
        json.dump(out, fh)
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--tickers", default=None)
    args = parser.parse_args()
    out = build(limit=args.limit, only=args.tickers)
    print(f"matched: {len(out['entries'])}, unmatched: {len(out['unmatched'])}")
    for u in out["unmatched"][:20]:
        print(f"  NO MATCH: {u['ticker']} ({u['name']}) — {u['reason']}")
    print(f"wrote {OUT_PATH}")


if __name__ == "__main__":
    main()
