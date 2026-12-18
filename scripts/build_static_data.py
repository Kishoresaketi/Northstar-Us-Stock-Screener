#!/usr/bin/env python3
"""Build the static data files served on GitHub Pages (data/*.json).

Reads live data with the same functions the /api/* endpoints use, so the
static files have exactly the same shapes as the API responses. The universe
is the full listed US common-stock universe in scripts/universe/all_listed.json
(5,530 tickers), each with quotes, fundamentals, financials, and all seven
chart ranges. The 517 S&P 500 + Nasdaq-100 members keep their sector,
sub-industry and display name from the old snapshot; every other ticker has
sector/subindustry null (unknown, never guessed). The legacy names matter:
the 13F CUSIP matcher parses the old "(Class A)"/"(Class C)" name forms,
so the build and the API share one merged universe view through
lib/edgar.universe() and never disagree on a name.

Two platforms deploy from this one repo, and the build serves both:
- GitHub Pages serves the whole data/ tree (all 5,530 tickers, ~760 MB,
  under the 1 GB Pages ceiling). Pages ignores .vercelignore.
- Vercel deploys the same repo, but the per-ticker static files for 5,530
  tickers (~55,000 files) would exceed Vercel's deployment file cap. The
  Vercel frontend is live (api-client.js uses /api/* there), so it does not
  need the per-ticker quote/fundamentals/chart files. This build therefore
  regenerates .vercelignore at the end of every run: it excludes
  data/quotes, data/fundamentals and data/chart from the Vercel deployment
  entirely, and keeps data/financials only for the Vercel selection — the
  517 index members first, then the largest by market cap up to 1,500
  tickers (see select_vercel_tickers). Those financials files are the static
  fallback api/financials.py serves when the live EDGAR/Yahoo fetch fails,
  and the source of peer metrics beyond the live peer cap. The aggregate
  files (search-index, fundamentals-summary, peer-map, cik-map, shareholding,
  top-holders) are small single files, so they cover the FULL 5,530 on both
  platforms: the screener and search stay whole-universe on Vercel, with
  per-page data fetched live through the API.

Modes:
    python3 scripts/build_static_data.py            # full rebuild (default)
    python3 scripts/build_static_data.py --mode fast # quotes only (hourly)
    python3 scripts/build_static_data.py --mode full # everything (daily)
    python3 scripts/build_static_data.py --mode auto # full at 02 UTC, else fast

Testing (never run the full 5,530-ticker live build by hand):
    python3 scripts/build_static_data.py --mode full --limit 20 \
        --out-dir /tmp/northstar-test-data
    --limit builds only the first N tickers of the sorted universe and
    --out-dir keeps the test output out of the real data/ tree. A limited
    build skips the 13F step and the .vercelignore regeneration, so a test
    can never shrink the Vercel selection or touch the real aggregates.

The workflow (.github/workflows/refresh-data.yml) runs auto on both its
schedules: fast hourly and full once a day at 02:07 UTC. Quotes move every
hour, but filings and chart history only change on new filings and new
trading days, so a full rebuild every hour would burn the free data
sources and the git history for nothing.

A file that fails to refresh keeps its previous version; the run only fails
if nothing at all was written. Failed jobs are retried once at the end.

Full mode also refreshes the 13F institutional-ownership data, but only
when a newer completed quarter exists (scripts/refresh_shareholding_if_due.py);
on all other days that step is a fast no-op, and a failure there never
breaks the daily rebuild.
"""

import argparse
import json
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)

import lib.edgar as edgar
from api.chart import get_chart
from api.financials import get_financials
from api.fundamentals import get_fundamentals
from api.quotes import get_quote

INDICES = ["^GSPC", "^IXIC", "^DJI", "^VIX"]
RANGES = ["1mo", "6mo", "1y", "3y", "5y", "10y", "max"]
DATA = os.path.join(ROOT, "data")
PEER_COUNT = 10
# Vercel keeps per-ticker financials files only for this many tickers (the
# static fallback in api/financials.py). Everything else Vercel needs is a
# single aggregate file, so the aggregate files are never capped.
VERCEL_KEEP = 1500
VERCELIGNORE_PATH = os.path.join(ROOT, ".vercelignore")


def load_universe_entries():
    """The full listed universe as {symbol: entry}.

    This is the same merged view lib/edgar.universe() returns
    (all_listed.json, with the legacy clean names for the 517 index
    members), so the build and the API never disagree on a ticker's name.
    Falls back to the old S&P 500 + Nasdaq-100 snapshot (universe.json,
    517 tickers) when the full file is absent, so a checkout that predates
    the expansion still builds the old universe instead of failing.
    """
    return edgar.universe()


def load_universe():
    return sorted(load_universe_entries())


def index_tickers(universe):
    """The S&P 500 + Nasdaq-100 members: entries with a non-empty indices
    list. These are the 517 tickers the project started with, and they are
    always first in the Vercel selection."""
    return sorted(s for s, e in universe.items() if e.get("indices"))


def file_for(symbol):
    return "".join(c if c.isalnum() or c == "." else "_" for c in symbol)


def write(path, payload):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh)
    os.replace(tmp, path)


def build_quote(symbol):
    quote = get_quote(symbol)
    quote["generatedAt"] = int(time.time())
    write(os.path.join(DATA, "quotes", file_for(symbol) + ".json"), quote)


def build_fundamentals(symbol):
    metrics = get_fundamentals([symbol])["fundamentals"][symbol]
    # Freshness schema: every fundamentals file carries its build
    # stamp, so the summary/screener can show a data vintage instead
    # of a file date.
    metrics.setdefault("generatedAt", int(time.time()))
    metrics.setdefault("asOf", metrics["generatedAt"])
    write(os.path.join(DATA, "fundamentals", file_for(symbol) + ".json"), metrics)


def build_financials(symbol):
    write(os.path.join(DATA, "financials", file_for(symbol) + ".json"), get_financials(symbol))


def build_chart(symbol, period):
    write(os.path.join(DATA, "chart", f"{file_for(symbol)}-{period}.json"), get_chart(symbol, period))


def build_cik_map(tickers):
    """Ticker -> SEC CIK for the universe, written to data/cik-map.json.

    The profile's SEC Documents links are built from this file. CIKs
    change only when the universe changes, so it is built in full mode
    only; the hourly quotes refresh leaves it alone.
    """
    sys.path.insert(0, os.path.join(ROOT, "scripts"))
    from build_cik_map import build_cik_map as _build
    out, missing = _build(tickers)
    write(os.path.join(DATA, "cik-map.json"), out)
    print(f"cik map: {len(out)} tickers" + (f"; no SEC entry for: {', '.join(missing)}" if missing else ""))


def build_search_index(tickers, universe):
    """Search index for the whole built universe (all 5,530 on a full run):
    symbol, name, sector (null outside the 517 — unknown, never guessed)."""
    index = [{"symbol": s, "name": universe[s]["name"], "sector": universe[s].get("sector")}
             for s in tickers if s in universe]
    write(os.path.join(DATA, "search-index.json"), index)


def build_fundamentals_summary(tickers):
    """One compact JSON with the numbers the screener table filters and
    sorts on (market cap, P/E, ROE, growth, price, daily change, plus the
    Phase 2 valuation / margin / health / growth ratios) for the whole
    universe. The table only fetches live data for its visible page,
    so filtering/sorting across all rows needs this summary instead of
    thousands of separate requests. Built from the already-built quote +
    fundamentals files, so it costs no extra EDGAR calls. Returns the
    summary dict (the peer-map builder reuses its caps, so the peer map
    costs no live fetches either)."""
    out = {}
    for symbol in tickers:
        try:
            with open(os.path.join(DATA, "fundamentals", file_for(symbol) + ".json"), encoding="utf-8") as fh:
                f = json.load(fh)
        except (OSError, ValueError):
            f = {}
        try:
            with open(os.path.join(DATA, "quotes", file_for(symbol) + ".json"), encoding="utf-8") as fh:
                q = json.load(fh)
        except (OSError, ValueError):
            q = {}
        # Fast-mode honesty: the quote price may be fresher than the
        # fundamentals file. Price-derived figures are recomputed
        # from the fresh price + stored shares/EPS/etc., or nulled
        # when an input is missing -- never left stale beside a
        # fresh price (cap/P-E previously lagged the hourly price).
        price = q.get("price")
        shares = f.get("shares_outstanding")
        eps = f.get("eps_ttm")
        cap = price * shares if price and shares else None
        pe = price / eps if price and eps is not None and eps > 0 else None
        net_debt = f.get("net_debt")
        ev = cap + net_debt if cap is not None and net_debt is not None else None
        revenue_ttm = f.get("revenue_ttm")
        fcf_ttm = f.get("fcf_ttm")
        ebitda_ttm = f.get("ebitda_ttm")
        dps = f.get("dividend_per_share")
        if dps is not None and dps < 0:
            dps = None
        peg = None
        if pe is not None and f.get("pe") and f.get("peg") is not None:
            peg = f["peg"] * pe / f["pe"]
        out[symbol] = {
            "cap": cap, "pe": pe, "roe": f.get("roe"),
            "growth": f.get("growth"), "price": price,
            "change": q.get("changePercent"),
            # Dividend yield: recorded when the per-ticker fundamentals
            # files carry it (Phase 2). Until then it stays null and the
            # dividend filter in the UI stays off with an honest note.
            "divYield": (dps / price) if dps is not None and price else None,
            # Phase 5: the per-ticker files already carry these, so the
            # summary can filter on them too. Until a rebuild includes
            # them they stay null and their filters stay off.
            "roce": f.get("roce"), "debtEquity": f.get("debt_equity"),
            "epsTtm": f.get("eps_ttm"), "bookValue": f.get("book_value_per_share"),
            # Phase 2 ratios (Dec 2026): the per-ticker files carry them
            # once metrics() computes them; until a rebuild includes them
            # they stay null and their filters stay off with an honest note.
            "ev": ev,
            "ps": cap / revenue_ttm if cap is not None and revenue_ttm else None,
            "pfcf": cap / fcf_ttm if cap is not None and fcf_ttm is not None and fcf_ttm > 0 else None,
            "fcfYield": fcf_ttm / cap if fcf_ttm is not None and cap else None,
            "peg": peg,
            "roa": f.get("roa"), "grossMargin": f.get("gross_margin"),
            "opMargin": f.get("op_margin"), "netMargin": f.get("net_margin"),
            "quickRatio": f.get("quick_ratio"), "currentRatio": f.get("current_ratio"),
            "interestCoverage": f.get("interest_coverage"),
            "revCagr3y": f.get("rev_cagr_3y"), "revCagr5y": f.get("rev_cagr_5y"),
            "epsCagr3y": f.get("eps_cagr_3y"), "epsCagr5y": f.get("eps_cagr_5y"),
            "fcfGrowth": f.get("fcf_growth"), "fcfTtm": f.get("fcf_ttm"),
            "netDebt": f.get("net_debt"),
            # Phase 4 financial-intelligence metrics (Dec 2026): the
            # per-ticker files carry them once metrics() computes them;
            # until a rebuild includes them they stay null and their
            # columns stay off with an honest note.
            "fcfMargin": f.get("fcf_margin"),
            "roic": f.get("roic"),
            "cashConversion": f.get("cash_conversion_ttm"),
            "netDebtEbitda": f.get("net_debt_ebitda"),
            "evEbitda": ev / ebitda_ttm if ev is not None and ebitda_ttm is not None and ebitda_ttm > 0 else None,
            "ebitdaTtm": f.get("ebitda_ttm"),
            "sharesGrowth1y": f.get("shares_growth_1y"),
            "sharesCagr3y": f.get("shares_cagr_3y"),
            "sharesCagr5y": f.get("shares_cagr_5y"),
            "sbcPctRevenue": f.get("sbc_pct_revenue"),
            # Formula fields (batch 2j): trailing revenue and the share
            # count, so "Revenue / Shares" works as a formula. They are
            # not filter columns — see docs/phase2-screener-notes.md.
            "revenueTtm": revenue_ttm,
            "shares": shares,
            # Freshness/currency schema: build stamp of the
            # fundamentals behind this row + quote stamp, so the
            # screener labels the data vintage, not a file date.
            "generatedAt": f.get("generatedAt") or f.get("asOf"),
            "asOf": f.get("asOf") or f.get("generatedAt"),
            "quoteGeneratedAt": q.get("generatedAt"),
            "currency": f.get("currency"),
            "periodLabel": f.get("period_label"),
        }
    write(os.path.join(DATA, "fundamentals-summary.json"), out)
    return out


def build_peer_map(tickers, universe, caps):
    """Peer lists for every ticker, written to data/peer-map.json.

    The seeded eight keep their curated lists (lib/edgar.py PEERS). Every
    other ticker gets same-sub-industry peers first, then same-sector peers,
    ranked by market cap — up to PEER_COUNT. Caps come from the
    fundamentals summary built just before this step, so the peer map costs
    no extra live EDGAR/Yahoo fetches (at 5,530 tickers a live cap pass
    would be thousands of filings downloads for numbers already on disk).

    A ticker with no known sub-industry AND no known sector — every ticker
    outside the 517, whose sector is unknown and never guessed — gets an
    empty peer list. Grouping those tickers together under a null key would
    hand them the largest tickers as "peers", which is not a peer
    comparison at all; lib/edgar.py pros_cons() handles an empty peer list
    (it just skips the peer-median comparison). The 517 keep byte-identical
    peer lists: no ticker outside the 517 ever joins a named sub-industry
    or sector group.
    """
    by_sub = {}
    by_sector = {}
    for symbol in tickers:
        entry = universe.get(symbol, {})
        if entry.get("subindustry"):
            by_sub.setdefault(entry["subindustry"], []).append(symbol)
        if entry.get("sector"):
            by_sector.setdefault(entry["sector"], []).append(symbol)
    for group in list(by_sub.values()) + list(by_sector.values()):
        group.sort(key=lambda s: caps.get(s) or 0, reverse=True)

    peer_map = {}
    for symbol in tickers:
        if symbol in edgar.PEERS:
            peer_map[symbol] = list(edgar.PEERS[symbol])
            continue
        entry = universe.get(symbol, {})
        chosen = [s for s in by_sub.get(entry.get("subindustry"), []) if s != symbol]
        if len(chosen) < PEER_COUNT:
            chosen += [s for s in by_sector.get(entry.get("sector"), [])
                       if s != symbol and s not in chosen]
        peer_map[symbol] = chosen[:PEER_COUNT]
    write(os.path.join(DATA, "peer-map.json"), peer_map)
    counts = {s: len(v) for s, v in peer_map.items()}
    print(f"peer map: {len(peer_map)} tickers, "
          f"min {min(counts.values()) if counts else 0} / max {max(counts.values()) if counts else 0} peers, "
          f"{sum(1 for v in counts.values() if not v)} with no known peers")


def select_vercel_tickers(universe, summary):
    """The tickers whose data/financials/*.json files Vercel keeps (see the
    module docstring): the index members first, then the largest by market
    cap up to VERCEL_KEEP.

    Caps come from the fundamentals summary (market cap from SEC filings +
    live price, already computed by this build) — get_quote carries no
    market cap, so ranking from quotes alone is impossible, and a separate
    live cap pass over 5,530 tickers would re-download thousands of filings
    for numbers the build already has. Only tickers with a known cap
    (cap > 0) are eligible for the fill; a ticker whose fundamentals failed
    is left out rather than ranked on a zero. Ties break by symbol, so the
    selection is deterministic: the same summary always selects the same
    set. On a fresh checkout with no summary yet, the selection is the
    index members only and grows to VERCEL_KEEP at the next full build.
    """
    index = index_tickers(universe)
    selected = list(index)
    if len(selected) < VERCEL_KEEP:
        have_cap = [s for s in universe
                    if s not in set(selected) and (summary.get(s, {}).get("cap") or 0) > 0]
        have_cap.sort(key=lambda s: (-summary[s]["cap"], s))
        selected += have_cap[:VERCEL_KEEP - len(selected)]
    return selected


def write_vercelignore(vercel_tickers):
    """Regenerate .vercelignore so the Vercel deployment keeps the financials
    files for exactly the selected tickers and no other per-ticker data.

    Pages ignores this file and serves the whole data/ tree; Vercel applies
    it at deploy time. The aggregate files (search-index,
    fundamentals-summary, peer-map, cik-map, shareholding, top-holders) are
    not listed here, so they deploy on both platforms with full-universe
    coverage. The file is written only when its content changed, so hourly
    fast runs (whose caps do not move) do not churn the deployment.
    """
    lines = [
        "# Generated by scripts/build_static_data.py - do not edit by hand.",
        "# Vercel deploys this repo, but the per-ticker static files for the",
        "# full 5,530-ticker universe (~55,000 files) exceed Vercel's",
        "# deployment file cap. The Vercel frontend is live (/api/*), so it",
        "# needs no per-ticker quote/fundamentals/chart files. It keeps the",
        "# financials files below (the static fallback in api/financials.py",
        "# and the peer-metrics source) plus the aggregate data files.",
        "# Phase 11: non-runtime surface stays out of the deployment --",
        "# backups, tests, docs and build scripts are not served. The",
        "# runtime keeps api/, lib/, the frontend assets, data/ below,",
        "# and scripts/universe/*.json (lib/edgar.py reads the universe",
        "# from there at request time).",
        "backups/",
        "tests/",
        "docs/",
        "README.md",
        "SECURITY.md",
        "server.py",
        "__pycache__/",
        "scripts/*",
        "!scripts/universe/",
        "scripts/universe/*",
        "!scripts/universe/all_listed.json",
        "!scripts/universe/universe.json",
        "data/quotes",
        "data/fundamentals",
        "data/chart",
        "data/financials/*",
    ]
    for symbol in sorted(vercel_tickers):
        lines.append(f"!data/financials/{file_for(symbol)}.json")
    content = "\n".join(lines) + "\n"
    try:
        with open(VERCELIGNORE_PATH, encoding="utf-8") as fh:
            if fh.read() == content:
                return False
    except OSError:
        pass
    tmp = VERCELIGNORE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(content)
    os.replace(tmp, VERCELIGNORE_PATH)
    print(f".vercelignore: {len(vercel_tickers)} financials files kept for Vercel")
    return True


def guard(fn, *args):
    try:
        fn(*args)
        return True
    except Exception as exc:
        print(f"skip {fn.__name__} {args}: {exc}")
        return False


def run_jobs(jobs):
    failed = []
    done = 0
    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = {executor.submit(guard, fn, *args): (fn, args) for fn, args in jobs}
        for i, future in enumerate(as_completed(futures), 1):
            if future.result():
                done += 1
            else:
                failed.append(futures[future])
            if i % 250 == 0:
                print(f"  ... {i}/{len(futures)} jobs done")
    return done, failed


def main():
    global DATA
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["fast", "full", "auto"], default="full")
    parser.add_argument("--limit", type=int, default=0,
                        help="build only the first N tickers of the sorted universe (testing)")
    parser.add_argument("--out-dir", default=None,
                        help="write data files here instead of data/ (testing)")
    args = parser.parse_args()
    if args.limit and not args.out_dir:
        parser.error("--limit requires --out-dir: a limited build must not "
                     "overwrite the real data/ aggregates")
    mode = args.mode
    if mode == "auto":
        # The workflow runs this on both schedules: full rebuild once a day
        # at 02 UTC (after the US close settles), quotes-only every other hour.
        mode = "full" if datetime.now(timezone.utc).hour == 2 else "fast"
        print(f"auto mode -> {mode} (UTC hour {datetime.now(timezone.utc).hour})")
    testing = bool(args.limit) or args.out_dir is not None
    if args.out_dir:
        DATA = args.out_dir
    universe = load_universe_entries()
    tickers = sorted(universe)
    if args.limit:
        tickers = tickers[:args.limit]
    print(f"universe: {len(tickers)} tickers (+ {len(INDICES)} indices)"
          + (f" [limited to {args.limit}]" if args.limit else "")
          + (f" [out-dir {DATA}]" if args.out_dir else ""))

    if mode == "fast":
        jobs = [(build_quote, (s,)) for s in tickers + INDICES]
        done, failed = run_jobs(jobs)
        if failed:
            print(f"retrying {len(failed)} failed quote jobs")
            done2, _ = run_jobs(failed)
            done += done2
        summary = build_fundamentals_summary(tickers)
        if not testing:
            # Caps do not move on a quotes-only run, so the selection is
            # unchanged; write_vercelignore is a no-op unless a previous
            # run failed to write the file.
            write_vercelignore(select_vercel_tickers(universe, summary))
        print(f"refreshed {done}/{len(jobs)} files (fast mode)")
        return 0 if done else 1

    build_search_index(tickers, universe)
    build_cik_map(tickers)
    jobs = []
    for symbol in tickers + INDICES:
        jobs.append((build_quote, (symbol,)))
    for symbol in tickers:
        jobs.append((build_fundamentals, (symbol,)))
        jobs.append((build_financials, (symbol,)))
        for period in RANGES:
            jobs.append((build_chart, (symbol, period)))
    done, failed = run_jobs(jobs)
    if failed:
        print(f"retrying {len(failed)} failed jobs")
        done2, failed2 = run_jobs(failed)
        done += done2
        if failed2:
            print(f"still failing after retry: {len(failed2)}")
            for fn, fn_args in failed2[:20]:
                print(f"  {fn.__name__} {fn_args}")
    summary = build_fundamentals_summary(tickers)
    # Peer map after the summary: caps come from the summary, so this step
    # costs no live fetches. (It used to run first with its own live cap
    # pass — at 5,530 tickers that would be thousands of filings downloads
    # for numbers the build already has.)
    build_peer_map(tickers, universe, {s: (v.get("cap") or 0) for s, v in summary.items()})
    # Quiet volume-spike scan: US events read the 1y chart files just
    # built (they carry volumes now), India seed names are fetched live.
    # Best-effort like the 13F step: a failure keeps yesterday's file.
    try:
        sys.path.insert(0, os.path.join(ROOT, "scripts"))
        from build_volume_spikes import build as build_volume_spikes
        payload = build_volume_spikes(DATA, limit=args.limit)
        write(os.path.join(DATA, "volume-spikes.json"), payload)
        print(f"volume spikes: {len(payload['events'])} events, "
              f"coverage {payload['coverage']}")
    except Exception as exc:  # noqa: BLE001 - scan must never break rebuild
        print(f"volume-spike step failed (non-fatal): {exc}")
    if not testing:
        # Monthly 13F refresh: shareholding only changes quarterly, and the
        # gate script is a fast no-op unless a newer completed quarter exists
        # (Q3 2026 becomes due Nov 28). A failure here must never break the
        # daily rebuild, so the step is best-effort by design. Skipped on
        # test builds: it writes to the real data/ tree.
        try:
            subprocess.run(
                [sys.executable,
                 os.path.join(ROOT, "scripts", "refresh_shareholding_if_due.py")],
                check=False,
            )
        except Exception as exc:  # noqa: BLE001 - 13F must never break the rebuild
            print(f"13F refresh step failed (non-fatal): {exc}")
        write_vercelignore(select_vercel_tickers(universe, summary))
    print(f"refreshed {done}/{len(jobs)} files (full mode)")
    return 0 if done else 1


if __name__ == "__main__":
    raise SystemExit(main())
