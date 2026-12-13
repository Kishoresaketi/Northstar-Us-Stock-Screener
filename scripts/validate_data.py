#!/usr/bin/env python3
"""Read-only data-accuracy validator for the stored Northstar snapshot.

Checks the on-disk data under ``data/`` for internal consistency:
file presence and symbol mapping, fiscal-period order/gaps/staleness,
share-count and revenue unit/concept sanity, statement identities,
ratio recomputation, cross-snapshot agreement, chart sanity and
split-shaped discontinuities, and freshness/source/period coverage.

It NEVER writes anything. Every check reports pass / fail /
uncheckable counts plus the worst offenders (ticker + period).
Checks are classed:

- ``defect``: a failure means the stored figure is wrong, missing, or
  mislabelled in a way a reader would be misled by.
- ``diagnostic``: a failure is expected for legitimate reasons
  (noncontrolling interests, different snapshot dates or ratio
  bases, a market crash that looks like a split). Diagnostics are
  reported for review and never fail ``--strict``.

Usage:
    python3 scripts/validate_data.py                 # human report
    python3 scripts/validate_data.py --json          # machine report
    python3 scripts/validate_data.py --strict        # exit 1 on defects
    python3 scripts/validate_data.py --data-dir PATH # other snapshot
    python3 scripts/validate_data.py --reference-date 2026-12-07

The reference date (for staleness) defaults to the newest quote
``generatedAt`` in the snapshot, so rerunning on an old snapshot
judges it against its own build date, not against today. Rerun this
after the first full build and compare counts check by check; see
docs/phase11-data-validation-notes.md.
"""

import argparse
import json
import math
import os
import re
import sys
from datetime import date, datetime, timezone

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")

# Tolerances (stated in docs/phase11-data-validation-notes.md).
IDENTITY_REL_TOL = 1e-6      # FCF / expenses identities (exact arithmetic)
RATIO_REL_TOL = 1e-6         # ratio recomputation
RATIO_ABS_TOL = 1e-9
CROSS_REL_TOL = 0.001        # cross-snapshot agreement: 0.1%
RESIDUAL_ABS_TOL = 5_000_000  # net income vs PBT - tax: $5m ...
RESIDUAL_REL_TOL = 0.03      # ... or 3% (diagnostic only)
SHARES_MIN_PLAUSIBLE = 100_000
SHARES_JUMP_RATIO = 10.0
EPS_ABS_MAX = 1000.0
REVENUE_MIN_PLAUSIBLE = 1_000_000
COGS_REVENUE_MAX = 1.5
QUARTER_GAP_DAYS = (60, 130)
LATEST_QUARTER_STALE_DAYS = 270
FINANCIALS_STALE_DAYS = 45   # financials asOf vs its own quote
QUOTE_STALE_DAYS = 7         # quote generatedAt vs newest quote
SPLIT_SHAPED_RATIO = (0.6, 1.0 / 0.6)  # adjacent weekly close ratio
INDEX_QUOTE_FILES = {"_DJI", "_GSPC", "_IXIC", "_VIX"}  # strip quotes
CHART_RANGES = ("1mo", "6mo", "1y", "3y", "5y", "10y", "max")

LABEL_RE = re.compile(r"^Q([1-4]) FY(\d{4})$")


def file_for(symbol):
    """Ticker -> filename stem (BF-B -> BF_B), as in build_static_data."""
    return re.sub(r"[^A-Za-z0-9.]", "_", symbol)


def _num(value):
    """Finite number or None. Booleans are not numbers here."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value if math.isfinite(value) else None


def _close(a, b, rel=RATIO_REL_TOL, abs_tol=RATIO_ABS_TOL):
    return abs(a - b) <= max(abs_tol, rel * max(abs(a), abs(b)))


def _parse_date(text):
    try:
        return date.fromisoformat(str(text)[:10])
    except (TypeError, ValueError):
        return None


def _parse_label(label):
    m = LABEL_RE.match(label or "")
    return (int(m.group(2)), int(m.group(1))) if m else None


class Check:
    def __init__(self, check_id, title, severity, definition):
        self.id = check_id
        self.title = title
        self.severity = severity  # "defect" | "diagnostic"
        self.definition = definition
        self.passed = 0
        self.failed = 0
        self.uncheckable = 0
        self.offenders = []  # (sort_key, text); largest sort_key = worst

    def ok(self):
        self.passed += 1

    def bad(self, text, sort_key=0.0):
        self.failed += 1
        self.offenders.append((abs(sort_key), text))

    def skip(self):
        self.uncheckable += 1

    def to_dict(self, max_offenders=10):
        worst = [text for _, text in
                 sorted(self.offenders, key=lambda o: -o[0])[:max_offenders]]
        return {
            "id": self.id, "title": self.title, "severity": self.severity,
            "definition": self.definition, "pass": self.passed,
            "fail": self.failed, "uncheckable": self.uncheckable,
            "worst_offenders": worst,
        }


class Snapshot:
    """All stored files, loaded once, read-only."""

    def __init__(self, data_dir):
        self.data_dir = data_dir
        self.search = self._load(os.path.join(data_dir, "search-index.json")) or []
        self.summary = self._load(
            os.path.join(data_dir, "fundamentals-summary.json")) or {}
        self.symbols = [e["symbol"] for e in self.search
                        if isinstance(e, dict) and e.get("symbol")]
        self.financials = {}
        self.fundamentals = {}
        self.quotes = {}
        self.charts10y = {}
        for symbol in self.symbols:
            stem = file_for(symbol)
            self.financials[symbol] = self._load(
                os.path.join(data_dir, "financials", stem + ".json"))
            self.fundamentals[symbol] = self._load(
                os.path.join(data_dir, "fundamentals", stem + ".json"))
            self.quotes[symbol] = self._load(
                os.path.join(data_dir, "quotes", stem + ".json"))
            self.charts10y[symbol] = self._load(
                os.path.join(data_dir, "chart", stem + "-10y.json"))

    @staticmethod
    def _load(path):
        try:
            with open(path, encoding="utf-8") as fh:
                return json.load(fh)
        except (OSError, ValueError):
            return None

    def files_in(self, subdir):
        path = os.path.join(self.data_dir, subdir)
        try:
            return sorted(os.listdir(path))
        except OSError:
            return []

    def reference_date(self, override=None):
        if override:
            return override
        stamps = [_num(q.get("generatedAt")) for q in self.quotes.values()
                  if isinstance(q, dict)]
        stamps = [s for s in stamps if s]
        if stamps:
            return datetime.fromtimestamp(max(stamps), tz=timezone.utc).date()
        asofs = [_num(f.get("asOf")) for f in self.financials.values()
                 if isinstance(f, dict)]
        asofs = [s for s in asofs if s]
        if asofs:
            return datetime.fromtimestamp(max(asofs), tz=timezone.utc).date()
        return date.today()


def _annual(fin):
    rows = (fin or {}).get("annual")
    return rows if isinstance(rows, list) else []


def _quarterly(fin):
    rows = (fin or {}).get("quarterly")
    return rows if isinstance(rows, list) else []


def _metrics(fin):
    m = (fin or {}).get("metrics")
    return m if isinstance(m, dict) else {}


def validate(data_dir, reference_override=None):
    snap = Snapshot(data_dir)
    ref = snap.reference_date(reference_override)
    checks = []

    def add(check_id, title, severity, definition):
        check = Check(check_id, title, severity, definition)
        checks.append(check)
        return check

    # --- Presence and symbol consistency -------------------------------
    c = add("files_presence", "Per-ticker files present", "defect",
            "financials, fundamentals, quote and 10y chart file exist for "
            "every search-index symbol (BF-B -> BF_B.json mapping)")
    for symbol in snap.symbols:
        missing = [name for name, store in (
            ("financials", snap.financials), ("fundamentals", snap.fundamentals),
            ("quotes", snap.quotes), ("chart-10y", snap.charts10y))
            if store.get(symbol) is None]
        if missing:
            c.bad(f"{symbol}: missing {', '.join(missing)}", len(missing))
        else:
            c.ok()

    c = add("extra_files", "No orphan per-ticker files", "diagnostic",
            "files in financials/fundamentals/quotes/chart whose stem maps "
            "to no search symbol (index strip quotes _DJI/_GSPC/_IXIC/_VIX "
            "allowed); orphans are dead weight, not wrong figures")
    known_stems = {file_for(s) for s in snap.symbols}
    for subdir, suffix in (("financials", ".json"), ("fundamentals", ".json"),
                           ("quotes", ".json")):
        for name in snap.files_in(subdir):
            if not name.endswith(suffix):
                continue
            stem = name[:-len(suffix)]
            if stem in known_stems or (subdir == "quotes"
                                       and stem in INDEX_QUOTE_FILES):
                c.ok()
            else:
                c.bad(f"{subdir}/{name}: no matching search symbol")
    for name in snap.files_in("chart"):
        stem = name[:-5] if name.endswith(".json") else name
        symbol_stem, _, rng = stem.rpartition("-")
        if rng in CHART_RANGES and symbol_stem in known_stems:
            c.ok()
        elif rng in CHART_RANGES:
            c.bad(f"chart/{name}: no matching search symbol")
        else:
            c.skip()

    c = add("symbol_consistency", "Internal symbol fields agree", "defect",
            "financials/fundamentals/quote/chart symbol fields and the "
            "summary key all name the search symbol")
    for symbol in snap.symbols:
        problems = []
        for name, record in (("financials", snap.financials.get(symbol)),
                             ("fundamentals", snap.fundamentals.get(symbol)),
                             ("quote", snap.quotes.get(symbol)),
                             ("chart", snap.charts10y.get(symbol))):
            if isinstance(record, dict) and record.get("symbol") != symbol:
                problems.append(f"{name} says {record.get('symbol')!r}")
        if symbol not in snap.summary:
            problems.append("no summary entry")
        if problems:
            c.bad(f"{symbol}: {'; '.join(problems)}", len(problems))
        elif snap.financials.get(symbol) is None:
            c.skip()
        else:
            c.ok()

    # --- Fiscal periods -------------------------------------------------
    c = add("annual_period_order", "Annual fiscal years sorted/unique/sane",
            "defect", "per ticker: annual fy list strictly increasing, "
            "1990 <= fy <= reference year + 1; empty annuals uncheckable")
    for symbol in snap.symbols:
        rows = _annual(snap.financials.get(symbol))
        if not rows:
            c.skip()
            continue
        fys = [r.get("fy") for r in rows if isinstance(r, dict)]
        sane = all(isinstance(fy, int) and 1990 <= fy <= ref.year + 1
                   for fy in fys)
        if sane and fys == sorted(fys) and len(set(fys)) == len(fys):
            c.ok()
        else:
            c.bad(f"{symbol}: fy sequence {fys}")

    c = add("annual_gaps", "No missing fiscal years", "defect",
            "per ticker: consecutive annual fy differ by 1; a larger gap "
            "is a missing 10-K year in the stored history")
    for symbol in snap.symbols:
        fys = sorted(r["fy"] for r in _annual(snap.financials.get(symbol))
                     if isinstance(r, dict) and isinstance(r.get("fy"), int))
        if len(fys) < 2:
            c.skip()
            continue
        gaps = [(b - a, a, b) for a, b in zip(fys, fys[1:]) if b - a > 1]
        if gaps:
            worst = max(gaps)
            c.bad(f"{symbol}: FY{worst[1]} -> FY{worst[2]} "
                  f"({worst[0]}y gap, {len(gaps)} gap(s))", worst[0])
        else:
            c.ok()

    c = add("quarterly_period_order", "Quarter ends sorted/unique", "defect",
            "per ticker: quarterly end dates strictly increasing and "
            "labels parse as 'Qn FYyyyy'; empty quarterly uncheckable")
    for symbol in snap.symbols:
        rows = _quarterly(snap.financials.get(symbol))
        if not rows:
            c.skip()
            continue
        ends = [r.get("end") for r in rows if isinstance(r, dict)]
        labels_ok = all(_parse_label(r.get("label")) for r in rows
                        if isinstance(r, dict))
        dates = [_parse_date(e) for e in ends]
        if (labels_ok and all(dates) and dates == sorted(dates)
                and len(set(dates)) == len(dates)):
            c.ok()
        else:
            c.bad(f"{symbol}: ends {ends}")

    c = add("quarterly_gaps", "Quarter spacing 60-130 days", "defect",
            "per ticker: adjacent quarter-end gaps within 60-130 days; "
            "outside that a quarter is missing or duplicated in effect")
    for symbol in snap.symbols:
        dates = sorted(d for d in (_parse_date(r.get("end"))
                                   for r in _quarterly(
                                       snap.financials.get(symbol))
                                   if isinstance(r, dict)) if d)
        if len(dates) < 2:
            c.skip()
            continue
        bad = [(b - a).days for a, b in zip(dates, dates[1:])
               if not QUARTER_GAP_DAYS[0] <= (b - a).days <= QUARTER_GAP_DAYS[1]]
        if bad:
            c.bad(f"{symbol}: gap(s) {bad} days", max(bad))
        else:
            c.ok()

    c = add("latest_quarter_staleness", "Latest quarter is current", "defect",
            f"per ticker: latest quarter end within "
            f"{LATEST_QUARTER_STALE_DAYS} days of the reference date; "
            "no quarters at all is a failure (TTM figures cannot be current)")
    for symbol in snap.symbols:
        dates = [d for d in (_parse_date(r.get("end"))
                             for r in _quarterly(snap.financials.get(symbol))
                             if isinstance(r, dict)) if d]
        if not dates:
            c.bad(f"{symbol}: no quarterly rows", 9999)
            continue
        age = (ref - max(dates)).days
        if age <= LATEST_QUARTER_STALE_DAYS:
            c.ok()
        else:
            c.bad(f"{symbol}: latest quarter end {max(dates)} "
                  f"({age} days before reference)", age)

    c = add("period_label_coverage", "Reporting period label present/current",
            "defect", "per ticker: metrics.period_label parses and its FY "
            "is the reference year or the year before")
    for symbol in snap.symbols:
        fin = snap.financials.get(symbol)
        if fin is None:
            c.skip()
            continue
        label = _metrics(fin).get("period_label")
        parsed = _parse_label(label)
        if not parsed:
            c.bad(f"{symbol}: period_label {label!r}", 9999)
        elif parsed[0] >= ref.year - 1:
            c.ok()
        else:
            c.bad(f"{symbol}: period_label {label} "
                  f"({ref.year - parsed[0]} years behind reference)",
                  ref.year - parsed[0])

    # --- Freshness / source ---------------------------------------------
    c = add("financials_freshness", "Financials asOf present and not stale",
            "defect", f"per ticker: asOf epoch present/sane and no more "
            f"than {FINANCIALS_STALE_DAYS} days older than the same "
            "ticker's quote generatedAt (older = price/period mixing)")
    for symbol in snap.symbols:
        fin = snap.financials.get(symbol)
        if fin is None:
            c.skip()
            continue
        as_of = _num(fin.get("asOf"))
        quote = snap.quotes.get(symbol) or {}
        generated = _num(quote.get("generatedAt"))
        if not as_of or as_of < 946684800:  # before 2000-01-01
            c.bad(f"{symbol}: asOf {fin.get('asOf')!r}", 9999)
        elif generated and (generated - as_of) > FINANCIALS_STALE_DAYS * 86400:
            c.bad(f"{symbol}: financials asOf "
                  f"{datetime.fromtimestamp(as_of, tz=timezone.utc).date()} "
                  f"is {(generated - as_of) / 86400:.0f} days older than quote",
                  (generated - as_of) / 86400)
        else:
            c.ok()

    c = add("source_coverage", "Financials source stated", "defect",
            "per ticker: source is a non-empty string")
    for symbol in snap.symbols:
        fin = snap.financials.get(symbol)
        if fin is None:
            c.skip()
        elif isinstance(fin.get("source"), str) and fin["source"].strip():
            c.ok()
        else:
            c.bad(f"{symbol}: source {fin.get('source')!r}")

    c = add("quote_freshness", "Quotes present, positive, current", "defect",
            f"per ticker: price > 0 and generatedAt within "
            f"{QUOTE_STALE_DAYS} days of the reference date")
    for symbol in snap.symbols:
        quote = snap.quotes.get(symbol)
        if not isinstance(quote, dict):
            c.skip()
            continue
        price, generated = _num(quote.get("price")), _num(quote.get("generatedAt"))
        if price is None or price <= 0:
            c.bad(f"{symbol}: price {quote.get('price')!r}", 9999)
        elif not generated:
            c.bad(f"{symbol}: generatedAt {quote.get('generatedAt')!r}", 9998)
        else:
            age = (ref - datetime.fromtimestamp(
                generated, tz=timezone.utc).date()).days
            if age <= QUOTE_STALE_DAYS:
                c.ok()
            else:
                c.bad(f"{symbol}: quote {age} days before reference", age)

    # --- Row-level statement checks --------------------------------------
    def row_checks(check_id, title, severity, definition, rows_of, judge):
        check = add(check_id, title, severity, definition)
        for symbol in snap.symbols:
            fin = snap.financials.get(symbol)
            for row in rows_of(fin):
                if not isinstance(row, dict):
                    check.skip()
                    continue
                period = row.get("fy") or row.get("label") or "?"
                verdict = judge(row)
                if verdict is None:
                    check.skip()
                elif verdict is True:
                    check.ok()
                else:
                    text, key = verdict
                    check.bad(f"{symbol} {period}: {text}", key)
        return check

    def identity(lhs_key, rhs_fn):
        def judge(row):
            lhs, rhs = _num(row.get(lhs_key)), rhs_fn(row)
            if lhs is None or rhs is None:
                return None
            if _close(lhs, rhs, rel=IDENTITY_REL_TOL, abs_tol=2.0):
                return True
            return (f"{lhs_key} {lhs:,.0f} != recomputed {rhs:,.0f}",
                    abs(lhs - rhs) / max(1.0, abs(rhs)))
        return judge

    def diff_of(a, b):
        def fn(row):
            x, y = _num(row.get(a)), _num(row.get(b))
            return None if x is None or y is None else x - y
        return fn

    row_checks("annual_fcf_identity", "Annual FCF = CFO - capex", "defect",
               "per annual row, rel tol 1e-6", _annual,
               identity("fcf", diff_of("cfo", "capex")))
    row_checks("quarterly_fcf_identity", "Quarterly FCF = CFO - capex",
               "defect", "per quarterly row, rel tol 1e-6", _quarterly,
               identity("fcf", diff_of("cfo", "capex")))
    row_checks("annual_expenses_identity",
               "Annual expenses = revenue - operating income", "defect",
               "per annual row, rel tol 1e-6 (expenses is derived this way)",
               _annual, identity("expenses", diff_of("revenue",
                                                     "operating_income")))
    row_checks("quarterly_expenses_identity",
               "Quarterly expenses = revenue - operating income", "defect",
               "per quarterly row, rel tol 1e-6", _quarterly,
               identity("expenses", diff_of("revenue", "operating_income")))

    def assets_ge_equity(row):
        assets, equity = _num(row.get("assets")), _num(row.get("equity"))
        if assets is None or equity is None:
            return None
        if assets + max(2.0, 0.001 * abs(assets)) >= equity:
            return True
        return (f"assets {assets:,.0f} < equity {equity:,.0f}",
                equity / assets if assets else 9999)

    row_checks("annual_assets_ge_equity", "Annual assets >= equity", "defect",
               "per annual row, 0.1% tolerance (liabilities cannot be "
               "negative in aggregate)", _annual, assets_ge_equity)
    row_checks("quarterly_assets_ge_equity", "Quarterly assets >= equity",
               "defect", "per quarterly row, 0.1% tolerance", _quarterly,
               assets_ge_equity)

    def cogs_sanity(row):
        rev, cogs = _num(row.get("revenue")), _num(row.get("cogs"))
        if rev is None or cogs is None or rev <= 0:
            return None
        if cogs <= COGS_REVENUE_MAX * rev:
            return True
        return (f"COGS {cogs:,.0f} is {cogs / rev:.1f}x revenue {rev:,.0f} "
                "(wrong revenue concept/unit shape)", cogs / rev)

    row_checks("annual_cogs_vs_revenue", "Annual COGS <= 1.5x revenue",
               "defect", "per annual row with positive revenue", _annual,
               cogs_sanity)
    row_checks("quarterly_cogs_vs_revenue", "Quarterly COGS <= 1.5x revenue",
               "defect", "per quarterly row with positive revenue; a real "
               "gross-loss quarter can trip this, hence worst-offender "
               "review", _quarterly, cogs_sanity)

    def revenue_magnitude(row):
        rev = _num(row.get("revenue"))
        if rev is None:
            return None
        if rev >= REVENUE_MIN_PLAUSIBLE:
            return True
        return (f"revenue {rev:,.0f} below $1m / non-positive "
                "(unit or concept defect shape)", REVENUE_MIN_PLAUSIBLE / max(1, abs(rev)))

    row_checks("annual_revenue_magnitude", "Annual revenue >= $1m", "defect",
               "per annual row; index members report revenue in dollars, "
               "not thousands", _annual, revenue_magnitude)

    def residual(row):
        ni, pbt, tax = (_num(row.get("net_income")), _num(row.get("pbt")),
                        _num(row.get("tax")))
        if ni is None or pbt is None or tax is None:
            return None
        expected = pbt - tax
        if abs(ni - expected) <= max(RESIDUAL_ABS_TOL,
                                     RESIDUAL_REL_TOL * abs(expected)):
            return True
        return (f"net income {ni:,.0f} vs PBT-tax {expected:,.0f} "
                f"(residual {ni - expected:,.0f}: NCI/discontinued/"
                "attribution, not by itself a defect)",
                abs(ni - expected) / max(1.0, abs(expected)))

    row_checks("annual_net_income_residual",
               "Annual net income vs PBT - tax", "diagnostic",
               "per annual row, within $5m or 3%; outside is usually "
               "noncontrolling interest / discontinued operations",
               _annual, residual)
    row_checks("quarterly_net_income_residual",
               "Quarterly net income vs PBT - tax", "diagnostic",
               "per quarterly row, within $5m or 3%", _quarterly, residual)

    def shares_magnitude(row):
        shares = _num(row.get("shares"))
        if shares is None:
            return None
        if shares > SHARES_MIN_PLAUSIBLE:
            return True
        return (f"shares {shares:,.0f} <= 100k (thousands-scaled or "
                "placeholder shape)", SHARES_MIN_PLAUSIBLE / max(1, shares))

    row_checks("annual_shares_magnitude", "Annual shares > 100k", "defect",
               "per annual row", _annual, shares_magnitude)

    def eps_magnitude(row):
        eps = _num(row.get("eps"))
        if eps is None:
            return None
        if abs(eps) <= EPS_ABS_MAX:
            return True
        return (f"EPS {eps:,.0f} (share-count scale defect shape)", abs(eps))

    row_checks("annual_eps_magnitude", "Annual |EPS| <= 1000", "defect",
               "per annual row; no index member earns four figures a share",
               _annual, eps_magnitude)

    def eps_identity(row):
        eps, ni, shares = (_num(row.get("eps")), _num(row.get("net_income")),
                           _num(row.get("shares")))
        if eps is None or ni is None or not shares:
            return None
        if _close(eps, ni / shares, rel=1e-6, abs_tol=1e-6):
            return True
        return (f"EPS {eps} != net income / shares {ni / shares}",
                abs(eps - ni / shares))

    row_checks("annual_eps_identity", "Annual EPS = net income / shares",
               "defect", "per annual row, rel tol 1e-6", _annual, eps_identity)

    def balance_magnitude(row):
        problems = []
        for key in ("assets", "cash", "debt"):
            value = _num(row.get(key))
            if value is not None and value < 0:
                problems.append(f"{key} {value:,.0f}")
        if not any(_num(row.get(k)) is not None
                   for k in ("assets", "cash", "debt")):
            return None
        if problems:
            return ("negative " + ", ".join(problems), len(problems))
        return True

    row_checks("annual_balance_magnitude", "Annual assets/cash/debt >= 0",
               "defect", "per annual row", _annual, balance_magnitude)

    c = add("annual_shares_jump", "Annual share count jumps < 10x", "defect",
            "per adjacent annual pair (consecutive FYs): ratio within "
            "0.1x-10x; larger is a scale/placeholder defect or an "
            "unadjusted split in the share series")
    for symbol in snap.symbols:
        rows = [r for r in _annual(snap.financials.get(symbol))
                if isinstance(r, dict)]
        if len(rows) < 2:
            c.skip()
            continue
        for a, b in zip(rows, rows[1:]):
            sa, sb = _num(a.get("shares")), _num(b.get("shares"))
            if not sa or not sb or sa <= 0 or sb <= 0:
                c.skip()
                continue
            ratio = sb / sa
            if 1 / SHARES_JUMP_RATIO <= ratio <= SHARES_JUMP_RATIO:
                c.ok()
            else:
                c.bad(f"{symbol} FY{a.get('fy')}->{b.get('fy')}: shares "
                      f"{sa:,.0f} -> {sb:,.0f} ({ratio:.3g}x)",
                      max(ratio, 1 / ratio))

    # --- Ratio recomputation (annual) ------------------------------------
    ratio_specs = [
        ("annual_ratio_opm", "opm", lambda r: _div(r, "operating_income",
                                                    "revenue")),
        ("annual_ratio_net_margin", "net_margin",
         lambda r: _div(r, "net_income", "revenue")),
        ("annual_ratio_debt_equity", "debt_equity",
         lambda r: _div(r, "debt", "equity")),
        ("annual_ratio_fcf_margin", "fcf_margin",
         lambda r: _div(r, "fcf", "revenue")),
        ("annual_ratio_asset_turnover", "asset_turnover",
         lambda r: _div(r, "revenue", "assets")),
    ]
    for check_id, key, recompute in ratio_specs:
        check = add(check_id, f"Annual ratio {key} recomputes", "defect",
                    f"per annual row: stored ratios.{key} vs statement "
                    "inputs, rel tol 1e-6")
        for symbol in snap.symbols:
            fin = snap.financials.get(symbol)
            ratios = {(r.get("fy")): r for r in (fin or {}).get("ratios") or []
                      if isinstance(r, dict)}
            for row in _annual(fin):
                if not isinstance(row, dict):
                    check.skip()
                    continue
                stored = _num((ratios.get(row.get("fy")) or {}).get(key))
                expected = recompute(row)
                if stored is None or expected is None:
                    check.skip()
                elif _close(stored, expected):
                    check.ok()
                else:
                    check.bad(f"{symbol} FY{row.get('fy')}: {key} {stored} "
                              f"!= {expected}", abs(stored - expected))

    # --- Summary / fundamentals internal + price agreement ---------------
    def internal_check(check_id, title, record_of, fields):
        check = add(check_id, title, "defect",
                    "per ticker: every checkable identity among "
                    + ", ".join(fields) + " holds, rel tol 1e-6")
        for symbol in snap.symbols:
            record = record_of(symbol)
            if not isinstance(record, dict):
                check.skip()
                continue
            identities = _internal_identities(record, fields)
            if not identities:
                check.skip()
                continue
            bad = [(name, stored, expected) for name, stored, expected
                   in identities if not _close(stored, expected)]
            if bad:
                name, stored, expected = bad[0]
                check.bad(f"{symbol}: {name} {stored} != {expected} "
                          f"({len(bad)} identit(ies) off)",
                          abs(stored - expected) / max(1.0, abs(expected)))
            else:
                check.ok()

    internal_check("summary_internal", "Summary cap/EV/P-S/P-FCF/yield/P-E",
                   lambda s: snap.summary.get(s),
                   {"price": "price", "shares": "shares", "cap": "cap",
                    "net_debt": "netDebt", "ev": "ev",
                    "revenue_ttm": "revenueTtm", "ps": "ps",
                    "fcf_ttm": "fcfTtm", "pfcf": "pfcf",
                    "fcf_yield": "fcfYield", "eps_ttm": "epsTtm", "pe": "pe"})
    internal_check("fundamentals_internal",
                   "Fundamentals cap/EV/P-S/P-FCF/yield/P-E",
                   lambda s: snap.fundamentals.get(s),
                   {"price": "price", "shares": "shares_outstanding",
                    "cap": "cap", "net_debt": "net_debt", "ev": "ev",
                    "revenue_ttm": "revenue_ttm", "ps": "ps",
                    "fcf_ttm": "fcf_ttm", "pfcf": "pfcf",
                    "fcf_yield": "fcf_yield", "eps_ttm": "eps_ttm",
                    "pe": "pe"})

    c = add("price_consistency", "Summary = fundamentals = quote price",
            "defect", "per ticker: the three current-price copies agree, "
            "rel tol 1e-9")
    for symbol in snap.symbols:
        prices = [_num((snap.summary.get(symbol) or {}).get("price")),
                  _num((snap.fundamentals.get(symbol) or {}).get("price")),
                  _num((snap.quotes.get(symbol) or {}).get("price"))]
        if any(p is None for p in prices):
            c.skip()
        elif _close(prices[0], prices[1], rel=1e-9) and \
                _close(prices[0], prices[2], rel=1e-9):
            c.ok()
        else:
            c.bad(f"{symbol}: summary {prices[0]} fundamentals {prices[1]} "
                  f"quote {prices[2]}",
                  max(prices) / min(prices) - 1 if min(prices) else 9999)

    c = add("financials_price_vs_quote", "Financials price vs quote price",
            "diagnostic", "per ticker: financials price (build-time) vs "
            "quote price within 0.1%; outside is snapshot-age drift, "
            "labelled by the asOf date in the UI")
    for symbol in snap.symbols:
        fin_price = _num((snap.financials.get(symbol) or {}).get("price"))
        quote_price = _num((snap.quotes.get(symbol) or {}).get("price"))
        if fin_price is None or not quote_price:
            c.skip()
        elif _close(fin_price, quote_price, rel=CROSS_REL_TOL):
            c.ok()
        else:
            c.bad(f"{symbol}: financials {fin_price} vs quote {quote_price} "
                  f"({(fin_price / quote_price - 1) * 100:.1f}%)",
                  abs(fin_price / quote_price - 1))

    # --- Cross-snapshot + TTM basis ---------------------------------------
    for check_id, title, fin_key, fund_key in (
            ("cross_current_ratio", "Current ratio: financials vs fundamentals",
             "current_ratio", "current_ratio"),
            ("cross_quick_ratio", "Quick ratio: financials vs fundamentals",
             "quick_ratio", "quick_ratio"),
            ("cross_fcf_ttm", "FCF TTM: financials vs fundamentals",
             "fcf_ttm", "fcf_ttm")):
        check = add(check_id, title, "diagnostic",
                    "per ticker: financials.metrics vs fundamentals within "
                    "0.1%; outside is basis (annual vs latest-quarter "
                    "balance sheet) or snapshot-age difference")
        for symbol in snap.symbols:
            a = _num(_metrics(snap.financials.get(symbol)).get(fin_key))
            b = _num((snap.fundamentals.get(symbol) or {}).get(fund_key))
            if a is None or b is None:
                check.skip()
            elif _close(a, b, rel=CROSS_REL_TOL, abs_tol=1e-9):
                check.ok()
            else:
                check.bad(f"{symbol}: financials {a} vs fundamentals {b}",
                          abs(a - b) / max(1.0, abs(b)))

    for check_id, title, field, fund_key in (
            ("ttm_revenue_recompute", "Revenue TTM vs strict 4-quarter sum",
             "revenue", "revenue_ttm"),
            ("ttm_fcf_recompute", "FCF TTM vs strict 4-quarter sum",
             "fcf", "fcf_ttm")):
        check = add(check_id, title, "diagnostic",
                    "per ticker: fundamentals TTM vs the strict consecutive "
                    "4-quarter sum of the stored quarterly rows (the "
                    "regen_fundamentals basis); outside means the "
                    "fundamentals came from the live metrics() basis or a "
                    "newer filing than the stored quarters")
        for symbol in snap.symbols:
            stored = _num((snap.fundamentals.get(symbol) or {}).get(fund_key))
            expected = _strict_ttm(_quarterly(snap.financials.get(symbol)),
                                   field)
            if stored is None or expected is None:
                check.skip()
            elif _close(stored, expected, rel=CROSS_REL_TOL, abs_tol=2.0):
                check.ok()
            else:
                check.bad(f"{symbol}: fundamentals {stored:,.0f} vs stored-"
                          f"quarter TTM {expected:,.0f}",
                          abs(stored - expected) / max(1.0, abs(expected)))

    # --- Phase 11 audit follow-up checks --------------------------------
    # TTM FCF in financials.metrics vs the strict 4-quarter sum of the
    # stored quarterly FCF rows, when both describe the same window
    # (metrics period_label == latest stored quarter label). This is
    # the check that exposes the YTD-contamination defect: metrics()
    # summed year-to-date CFO/capex points as quarters, so its
    # fcf_ttm disagreed with the stored quarters for most Q2/Q3
    # filers. A different window is uncheckable, not a pass.
    c = add("fin_fcf_ttm_vs_quarters", "Financials FCF TTM vs quarter sum",
            "defect", "per ticker: metrics.fcf_ttm vs strict consecutive "
            "4-quarter sum of stored quarterly fcf, same window only "
            "(period_label == latest quarter label), 0.1% tolerance")
    for symbol in snap.symbols:
        fin = snap.financials.get(symbol)
        stored = _num(_metrics(fin).get("fcf_ttm"))
        quarters = _quarterly(fin)
        labels = [r.get("label") for r in quarters if isinstance(r, dict)]
        expected = _strict_ttm(quarters, "fcf")
        if stored is None or expected is None or not labels \
                or _metrics(fin).get("period_label") != labels[-1]:
            c.skip()
        elif _close(stored, expected, rel=CROSS_REL_TOL, abs_tol=2.0):
            c.ok()
        else:
            c.bad(f"{symbol}: metrics fcf_ttm {stored:,.0f} vs stored-"
                  f"quarter TTM {expected:,.0f} ({labels[-1]})",
                  abs(stored - expected) / max(1.0, abs(expected)))

    # Phase 4 coverage: a Phase 4 figure present in financials.metrics
    # must survive into fundamentals and the screener summary. Regen
    # previously omitted the whole block, so the screener columns
    # were empty for every ticker while the profile showed values.
    _phase4 = [("fcf_margin", "fcfMargin"), ("roic", "roic"),
               ("cash_conversion_ttm", "cashConversion"),
               ("net_debt_ebitda", "netDebtEbitda"),
               ("ev_ebitda", "evEbitda"), ("ebitda_ttm", "ebitdaTtm"),
               ("sbc_pct_revenue", "sbcPctRevenue"),
               ("shares_growth_1y", "sharesGrowth1y"),
               ("shares_cagr_3y", "sharesCagr3y")]
    for check_id, title, record_of, key_of in (
            ("phase4_fundamentals_coverage",
             "Phase 4 metrics survive into fundamentals",
             lambda s: snap.fundamentals.get(s), lambda pair: pair[0]),
            ("phase4_summary_coverage",
             "Phase 4 metrics survive into summary",
             lambda s: snap.summary.get(s), lambda pair: pair[1])):
        check = add(check_id, title, "defect",
                    "per ticker-field: every non-null Phase 4 metric in "
                    "financials.metrics is non-null in the target file; "
                    "a null target means a rebuild/regen wiped it")
        for symbol in snap.symbols:
            metrics = _metrics(snap.financials.get(symbol))
            record = record_of(symbol)
            if not isinstance(record, dict):
                check.skip()
                continue
            for pair in _phase4:
                if _num(metrics.get(pair[0])) is None:
                    check.skip()
                elif _num(record.get(key_of(pair))) is not None:
                    check.ok()
                else:
                    check.bad(f"{symbol}: {pair[0]}={metrics.get(pair[0])} "
                              f"in financials but null in target")

    # Balance-sheet anchor staleness: latest annual equity year vs the
    # TTM period. More than one FY behind means ROE/ROCE/debt-equity/
    # book/net-debt/ROA mixed current flows with an old balance.
    c = add("bs_anchor_staleness", "Equity anchor within 1 FY of period",
            "defect", "per ticker: latest annual year with non-null "
            "equity is the period_label FY or the year before")
    for symbol in snap.symbols:
        fin = snap.financials.get(symbol)
        parsed = _parse_label(_metrics(fin).get("period_label"))
        equity_years = [r["fy"] for r in _annual(fin)
                        if isinstance(r, dict)
                        and isinstance(r.get("fy"), int)
                        and _num(r.get("equity")) is not None]
        if not parsed or not equity_years:
            c.skip()
            continue
        anchor = max(equity_years)
        if anchor >= parsed[0] - 1:
            c.ok()
        else:
            c.bad(f"{symbol}: equity anchor FY{anchor} vs period "
                  f"{_metrics(fin).get('period_label')} "
                  f"({parsed[0] - anchor} FY behind)",
                  parsed[0] - anchor)

    c = add("currency_presence", "Reporting currency stored", "defect",
            "per ticker: financials.currency or metrics.currency is a "
            "non-empty string; without it the profile cannot honestly "
            "label statement units")
    for symbol in snap.symbols:
        fin = snap.financials.get(symbol)
        if fin is None:
            c.skip()
            continue
        currency = fin.get("currency") or _metrics(fin).get("currency")
        if isinstance(currency, str) and currency.strip():
            c.ok()
        else:
            c.bad(f"{symbol}: currency {currency!r}")

    c = add("freshness_schema", "Fundamentals/summary build stamps",
            "defect", "per ticker: fundamentals generatedAt/asOf and "
            "summary generatedAt/asOf present and sane; without them "
            "the screener can only show a file date")
    for symbol in snap.symbols:
        fund = snap.fundamentals.get(symbol)
        entry = snap.summary.get(symbol)
        if not isinstance(fund, dict) and not isinstance(entry, dict):
            c.skip()
            continue
        fund_stamp = _num((fund or {}).get("generatedAt")) \
            or _num((fund or {}).get("asOf"))
        summary_stamp = _num((entry or {}).get("generatedAt")) \
            or _num((entry or {}).get("asOf"))
        if fund_stamp and fund_stamp >= 946684800 \
                and summary_stamp and summary_stamp >= 946684800:
            c.ok()
        else:
            c.bad(f"{symbol}: fundamentals stamp {fund_stamp!r}, "
                  f"summary stamp {summary_stamp!r}")

    c = add("negative_payments", "No negative dividends/capex/debt/revenue",
            "defect", "per ticker: no annual or quarterly row carries "
            "negative dividends, capex, debt or revenue (payments, "
            "debt and revenue cannot be negative; a negative figure "
            "is a concept/sign defect)")
    for symbol in snap.symbols:
        fin = snap.financials.get(symbol)
        if fin is None:
            c.skip()
            continue
        problems = []
        for rows in (_annual(fin), _quarterly(fin)):
            for row in rows:
                if not isinstance(row, dict):
                    continue
                period = row.get("fy") or row.get("label") or "?"
                for key in ("dividends", "capex", "debt", "revenue"):
                    value = _num(row.get(key))
                    if value is not None and value < 0:
                        problems.append(f"{period} {key} {value:,.0f}")
        if problems:
            c.bad(f"{symbol}: negative {'; '.join(problems[:3])}"
                  f" ({len(problems)} row(s))", len(problems))
        else:
            c.ok()

    c = add("duplicate_quarter_labels", "Quarter labels unique/ordered",
            "defect", "per ticker: quarterly labels parse, are unique, "
            "and strictly increase by (FY, quarter); duplicates or a "
            "scrambled order break slice-based TTM windows")
    for symbol in snap.symbols:
        rows = _quarterly(snap.financials.get(symbol))
        if not rows:
            c.skip()
            continue
        parsed = [_parse_label(r.get("label")) for r in rows
                  if isinstance(r, dict)]
        if all(parsed) and parsed == sorted(parsed) \
                and len(set(parsed)) == len(parsed):
            c.ok()
        else:
            labels = [r.get("label") for r in rows if isinstance(r, dict)]
            c.bad(f"{symbol}: labels {labels}")

    # --- Charts ------------------------------------------------------------
    c = add("chart_sanity", "10y chart timestamps/prices sane", "defect",
            "per ticker: >=2 points, timestamps strictly increasing within "
            "2000..reference+2d, closes positive finite")
    for symbol in snap.symbols:
        chart = snap.charts10y.get(symbol)
        points = chart.get("points") if isinstance(chart, dict) else None
        if not isinstance(points, list) or len(points) < 2:
            c.skip()
            continue
        stamps, closes, malformed = [], [], False
        for point in points:
            if not (isinstance(point, list) and len(point) == 2):
                malformed = True
                break
            ts, close = _num(point[0]), _num(point[1])
            if ts is None or close is None:
                malformed = True
                break
            stamps.append(ts)
            closes.append(close)
        ref_ts = datetime(ref.year, ref.month, ref.day,
                          tzinfo=timezone.utc).timestamp()
        if (not malformed and stamps == sorted(stamps)
                and len(set(stamps)) == len(stamps)
                and all(946684800 <= ts <= ref_ts + 2 * 86400 for ts in stamps)
                and all(close > 0 for close in closes)):
            c.ok()
        else:
            c.bad(f"{symbol}: {len(points)} points, malformed={malformed}, "
                  f"first={points[0]}, last={points[-1]}")

    c = add("chart_split_shaped", "Split-shaped adjacent chart jumps",
            "diagnostic",
            "per ticker: no adjacent weekly close ratio outside "
            "0.6x-1.67x in the 10y series; flagged jumps are usually "
            "crashes (Mar 2020) on split-adjusted closes, reviewed by date")
    for symbol in snap.symbols:
        chart = snap.charts10y.get(symbol)
        points = chart.get("points") if isinstance(chart, dict) else None
        if not isinstance(points, list) or len(points) < 2:
            c.skip()
            continue
        jumps = []
        for (ts_a, close_a), (ts_b, close_b) in zip(points, points[1:]):
            a, b = _num(close_a), _num(close_b)
            if not a or not b or a <= 0:
                continue
            ratio = b / a
            if ratio <= SPLIT_SHAPED_RATIO[0] or ratio >= SPLIT_SHAPED_RATIO[1]:
                when = datetime.fromtimestamp(
                    _num(ts_b) or 0, tz=timezone.utc).date()
                jumps.append((max(ratio, 1 / ratio),
                              f"{when} {a:.2f} -> {b:.2f} ({ratio:.2f}x)"))
        if jumps:
            worst = max(jumps)
            c.bad(f"{symbol}: {len(jumps)} jump(s), worst {worst[1]}",
                  worst[0])
        else:
            c.ok()

    defect_failures = sum(ch.failed for ch in checks
                          if ch.severity == "defect")
    diagnostic_failures = sum(ch.failed for ch in checks
                              if ch.severity == "diagnostic")
    return {
        "data_dir": os.path.abspath(data_dir),
        "reference_date": ref.isoformat(),
        "symbols": len(snap.symbols),
        "checks": [ch.to_dict() for ch in checks],
        "defect_failures": defect_failures,
        "diagnostic_failures": diagnostic_failures,
    }


def _div(row, numerator, denominator):
    a, b = _num(row.get(numerator)), _num(row.get(denominator))
    if a is None or not b:
        return None
    return a / b


def _internal_identities(record, fields):
    """(name, stored, expected) for each identity both sides present."""
    def get(key):
        return _num(record.get(fields[key]))

    price, shares, cap = get("price"), get("shares"), get("cap")
    net_debt, ev = get("net_debt"), get("ev")
    revenue, ps = get("revenue_ttm"), get("ps")
    fcf, pfcf, fcf_yield = get("fcf_ttm"), get("pfcf"), get("fcf_yield")
    eps, pe = get("eps_ttm"), get("pe")
    out = []
    if cap is not None and price is not None and shares is not None:
        out.append(("cap=price*shares", cap, price * shares))
    if ev is not None and cap is not None and net_debt is not None:
        out.append(("ev=cap+net_debt", ev, cap + net_debt))
    if ps is not None and cap is not None and revenue:
        out.append(("ps=cap/revenue_ttm", ps, cap / revenue))
    if pfcf is not None and cap is not None and fcf:
        out.append(("pfcf=cap/fcf_ttm", pfcf, cap / fcf))
    if fcf_yield is not None and fcf is not None and cap:
        out.append(("fcf_yield=fcf_ttm/cap", fcf_yield, fcf / cap))
    if pe is not None and price is not None and eps and eps > 0:
        out.append(("pe=price/eps_ttm", pe, price / eps))
    return out


def _strict_ttm(quarters, field):
    """Strict consecutive 4-quarter sum ending at the latest quarter."""
    by_key = {}
    for row in quarters:
        if not isinstance(row, dict):
            continue
        parsed = _parse_label(row.get("label"))
        value = _num(row.get(field))
        if parsed and value is not None:
            by_key[parsed] = value  # last occurrence wins, as in regen
    if not by_key:
        return None
    fy, fp = max(by_key)
    total = 0.0
    for _ in range(4):
        if (fy, fp) not in by_key:
            return None
        total += by_key[(fy, fp)]
        fy, fp = (fy - 1, 4) if fp == 1 else (fy, fp - 1)
    return total


def render_human(report):
    lines = [
        f"Northstar data validation — {report['symbols']} symbols, "
        f"reference date {report['reference_date']}",
        f"data dir: {report['data_dir']}",
        "",
        f"{'check':<34} {'sev':<10} {'pass':>7} {'fail':>7} {'uncheck':>8}",
    ]
    for check in report["checks"]:
        lines.append(
            f"{check['id']:<34} {check['severity']:<10} "
            f"{check['pass']:>7} {check['fail']:>7} {check['uncheckable']:>8}")
        for offender in check["worst_offenders"][:3]:
            lines.append(f"    worst: {offender}")
    lines += [
        "",
        f"defect failures: {report['defect_failures']}  "
        f"diagnostic flags: {report['diagnostic_failures']}",
        "Diagnostics are expected for legitimate reasons (NCI residuals, "
        "snapshot-age/basis differences, crash-shaped chart jumps) and do "
        "not fail --strict.",
    ]
    return "\n".join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", default=os.path.join(ROOT, "data"))
    parser.add_argument("--json", action="store_true",
                        help="emit the full report as JSON")
    parser.add_argument("--strict", action="store_true",
                        help="exit 1 when any defect-severity check fails")
    parser.add_argument("--reference-date", default=None,
                        help="YYYY-MM-DD staleness reference "
                             "(default: newest quote generatedAt)")
    args = parser.parse_args(argv)
    override = _parse_date(args.reference_date) if args.reference_date else None
    if args.reference_date and override is None:
        parser.error("--reference-date must be YYYY-MM-DD")
    report = validate(args.data_dir, override)
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        print(render_human(report))
    if args.strict and report["defect_failures"]:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
