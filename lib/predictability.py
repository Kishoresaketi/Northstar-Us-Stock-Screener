"""Backtested probability model for quiet volume spikes.

Thesis being tested: a huge-volume day where price refuses to move is
absorption. Someone is taking the other side of a large flow (block,
index rebalance, informed accumulation or distribution) without the
price travelling. Candle colour alone is a weak tell: BSE's spike was a
green candle and ran up, Kotak Mahindra's 1 Oct 2026 spike was a red
candle (close below open) and also ran up, because in both cases the
flow was absorbed inside a base and volume stayed elevated after.
What should matter more is where the close sits in the day's range,
whether volume persists over the next sessions, prior trend, and how
far price sits from its base. This module fits that as a regularised
multinomial logistic regression on historical spike events and reports
honest out-of-sample (time-split) accuracy and calibration. It outputs
probabilities only, never a guarantee, and is not financial advice.

Prediction point: cluster end, using features known then. The
"persist" variant also uses mean volume over the next 3 sessions, so
it is an updated estimate available 3 sessions later; events younger
than that use the base variant and are labelled provisional in the UI.
Training events are detected WITHOUT the follow5-flat filter, so the
outcome is not conditioned on the future it predicts.
"""

import math

FEATURES_BASE = [
    "logMultiple20", "dayChangePct", "candleRed", "closeLocationPct",
    "windowRangePct", "priorTrend20Pct", "priorTrend60Pct",
    "priceVs60MeanPct", "distFrom60HighPct", "spikeDays", "marketIN",
]
FEATURES_PERSIST = FEATURES_BASE + ["logVolPersist3"]
LABELS = {
    "logMultiple20": "spike size vs 20-day average",
    "dayChangePct": "spike-day move",
    "candleRed": "red candle (close below open)",
    "closeLocationPct": "close location in day range",
    "windowRangePct": "cluster range (flatness)",
    "priorTrend20Pct": "prior 20-session trend",
    "priorTrend60Pct": "prior 60-session trend",
    "priceVs60MeanPct": "price vs 60-day mean (base)",
    "distFrom60HighPct": "distance below 60-day high",
    "spikeDays": "spike cluster length",
    "marketIN": "India listing",
    "logVolPersist3": "volume persistence, next 3 sessions",
}
# Outcome classes per horizon: up / flat / down thresholds in percent.
HORIZONS = {"5": ("follow5Pct", 2.5), "20": ("follow20Pct", 5.0)}
CLASSES = ["up", "flat", "down"]


def feature_vector(event, names):
    def num(key, default=0.0):
        v = event.get(key)
        return default if v is None else float(v)
    raw = {
        "logMultiple20": math.log(max(event.get("multiple20") or 1.0, 0.1)),
        "dayChangePct": num("dayChangePct"),
        "candleRed": 1.0 if event.get("candleColor") == "red" else 0.0,
        "closeLocationPct": num("closeLocationPct", 50.0),
        "windowRangePct": num("windowRangePct"),
        "priorTrend20Pct": num("priorTrend20Pct"),
        "priorTrend60Pct": num("priorTrend60Pct"),
        "priceVs60MeanPct": num("priceVs60MeanPct"),
        "distFrom60HighPct": num("distFrom60HighPct"),
        "spikeDays": num("spikeDays", 1.0),
        "marketIN": 1.0 if event.get("market") == "IN" else 0.0,
        "logVolPersist3": math.log(max(event.get("volPersist3") or 1.0, 0.05)),
    }
    return [raw[n] for n in names]


def outcome(event, horizon):
    key, threshold = HORIZONS[horizon]
    v = event.get(key)
    if v is None:
        return None
    return "up" if v >= threshold else "down" if v <= -threshold else "flat"


def _softmax(z):
    m = max(z)
    exps = [math.exp(v - m) for v in z]
    total = sum(exps)
    return [e / total for e in exps]


def train(events, horizon, names, epochs=400, lr=0.15, l2=0.02):
    """Fit softmax logistic regression; return model dict or None."""
    rows = [(feature_vector(e, names), outcome(e, horizon), e["date"])
            for e in events]
    rows = [r for r in rows if r[1] is not None]
    if len(rows) < 60:
        return None
    rows.sort(key=lambda r: r[2])
    split = int(len(rows) * 0.7)
    train_rows, test_rows = rows[:split], rows[split:]
    dim = len(names)
    means = [sum(r[0][j] for r in train_rows) / len(train_rows)
             for j in range(dim)]
    sds = []
    for j in range(dim):
        var = sum((r[0][j] - means[j]) ** 2 for r in train_rows) / len(train_rows)
        sds.append(math.sqrt(var) or 1.0)

    def norm(x):
        return [(x[j] - means[j]) / sds[j] for j in range(dim)]

    weights = [[0.0] * dim for _ in CLASSES]
    bias = [0.0] * len(CLASSES)
    for _ in range(epochs):
        grad_w = [[0.0] * dim for _ in CLASSES]
        grad_b = [0.0] * len(CLASSES)
        for x, y, _date in train_rows:
            xn = norm(x)
            probs = _softmax([bias[c] + sum(weights[c][j] * xn[j]
                                             for j in range(dim))
                              for c in range(len(CLASSES))])
            for c, cls in enumerate(CLASSES):
                err = probs[c] - (1.0 if y == cls else 0.0)
                grad_b[c] += err
                for j in range(dim):
                    grad_w[c][j] += err * xn[j]
        n = len(train_rows)
        for c in range(len(CLASSES)):
            bias[c] -= lr * grad_b[c] / n
            for j in range(dim):
                weights[c][j] -= lr * (grad_w[c][j] / n + l2 * weights[c][j])

    train_base = {cls: sum(1 for r in train_rows if r[1] == cls) / len(train_rows)
                  for cls in CLASSES}
    model = {"features": names, "means": means, "sds": sds,
             "blendBase": 0.3, "trainBaseRates": train_base,
             "weights": weights, "bias": bias, "classes": CLASSES,
             "horizon": horizon, "thresholdPct": HORIZONS[horizon][1]}

    def probs_of(row):
        xn = norm(row[0])
        raw = _softmax([bias[c] + sum(weights[c][j] * xn[j]
                                       for j in range(dim))
                        for c in range(len(CLASSES))])
        return [0.7 * raw[c] + 0.3 * train_base[CLASSES[c]]
                for c in range(len(CLASSES))]

    def evaluate(subset):
        if not subset:
            return None
        correct = sum(1 for r in subset
                      if CLASSES[max(range(3), key=lambda c: probs_of(r)[c])] == r[1])
        base = {cls: sum(1 for r in subset if r[1] == cls) / len(subset)
                for cls in CLASSES}
        # Calibration of P(up): mean predicted vs observed, by tercile.
        scored = sorted(((probs_of(r)[0], r[1] == "up") for r in subset))
        bins = []
        for i in range(3):
            chunk = scored[i * len(scored) // 3:(i + 1) * len(scored) // 3]
            if chunk:
                bins.append({
                    "predictedUp": round(sum(p for p, _ in chunk) / len(chunk), 3),
                    "observedUp": round(sum(1 for _, y in chunk if y) / len(chunk), 3),
                    "n": len(chunk)})
        brier = sum((probs_of(r)[0] - (1.0 if r[1] == "up" else 0.0)) ** 2
                    for r in subset) / len(subset)
        return {"n": len(subset), "accuracy": round(correct / len(subset), 3),
                "baseRates": {k: round(v, 3) for k, v in base.items()},
                "brierUp": round(brier, 3), "calibrationUp": bins}

    model["train"] = evaluate(train_rows)
    model["test"] = evaluate(test_rows)
    model["splitDate"] = test_rows[0][2] if test_rows else None
    model["sampleSize"] = len(rows)
    return model


def predict(model, event):
    """Probabilities plus the strongest drivers for P(up) vs P(down)."""
    names = model["features"]
    x = feature_vector(event, names)
    xn = [(x[j] - model["means"][j]) / model["sds"][j]
          for j in range(len(names))]
    raw = _softmax([model["bias"][c] + sum(model["weights"][c][j] * xn[j]
                                            for j in range(len(names)))
                    for c in range(len(CLASSES))])
    blend = model.get("blendBase", 0.0)
    base = model.get("trainBaseRates", {})
    probs = [(1 - blend) * raw[c] + blend * base.get(CLASSES[c], 1 / 3)
             for c in range(len(CLASSES))]
    contrib = []
    for j, name in enumerate(names):
        push = (model["weights"][0][j] - model["weights"][2][j]) * xn[j]
        contrib.append((abs(push), name, push))
    contrib.sort(reverse=True)
    drivers = [{"feature": name, "label": LABELS[name],
                "direction": "up" if push > 0 else "down",
                "strength": round(abs(push), 3)}
               for _abs, name, push in contrib[:3] if abs(push) > 0.01]
    return {"up": round(probs[0], 3), "flat": round(probs[1], 3),
            "down": round(probs[2], 3), "drivers": drivers}


def build_models(events):
    """All four variants plus headline validation, JSON-ready."""
    out = {"sampleEvents": len(events), "models": {}}
    for horizon in HORIZONS:
        for variant, names in (("base", FEATURES_BASE),
                               ("persist", FEATURES_PERSIST)):
            subset = [e for e in events
                      if variant == "base" or e.get("volPersist3") is not None]
            model = train(subset, horizon, names)
            if model:
                out["models"][f"h{horizon}_{variant}"] = model
    return out


def predict_event(models, event):
    """Pick persist variant when known, else provisional base."""
    variant = "persist" if event.get("volPersist3") is not None else "base"
    result = {"variant": variant, "provisional": variant == "base"}
    for horizon in HORIZONS:
        model = models["models"].get(f"h{horizon}_{variant}")
        if model:
            result[f"h{horizon}"] = predict(model, event)
    return result
