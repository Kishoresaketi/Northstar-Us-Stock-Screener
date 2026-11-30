"""Shared input validation for the Northstar API endpoints (NS-05).

One ticker rule for every endpoint, so the handlers can no longer drift
apart: quotes.py and fundamentals.py had a regex, while financials.py and
chart.py only checked ``isalnum()`` — which wrongly rejected real tickers
like BRK.B.

The pattern allows 1-12 characters of A-Z, 0-9, ``.``, ``^`` and ``-``:
the characters real US tickers use (BRK.B, BRK-B, ^GSPC). The old regex
in quotes.py/fundamentals.py accidentally also allowed a literal
backslash in a symbol; the shared pattern drops that.
"""

import re

SYMBOL_RE = re.compile(r"^[A-Z0-9.^-]{1,12}$")

MAX_SYMBOLS = 25  # NS-02: one request may fetch at most 25 symbols
MAX_QUERY_CHARS = 500  # 25 symbols x 12 chars + commas, with headroom


def is_valid_symbol(symbol):
    """True when `symbol` (already upper-cased) is a well-formed ticker."""
    return bool(symbol) and SYMBOL_RE.match(symbol) is not None


def parse_symbols(raw):
    """Parse a comma-separated `symbols` query value.

    Returns the upper-cased, de-duplicated list of valid tickers, in
    request order. Anything malformed is dropped, never passed on.
    """
    seen = set()
    symbols = []
    for part in (raw or "").split(","):
        symbol = part.strip().upper()
        if is_valid_symbol(symbol) and symbol not in seen:
            seen.add(symbol)
            symbols.append(symbol)
    return symbols


# NS-04: search-query validation for api/search.py.
MAX_SEARCH_CHARS = 50
# Letters, digits, spaces and the punctuation real company names and
# tickers contain (AT&T, Coca-Cola, Procter & Gamble, McDonald's, BRK.B).
SEARCH_QUERY_RE = re.compile(r"^[A-Z0-9 .&'/\-]{1,50}$")


def is_valid_search_query(text):
    """True when the search text fits the 50-char limit and uses only
    the characters above. Checked upper-cased, like the matcher."""
    query = (text or "").strip().upper()
    return bool(query) and SEARCH_QUERY_RE.match(query) is not None
