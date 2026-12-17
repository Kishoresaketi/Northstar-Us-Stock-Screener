#!/usr/bin/env python3
"""Regenerate the per-ticker fundamentals files and the screener summary
from the on-disk financials statements, with fresh live prices.

Why this exists: the static summary the screener reads
(data/fundamentals-summary.json) is only rebuilt by the daily full build
in the workflow. When the metrics code gains new fields (Phase 2 ratios),
the summary on the branch stays at the old shape — every new filter
shows 0 of 517 and every predefined screen returns 0 companies — until
a full rebuild runs. The per-ticker data/financials/*.json files already
carry the raw annual + quarterly statements those ratios are computed
from, so this script recomputes them locally instead of re-downloading
517 EDGAR filings:

- shares outstanding: recovered as old cap / old price (both from the
  same Nov 17 build, so they are consistent).
- TTM figures: strict 4-quarter sums over consecutive quarters, the
  same rule lib/edgar._ttm_strict uses — a gap makes the figure
  unknown, never estimated.
- CAGRs, margins, liquidity and coverage ratios: the same formulas as
  lib/edgar.metrics(). The old fields (P/E, EPS TTM, ROE, ROCE, growth,
  debt/equity, book value) are recomputed too and checked against the
  old file; a drift over 2% is reported, so a formula change in
  metrics() shows up here instead of silently shipping wrong numbers.
- prices: refreshed live from Yahoo (the same source the hourly fast
  mode uses), so market cap and P/E move to today. A ticker whose live
  price cannot be fetched keeps its on-disk quote and is reported.
- dividends: the per-share figure is copied from the financials file's
  build-time metrics dict (it was computed with the real 730-day
  freshness check); the yield is recomputed against the fresh price.
  The annual entries carry no end dates, so the freshness check cannot
  be redone honestly here.
- stale quarters: statements() anchors the quarterly rows on the
  revenue series, so when a filer's revenue concept stops the whole
  quarterly array goes stale (AKAM's ends Q1 FY2018; 35 of 517 are
  stale this way, 18 with no quarters at all). A TTM from those years
  would be wrong, so those tickers are refreshed live with
  lib/edgar.metrics() — the same code the API serves — instead.
- tickers are recovered from filenames by reversing file_for() ('_'
  back to '-'), so the summary keys stay BF-B / BRK-B, not BF_B.

This is a bridge, not a replacement for the full build: the filings on
disk are as of their build date, so the regenerated figures are as
fresh as the financials files. The workflow's daily full rebuild (which
re-downloads EDGAR facts) stays canonical and refreshes everything
after merge.

Usage:
    python3 scripts/regen_fundamentals.py            # all 517, in place
    python3 scripts/regen_fundamentals.py --limit 5  # first 5 tickers
    python3 scripts/regen_fundamentals.py --tickers NVDA,AAPL
    python3 scripts/regen_fundamentals.py --no-price-refresh  # on-disk prices
    python3 scripts/regen_fundamentals.py --dry-run   # compute, write nothing
"""

import argparse
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)

import lib.edgar as edgar
from scripts.build_static_data import build_fundamentals_summary, file_for

DATA = os.path.join(ROOT, "data")
FINANCIALS_DIR = os.path.join(DATA, "financials")
FUNDAMENTALS_DIR = os.path.join(DATA, "fundamentals")
QUOTES_DIR = os.path.join(DATA, "quotes")


def parse_label(label):
    """'Q3 FY2024' -> (2024, 3); None when the label does not parse."""
    try:
        parts = label.replace("FY", "").split()
        return int(parts[1]), int(parts[0][1])
    except (AttributeError, IndexError, ValueError):
        return None


def _prev_q(fy, fp):
    return (fy - 1, 4) if fp == 1 else (fy, fp - 1)


def _ttm_strict(quarters, field):
    """Trailing 4-quarter sum, None unless the last 4 quarters are
    consecutive. Mirrors lib/edgar._ttm_strict (same rule, statements
    data instead of EDGAR facts)."""
    if len(quarters) < 4:
        return None
    qmap = {}
    for q in quarters:
        parsed = parse_label(q.get("label"))
        if parsed and q.get(field) is not None:
            qmap[parsed] = q[field]
    last = parse_label(quarters[-1].get("label"))
    if last is None:
        return None
    fy, fp = last
    total = 0
    for _ in range(4):
        if (fy, fp) not in qmap:
            return None
        total += qmap[(fy, fp)]
        fy, fp = _prev_q(fy, fp)
    return total


def _prior_ttm_strict(quarters, field):
    """The 4-quarter sum ending one year before the latest quarter."""
    if len(quarters) < 8:
        return None
    qmap = {}
    for q in quarters:
        parsed = parse_label(q.get("label"))
        if parsed and q.get(field) is not None:
            qmap[parsed] = q[field]
    last = parse_label(quarters[-1].get("label"))
    if last is None:
        return None
    fy, fp = last
    for _ in range(4):
        fy, fp = _prev_q(fy, fp)
    total = 0
    for _ in range(4):
        if (fy, fp) not in qmap:
            return None
        total += qmap[(fy, fp)]
        fy, fp = _prev_q(fy, fp)
    return total


def _cagr(annual, years_back):
    """Compound annual growth; None when an endpoint is missing or
    non-positive. Mirrors lib/edgar._cagr."""
    if not annual:
        return None
    latest = max(annual)
    start = annual.get(latest - years_back)
    end = annual.get(latest)
    if start is None or end is None or start <= 0 or end <= 0:
        return None
    return (end / start) ** (1.0 / years_back) - 1


def _annual_map(annual, field):
    return {a["fy"]: a[field] for a in annual
            if a.get("fy") is not None and a.get(field) is not None}


def _dedupe_quarters(quarters):
    """Sort quarters by (fiscal year, quarter) and drop duplicates,
    keeping the last occurrence in file order (the most recently
    appended row). The on-disk quarterly arrays are not always in
    order — 15 of 517 have duplicates or out-of-order entries — and
    the TTM windows below anchor on the last quarter, so an unsorted
    array would silently compute a TTM from the wrong years."""
    indexed = []
    for i, q in enumerate(quarters):
        parsed = parse_label(q.get("label"))
        if parsed is not None:
            indexed.append((parsed, i, q))
    indexed.sort(key=lambda item: (item[0], item[1]))
    by_key = {}
    for parsed, _, q in indexed:
        by_key[parsed] = q
    return [by_key[k] for k in sorted(by_key)]


def _latest_quarter_fy(quarters):
    """Fiscal year of the latest quarter, or None when there is none."""
    parsed = [parse_label(q.get("label")) for q in quarters]
    parsed = [p for p in parsed if p is not None]
    return max(p[0] for p in parsed) if parsed else None


def compute_metrics(financials, old_fundamentals, price, change_percent,
                    generated_at=None):
    """All metrics() fields from on-disk statements + a price.

    `financials` is the parsed data/financials/{symbol}.json,
    `old_fundamentals` the parsed data/fundamentals/{symbol}.json
    (its cap/price recover the share count), `price` the current
    price. Returns the metrics dict in the get_fundamentals shape,
    including the Phase 4 block (fcf_margin, roic,
    cash_conversion_ttm, net_debt_ebitda, ev_ebitda, ebitda_ttm,
    sbc_pct_revenue, shares_growth_1y, shares_cagr_3y/5y) computed
    from the stored statements -- omitting it previously wiped those
    fields from every regenerated fundamentals file and summary.
    Missing inputs stay None. Share dilution uses weighted shares
    recovered as net_income/eps per year (the metrics() basis);
    ROIC/SBC use the latest annual year with every input.
    """
    symbol = financials.get("symbol") or old_fundamentals.get("symbol")
    name = old_fundamentals.get("name") or financials.get("name")
    annual = financials.get("annual") or []
    quarters = _dedupe_quarters(financials.get("quarterly") or [])
    fin_metrics = financials.get("metrics") or {}
    currency = financials.get("currency") or fin_metrics.get("currency")
    data_notes = list(fin_metrics.get("data_notes") or [])

    old_cap = old_fundamentals.get("cap")
    old_price = old_fundamentals.get("price")
    shares = (old_cap / old_price) if old_cap and old_price else None
    if shares is None:
        shares = fin_metrics.get("shares_outstanding")

    # Trailing windows from the quarterly statements. _ttm_strict
    # anchors on the last quarter, so every TTM below describes the
    # same window or is None.
    ttm_revenue = _ttm_strict(quarters, "revenue")
    ttm_income = _ttm_strict(quarters, "net_income")
    ttm_ebit = _ttm_strict(quarters, "operating_income")
    prior_ttm_revenue = _prior_ttm_strict(quarters, "revenue")
    prior_ttm_income = _prior_ttm_strict(quarters, "net_income")
    ttm_cogs = _ttm_strict(quarters, "cogs")
    ttm_cfo = _ttm_strict(quarters, "cfo")
    ttm_capex = _ttm_strict(quarters, "capex")
    ttm_interest = _ttm_strict(quarters, "interest")
    ttm_depr = _ttm_strict(quarters, "depreciation")
    fcf_ttm = (ttm_cfo - ttm_capex) if ttm_cfo is not None and ttm_capex is not None else None
    prior_ttm_cfo = _prior_ttm_strict(quarters, "cfo")
    prior_ttm_capex = _prior_ttm_strict(quarters, "capex")
    prior_fcf = (prior_ttm_cfo - prior_ttm_capex) if prior_ttm_cfo is not None and prior_ttm_capex is not None else None
    last_label = parse_label(quarters[-1].get("label")) if quarters else None
    period_label = f"Q{last_label[1]} FY{last_label[0]}" if last_label else None
    period_fy = last_label[0] if last_label else None

    # Annual maps; balance-derived metrics anchor to the latest year
    # with all inputs and go unknown when that anchor is more than
    # one fiscal year behind the TTM period (same gate as metrics()).
    equity = _annual_map(annual, "equity")
    debt = _annual_map(annual, "debt")
    cash = _annual_map(annual, "cash")
    assets = _annual_map(annual, "assets")

    def _anchored(year):
        return year is not None and (period_fy is None
                                     or year >= period_fy - 1)

    def _common(*maps):
        if any(not m for m in maps):
            return None
        common = set(maps[0])
        for m in maps[1:]:
            common &= set(m)
        return max(common) if common else None

    equity_year = max(equity) if equity else None
    if equity_year is not None and not _anchored(equity_year):
        data_notes.append(
            f"The latest reported equity balance is from FY{equity_year}, "
            "more than one fiscal year behind the trailing period, so "
            "balance-sheet-derived metrics are shown as unknown rather "
            "than computed from a stale balance sheet.")
    latest_equity = equity.get(equity_year) if _anchored(equity_year) else None
    de_year = _common(debt, equity)
    latest_debt = debt.get(de_year) if _anchored(de_year) else None
    de_equity = equity.get(de_year) if _anchored(de_year) else None
    nd_year = _common(debt, cash)
    net_debt = (debt[nd_year] - cash[nd_year]) if _anchored(nd_year) else None
    assets_year = max(assets) if assets else None
    latest_assets = assets.get(assets_year) if _anchored(assets_year) else None
    # Liquidity: latest quarterly balance sheet reporting both CA and
    # CL (inventory same quarter), gated on staleness vs the period.
    latest_ca = latest_inv = latest_cl = None
    liq_fy = None
    for q in reversed(quarters):
        if q.get("curr_assets") is not None and q.get("curr_liab") is not None:
            latest_ca = q.get("curr_assets")
            latest_inv = q.get("inventory")
            latest_cl = q.get("curr_liab")
            parsed = parse_label(q.get("label"))
            liq_fy = parsed[0] if parsed else None
            break
    if liq_fy is not None and period_fy is not None and liq_fy < period_fy - 1:
        latest_ca = latest_inv = latest_cl = None

    rev_annual = _annual_map(annual, "revenue")
    eps_annual = _annual_map(annual, "eps")
    rev_cagr_3y = _cagr(rev_annual, 3)
    rev_cagr_5y = _cagr(rev_annual, 5)
    # EPS/share CAGRs from stored rows cross stock splits unadjusted
    # (cover-page shares jump 10x at NVDA's 2024 split), so a window
    # containing a >40% share-count jump is unknown, not dilution.
    _share_series = _annual_map(annual, "shares")

    def _split_guarded_cagr(series, years_back):
        if not series:
            return None
        latest = max(series)
        for fy in range(latest - years_back + 1, latest + 1):
            a, b = _share_series.get(fy - 1), _share_series.get(fy)
            if a and b and (b / a > 1.4 or b / a < 1 / 1.4):
                return None
        return _cagr(series, years_back)

    eps_cagr_3y = _split_guarded_cagr(eps_annual, 3)
    eps_cagr_5y = _split_guarded_cagr(eps_annual, 5)
    fcf_growth = ((fcf_ttm / prior_fcf) - 1) if fcf_ttm is not None and prior_fcf is not None and prior_fcf > 0 else None

    # Dividends: copied from the financials file's build-time metrics
    # (computed with the real freshness check); yield vs fresh price.
    # Negative DPS is a defect, never a negative yield.
    dps = fin_metrics.get("dividend_per_share")
    if dps is not None and dps < 0:
        dps = None
        data_notes.append(
            "The stored dividend per share is negative, which cannot "
            "be a payment, so dividend yield is shown as unknown.")
    dividend_yield = (dps / price) if dps is not None and price else None

    eps_ttm = (ttm_income / shares) if ttm_income is not None and shares else None
    pe = (price / eps_ttm) if price and eps_ttm is not None and eps_ttm > 0 else None
    eps_growth = ((ttm_income / prior_ttm_income) - 1) if ttm_income is not None and prior_ttm_income else None
    peg = (pe / (eps_growth * 100)) if pe is not None and eps_growth is not None and eps_growth > 0 else None

    cap = (price * shares) if price and shares else None
    ev = (cap + net_debt) if cap is not None and net_debt is not None else None
    price_sales = (cap / ttm_revenue) if cap is not None and ttm_revenue else None
    price_fcf = (cap / fcf_ttm) if cap is not None and fcf_ttm is not None and fcf_ttm > 0 else None
    fcf_yield = (fcf_ttm / cap) if fcf_ttm is not None and cap else None
    gross_margin = ((ttm_revenue - ttm_cogs) / ttm_revenue) if ttm_revenue and ttm_cogs is not None else None
    op_margin = (ttm_ebit / ttm_revenue) if ttm_ebit is not None and ttm_revenue else None
    net_margin = (ttm_income / ttm_revenue) if ttm_income is not None and ttm_revenue else None
    roa = (ttm_income / latest_assets) if ttm_income is not None and latest_assets else None
    quick_ratio = ((latest_ca - latest_inv) / latest_cl) if latest_ca is not None and latest_inv is not None and latest_cl else None
    current_ratio = (latest_ca / latest_cl) if latest_ca is not None and latest_cl else None
    interest_coverage = (ttm_ebit / ttm_interest) if ttm_ebit is not None and ttm_interest is not None and ttm_interest > 0 else None

    roe = (ttm_income / latest_equity) if ttm_income is not None and latest_equity else None
    roce = (ttm_ebit / (de_equity + latest_debt)
            if ttm_ebit is not None and de_equity and latest_debt is not None
            and (de_equity + latest_debt) != 0 else None)
    growth = ((ttm_revenue / prior_ttm_revenue) - 1) if ttm_revenue is not None and prior_ttm_revenue else None
    debt_equity = (latest_debt / de_equity) if latest_debt is not None and de_equity else None
    book_value = (latest_equity / shares) if latest_equity is not None and shares else None

    # Phase 4 block, from stored statements (parity with metrics()).
    fcf_margin = (fcf_ttm / ttm_revenue) if fcf_ttm is not None and ttm_revenue else None
    cash_conversion_ttm = (ttm_cfo / ttm_income
                           if ttm_cfo is not None and ttm_income is not None
                           and ttm_income > 0 else None)
    ebitda_ttm = ((ttm_ebit + ttm_depr)
                  if ttm_ebit is not None and ttm_depr is not None else None)
    net_debt_ebitda = (net_debt / ebitda_ttm
                       if net_debt is not None and ebitda_ttm is not None
                       and ebitda_ttm > 0 else None)
    ev_ebitda = (ev / ebitda_ttm
                 if ev is not None and ebitda_ttm is not None
                 and ebitda_ttm > 0 else None)
    op_annual = _annual_map(annual, "operating_income")
    pbt_annual = _annual_map(annual, "pbt")
    tax_annual = _annual_map(annual, "tax")
    roic_year = _common(op_annual, pbt_annual, tax_annual, equity, debt)
    roic = (edgar._roic(op_annual[roic_year], pbt_annual[roic_year],
                        tax_annual[roic_year], equity[roic_year],
                        debt[roic_year])
            if roic_year is not None and _anchored(roic_year) else None)
    sbc_annual = _annual_map(annual, "sbc")
    sbc_year = _common(sbc_annual, rev_annual)
    sbc_pct_revenue = (sbc_annual[sbc_year] / rev_annual[sbc_year]
                       if sbc_year is not None and rev_annual[sbc_year]
                       else None)
    # Weighted shares recovered as net income / EPS (annual EPS is
    # net income over cover shares in stored files, so this recovers
    # that share series; the dilution trend is what matters here).
    wshares = {}
    for row in annual:
        fy, ni, eps = row.get("fy"), row.get("net_income"), row.get("eps")
        if fy is not None and ni is not None and eps:
            wshares[fy] = ni / eps
    if not wshares:
        wshares = _annual_map(annual, "shares")
    shares_growth_1y = _split_guarded_cagr(wshares, 1)
    shares_cagr_3y = _split_guarded_cagr(wshares, 3)
    shares_cagr_5y = _split_guarded_cagr(wshares, 5)

    if pe is not None and pe < 0.1:
        # Same guard as metrics(): share-derived figures unknown.
        cap = pe = eps_ttm = book_value = None
        ev = price_sales = price_fcf = fcf_yield = peg = ev_ebitda = None
        dps = dividend_yield = None
        shares = None

    stamp = generated_at if generated_at is not None else int(time.time())
    return {
        "symbol": (symbol or "").upper(),
        "name": name,
        "price": price,
        "currency": currency,
        "balance_sheet_fy": equity_year,
        "data_notes": data_notes,
        "generatedAt": stamp,
        "asOf": stamp,
        "cap": cap,
        "pe": pe,
        "eps_ttm": eps_ttm,
        "roe": roe,
        "roce": roce,
        "growth": growth,
        "debt_equity": debt_equity,
        "book_value_per_share": book_value,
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
        "changePercent": change_percent,
    }


def _load(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def _write(path, payload):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh)
    os.replace(tmp, path)


def _drift(old, new, field):
    """Relative drift between the old file's value and the recomputed
    one; None when either side is missing."""
    a, b = old.get(field), new.get(field)
    if a is None or b is None:
        return None
    if a == 0:
        return None if b == 0 else float("inf")
    return abs(b - a) / abs(a)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--tickers", default=None,
                        help="comma-separated tickers to regenerate")
    parser.add_argument("--no-price-refresh", action="store_true",
                        help="use the on-disk quotes instead of live prices")
    parser.add_argument("--dry-run", action="store_true",
                        help="compute and report, write nothing")
    args = parser.parse_args()

    # Real tickers: file_for() maps '-' to '_' in filenames, so the
    # ticker is recovered by reversing that (no ticker contains a
    # literal underscore). The summary keys and the price fetches need
    # the real form (BF-B, BRK-B), not the filename form.
    tickers = sorted(f[:-5].replace("_", "-") for f in os.listdir(FINANCIALS_DIR)
                     if f.endswith(".json"))
    if args.tickers:
        wanted = {t.strip().upper() for t in args.tickers.split(",")}
        tickers = [t for t in tickers if t.upper() in wanted]
    if args.limit:
        tickers = tickers[:args.limit]
    print(f"{len(tickers)} tickers")

    # Fresh prices first (threaded; a failed fetch keeps the on-disk quote).
    prices = {}
    failed_prices = []
    if not args.no_price_refresh:
        with ThreadPoolExecutor(max_workers=8) as executor:
            futures = {executor.submit(edgar.live_price, t): t for t in tickers}
            for future in as_completed(futures):
                symbol = futures[future]
                try:
                    prices[symbol] = future.result()
                except Exception:
                    failed_prices.append(symbol)
        print(f"live prices: {len(prices)} ok, {len(failed_prices)} failed "
              f"(keeping on-disk quote)")
        if failed_prices:
            print("  failed: " + ", ".join(sorted(failed_prices)[:20]))

    new_fields = ("ev", "ps", "pfcf", "fcf_yield", "peg", "roa",
                  "gross_margin", "op_margin", "net_margin", "quick_ratio",
                  "current_ratio", "interest_coverage", "rev_cagr_3y",
                  "rev_cagr_5y", "eps_cagr_3y", "eps_cagr_5y", "fcf_growth",
                  "fcf_ttm", "net_debt",
                  # Phase 4: regen parity, so a regen no longer wipes
                  # these from fundamentals/summary.
                  "fcf_margin", "roic", "cash_conversion_ttm",
                  "net_debt_ebitda", "ev_ebitda", "ebitda_ttm",
                  "sbc_pct_revenue", "shares_growth_1y", "shares_cagr_3y")
    coverage = {f: 0 for f in new_fields}
    drift_warnings = []
    missing_financials = []
    live_refreshed = []
    live_failed = []
    regenerated = 0
    for symbol in tickers:
        fin_path = os.path.join(FINANCIALS_DIR, file_for(symbol) + ".json")
        fund_path = os.path.join(FUNDAMENTALS_DIR, file_for(symbol) + ".json")
        quote_path = os.path.join(QUOTES_DIR, file_for(symbol) + ".json")
        try:
            financials = _load(fin_path)
            old = _load(fund_path)
        except (OSError, ValueError):
            missing_financials.append(symbol)
            continue
        try:
            old_quote = _load(quote_path)
        except (OSError, ValueError):
            old_quote = {}
        if args.no_price_refresh or symbol not in prices:
            price = old_quote.get("price")
            change = old_quote.get("changePercent")
        else:
            price = prices[symbol]["price"]
            change = prices[symbol]["changePercent"]
        # Stale quarterly array: statements() anchors the quarterly rows
        # on the revenue series, so when a filer's revenue concept stops
        # (AKAM's ends Q1 FY2018) the whole quarterly array goes stale
        # even though the per-concept series metrics() uses are current.
        # For those tickers the on-disk quarters would give a TTM from
        # the wrong years, so refresh live with metrics() instead — the
        # same code the API serves. 35 of 517 are stale this way.
        latest_fy = _latest_quarter_fy(
            _dedupe_quarters(financials.get("quarterly") or []))
        stale = latest_fy is None or latest_fy < date.today().year - 1
        if stale and not args.no_price_refresh:
            try:
                new = edgar.metrics(symbol, price)
                new["changePercent"] = change
                new["generatedAt"] = new["asOf"] = int(time.time())
                live_refreshed.append(symbol)
            except Exception as exc:
                live_failed.append(f"{symbol} ({type(exc).__name__})")
                new = compute_metrics(financials, old, price, change)
        else:
            new = compute_metrics(financials, old, price, change)
        for f in new_fields:
            if new.get(f) is not None:
                coverage[f] += 1
        for f in ("pe", "eps_ttm", "roe", "roce", "growth", "debt_equity",
                  "book_value_per_share"):
            d = _drift(old, new, f)
            if d is not None and d > 0.02:
                drift_warnings.append(
                    f"{symbol} {f}: old={old.get(f)} new={new.get(f)}")
        if args.dry_run:
            regenerated += 1
            continue
        _write(fund_path, new)
        if not args.no_price_refresh and symbol in prices:
            _write(quote_path, {
                "symbol": symbol,
                "price": price,
                "changePercent": change,
                "generatedAt": int(time.time()),
            })
        regenerated += 1

    print(f"regenerated fundamentals: {regenerated}")
    if live_refreshed:
        print(f"live-refreshed (stale on-disk quarters): {len(live_refreshed)}")
        print("  " + ", ".join(sorted(live_refreshed)))
    if live_failed:
        print(f"live refresh failed, fell back to on-disk: {len(live_failed)}")
        for w in live_failed:
            print("  " + w)
    if missing_financials:
        print(f"no financials file, skipped: {len(missing_financials)} "
              f"({', '.join(sorted(missing_financials)[:10])})")
    print("coverage of the new fields (of %d regenerated):" % regenerated)
    for f in new_fields:
        print(f"  {f}: {coverage[f]}")
    if drift_warnings:
        print(f"drift warnings (>2% vs old file): {len(drift_warnings)}")
        for w in drift_warnings[:20]:
            print("  " + w)

    if args.dry_run:
        print("dry run: nothing written")
        return
    if args.limit is not None or args.tickers:
        # A partial run must never shrink the summary to the subset.
        print("partial run: summary NOT rebuilt (rerun without --limit / "
              "--tickers for the full set)")
        return
    summary = build_fundamentals_summary(
        [t for t in tickers if t not in missing_financials])
    print(f"summary rebuilt: {len(summary)} tickers")


if __name__ == "__main__":
    main()
