"""SEC EDGAR company facts client — free, no API key.

Source of real fundamentals for US-listed companies: annual (10-K) and
quarterly (10-Q) figures straight from the filings, plus the ratios computed
from them. All values are as reported; nothing here is invented.

Data notes (learned the hard way, 2026-11-16):
- EDGAR's `fy` field is the fiscal year of the FILING, not the period — the
  reliable key is the period `end` date. Years are labelled by the end year.
- A concept can go stale while a synonym carries on (Apple's "Revenues"
  stops at FY2018; "SalesRevenueNet" carries the recent years), so the
  concept used is the one with the most recent period end, not the first
  one with any points.
- Quarterly income-statement points include year-to-date values with an
  empty or YTD frame; only points whose frame is a real calendar quarter
  (e.g. CY2025Q1, no YTD) are the quarter's own numbers.
- Cash-flow concepts are different: a 10-Q's cash-flow statement is
  year-to-date only, so there is no 3-month cash-flow figure to pick —
  the quarterly value must be derived by differencing the YTD series
  (Q2 = YTD(Q2) - YTD(Q1), Q4 = FY - YTD(Q3)). Verified on Apple:
  Q2 FY2025 capex reads 6,011 = the 6-month total, not the quarter.
- Balance-sheet concepts are point-in-time: a 10-Q's balance sheet is
  the quarter-end balance, never a sum. A 10-Q's comparative column
  carries the prior year-end balance under the filing's own fp, so
  quarter points are keyed by end date and year-ends are Q4.
"""

import http.client
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

import lib.validate as _validate  # Phase 11: bounded upstream reads

UA = {
    "User-Agent": "NorthstarScreener research contact kishore.svjr@gmail.com",
    "Accept-Encoding": "gzip",
}
TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
FACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{}.json"

# Curated sector peers for the screener's seeded stocks (same-industry names).
# Every built ticker gets peers: these curated lists for the seeded eight,
# and for every other ticker the sector-derived peer map built by
# scripts/build_static_data.py (data/peer-map.json: same sub-industry first,
# then same sector, ranked by market cap). No cap on the count — include
# every peer that genuinely belongs.
PEERS = {
    "AAPL": ["MSFT", "GOOGL", "NVDA", "META", "AVGO", "AMD", "AMZN", "ORCL", "CRM", "ADBE", "INTC", "QCOM"],
    "MSFT": ["AAPL", "GOOGL", "NVDA", "META", "AMZN", "ORCL", "CRM", "ADBE", "IBM", "INTU"],
    "NVDA": ["AMD", "MSFT", "AVGO", "MU", "INTC", "QCOM", "TXN", "MRVL", "LRCX", "AMAT"],
    "GOOGL": ["MSFT", "META", "AAPL", "AMZN", "NVDA", "NFLX", "CRM", "ADBE", "ORCL", "UBER"],
    "LLY": ["JNJ", "PFE", "MRK", "ABBV", "AMGN", "BMY", "GILD", "VRTX", "ZTS", "REGN"],
    "JPM": ["BAC", "WFC", "GS", "C", "MS", "USB", "PNC", "TFC", "COF", "AXP"],
    "XOM": ["CVX", "COP", "SLB", "EOG", "MPC", "PSX", "OXY", "HAL", "DVN", "FANG"],
    "VST": ["CEG", "NRG", "DUK", "NEE", "SO", "D", "EXC", "AEP", "XEL", "PEG"],
}

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Full listed universe (5,530 common stocks). Falls back to the old S&P 500 +
# Nasdaq-100 snapshot when the full file is absent, so a checkout that
# predates the expansion keeps working with the 517.
_UNIVERSE_PATH = os.path.join(_ROOT, "scripts", "universe", "all_listed.json")
_UNIVERSE_LEGACY_PATH = os.path.join(_ROOT, "scripts", "universe", "universe.json")
_PEER_MAP_PATH = os.path.join(_ROOT, "data", "peer-map.json")
_universe = None
_peer_map = {"mtime": 0, "data": {}}


def universe():
    """Full listed universe: symbol -> {name, sector, subindustry, indices}.

    Sector/subindustry are known only for the 517 index members; every other
    entry has them null (unknown, never guessed). Callers must treat a null
    sector as unknown, not as a sector of its own.

    Names: for the 517 index members the name comes from the legacy S&P /
    Nasdaq snapshot (universe.json) — its clean names ("Alphabet Inc.
    (Class C)") are what the 13F CUSIP matcher in lib/thirteenf.py parses
    for share classes, while the NASDAQ Trader names ("Alphabet Inc. -
    Class C Capital Stock") break its class resolution. Every other field
    (and every non-index name) comes from all_listed.json.
    """
    global _universe
    if _universe is None:
        _universe = {}
        for path in (_UNIVERSE_PATH, _UNIVERSE_LEGACY_PATH):
            try:
                with open(path, encoding="utf-8") as fh:
                    _universe = json.load(fh)
                break
            except (OSError, ValueError):
                continue
        if _universe:
            try:
                with open(_UNIVERSE_LEGACY_PATH, encoding="utf-8") as fh:
                    legacy = json.load(fh)
                for symbol, entry in legacy.items():
                    if symbol in _universe and entry.get("name"):
                        _universe[symbol]["name"] = entry["name"]
            except (OSError, ValueError):
                pass
    return _universe


def universe_entry(symbol):
    return universe().get(symbol.upper())


def peer_map():
    """Sector-derived peer lists (data/peer-map.json), reloaded when the file changes."""
    try:
        mtime = os.path.getmtime(_PEER_MAP_PATH)
    except OSError:
        return {}
    if mtime != _peer_map["mtime"]:
        try:
            with open(_PEER_MAP_PATH, encoding="utf-8") as fh:
                _peer_map["data"] = json.load(fh)
            _peer_map["mtime"] = mtime
        except (OSError, ValueError):
            return {}
    return _peer_map["data"]


def peers_for(symbol):
    """Peer tickers for a symbol: curated list first, else the sector-derived map."""
    symbol = symbol.upper()
    if symbol in PEERS:
        return list(PEERS[symbol])
    return list(peer_map().get(symbol, []))


def _fmt_short(value):
    if value is None:
        return None
    if abs(value) >= 1e12:
        return f"${value / 1e12:.1f}T"
    if abs(value) >= 1e9:
        return f"${value / 1e9:.1f}B"
    if abs(value) >= 1e6:
        return f"${value / 1e6:.0f}M"
    return f"${value:,.0f}"


def _median(values):
    vals = sorted(v for v in values if v is not None)
    if not vals:
        return None
    n = len(vals)
    return vals[n // 2] if n % 2 else (vals[n // 2 - 1] + vals[n // 2]) / 2


def pros_cons(metrics, annual, ratios, peers):
    """Strengths and watchouts computed from the filing data — nothing here
    is editorial. Each item cites the figure it rests on; anything the data
    cannot support is simply left out."""
    pros, cons = [], []
    m = metrics or {}
    roe, roce = m.get("roe"), m.get("roce")
    growth, pe = m.get("growth"), m.get("pe")
    de = m.get("debt_equity")
    latest = annual[-1] if annual else {}
    prior = annual[-2] if len(annual) >= 2 else {}
    latest_ratio = ratios[-1] if ratios else {}
    prior_ratio = ratios[-2] if len(ratios) >= 2 else {}
    peer_pes = [p.get("pe") for p in (peers or [])]
    peer_pe_median = _median(peer_pes)

    if roe is not None and roe >= 0.20:
        pros.append(f"Return on equity of {roe:.1%} on trailing earnings.")
    if growth is not None and growth >= 0.10:
        pros.append(f"Revenue grew {growth:.1%} over the last twelve months.")
    nm = latest_ratio.get("net_margin")
    if nm is not None and nm >= 0.15:
        pros.append(f"Net margin of {nm:.1%} in FY{latest.get('fy')} — profitable at scale.")
    if roce is not None and roce >= 0.15:
        pros.append(f"Return on capital employed of {roce:.1%}.")
    fcf, prev_fcf = latest.get("fcf"), prior.get("fcf")
    if fcf is not None and fcf > 0 and prev_fcf:
        if fcf > prev_fcf:
            pros.append(f"Free cash flow of {_fmt_short(fcf)} in FY{latest.get('fy')}, up from {_fmt_short(prev_fcf)} the year before.")
        else:
            pros.append(f"Free cash flow of {_fmt_short(fcf)} in FY{latest.get('fy')}.")
    if de is not None and de < 0.5:
        pros.append(f"Modest leverage — debt is {de:.2f}× equity.")
    div = latest.get("dividends")
    if div:
        pros.append(f"Paid {_fmt_short(div)} in dividends in FY{latest.get('fy')}.")
    if pe is not None and peer_pe_median:
        if pe < peer_pe_median * 0.85:
            pros.append(f"Trades at {pe:.1f}× earnings, below the peer median of {peer_pe_median:.1f}×.")
    revs = [r.get("revenue") for r in annual if r.get("revenue")]
    if len(revs) >= 5 and revs[0] and revs[-1] and revs[-1] > 0 and revs[0] > 0:
        cagr = (revs[-1] / revs[0]) ** (1 / (len(revs) - 1)) - 1
        if cagr >= 0.08:
            pros.append(f"Revenue compounded at {cagr:.1%} a year over the last {len(revs) - 1} years.")
    cr = latest_ratio.get("current_ratio")
    if cr is not None and cr >= 1.5:
        pros.append(f"Current ratio of {cr:.2f} — short-term liquidity is comfortable.")

    if growth is not None and growth < 0:
        cons.append(f"Revenue fell {abs(growth):.1%} over the last twelve months.")
    if roe is not None and roe < 0.10:
        if roe < 0:
            cons.append(f"Return on equity was negative at {roe:.1%} on trailing earnings.")
        else:
            cons.append(f"Return on equity of {roe:.1%} is below 10%.")
    if nm is not None and nm < 0.05:
        cons.append(f"Net margin of {nm:.1%} in FY{latest.get('fy')} is thin.")
    if de is not None and de > 1.5:
        cons.append(f"Leverage is high — debt is {de:.2f}× equity.")
    if fcf is not None and fcf < 0:
        cons.append(f"Free cash flow was negative in FY{latest.get('fy')}.")
    elif fcf is not None and prev_fcf and fcf < prev_fcf * 0.8:
        cons.append(f"Free cash flow fell from {_fmt_short(prev_fcf)} to {_fmt_short(fcf)} in FY{latest.get('fy')}.")
    if pe is not None and peer_pe_median and pe > peer_pe_median * 1.25:
        cons.append(f"Trades at {pe:.1f}× earnings, above the peer median of {peer_pe_median:.1f}×.")
    ni, prev_ni = latest.get("net_income"), prior.get("net_income")
    if ni is not None and prev_ni and ni < prev_ni * 0.9:
        cons.append(f"Net income fell from {_fmt_short(prev_ni)} to {_fmt_short(ni)} in FY{latest.get('fy')}.")
    if cr is not None and cr < 1.0:
        cons.append(f"Current ratio of {cr:.2f} — current liabilities exceed current assets.")
    opm, prev_opm = latest_ratio.get("opm"), prior_ratio.get("opm")
    if opm is not None and prev_opm is not None and opm < prev_opm - 0.03:
        cons.append(f"Operating margin narrowed to {opm:.1%} in FY{latest.get('fy')}.")
    return {"pros": pros[:3], "cons": cons[:3]}


_tickers = {"at": 0, "data": {}}
_facts_cache = {}
_price_cache = {}


def _get_json(url, tries=3):
    """GET JSON with retries on 429/5xx and transport failures (L4).

    SEC/EDGAR occasionally truncates a response or drops the connection;
    a single attempt turned a transient blip into a lost ticker. Mirrors
    lib/thirteenf._get: 2**attempt backoff, last error re-raised.
    """
    last = None
    for attempt in range(tries):
        request = urllib.request.Request(url, headers=UA)
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                # Phase 11: bounded read + decompressed cap. Company
                # facts for a large filer is tens of MB decompressed,
                # so the caps are generous; they only stop an
                # unbounded/bomb body from exhausting memory. Oversize
                # raises ValueError (not retried) -> clean 503/static
                # fallback in the handlers.
                raw = _validate.read_maybe_gzip_bounded(
                    response, 32_000_000, 96_000_000)
                return json.loads(raw)
        except urllib.error.HTTPError as exc:
            last = exc
            if exc.code in (429, 500, 502, 503, 504) and attempt < tries - 1:
                time.sleep(2 ** attempt)
                continue
            raise
        except (urllib.error.URLError, TimeoutError,
                http.client.HTTPException, ConnectionError) as exc:
            last = exc
            if attempt < tries - 1:
                time.sleep(2 ** attempt)
                continue
            raise
    raise last


def tickers():
    """ticker -> (cik, title), cached a day."""
    if time.time() - _tickers["at"] > 86400:
        data = _get_json(TICKERS_URL)
        _tickers["data"] = {v["ticker"]: (v["cik_str"], v["title"]) for v in data.values()}
        _tickers["at"] = time.time()
    return _tickers["data"]


def company_name(symbol):
    entry = tickers().get(symbol.upper())
    return entry[1] if entry else symbol.upper()


def facts(symbol):
    """Parsed companyfacts JSON for a ticker, cached an hour.

    The cache is bounded (16 entries): a parsed facts file can be tens of
    megabytes in memory, and a build over ~500 tickers would otherwise
    exhaust RAM by holding them all. Eviction is FIFO — the working set for
    one company's financials (itself + ~10 peers) fits comfortably.
    """
    symbol = symbol.upper()
    entry = _facts_cache.get(symbol)
    if entry and time.time() - entry[0] < 3600:
        return entry[1]
    found = tickers().get(symbol)
    if not found:
        raise ValueError(f"No SEC filings for {symbol}")
    data = _get_json(FACTS_URL.format(str(found[0]).zfill(10)))
    while len(_facts_cache) >= 16:
        _facts_cache.pop(next(iter(_facts_cache)))
    _facts_cache[symbol] = (time.time(), data)
    return data


def live_price(symbol):
    """Current price + daily change % from Yahoo's public chart API.

    Cached 60 seconds in-process so a build that asks for the same symbol
    repeatedly (table, fundamentals, financials, peer warm-up) does not
    hammer Yahoo with duplicate calls.
    """
    symbol = symbol.upper()
    cached = _price_cache.get(symbol)
    if cached and time.time() - cached[0] < 60:
        return cached[1]
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?range=1d&interval=1m"
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Northstar Screener)"})
    with urllib.request.urlopen(request, timeout=6) as response:
        meta = _validate.read_json_bounded(response, 1_000_000)["chart"]["result"][0]["meta"]
    price = meta.get("regularMarketPrice", meta.get("previousClose"))
    previous = meta.get("chartPreviousClose", meta.get("previousClose"))
    change = ((price - previous) / previous) * 100 if price and previous else None
    result = {"price": price, "changePercent": change}
    # Phase 11: bound the cache (FIFO + expired-first, like _facts_cache)
    # so a long-lived process asked for many symbols cannot grow it
    # without limit. Entries live 60s; 512 covers any working set.
    now = time.time()
    for key in [k for k, v in _price_cache.items() if now - v[0] >= 60]:
        del _price_cache[key]
    while len(_price_cache) >= 512:
        _price_cache.pop(next(iter(_price_cache)))
    _price_cache[symbol] = (now, result)
    return result


def _points(facts, concept):
    try:
        units = facts["facts"]["us-gaap"][concept]["units"]
    except KeyError:
        return []
    points = []
    for arr in units.values():
        for p in arr:
            if p.get("val") is None or not p.get("end"):
                continue
            points.append({
                "end": p["end"], "fy": p.get("fy"), "fp": p.get("fp"),
                "form": p.get("form"), "frame": p.get("frame", ""),
                "val": p["val"], "filed": p.get("filed", ""), "accn": p.get("accn", ""),
            })
    return points


def _is_quarter_frame(point):
    # The frame is the CALENDAR quarter, so a fiscal Q1 can carry a Q4 frame
    # (Apple's fiscal Q1 ends in December). Any 3-month frame counts; YTD
    # frames and frameless points are the year-to-date values, not quarters.
    frame = point["frame"]
    return bool(frame) and "YTD" not in frame and frame.endswith(("Q1", "Q2", "Q3", "Q4"))


def _fiscal_quarter(end, year_ends):
    """Fiscal quarter (Q1-Q4) for a quarter end, from its position
    inside its fiscal year.

    The enclosing year-end is the first year-end on or after the end
    date; 0-45 days before it is Q4, 46-135 Q3, 136-225 Q2, 226-320
    Q1 (a quarter is ~90 days, so the midpoints split the year).
    None when no year-end bounds the date, or the end is more than
    320 days before the enclosing year-end — then the year-ends are
    incomplete for this concept and a label would be a guess, so the
    caller skips the point rather than mislabelling it.
    """
    from datetime import date
    d = date.fromisoformat(end[:10])
    for ye in year_ends:
        y = date.fromisoformat(ye[:10])
        if y >= d:
            gap = (y - d).days
            if gap <= 45:
                return "Q4"
            if gap <= 135:
                return "Q3"
            if gap <= 225:
                return "Q2"
            if gap <= 320:
                return "Q1"
            return None
    return None


def _extrapolated_year_ends(annual):
    """Fiscal year-ends, extended past the last reported annual.

    The year-end month/day is stable (a December year-end stays
    December), so the years after the last 10-K can be projected —
    a concept whose annuals stop (PPG's operating income ends at
    FY2023) still has quarters after that, and their fiscal quarter
    is fixed by the projected year-end. Feb 29 becomes Feb 28 in
    non-leap years. Five projected years cover any realistic lag.
    """
    from datetime import date
    ends = sorted(p["end"] for p in annual)
    if not ends:
        return ends
    last = date.fromisoformat(ends[-1][:10])
    out = list(ends)
    for n in range(1, 6):
        try:
            nxt = last.replace(year=last.year + n)
        except ValueError:
            nxt = last.replace(year=last.year + n, day=28)
        out.append(nxt.isoformat())
    return out


def _quarterly(facts, concept):
    """One 10-Q point per quarter-end.

    The same quarter can appear several times in the facts (the filing year
    `fy` is inconsistent even within one filing, and a 10-Q carries both the
    3-month figure and the year-to-date figure), so the end date is the key,
    not (fy, fp). Per end date, a framed quarter point (the 3-month figure)
    beats a frameless one, and among frameless points the smallest by
    magnitude wins, since the 3-month figure is smaller than the YTD one.

    A 10-K also restates prior quarters (fp FY, with a calendar-quarter
    frame): those framed points are the latest restated vintage, so they
    count here too — otherwise the quarters stay on the pre-spin-off
    vintage while the annuals move to the restated one, and the derived
    Q4 goes negative (DuPont: Q4 FY2024 revenue -$2,245M). Among framed
    points the latest filing wins.

    The fiscal quarter is read off the END DATE, not off any filing's
    fp or frame: both are unreliable. A 10-K restatement carries the
    CALENDAR quarter in its frame (Accenture's fiscal Q2, ends Feb,
    carries CY2025Q1), and a quarter's own 10-Q can carry the wrong
    fp too — Arch Capital's Q3 FY2024 10-Q tags the Sep 2024 quarter
    as fp Q2, and PPG's Q2 FY2023 10-Q tags Jun 2023 as fp Q1 — while
    a later comparative filing carries the right one. The date is the
    ground truth: the quarter's position inside its fiscal year (the
    year-ends, projected past the last reported annual when a concept
    goes stale). A filing's fp is only a fallback when the date cannot
    be placed, and a point that cannot be placed at all is skipped,
    never guessed. A 10-K point ending on a fiscal year-end is the
    fiscal Q4 (or the annual figure: a point whose value equals the
    annual figure for that year-end is the annual figure restated, not
    a quarter — Oracle FY2018's $39.4B full-year revenue carries a
    CY2018Q2 frame — and is skipped).
    """
    annual = _annual(facts, concept)
    year_ends = _extrapolated_year_ends(annual)
    annual_by_end = {p["end"]: p["val"] for p in annual}
    # The fiscal quarter a 10-Q point names, by end date — fallback
    # only, for ends the date cannot place. The earliest filing for an
    # end is the quarter's own 10-Q; a later 10-Q's comparative column
    # carries the filing's own fp instead (Apple's Dec 2024 quarter is
    # reported by the Q2 FY2026 10-Q as fp Q2).
    fp10q_by_end = {}
    for p in _points(facts, concept):
        if p["form"] == "10-Q" and p["fp"] in ("Q1", "Q2", "Q3"):
            cur = fp10q_by_end.get(p["end"])
            if cur is None or (p["filed"], p["accn"]) < cur[0]:
                fp10q_by_end[p["end"]] = ((p["filed"], p["accn"]), p["fp"])
    fp10q_by_end = {end: fp for end, (_filed, fp) in fp10q_by_end.items()}
    by_end = {}
    for p in _points(facts, concept):
        framed = _is_quarter_frame(p)
        if p["form"] == "10-Q":
            if p["fp"] not in ("Q1", "Q2", "Q3"):
                continue
            fp = (_fiscal_quarter(p["end"], year_ends)
                  or fp10q_by_end.get(p["end"]) or p["fp"])
        elif p["form"] == "10-K" and framed and p["frame"][-2:] in ("Q1", "Q2", "Q3", "Q4"):
            if annual_by_end.get(p["end"]) == p["val"]:
                continue
            fp = (_fiscal_quarter(p["end"], year_ends)
                  or fp10q_by_end.get(p["end"]) or p["frame"][-2:])
        else:
            continue
        if fp is None:
            continue
        key = p["end"]
        current = by_end.get(key)
        if current is None:
            by_end[key] = (framed, p, fp)
        elif framed and not current[0]:
            by_end[key] = (True, p, fp)
        elif framed == current[0]:
            if framed:
                if (p["filed"], p["accn"]) > (current[1]["filed"], current[1]["accn"]):
                    by_end[key] = (True, p, fp)
            elif abs(p["val"]) < abs(current[1]["val"]):
                by_end[key] = (False, p, fp)
    out = []
    for _framed, p, fp in by_end.values():
        q = dict(p)
        q["fp"] = fp
        out.append(q)
    return sorted(out, key=lambda p: p["end"])


def _annual(facts, concept):
    """One 10-K FY point per fiscal year-end (latest filing wins on restatement).

    A 10-K also restates quarterly figures with fp FY, so the ends include
    quarter-ends; a fiscal year is ~365 days, so keeping points at least
    300 days apart leaves only the true year-ends.
    """
    by_end = {}
    for p in _points(facts, concept):
        if p["form"] != "10-K" or p["fp"] != "FY":
            continue
        key = p["end"]
        if key not in by_end or (p["filed"], p["accn"]) > (by_end[key]["filed"], by_end[key]["accn"]):
            by_end[key] = p
    # Anchor on the latest end (a true year-end: quarter-ends inside the same
    # filing are always earlier) and work backwards, keeping points at least
    # 300 days apart, so only true year-ends survive.
    out = []
    last_kept = None
    for p in sorted(by_end.values(), key=lambda p: p["end"], reverse=True):
        if last_kept is None or _days_between(p["end"], last_kept) >= 300:
            out.append(p)
            last_kept = p["end"]
    return sorted(out, key=lambda p: p["end"])


def _days_between(start, end):
    from datetime import date
    a = date.fromisoformat(start[:10])
    b = date.fromisoformat(end[:10])
    return (b - a).days


def _annual_concept(facts, concepts, flow=True, prefer=None):
    """Annual points for the concept with the most recent coverage.

    If `prefer` is given and its coverage is as current as the best
    (latest end within 45 days), its points win: for net income this
    prefers income attributable to common shareholders over total
    income, which is the figure that belongs to the share price (a
    filer with large noncontrolling interests would otherwise show
    total income divided by common shares only — a wrong EPS).
    """
    by_concept = {}
    for concept in concepts:
        points = _annual(facts, concept) or _annual_derived(facts, concept, flow)
        if points:
            by_concept[concept] = points
    if not by_concept:
        return []
    best = max(by_concept.values(), key=lambda pts: pts[-1]["end"])
    chosen = best
    if prefer in by_concept:
        pref = by_concept[prefer]
        if _days_between(pref[-1]["end"], best[-1]["end"]) <= 45:
            chosen = pref
    if prefer is None:
        # A concept can go stale mid-series (a filer switches tags after a
        # spin-off or merger): fill years the winner lacks from the other
        # concepts, most current first, so the series keeps its history
        # instead of going blank for the early years. Skipped when a
        # preferred concept wins (net income), where filling from the
        # total-income concept would silently mix definitions.
        have = {int(p["end"][:4]) for p in chosen}
        others = sorted(
            (pts for pts in by_concept.values() if pts is not chosen),
            key=lambda pts: pts[-1]["end"], reverse=True)
        merged = list(chosen)
        for pts in others:
            for p in pts:
                if int(p["end"][:4]) not in have:
                    merged.append(p)
                    have.add(int(p["end"][:4]))
        chosen = sorted(merged, key=lambda p: p["end"])
    return chosen


def _annual_derived(facts, concept, flow):
    """Annual figures built from quarterly points, for filers with no 10-K
    history under this concept (e.g. a newly formed registrant).

    Flows (revenue, income, cash flow) sum the four quarters of a year and
    need all four; stocks (assets, equity, debt, cash) take the latest
    quarter-end point of the year, which is the year-end balance.
    """
    by_year = {}
    for q in _quarterly(facts, concept):
        by_year.setdefault(int(q["end"][:4]), []).append(q)
    out = []
    for year in sorted(by_year):
        pts = by_year[year]
        if flow:
            if len(pts) < 4:
                continue
            out.append({"end": f"{year}-12-31", "val": sum(p["val"] for p in pts),
                        "filed": "", "accn": "", "fy": year, "fp": "FY", "form": "10-K", "frame": ""})
        else:
            latest = max(pts, key=lambda p: p["end"])
            out.append({"end": latest["end"], "val": latest["val"],
                        "filed": "", "accn": "", "fy": year, "fp": "FY", "form": "10-K", "frame": ""})
    return out


def _quarterly_concept(facts, concepts, prefer=None):
    """Quarterly points merged across concepts, one value per quarter-end.

    The concept with the most recent coverage wins each quarter (and the
    preferred concept wins when it is as current as the best, as before)
    — but a quarter the winner lacks is filled from the next concept
    instead of leaving a hole. The old whole-series pick dropped
    quarters wholesale: KDP's preferred net-income tag has only 4
    quarterly points against 53 for NetIncomeLoss, yet won because its
    latest end tied; FCX's NetIncomeLoss has 6 against 56 for
    ProfitLoss; Tesla's preferred tag has no Q1 FY2026 at all. A filled
    quarter comes from a synonym tag for the same line, never from a
    different line, and a concept never overrides a quarter the winner
    already has.
    """
    by_concept = {}
    for concept in concepts:
        points = _quarterly(facts, concept)
        if points:
            by_concept[concept] = points
    if not by_concept:
        return []
    best = max(by_concept.values(), key=lambda pts: pts[-1]["end"])
    order = sorted(by_concept, key=lambda c: by_concept[c][-1]["end"], reverse=True)
    if prefer in by_concept:
        pref = by_concept[prefer]
        if _days_between(pref[-1]["end"], best[-1]["end"]) <= 45:
            order.remove(prefer)
            order.insert(0, prefer)
    merged = {}
    for concept in order:
        for p in by_concept[concept]:
            merged.setdefault(p["end"], p)
    return sorted(merged.values(), key=lambda p: p["end"])


def _quarterly_series(facts, concept, fallbacks=(), prefer=None):
    """Chronological quarters including Q4 derived as FY minus Q1-Q3.

    Only quarters of the fiscal year itself are used: a quarter ending
    more than 400 days before the year-end belongs to an earlier fiscal
    year whose annual is missing (a sparse preferred series), and
    labelling it this year's quarter — and deriving a Q4 from it — is
    wrong (Oracle: 2011 quarters labelled FY2024, with a derived Q4
    built from them). A fiscal year is ~365 days; 400 leaves room for
    53-week years. Quarters are deduplicated by fiscal quarter (latest
    end wins), so a restated quarter claiming a quarter twice cannot
    break the Q4 derivation. A reported Q4 is used only when Q1-Q3 are
    incomplete; when they are complete the derived Q4 wins, so the four
    quarters always sum to the annual.
    """
    annual = _annual_concept(facts, [concept, *fallbacks], prefer=prefer)
    quarters = _quarterly_concept(facts, [concept, *fallbacks], prefer=prefer)
    out = []
    prev_end = None
    for a in annual:
        qs = [q for q in quarters
              if (prev_end is None or q["end"] > prev_end)
              and q["end"] <= a["end"]
              and _days_between(q["end"], a["end"]) <= 400]
        by_fp = {}
        for q in qs:
            if q["fp"] not in by_fp or q["end"] > by_fp[q["fp"]]["end"]:
                by_fp[q["fp"]] = q
        q123 = [by_fp[fp] for fp in ("Q1", "Q2", "Q3") if fp in by_fp]
        for q in sorted(q123, key=lambda q: q["end"]):
            out.append({"fy": int(a["end"][:4]), "fp": q["fp"], "end": q["end"], "val": q["val"], "derived": False})
        if len(q123) == 3:
            # The derived Q4 ends on the fiscal year-end date (the 10-K
            # period end) — a reported fact, so the quarter carries a
            # reporting date like every other quarter.
            out.append({"fy": int(a["end"][:4]), "fp": "Q4", "end": a["end"],
                        "val": a["val"] - sum(q["val"] for q in q123), "derived": True})
        elif "Q4" in by_fp:
            q = by_fp["Q4"]
            out.append({"fy": int(a["end"][:4]), "fp": "Q4", "end": q["end"], "val": q["val"], "derived": False})
        prev_end = a["end"]
    # Trailing quarters past the last 10-K: the fiscal year comes from
    # the (projected) year-end that encloses each quarter end, not from
    # last_annual_year + 1 for all of them — see _fy_for_trailing_end.
    trailing_ends = _extrapolated_year_ends(annual) if annual else []
    for q in quarters:
        if prev_end is None or q["end"] > prev_end:
            if annual:
                fy = _fy_for_trailing_end(q["end"], trailing_ends)
                if fy is None:
                    fy = int(q["end"][:4]) + (1 if int(q["end"][5:7]) >= 10 else 0)
            else:
                # No 10-K history: infer the fiscal year from the quarter end
                # (an Oct-Dec quarter belongs to the next fiscal year).
                fy = int(q["end"][:4]) + (1 if int(q["end"][5:7]) >= 10 else 0)
            out.append({"fy": fy, "fp": q["fp"], "end": q["end"], "val": q["val"], "derived": False})
    return out



def _prev_q(fy, fp):
    """The quarter before (fy, fp), for TTM windows."""
    if fp == "Q1":
        return (fy - 1, "Q4")
    return (fy, "Q%d" % (int(fp[1]) - 1))


def _ttm_at(qmap, fy, fp, n=4):
    """Sum of the last n consecutive quarters ending at (fy, fp).

    Returns None unless all n quarters are present with values — a
    missing quarter makes the trailing figure unknown, never estimated.
    """
    total = 0
    cur = (fy, fp)
    for _ in range(n):
        v = qmap.get(cur)
        if v is None:
            return None
        total += v
        cur = _prev_q(*cur)
    return total


def _stock_points(facts, concept):
    """{end: point} quarter-end balances for an instant concept.

    Only 10-Q points (fp Q1/Q2/Q3): a 10-Q's balance sheet is the
    quarter-end balance. The VALUE comes from the latest filing per
    end (restatements win), but the fp comes from the EARLIEST filing
    for that end: a later 10-Q's comparative columns carry the filing's
    own fp — Apple's Dec 2024 equity is reported by the Q2 FY2026
    10-Q as fp Q2, although it is the Q1 FY2025 balance. The earliest
    filing for an end is the quarter's own 10-Q, whose fp names the
    quarter correctly.
    """
    by_end = {}
    for p in _points(facts, concept):
        if p["form"] != "10-Q" or p["fp"] not in ("Q1", "Q2", "Q3"):
            continue
        key = p["end"]
        cur = by_end.get(key)
        if cur is None:
            by_end[key] = {"latest": p, "earliest": p}
        else:
            if (p["filed"], p["accn"]) > (cur["latest"]["filed"], cur["latest"]["accn"]):
                cur["latest"] = p
            if (p["filed"], p["accn"]) < (cur["earliest"]["filed"], cur["earliest"]["accn"]):
                cur["earliest"] = p
    out = {}
    for end, cur in by_end.items():
        p = dict(cur["latest"])
        p["fp"] = cur["earliest"]["fp"]
        out[end] = p
    return out


def _quarterly_stock_series(facts, concepts, annual_by_year=None):
    """Quarter-end balances {(fy, fp): val} for an instant concept.

    Q1-Q3 are the 10-Q quarter-end balances; Q4 is the annual year-end
    balance. Points are grouped into fiscal years by their end dates
    against the concept's 10-K year-ends, and labelled by the filing's
    fp — never by summing, and never by trusting a comparative column's
    fp (a 10-Q's comparative column carries the prior year-end balance
    under the filing's own fp, but its end is a year-end, so it lands
    as Q4). If annual_by_year is given, its values win for Q4, so the
    quarterly Q4 always matches the annual table.
    """
    annual_by_year = annual_by_year or {}
    by_concept = {}
    for concept in concepts:
        pts = _stock_points(facts, concept)
        annual = _annual(facts, concept)
        if pts or annual:
            latest = max([p["end"] for p in pts.values()] + [p["end"] for p in annual] + [""])
            by_concept[concept] = (pts, annual, latest)
    if not by_concept:
        return {}
    chosen = max(by_concept, key=lambda c: by_concept[c][2])
    qpts, annual, _latest = by_concept[chosen]
    # Year-ends across all candidate concepts: boundaries must be
    # complete even if the chosen concept went stale for a year the
    # annual table filled from another concept.
    year_ends = sorted({p["end"] for concept in concepts for p in _annual(facts, concept)})
    out = {}
    prev_end = None
    for end in year_ends:
        fy = int(end[:4])
        qs = [p for p in qpts.values() if (prev_end is None or p["end"] > prev_end) and p["end"] < end]
        for p in qs:
            out[(fy, p["fp"])] = p["val"]
        val = annual_by_year.get(fy)
        if val is None:
            match = [p for p in annual if p["end"] == end]
            if match:
                val = match[0]["val"]
        if val is not None:
            out[(fy, "Q4")] = val
        prev_end = end
    # Trailing quarter-end balances past the last 10-K: the fiscal year
    # comes from the (projected) year-end enclosing each point's end
    # date, not last_fy + 1 for all of them — see _fy_for_trailing_end.
    trailing_ends = _extrapolated_year_ends([{"end": e} for e in year_ends]) if year_ends else []
    for p in sorted(qpts.values(), key=lambda p: p["end"]):
        if prev_end is None or p["end"] > prev_end:
            if year_ends:
                fy = _fy_for_trailing_end(p["end"], trailing_ends)
                if fy is None:
                    fy = int(p["end"][:4]) + (1 if int(p["end"][5:7]) >= 10 else 0)
            else:
                fy = int(p["end"][:4]) + (1 if int(p["end"][5:7]) >= 10 else 0)
            out[(fy, p["fp"])] = p["val"]
    return out


def _quarterly_debt_series(facts, annual_debt_by_year):
    """Quarter-end total debt, mirroring _debt_by_end annually.

    The Debt concept first; if it has no quarterly points, the
    components (long-term, current, leases, short-term borrowings)
    are summed per quarter, with a missing component treated as zero
    only when at least one component is present — as annually.
    """
    series = _quarterly_stock_series(facts, ["Debt"], annual_debt_by_year)
    if series:
        return series
    comps = [_quarterly_stock_series(facts, [c])
             for c in ("LongTermDebt", "LongTermDebtCurrent",
                       "LongTermDebtAndCapitalLeaseObligations", "ShortTermBorrowings")]
    keys = set().union(*[set(c) for c in comps]) if comps else set()
    out = {}
    for k in keys:
        vals = [c.get(k) for c in comps]
        if all(v is None for v in vals):
            continue
        out[k] = sum(v or 0 for v in vals)
    for fy, val in annual_debt_by_year.items():
        out[(fy, "Q4")] = val
    return out


def _ytd_points(facts, concept):
    """{end: val} cumulative values for a cash-flow concept.

    10-Q points (fp Q1/Q2/Q3) are the year-to-date figures at the
    quarter end; 10-K points (fp FY) are the full-year figures.
    Latest filing wins per end (restatements).
    """
    by_end = {}
    for p in _points(facts, concept):
        if p["form"] == "10-Q" and p["fp"] in ("Q1", "Q2", "Q3"):
            pass
        elif p["form"] == "10-K" and p["fp"] == "FY":
            pass
        else:
            continue
        key = p["end"]
        if key not in by_end or (p["filed"], p["accn"]) > (by_end[key]["filed"], by_end[key]["accn"]):
            by_end[key] = p
    return by_end


def _quarterly_flow_ytd_series(facts, concepts, annual_by_year=None, non_negative=False):
    """Quarterly values {(fy, fp): val} for a cash-flow concept.

    10-Q cash-flow statements report year-to-date figures, never
    3-month figures, so the quarter's own value is derived by
    differencing: Q1 = YTD(Q1), Q2 = YTD(Q2) - YTD(Q1),
    Q3 = YTD(Q3) - YTD(Q2), Q4 = FY - YTD(Q3). The FY anchor comes
    from annual_by_year when given, so the four quarters sum to the
    annual figure by construction. A quarter whose inputs are missing
    is None, never estimated. When non_negative is set (capex,
    dividends — payments cannot be negative), a derived value below
    zero is a restatement artefact and becomes None; operating cash
    flow may genuinely be negative and is kept as derived.
    """
    annual_by_year = annual_by_year or {}
    by_concept = {}
    for concept in concepts:
        pts = _ytd_points(facts, concept)
        if pts:
            by_concept[concept] = pts
    if not by_concept:
        return {}
    chosen = max(by_concept, key=lambda pts: max(pts))
    ytd = by_concept[chosen]
    year_ends = sorted({p["end"] for concept in concepts for p in _annual(facts, concept)})
    out = {}
    prev_end = None
    for end in year_ends:
        fy = int(end[:4])
        qs = {p["fp"]: p for p in ytd.values()
              if (prev_end is None or p["end"] > prev_end) and p["end"] <= end}
        q1 = qs.get("Q1")
        q2 = qs.get("Q2")
        q3 = qs.get("Q3")
        if q1 is not None:
            out[(fy, "Q1")] = q1["val"]
        if q2 is not None and q1 is not None:
            out[(fy, "Q2")] = q2["val"] - q1["val"]
        if q3 is not None and q2 is not None:
            out[(fy, "Q3")] = q3["val"] - q2["val"]
        fy_val = annual_by_year.get(fy)
        if fy_val is None:
            fy_pt = ytd.get(end)
            fy_val = fy_pt["val"] if fy_pt else None
        if fy_val is not None and q3 is not None:
            out[(fy, "Q4")] = fy_val - q3["val"]
        prev_end = end
    trailing = [p for p in ytd.values() if prev_end is None or p["end"] > prev_end]
    if trailing:
        if year_ends:
            # Trailing YTD points past the last 10-K are grouped by the
            # fiscal year each point belongs to (see _fy_for_trailing_end):
            # one group per year, so differencing never subtracts a
            # prior-year YTD figure from this year's.
            ends = _extrapolated_year_ends([{"end": e} for e in year_ends])
            groups = {}
            for p in trailing:
                fy = _fy_for_trailing_end(p["end"], ends)
                if fy is None:
                    fy = int(p["end"][:4]) + (1 if int(p["end"][5:7]) >= 10 else 0)
                groups.setdefault(fy, []).append(p)
        else:
            # No 10-K history at all: infer each point's fiscal year
            # from its end date (an Oct-Dec quarter belongs to the
            # next fiscal year), and difference within each year.
            groups = {}
            for p in trailing:
                fy = int(p["end"][:4]) + (1 if int(p["end"][5:7]) >= 10 else 0)
                groups.setdefault(fy, []).append(p)
        for fy, pts in groups.items():
            by_fp = {p["fp"]: p for p in pts}
            q1 = by_fp.get("Q1")
            q2 = by_fp.get("Q2")
            q3 = by_fp.get("Q3")
            if q1 is not None:
                out[(fy, "Q1")] = q1["val"]
            if q2 is not None and q1 is not None:
                out[(fy, "Q2")] = q2["val"] - q1["val"]
            if q3 is not None and q2 is not None:
                out[(fy, "Q3")] = q3["val"] - q2["val"]
    if non_negative:
        for k, v in list(out.items()):
            if v is not None and v < 0:
                out[k] = None
    return out



def _ttm(series, n=4):
    if len(series) < n:
        return None
    return sum(p["val"] for p in series[-n:])


def _shares_points(facts):
    """Shares outstanding: the cover-page figure (dei) is current for every
    filer; the us-gaap concept goes stale for some (Citi's stops in 2010)."""
    pts = []
    dei = facts.get("facts", {}).get("dei", {}).get("EntityCommonStockSharesOutstanding", {})
    for arr in dei.get("units", {}).values():
        for p in arr:
            if p.get("val") is not None and p.get("end"):
                pts.append({"end": p["end"], "val": p["val"]})
    pts += [{"end": p["end"], "val": p["val"]} for p in _points(facts, "CommonStockSharesOutstanding")]
    return pts


def _shares_by_end(facts):
    by_year = {}
    for p in _shares_points(facts):
        year = int(p["end"][:4])
        if year not in by_year or p["end"] > by_year[year]["end"]:
            by_year[year] = p
    return {p["end"]: p["val"] for p in by_year.values()}


def _latest_weighted_shares(facts):
    """Weighted-average shares from the latest 10-K (the EPS denominator).

    Reported EPS is net income divided by this figure, so it is the
    consistent choice for P/E — and unlike the cover-page figure it is
    reported by virtually every filer, every year.
    """
    from datetime import date
    pts = _annual_concept(facts, ["WeightedAverageNumberOfSharesOutstandingBasic"], flow=False)
    if not pts:
        return None
    latest = pts[-1]
    if (date.today() - date.fromisoformat(latest["end"][:10])).days > 730:
        return None
    return latest["val"]


def _latest_shares(facts):
    """Most recent shares outstanding — but only a CURRENT count.

    The cover-page figure (dei) goes stale for many filers — Visa's stops
    in 2010, Nike's in 2015, Berkshire's in 2011 — and a share count years
    out of date mixed with today's price produces a nonsense market cap
    and P/E (Berkshire showed P/E 0.007, Fox $2B of EPS). So: a cover-page
    count older than two years is ignored, and the weighted-average shares
    from the latest 10-K are used instead. If neither is current, the
    share-derived figures render as a dash instead of a wrong number.
    """
    from datetime import date
    today = date.today()
    points = [p for p in _shares_points(facts)
              if (today - date.fromisoformat(p["end"][:10])).days <= 730]
    if points:
        chosen = max(points, key=lambda p: p["end"])["val"]
        # Phase 11 guard: a thousands-scaled or placeholder cover-page
        # count (<=100k against a weighted-average count 100x larger)
        # would inflate EPS/cap by orders of magnitude; prefer the
        # weighted count. Never rescale the small figure.
        if chosen is not None and chosen <= 100_000:
            weighted = _latest_weighted_shares(facts)
            if weighted and (chosen <= 0 or weighted >= 100 * chosen):
                return weighted
            if chosen <= 0:
                return weighted
        return chosen
    return _latest_weighted_shares(facts)


def _debt_by_end(facts):
    points = _annual_concept(facts, ["Debt"], flow=False)
    if points:
        return {p["end"]: p["val"] for p in points}
    lt = {p["end"]: p["val"] for p in _annual(facts, "LongTermDebt")}
    ltc = {p["end"]: p["val"] for p in _annual(facts, "LongTermDebtCurrent")}
    ltl = {p["end"]: p["val"] for p in _annual(facts, "LongTermDebtAndCapitalLeaseObligations")}
    st = {p["end"]: p["val"] for p in _annual(facts, "ShortTermBorrowings")}
    ends = set(lt) | set(ltc) | set(ltl) | set(st)
    return {end: lt.get(end, 0) + ltc.get(end, 0) + ltl.get(end, 0) + st.get(end, 0) for end in ends}


def _year_map(points):
    return {int(p["end"][:4]): p["val"] for p in points}


def _ttm_strict(series):
    """Trailing 4-quarter sum, None unless the last 4 quarters are
    consecutive. A gap makes the figure unknown, never estimated — the
    plain sum of the last 4 available points can span 5 quarters when a
    filing is missing, which silently overstates the trailing figure."""
    if not series:
        return None
    qmap = {(p["fy"], p["fp"]): p["val"] for p in series}
    last = series[-1]
    return _ttm_at(qmap, last["fy"], last["fp"])


def _prior_ttm_strict(series):
    """The 4-quarter sum ending one year before the latest quarter."""
    if len(series) < 8:
        return None
    qmap = {(p["fy"], p["fp"]): p["val"] for p in series}
    fy, fp = series[-1]["fy"], series[-1]["fp"]
    for _ in range(4):
        fy, fp = _prev_q(fy, fp)
    return _ttm_at(qmap, fy, fp)


def _cagr(annual, years_back):
    """Compound annual growth over `years_back` years from an annual map.

    Latest year vs the year `years_back` earlier; None when either
    endpoint is missing or non-positive — a CAGR across a loss year or a
    gap is not a growth rate."""
    if not annual:
        return None
    latest = max(annual)
    start = annual.get(latest - years_back)
    end = annual.get(latest)
    if start is None or end is None or start <= 0 or end <= 0:
        return None
    return (end / start) ** (1.0 / years_back) - 1


def _nopat(ebit, pbt, tax):
    """NOPAT = operating income x (1 - effective tax rate).

    The effective tax rate is the reported income-tax expense over
    profit before tax for the same year. None when operating income or
    tax is missing, or when PBT is zero or negative — a tax rate on a
    loss year is not a rate on operating profit.
    """
    if ebit is None or pbt is None or tax is None or pbt <= 0:
        return None
    return ebit * (1 - tax / pbt)


def _roic(ebit, pbt, tax, equity, debt):
    """Return on invested capital = NOPAT / (equity + debt).

    Invested capital is equity plus debt — the same denominator as
    ROCE, so the two are comparable: ROCE uses pre-tax EBIT, ROIC
    uses after-tax operating profit. None when NOPAT is None, when
    equity is missing or zero, when debt is missing, or when invested
    capital is zero or negative (a negative denominator flips the
    sign of the return). A negative NOPAT gives a negative ROIC,
    reported as-is like a negative ROE.
    """
    nopat = _nopat(ebit, pbt, tax)
    if nopat is None or not equity or debt is None:
        return None
    invested = equity + debt
    if invested <= 0:
        return None
    return nopat / invested


def _fy_for_trailing_end(end, extrapolated_ends):
    """Fiscal-year label for a quarter-end past the last reported annual.

    The fiscal year is the year of the first (projected) year-end on or
    after the quarter end — the same year-ends _fiscal_quarter uses to
    place the quarter inside its year. Trailing quarters used to get
    last_annual_year + 1 unconditionally, so when the annuals were
    stale by more than a year a recent quarter and a much older Q4
    shared one fiscal year and a strict TTM window mixed them (PPG
    operating income: the window summed a Q4 two years old with the
    last three quarters). None when the end lies past every projected
    year-end; the caller falls back to the end-date inference instead
    of guessing a year.
    """
    for ye in extrapolated_ends:
        if ye >= end:
            return int(ye[:4])
    return None



def _sanitize_shares_by_year(shares_by_year):
    """Drop share counts that are implausibly scaled vs the same filer's
    other years (Phase 11 data validation).

    Stored defects this guards: thousands-scaled counts (WAT 2024:
    59,388 against ~60m neighbours, EPS $10,740), spin-off placeholders
    (100 shares the year before billions), zero counts, and one
    trillions-scaled count (YUM 2016: 3.67e14). The rule never rescales
    a figure -- multiplying by 1,000 would be inventing data -- it
    drops the year to unknown (None downstream, shown as a dash):

    - non-positive counts are dropped;
    - a count <= 100k is dropped when the median of the filer's other
      counts is at least 100x larger;
    - a count at least 1,000x the median of the other counts is
      dropped (the trillions shape; a real split is at most ~20x).

    A genuinely small float (every year <= 100k) is untouched: the
    comparison is against the filer's own history, not an absolute bar.
    """
    vals = {y: v for y, v in shares_by_year.items() if v is not None}
    out = {}
    for year, val in vals.items():
        if val <= 0:
            continue
        # Median over plausible counts only: placeholder years (100,
        # 0) must not drag the reference down and condemn the real
        # years beside them.
        others = sorted(v for y, v in vals.items()
                        if y != year and v > 100_000)
        if others:
            mid = len(others) // 2
            median = others[mid] if len(others) % 2 else \
                (others[mid - 1] + others[mid]) / 2
            if val <= 100_000 and median >= 100 * val:
                continue
            if median and val >= 1000 * median:
                continue
        out[year] = val
    return out


def _revenue_is_implausible(revenue, cogs, assets):
    """True when a revenue figure has the wrong-concept/unit shape.

    Stored defect (CPT 2018-2025): revenue $3.5-13m against COGS
    ~$550m and multi-billion assets -- a minor revenue line picked
    instead of total revenue. Also VRT 2016-17 revenue exactly 0.
    The guard is deliberately narrow so a real gross-loss year
    (COGS up to ~2.5x revenue, e.g. MRNA) is never touched: revenue
    must be non-positive, or COGS over 10x revenue while revenue is
    under 1% of assets. Implausible revenue becomes unknown (None),
    never rescaled or replaced with a guess; the validator flags the
    stored rows until a rebuild picks the right concept.
    """
    if revenue is None:
        return False
    if revenue <= 0:
        return bool((cogs and cogs > 0) or (assets and assets > 0))
    return bool(cogs and cogs > 10 * revenue
                and assets and revenue < 0.01 * assets)


def _liquidity_ratios(data, curr_assets_annual, inventory_annual,
                      curr_liab_annual, latest_year):
    """(quick, current) from the latest quarterly balance sheet.

    Phase 11 alignment: metrics() used the latest ANNUAL balance sheet
    while scripts/regen_fundamentals.py used the latest quarter, so
    the profile and the screener disagreed on 379/422 stored tickers.
    Both now use the latest quarter-end that reports both current
    assets and current liabilities (inventory from the same quarter;
    quick is None when that quarter has no inventory, never a mix of
    quarters). The annual year-end is a quarter in this series (Q4),
    so filers with no 10-Q balance sheet fall back to it naturally;
    the explicit annual fallback covers a latest_year whose balance
    sheet the quarterly series could not place.
    """
    ca_q = _quarterly_stock_series(data, ["AssetsCurrent"],
                                   curr_assets_annual)
    inv_q = _quarterly_stock_series(data, ["InventoryNet"],
                                    inventory_annual)
    cl_q = _quarterly_stock_series(data, ["LiabilitiesCurrent"],
                                   curr_liab_annual)
    latest_ca = latest_inv = latest_cl = None
    for key in sorted(set(ca_q) & set(cl_q), reverse=True):
        latest_ca, latest_cl = ca_q[key], cl_q[key]
        latest_inv = inv_q.get(key)
        break
    if latest_ca is None and latest_year is not None:
        latest_ca = curr_assets_annual.get(latest_year)
        latest_inv = inventory_annual.get(latest_year)
        latest_cl = curr_liab_annual.get(latest_year)
    quick = ((latest_ca - latest_inv) / latest_cl
             if latest_ca is not None and latest_inv is not None
             and latest_cl else None)
    current = (latest_ca / latest_cl
               if latest_ca is not None and latest_cl else None)
    return quick, current

def _period_label(series):
    """'Q3 FY2025' for the latest quarter in a series, else None."""
    if not series:
        return None
    last = series[-1]
    return f"{last['fp']} FY{last['fy']}"


def metrics(symbol, price=None):
    """Live valuation + return metrics for one ticker, from filings + price."""
    data = facts(symbol)
    if price is None:
        price = live_price(symbol)["price"]
    shares = _latest_shares(data)
    # Trailing dividend yield: the latest reported full-year dividends
    # over the current share count, divided by the price. The dividends
    # year must be current (within two years) or the yield is stale and
    # renders as unknown, never as a wrong number. The CommonStock tag
    # is the fallback: Microsoft and Dow report dividends under it,
    # not under the plain PaymentsOfDividends tag.
    from datetime import date
    div_points = _annual_concept(data, ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"])
    dps = None
    if div_points and shares:
        latest_div = div_points[-1]
        if (date.today() - date.fromisoformat(latest_div["end"][:10])).days <= 730:
            dps = latest_div["val"] / shares
    dividend_yield = (dps / price) if dps and price else None
    revenue_q = _quarterly_series(data, "Revenues", ("SalesRevenueNet", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenuesNetOfInterestExpense"))
    income_q = _quarterly_series(data, "NetIncomeLoss", ("ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"), prefer="NetIncomeLossAvailableToCommonStockholdersBasic")
    ebit_q = _quarterly_series(data, "OperatingIncomeLoss")
    equity = _year_map(_annual_concept(data, ["StockholdersEquity"], flow=False))
    debt = _year_map(_annual_concept(data, ["Debt"], flow=False) or []) or {int(k[:4]): v for k, v in _debt_by_end(data).items()}
    latest_year = max(equity) if equity else None
    latest_equity = equity.get(latest_year) if latest_year else None
    latest_debt = debt.get(latest_year) if latest_year else None

    ttm_revenue = _ttm_strict(revenue_q)
    ttm_income = _ttm_strict(income_q)
    ttm_ebit = _ttm_strict(ebit_q)
    prior_ttm_revenue = _prior_ttm_strict(revenue_q)
    period_label = _period_label(revenue_q) or _period_label(income_q)
    # Wrong-concept revenue guard (Phase 11, CPT shape): when the
    # latest annual revenue is implausible against COGS/assets, the
    # quarterly series is the same wrong concept, so TTM revenue (and
    # everything derived from it) is unknown rather than tiny.
    _rev_annual_chk = _year_map(_annual_concept(
        data, ["Revenues", "SalesRevenueNet",
               "RevenueFromContractWithCustomerExcludingAssessedTax",
               "RevenuesNetOfInterestExpense"]))
    if _rev_annual_chk:
        _chk_year = max(_rev_annual_chk)
        _cogs_chk = _year_map(_annual_concept(
            data, ["CostOfRevenue", "CostOfGoodsAndServicesSold"]))
        _assets_chk = _year_map(_annual_concept(data, ["Assets"], flow=False))
        if _revenue_is_implausible(_rev_annual_chk.get(_chk_year),
                                   _cogs_chk.get(_chk_year),
                                   _assets_chk.get(_chk_year)):
            ttm_revenue = None
            prior_ttm_revenue = None
    # Free cash flow (Phase 7): TTM operating cash flow minus TTM capex,
    # through the same strict quarterly windows as revenue and income —
    # a gap quarter makes FCF unknown instead of a wrong sum. Capex is
    # reported as a positive payment, so FCF is CFO minus capex, the same
    # convention statements() uses for annual FCF.
    cfo_q = _quarterly_series(data, "NetCashProvidedByOperatingActivities", ("NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"))
    capex_q = _quarterly_series(data, "PaymentsToAcquirePropertyPlantAndEquipment", ("PaymentsToAcquireProductiveAssets",))
    ttm_cfo = _ttm_strict(cfo_q)
    ttm_capex = _ttm_strict(capex_q)
    fcf_ttm = (ttm_cfo - ttm_capex) if ttm_cfo is not None and ttm_capex is not None else None
    cash = _year_map(_annual_concept(data, ["CashAndCashEquivalentsAtCarryingValue"], flow=False))
    latest_cash = cash.get(latest_year) if latest_year else None
    net_debt = (latest_debt - latest_cash) if latest_debt is not None and latest_cash is not None else None

    # Phase 2 valuation / margin / health / growth ratios (Dec 2026).
    # Each is None when an input is missing, zero, or (for PEG and P/FCF)
    # non-positive: a misleading ratio is never shown. All of them use
    # figures already parsed above, or one more annual concept from the
    # same downloaded facts — no extra network calls.
    cap = (price * shares) if price and shares else None
    ev = (cap + net_debt) if cap is not None and net_debt is not None else None
    price_sales = (cap / ttm_revenue) if cap is not None and ttm_revenue else None
    price_fcf = (cap / fcf_ttm) if cap is not None and fcf_ttm and fcf_ttm > 0 else None
    fcf_yield = (fcf_ttm / cap) if fcf_ttm is not None and cap else None
    # Trailing margins use the same strict TTM windows as revenue/income.
    cogs_q = _quarterly_series(data, "CostOfRevenue", ("CostOfGoodsAndServicesSold",))
    ttm_cogs = _ttm_strict(cogs_q)
    gross_margin = ((ttm_revenue - ttm_cogs) / ttm_revenue) if ttm_revenue and ttm_cogs is not None else None
    op_margin = (ttm_ebit / ttm_revenue) if ttm_ebit is not None and ttm_revenue else None
    net_margin = (ttm_income / ttm_revenue) if ttm_income is not None and ttm_revenue else None
    # Return on assets uses the latest annual balance sheet (same year
    # as equity/debt/cash above); liquidity uses the latest quarter.
    assets = _year_map(_annual_concept(data, ["Assets"], flow=False))
    latest_assets = assets.get(latest_year) if latest_year else None
    roa = (ttm_income / latest_assets) if ttm_income and latest_assets else None
    curr_assets = _year_map(_annual_concept(data, ["AssetsCurrent"], flow=False))
    inventory = _year_map(_annual_concept(data, ["InventoryNet"], flow=False))
    curr_liab = _year_map(_annual_concept(data, ["LiabilitiesCurrent"], flow=False))
    # Liquidity from the latest quarterly balance sheet (Phase 11:
    # aligned with regen_fundamentals; see _liquidity_ratios).
    quick_ratio, current_ratio = _liquidity_ratios(
        data, curr_assets, inventory, curr_liab, latest_year)
    # Interest coverage: TTM EBIT over TTM interest expense. Interest is
    # a positive expense; a non-positive or missing figure means the
    # ratio cannot be stated, not that coverage is infinite.
    interest_q = _quarterly_series(data, "InterestExpense", ("InterestExpenseDebt", "InterestExpenseNonoperating", "InterestAndDebtExpense"))
    ttm_interest = _ttm_strict(interest_q)
    interest_coverage = (ttm_ebit / ttm_interest) if ttm_ebit is not None and ttm_interest and ttm_interest > 0 else None
    # Growth CAGRs from the annual series: revenue directly, EPS from
    # annual income over annual weighted-average shares (the per-year EPS
    # denominator). A CAGR is None when either endpoint is missing or
    # non-positive — growth across a loss year is not a growth rate.
    rev_annual = _year_map(_annual_concept(data, ["Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenuesNetOfInterestExpense"]))
    inc_annual = _year_map(_annual_concept(data, ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"], prefer="NetIncomeLossAvailableToCommonStockholdersBasic"))
    wshares_annual = _year_map(_annual_concept(data, ["WeightedAverageNumberOfSharesOutstandingBasic"], flow=False))
    eps_annual = {y: inc_annual[y] / wshares_annual[y] for y in inc_annual if y in wshares_annual and wshares_annual[y]}
    rev_cagr_3y = _cagr(rev_annual, 3)
    rev_cagr_5y = _cagr(rev_annual, 5)
    eps_cagr_3y = _cagr(eps_annual, 3)
    eps_cagr_5y = _cagr(eps_annual, 5)
    # Free-cash-flow growth: TTM FCF vs the prior TTM FCF, same strict
    # windows. None when the prior FCF is missing or non-positive.
    prior_ttm_cfo = _prior_ttm_strict(cfo_q)
    prior_ttm_capex = _prior_ttm_strict(capex_q)
    prior_fcf = (prior_ttm_cfo - prior_ttm_capex) if prior_ttm_cfo is not None and prior_ttm_capex is not None else None
    fcf_growth = ((fcf_ttm / prior_fcf) - 1) if fcf_ttm is not None and prior_fcf and prior_fcf > 0 else None

    # Phase 4 financial-intelligence ratios (Dec 2026). Each is None
    # when an input is missing, zero, or (for the leverage ratios)
    # non-positive: a misleading ratio is never shown.
    # FCF margin: the share of trailing revenue that becomes free cash.
    fcf_margin = (fcf_ttm / ttm_revenue) if fcf_ttm is not None and ttm_revenue else None
    # Cash conversion (TTM): trailing operating cash flow over trailing
    # net income. None when net income is missing or zero/negative — a
    # conversion ratio on a loss year is not a quality signal. (The
    # per-year table on the profile uses the looser guard and can show
    # a negative conversion for a loss year; see the notes doc.)
    cash_conversion_ttm = (ttm_cfo / ttm_income) if ttm_cfo is not None and ttm_income and ttm_income > 0 else None
    # TTM EBITDA: TTM operating income plus TTM depreciation, through
    # the same strict windows. Depreciation is a cash-flow YTD series,
    # so the quarter's own value is derived by differencing, like
    # capex. The two series must end at the same quarter — otherwise
    # EBITDA would mix periods (EBIT from one window, depreciation
    # from an older one).
    depr_annual = _year_map(_annual_concept(data, ["DepreciationDepletionAndAmortization", "Depreciation"]))
    depr_q = _quarterly_flow_ytd_series(data, ["DepreciationDepletionAndAmortization", "Depreciation"], depr_annual, non_negative=True)
    # _quarterly_flow_ytd_series returns a {(fy, fp): val} map; the
    # strict TTM needs the chronological point list, like every other
    # quarterly series in metrics().
    depr_series = [{"fy": fy, "fp": fp, "val": v} for (fy, fp), v in sorted(depr_q.items())]
    ttm_depr = _ttm_strict(depr_series)
    _depr_last = depr_series[-1] if depr_series else None
    _ebit_last = ebit_q[-1] if ebit_q else None
    _ebitda_aligned = (_depr_last is not None and _ebit_last is not None
                       and (_depr_last["fy"], _depr_last["fp"]) == (_ebit_last["fy"], _ebit_last["fp"]))
    ebitda_ttm = ((ttm_ebit + ttm_depr) if ttm_ebit is not None and ttm_depr is not None and _ebitda_aligned else None)
    # Leverage on EBITDA: None when EBITDA is missing or non-positive,
    # or when the numerator is missing.
    net_debt_ebitda = (net_debt / ebitda_ttm) if net_debt is not None and ebitda_ttm and ebitda_ttm > 0 else None
    ev_ebitda = (ev / ebitda_ttm) if ev is not None and ebitda_ttm and ebitda_ttm > 0 else None
    # ROIC and SBC % of revenue are latest-annual figures (the tax rate
    # and the SBC expense are annual disclosures): the latest year in
    # which every input is present, never a mix of years.
    op_annual = _year_map(_annual_concept(data, ["OperatingIncomeLoss"]))
    pbt_annual = _year_map(_annual_concept(data, ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"]))
    tax_annual = _year_map(_annual_concept(data, ["IncomeTaxExpenseBenefit"]))
    roic_years = sorted(set(op_annual) & set(pbt_annual) & set(tax_annual) & set(equity) & set(debt))
    roic = (_roic(op_annual[roic_years[-1]], pbt_annual[roic_years[-1]], tax_annual[roic_years[-1]],
                   equity[roic_years[-1]], debt[roic_years[-1]]) if roic_years else None)
    sbc_annual = _year_map(_annual_concept(data, ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"]))
    sbc_years = sorted(set(sbc_annual) & set(rev_annual))
    sbc_pct_revenue = ((sbc_annual[sbc_years[-1]] / rev_annual[sbc_years[-1]])
                       if sbc_years and rev_annual[sbc_years[-1]] else None)
    # Share dilution: the share count's own growth — a rising count
    # dilutes existing holders. Weighted-average shares, the same
    # series behind the EPS CAGRs; None when a year lacks shares.
    shares_growth_1y = _cagr(wshares_annual, 1)
    shares_cagr_3y = _cagr(wshares_annual, 3)
    shares_cagr_5y = _cagr(wshares_annual, 5)

    eps_ttm = (ttm_income / shares) if ttm_income and shares else None
    pe = (price / eps_ttm) if price and eps_ttm and eps_ttm > 0 else None
    prior_ttm_income = _prior_ttm_strict(income_q)
    eps_growth = ((ttm_income / prior_ttm_income) - 1) if ttm_income and prior_ttm_income else None
    # PEG on trailing EPS growth: P/E divided by the EPS growth rate in
    # percent. Only when the P/E exists and EPS actually grew — a PEG
    # for shrinking earnings is not a valuation signal.
    peg = (pe / (eps_growth * 100)) if pe is not None and eps_growth and eps_growth > 0 else None
    if pe is not None and pe < 0.1:
        # A P/E under 0.1 means the share count and the price do not belong
        # to the same share class (see _latest_shares): the share-derived
        # figures are not credible, so they render as unknown rather than
        # as a nonsense number.
        return {
            "symbol": symbol.upper(),
            "name": company_name(symbol),
            "price": price,
            "cap": None,
            "pe": None,
            "eps_ttm": None,
            "roe": (ttm_income / latest_equity) if ttm_income and latest_equity else None,
            "roce": (ttm_ebit / (latest_equity + latest_debt)) if ttm_ebit and latest_equity and latest_debt is not None else None,
            "growth": ((ttm_revenue / prior_ttm_revenue) - 1) if ttm_revenue and prior_ttm_revenue else None,
            "debt_equity": (latest_debt / latest_equity) if latest_debt is not None and latest_equity else None,
            "book_value_per_share": None,
            "dividend_per_share": None,
            "dividend_yield": None,
            "period_label": period_label,
            "fcf_ttm": fcf_ttm,
            "revenue_ttm": ttm_revenue,
            "shares_outstanding": None,
            "net_debt": net_debt,
            # Share-derived figures are not credible on this path (see
            # above), so they are None; the rest are computed normally.
            "ev": None,
            "ps": None,
            "pfcf": None,
            "fcf_yield": None,
            "peg": None,
            "roa": roa,
            "gross_margin": gross_margin,
            "op_margin": op_margin,
            "net_margin": net_margin,
            "quick_ratio": quick_ratio,
            "current_ratio": current_ratio,
            "interest_coverage": interest_coverage,
            "rev_cagr_3y": rev_cagr_3y,
            "rev_cagr_5y": rev_cagr_5y,
            "eps_cagr_3y": eps_cagr_3y,
            "eps_cagr_5y": eps_cagr_5y,
            "fcf_growth": fcf_growth,
            # Phase 4: none of these depend on the share count, so they
            # compute normally on this path — except EV/EBITDA, whose
            # numerator is None here. Share dilution uses weighted
            # shares, like the EPS CAGRs above.
            "fcf_margin": fcf_margin,
            "cash_conversion_ttm": cash_conversion_ttm,
            "ebitda_ttm": ebitda_ttm,
            "net_debt_ebitda": net_debt_ebitda,
            "ev_ebitda": None,
            "roic": roic,
            "sbc_pct_revenue": sbc_pct_revenue,
            "shares_growth_1y": shares_growth_1y,
            "shares_cagr_3y": shares_cagr_3y,
            "shares_cagr_5y": shares_cagr_5y,
        }
    return {
        "symbol": symbol.upper(),
        "name": company_name(symbol),
        "price": price,
        "cap": cap,
        "pe": pe,
        "eps_ttm": eps_ttm,
        "roe": (ttm_income / latest_equity) if ttm_income and latest_equity else None,
        "roce": (ttm_ebit / (latest_equity + latest_debt)) if ttm_ebit and latest_equity and latest_debt is not None else None,
        "growth": ((ttm_revenue / prior_ttm_revenue) - 1) if ttm_revenue and prior_ttm_revenue else None,
        "debt_equity": (latest_debt / latest_equity) if latest_debt is not None and latest_equity else None,
        "book_value_per_share": (latest_equity / shares) if latest_equity and shares else None,
        "dividend_per_share": dps,
        "dividend_yield": dividend_yield,
        "period_label": period_label,
        "fcf_ttm": fcf_ttm,
        "revenue_ttm": ttm_revenue,
        "shares_outstanding": shares,
        "net_debt": net_debt,
        "ev": ev,
        "ps": price_sales,
        "pfcf": price_fcf,
        "fcf_yield": fcf_yield,
        "peg": peg,
        "roa": roa,
        "gross_margin": gross_margin,
        "op_margin": op_margin,
        "net_margin": net_margin,
        "quick_ratio": quick_ratio,
        "current_ratio": current_ratio,
        "interest_coverage": interest_coverage,
        "rev_cagr_3y": rev_cagr_3y,
        "rev_cagr_5y": rev_cagr_5y,
        "eps_cagr_3y": eps_cagr_3y,
        "eps_cagr_5y": eps_cagr_5y,
        "fcf_growth": fcf_growth,
        "fcf_margin": fcf_margin,
        "cash_conversion_ttm": cash_conversion_ttm,
        "ebitda_ttm": ebitda_ttm,
        "net_debt_ebitda": net_debt_ebitda,
        "ev_ebitda": ev_ebitda,
        "roic": roic,
        "sbc_pct_revenue": sbc_pct_revenue,
        "shares_growth_1y": shares_growth_1y,
        "shares_cagr_3y": shares_cagr_3y,
        "shares_cagr_5y": shares_cagr_5y,
    }


def statements(symbol):
    """Fifteen years of annuals, twelve quarters, and fifteen years of ratios."""
    data = facts(symbol)

    def annual(concepts, flow=True, prefer=None):
        return _year_map(_annual_concept(data, concepts, flow=flow, prefer=prefer))

    revenue = annual(["Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenuesNetOfInterestExpense"])
    cogs = annual(["CostOfRevenue", "CostOfGoodsAndServicesSold"])
    op_income = annual(["OperatingIncomeLoss"])
    net_income = annual(["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"], prefer="NetIncomeLossAvailableToCommonStockholdersBasic")
    assets = annual(["Assets"], flow=False)
    equity = annual(["StockholdersEquity"], flow=False)
    debt = {int(k[:4]): v for k, v in _debt_by_end(data).items()}
    cash = annual(["CashAndCashEquivalentsAtCarryingValue"], flow=False)
    cfo = annual(["NetCashProvidedByOperatingActivities", "NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"])
    capex = annual(["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"])
    # Dividends: the plain tag misses filers that report only the
    # CommonStock tag (Microsoft, Dow) — the fallback fills them, and
    # the per-year gap-fill in _annual_concept never double-counts.
    dividends = annual(["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"])
    # Fuller P&L lines. Interest and depreciation use several tags for
    # the same line (filers switch tags over the years; the gap-fill in
    # _annual_concept keeps one series). PBT likewise has an older
    # tag variant. Other income is the single net non-operating line.
    other_income = annual(["NonoperatingIncomeExpense"])
    interest = annual(["InterestExpense", "InterestExpenseDebt", "InterestExpenseNonoperating", "InterestAndDebtExpense"])
    depreciation = annual(["DepreciationDepletionAndAmortization", "Depreciation"])
    pbt = annual(["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"])
    tax = annual(["IncomeTaxExpenseBenefit"])
    advertising = annual(["AdvertisingExpense"])
    # Stock-based compensation expense, as reported in the 10-K (the
    # tag is the expense recognised in the year, equal to the cash-flow
    # add-back). Filers that do not break it out get None — shown as
    # "—", never estimated.
    sbc = annual(["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"])
    curr_assets = annual(["AssetsCurrent"], flow=False)
    curr_liab = annual(["LiabilitiesCurrent"], flow=False)
    receivables = annual(["AccountsReceivableNetCurrent"], flow=False)
    inventory = annual(["InventoryNet"], flow=False)
    # Accounts payable: the "Current" tag is the standard one; a few
    # filers report the plain AccountsPayable tag instead.
    payables = annual(["AccountsPayableCurrent", "AccountsPayable"], flow=False)
    shares = _sanitize_shares_by_year(
        {int(k[:4]): v for k, v in _shares_by_end(data).items()})
    # Wrong-concept/unit revenue (CPT shape) becomes unknown, never a
    # tiny revenue with 40x COGS beside it; see _revenue_is_implausible.
    revenue = {fy: (None if _revenue_is_implausible(
        rev, cogs.get(fy), assets.get(fy)) else rev)
        for fy, rev in revenue.items()}

    years = sorted(set(revenue) | set(net_income))[-15:]
    annual_rows = []
    ratio_rows = []
    for fy in years:
        rev = revenue.get(fy)
        ni = net_income.get(fy)
        sh = shares.get(fy)
        eq = equity.get(fy)
        db = debt.get(fy)
        ebit = op_income.get(fy)
        # Day-count ratios share inputs, so compute them once: the cash
        # conversion cycle is debtor days + inventory days - payable days.
        debtor_d = (receivables.get(fy) / rev * 365) if receivables.get(fy) is not None and rev else None
        inventory_d = (inventory.get(fy) / cogs.get(fy) * 365) if inventory.get(fy) is not None and cogs.get(fy) else None
        payable_d = (payables.get(fy) / cogs.get(fy) * 365) if payables.get(fy) is not None and cogs.get(fy) else None
        wc_days = ((curr_assets.get(fy) - curr_liab.get(fy)) / rev * 365) if curr_assets.get(fy) is not None and curr_liab.get(fy) is not None and rev else None
        ccc = (debtor_d + inventory_d - payable_d) if debtor_d is not None and inventory_d is not None and payable_d is not None else None
        annual_rows.append({
            "fy": fy,
            "revenue": rev,
            "cogs": cogs.get(fy),
            "operating_income": ebit,
            "net_income": ni,
            "eps": (ni / sh) if ni is not None and sh else None,
            "assets": assets.get(fy),
            "equity": eq,
            "debt": db,
            "cash": cash.get(fy),
            "payables": payables.get(fy),
            # Expenses is not a reported line for most US filers (the
            # CostsAndExpenses tag is absent for Apple and Dow): it is
            # revenue minus operating income, the total operating cost
            # implied by the two reported figures — exact arithmetic,
            # like free cash flow, never an estimate.
            "expenses": (rev - ebit) if rev is not None and ebit is not None else None,
            "shares": sh,
            "other_income": other_income.get(fy),
            "interest": interest.get(fy),
            "depreciation": depreciation.get(fy),
            "pbt": pbt.get(fy),
            "tax": tax.get(fy),
            "cfo": cfo.get(fy),
            "capex": capex.get(fy),
            "fcf": ((cfo.get(fy) or 0) - (capex.get(fy) or 0)) if cfo.get(fy) is not None and capex.get(fy) is not None else None,
            "sbc": sbc.get(fy),
            "dividends": dividends.get(fy),
            # Advertising expense, as reported in the 10-K. Filers that do
            # not break it out (e.g. Google, JPMorgan) get None — shown as
            # "—", never estimated.
            "advertising": advertising.get(fy),
        })
        ratio_rows.append({
            "fy": fy,
            "opm": (ebit / rev) if ebit is not None and rev else None,
            "net_margin": (ni / rev) if ni is not None and rev else None,
            "roe": (ni / eq) if ni is not None and eq else None,
            "roce": (ebit / (eq + db)) if ebit is not None and eq and db is not None else None,
            # Phase 4: ROIC (NOPAT over equity + debt, same denominator
            # as ROCE), FCF margin, cash conversion (None on a loss
            # year, like the TTM figure in metrics()), net debt over
            # EBITDA (annual EBITDA is operating income plus
            # depreciation; None when EBITDA is not positive), SBC as
            # a share of revenue, and the share-count change — the
            # dilution behind the EPS CAGRs.
            "roic": _roic(ebit, pbt.get(fy), tax.get(fy), eq, db),
            "fcf_margin": (((cfo.get(fy) - capex.get(fy)) / rev)
                           if cfo.get(fy) is not None and capex.get(fy) is not None and rev else None),
            "cash_conversion": (cfo.get(fy) / ni) if cfo.get(fy) is not None and ni and ni > 0 else None,
            "net_debt_ebitda": (((db - cash.get(fy)) / (ebit + depreciation.get(fy)))
                                if db is not None and cash.get(fy) is not None and ebit is not None
                                and depreciation.get(fy) is not None and (ebit + depreciation.get(fy)) > 0 else None),
            "sbc_pct": (sbc.get(fy) / rev) if sbc.get(fy) is not None and rev else None,
            "shares_change": ((sh / shares.get(fy - 1)) - 1) if sh and shares.get(fy - 1) else None,
            "debt_equity": (db / eq) if db is not None and eq else None,
            "current_ratio": (curr_assets.get(fy) / curr_liab.get(fy)) if curr_assets.get(fy) and curr_liab.get(fy) else None,
            "asset_turnover": (rev / assets.get(fy)) if rev and assets.get(fy) else None,
            "debtor_days": debtor_d,
            "inventory_days": inventory_d,
            "payable_days": payable_d,
            "working_capital_days": wc_days,
            "ccc": ccc,
            "ad_pct": (advertising.get(fy) / rev) if advertising.get(fy) is not None and rev else None,
        })

    quarters = []
    rev_series = _quarterly_series(data, "Revenues", ("SalesRevenueNet", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenuesNetOfInterestExpense"))
    op_series = _quarterly_series(data, "OperatingIncomeLoss")
    ni_series = _quarterly_series(data, "NetIncomeLoss", ("ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"), prefer="NetIncomeLossAvailableToCommonStockholdersBasic")
    cogs_series = _quarterly_series(data, "CostOfRevenue", ("CostOfGoodsAndServicesSold",))
    rev_q = rev_series
    op_q = {(p["fy"], p["fp"]): p["val"] for p in op_series}
    ni_q = {(p["fy"], p["fp"]): p["val"] for p in ni_series}
    # Quarterly balance sheet: point-in-time quarter-end balances.
    cash_q = _quarterly_stock_series(data, ["CashAndCashEquivalentsAtCarryingValue"], cash)
    assets_q = _quarterly_stock_series(data, ["Assets"], assets)
    equity_q = _quarterly_stock_series(data, ["StockholdersEquity"], equity)
    debt_q = _quarterly_debt_series(data, debt)
    curr_assets_q = _quarterly_stock_series(data, ["AssetsCurrent"], curr_assets)
    curr_liab_q = _quarterly_stock_series(data, ["LiabilitiesCurrent"], curr_liab)
    receivables_q = _quarterly_stock_series(data, ["AccountsReceivableNetCurrent"], receivables)
    inventory_q = _quarterly_stock_series(data, ["InventoryNet"], inventory)
    payables_q = _quarterly_stock_series(data, ["AccountsPayableCurrent", "AccountsPayable"], payables)
    # Quarterly cash flow: 10-Qs report YTD figures, so the quarter's own
    # value is derived by differencing (see _quarterly_flow_ytd_series).
    cfo_q = _quarterly_flow_ytd_series(data, ["NetCashProvidedByOperatingActivities", "NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"], cfo)
    capex_q = _quarterly_flow_ytd_series(data, ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"], capex, non_negative=True)
    dividends_q = _quarterly_flow_ytd_series(data, ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"], dividends, non_negative=True)
    # Fuller quarterly P&L: income-statement lines carry 3-month
    # figures in 10-Qs, so they use the framed quarterly series.
    # Depreciation is different — it is reported in the cash-flow
    # statement, whose 10-Q figures are year-to-date only, so the
    # quarter's own value is derived by differencing, like capex.
    other_income_q = {(p["fy"], p["fp"]): p["val"] for p in _quarterly_series(data, "NonoperatingIncomeExpense")}
    interest_q = {(p["fy"], p["fp"]): p["val"] for p in _quarterly_series(data, "InterestExpense", ("InterestExpenseDebt", "InterestExpenseNonoperating", "InterestAndDebtExpense"))}
    pbt_q = {(p["fy"], p["fp"]): p["val"] for p in _quarterly_series(data, "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", ("IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",))}
    tax_q = {(p["fy"], p["fp"]): p["val"] for p in _quarterly_series(data, "IncomeTaxExpenseBenefit")}
    depreciation_q = _quarterly_flow_ytd_series(data, ["DepreciationDepletionAndAmortization", "Depreciation"], depreciation, non_negative=True)
    # Quarterly cost of revenue: a flow with 3-month figures in 10-Qs,
    # like revenue — also completes the quarterly P&L and feeds
    # inventory days.
    cogs_q = {(p["fy"], p["fp"]): p["val"] for p in cogs_series}
    rev_full = {(p["fy"], p["fp"]): p["val"] for p in rev_series}
    op_full = dict(op_q)
    ni_full = dict(ni_q)
    cogs_full = dict(cogs_q)
    latest_shares = _latest_shares(data)
    kept = rev_q[-12:]
    quarterly_ratios = []
    for p in kept:
        key = (p["fy"], p["fp"])
        rev = p["val"]
        if _revenue_is_implausible(rev, cogs_q.get(key), assets_q.get(key)):
            rev = None
        ebit = op_q.get(key)
        ni = ni_q.get(key)
        eq = equity_q.get(key)
        db = debt_q.get(key)
        ttm_rev = _ttm_at(rev_full, p["fy"], p["fp"])
        ttm_ni = _ttm_at(ni_full, p["fy"], p["fp"])
        ttm_ebit = _ttm_at(op_full, p["fy"], p["fp"])
        ttm_cogs = _ttm_at(cogs_full, p["fy"], p["fp"])
        # Phase 4 TTM figures for the quarterly ratios: the same
        # trailing windows, aligned by construction (_ttm_at walks the
        # same (fy, fp) keys), so a quarter's ROIC, FCF margin, cash
        # conversion and net debt / EBITDA all describe the same
        # trailing year.
        ttm_pbt = _ttm_at(pbt_q, p["fy"], p["fp"])
        ttm_tax = _ttm_at(tax_q, p["fy"], p["fp"])
        ttm_cfo = _ttm_at(cfo_q, p["fy"], p["fp"])
        ttm_capex = _ttm_at(capex_q, p["fy"], p["fp"])
        ttm_depr = _ttm_at(depreciation_q, p["fy"], p["fp"])
        ttm_fcf = ((ttm_cfo - ttm_capex) if ttm_cfo is not None and ttm_capex is not None else None)
        receivables = receivables_q.get(key)
        inventory = inventory_q.get(key)
        payable = payables_q.get(key)
        curr_a = curr_assets_q.get(key)
        curr_l = curr_liab_q.get(key)
        debtor_d = (receivables / ttm_rev * 365) if receivables is not None and ttm_rev else None
        inventory_d = (inventory / ttm_cogs * 365) if inventory is not None and ttm_cogs else None
        payable_d = (payable / ttm_cogs * 365) if payable is not None and ttm_cogs else None
        wc_days = ((curr_a - curr_l) / ttm_rev * 365) if curr_a is not None and curr_l is not None and ttm_rev else None
        ccc = (debtor_d + inventory_d - payable_d) if debtor_d is not None and inventory_d is not None and payable_d is not None else None
        quarterly_ratios.append({
            "label": f"{p['fp']} FY{p['fy']}",
            "opm": (ebit / rev) if ebit is not None and rev else None,
            "net_margin": (ni / rev) if ni is not None and rev else None,
            # Returns and turnover use trailing-twelve-month flows over
            # the quarter-end balance — the same basis as the annual
            # ratios, so quarterly and yearly figures are comparable.
            "roe": (ttm_ni / eq) if ttm_ni is not None and eq else None,
            "roce": (ttm_ebit / (eq + db)) if ttm_ebit is not None and eq and db is not None else None,
            "roic": _roic(ttm_ebit, ttm_pbt, ttm_tax, eq, db),
            "fcf_margin": (ttm_fcf / ttm_rev) if ttm_fcf is not None and ttm_rev else None,
            "cash_conversion": (ttm_cfo / ttm_ni) if ttm_cfo is not None and ttm_ni and ttm_ni > 0 else None,
            "net_debt_ebitda": (((db - cash_q.get(key)) / (ttm_ebit + ttm_depr))
                                if db is not None and cash_q.get(key) is not None and ttm_ebit is not None
                                and ttm_depr is not None and (ttm_ebit + ttm_depr) > 0 else None),
            "debt_equity": (db / eq) if db is not None and eq else None,
            "current_ratio": (curr_assets_q.get(key) / curr_liab_q.get(key)) if curr_assets_q.get(key) and curr_liab_q.get(key) else None,
            "asset_turnover": (ttm_rev / assets_q.get(key)) if ttm_rev and assets_q.get(key) else None,
            "debtor_days": debtor_d,
            "inventory_days": inventory_d,
            "payable_days": payable_d,
            "working_capital_days": wc_days,
            "ccc": ccc,
        })
    for p in kept:
        key = (p["fy"], p["fp"])
        ni = ni_q.get(key)
        cfo = cfo_q.get(key)
        capex = capex_q.get(key)
        q_rev = p["val"]
        if _revenue_is_implausible(q_rev, cogs_q.get(key), assets_q.get(key)):
            q_rev = None
        quarters.append({
            "label": f"{p['fp']} FY{p['fy']}",
            "end": p["end"],
            "revenue": q_rev,
            "cogs": cogs_q.get(key),
            "expenses": (q_rev - op_q.get(key)) if q_rev is not None and op_q.get(key) is not None else None,
            "operating_income": op_q.get(key),
            "other_income": other_income_q.get(key),
            "interest": interest_q.get(key),
            "depreciation": depreciation_q.get(key),
            "pbt": pbt_q.get(key),
            "tax": tax_q.get(key),
            "net_income": ni,
            "eps": (ni / latest_shares) if ni is not None and latest_shares else None,
            "cash": cash_q.get(key),
            "assets": assets_q.get(key),
            "debt": debt_q.get(key),
            "equity": equity_q.get(key),
            "curr_assets": curr_assets_q.get(key),
            "curr_liab": curr_liab_q.get(key),
            "receivables": receivables_q.get(key),
            "inventory": inventory_q.get(key),
            "payables": payables_q.get(key),
            "cfo": cfo,
            "capex": capex,
            "fcf": ((cfo or 0) - (capex or 0)) if cfo is not None and capex is not None else None,
            "dividends": dividends_q.get(key),
        })

    return {"annual": annual_rows, "quarterly": quarters, "ratios": ratio_rows,
            "quarterly_ratios": quarterly_ratios}
