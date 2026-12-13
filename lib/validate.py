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

# --- Phase 11 security: client identity, rate limiting, bounded reads ---
# Shared by every api/*.py handler (and server.py) so the hardening
# cannot drift apart per endpoint.
import zlib as _zlib
import ipaddress as _ipaddress
import json as _json
import time as _time
from collections import deque as _deque

MAX_RATE_BUCKETS = 10000


def _valid_ip(value):
    """Normalized IP string, or None. Caps length first so a giant
    header value is never handed to the parser as an identity."""
    if not isinstance(value, str) or not value or len(value) > 64:
        return None
    try:
        return str(_ipaddress.ip_address(value.strip()))
    except ValueError:
        return None


def client_ip(handler):
    """Rate-limit identity for a request.

    X-Forwarded-For is only trusted when its first entry is a
    syntactically valid IP address; anything else (garbage, a hostname,
    an oversized value) falls back to the socket peer, and then to a
    single shared 'unknown' bucket. An attacker rotating fake header
    values therefore cannot mint fresh buckets or grow the bucket map
    without bound. (On Vercel the platform sets X-Forwarded-For; a
    client-supplied value that is a valid IP can still rotate identity
    per instance, which is why the platform limit is the real control
    -- see SECURITY.md.)"""
    headers = getattr(handler, "headers", None)
    forwarded = headers.get("X-Forwarded-For", "") if headers else ""
    if forwarded:
        ip = _valid_ip(str(forwarded).split(",")[0])
        if ip:
            return ip
    address = getattr(handler, "client_address", None)
    if address:
        ip = _valid_ip(str(address[0]))
        if ip:
            return ip
    return "unknown"


def rate_limited(buckets, handler, limit, window, cost=1, now=None):
    """True when this client already used its budget this window.

    `cost` weights expensive requests (batch endpoints charge by
    symbol count, financials charges extra for its peer fan-out);
    each unit of cost is one timestamp in the client's deque, so the
    sliding-window math is unchanged. The bucket map is capped:
    expired buckets are dropped first, then the least-recently-active
    buckets -- never a clear-all, which would hand every current
    abuser a fresh budget at once."""
    now = _time.time() if now is None else now
    cost = max(1, min(int(cost), limit))
    ip = client_ip(handler)
    bucket = buckets.get(ip)
    if bucket is None:
        if len(buckets) >= MAX_RATE_BUCKETS:
            cutoff = now - window
            for key in [k for k, b in buckets.items()
                        if not b or b[-1] <= cutoff]:
                del buckets[key]
            while len(buckets) >= MAX_RATE_BUCKETS:
                oldest = min(buckets, key=lambda k: buckets[k][-1] if buckets[k] else 0)
                del buckets[oldest]
        bucket = buckets[ip] = _deque()
    while bucket and bucket[0] <= now - window:
        bucket.popleft()
    if len(bucket) + cost > limit:
        return True
    bucket.extend([now] * cost)
    return False


def batch_cost(count, per_unit):
    """Rate-limit cost for a batch of `count` symbols: 1 per
    `per_unit` symbols, rounded up, at least 1."""
    return max(1, -(-max(0, int(count)) // per_unit))


def read_bounded(response, max_bytes):
    """Read at most max_bytes from an upstream response; raise
    ValueError past the cap instead of buffering an unbounded body."""
    try:
        raw = response.read(max_bytes + 1)
    except TypeError:
        # A response-like object whose read() takes no size (test
        # doubles); real HTTP responses always accept one. The cap
        # check below still applies to whatever it returned.
        raw = response.read()
    if len(raw) > max_bytes:
        raise ValueError("Upstream response too large")
    return raw


def read_json_bounded(response, max_bytes):
    """Bounded JSON read for upstream APIs (Yahoo chart payloads are
    well under a megabyte; the cap only stops a broken/hostile
    upstream from exhausting memory)."""
    return _json.loads(read_bounded(response, max_bytes))


def read_maybe_gzip_bounded(response, max_compressed, max_decompressed):
    """Bounded read with a separate decompressed cap, so a small
    gzip bomb cannot expand without limit. Returns raw bytes."""
    raw = read_bounded(response, max_compressed)
    encoding = ""
    headers = getattr(response, "headers", None)
    if headers is not None:
        encoding = headers.get("Content-Encoding", "") or ""
    if encoding.lower() == "gzip":
        # max_length stops at the cap; leftover input or one extra
        # byte of output proves the body was over it.
        decomp = _zlib.decompressobj(31)  # gzip wrapper
        out = decomp.decompress(raw, max_decompressed + 1)
        if len(out) > max_decompressed or decomp.unconsumed_tail:
            raise ValueError("Upstream response too large")
        return out
    if len(raw) > max_decompressed:
        raise ValueError("Upstream response too large")
    return raw
