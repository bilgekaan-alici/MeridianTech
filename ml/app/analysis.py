"""Anomalies, trend and receivables risk: small, explainable statistics.

Each function says when there is not enough data instead of returning a number,
and reports an evaluation only when it was really measured on held-out data.
"""
from __future__ import annotations

from datetime import date

import numpy as np

MIN_ANOMALY_HISTORY = 8
ANOMALY_THRESHOLD = 3.5  # usual cut-off for the modified z-score (Iglewicz & Hoaglin)
MIN_TREND_WEEKS = 8
MIN_PAID_INVOICES = 10
MIN_EVALUATION_INVOICES = 40
PRIOR_WEIGHT = 5.0  # a customer's own history outweighs the portfolio after about five invoices


def anomalies(groups: list[str], ids: list[str], amounts: list[float]) -> dict:
    """Amounts far from the median of their group, by modified z-score on the log amount."""
    by: dict[str, list[int]] = {}
    for i, g in enumerate(groups):
        by.setdefault(g, []).append(i)
    found, checked, skipped = [], 0, []
    for g, idx in by.items():
        if len(idx) < MIN_ANOMALY_HISTORY:
            skipped.append(g)
            continue
        x = np.log(np.array([amounts[i] for i in idx], dtype=float))
        med = float(np.median(x))
        mad = float(np.median(np.abs(x - med)))
        # With mostly identical amounts the spread is zero; 5% then counts as one normal deviation.
        scale = max(mad / 0.6745, 0.05)
        checked += len(idx)
        for i, z in zip(idx, (x - med) / scale):
            if abs(z) >= ANOMALY_THRESHOLD:
                found.append({"id": ids[i], "group": g, "score": round(float(z), 2), "typical": round(float(np.exp(med)), 2), "amount": amounts[i]})
    found.sort(key=lambda a: -abs(a["score"]))
    return {"insufficient_data": checked == 0, "checked": checked, "skipped_groups": sorted(skipped), "threshold": ANOMALY_THRESHOLD, "anomalies": found[:100]}


def trend(y: list[float]) -> dict:
    """Theil-Sen slope per week with its 95% interval; 'none' when the interval contains zero."""
    n = len(y)
    if n < MIN_TREND_WEEKS:
        return {"insufficient_data": True, "weeks": n, "direction": None, "slope_per_week": None, "low": None, "high": None}
    from scipy.stats import theilslopes

    slope, _, low, high = theilslopes(np.array(y, dtype=float), np.arange(n), 0.95)
    direction = "up" if low > 0 else "down" if high < 0 else "none"
    return {"insufficient_data": False, "weeks": n, "direction": direction, "slope_per_week": round(float(slope), 2), "low": round(float(low), 2), "high": round(float(high), 2)}


def _late_rate(late: int, n: int, base: float) -> float:
    return (late + PRIOR_WEIGHT * base) / (n + PRIOR_WEIGHT)


def receivables_risk(paid: list[tuple[str, date, date]], open_: list[tuple[str, str]]) -> dict:
    """Chance that an open invoice is paid late: the customer's late share, pulled towards the portfolio's.

    paid: (customer, due date, paid date); open_: (invoice id, customer).
    """
    paid = sorted(paid, key=lambda p: p[2])
    n = len(paid)
    if n < MIN_PAID_INVOICES:
        return {"insufficient_data": True, "paid_invoices": n, "portfolio_late_rate": None, "invoices": [], "evaluation": None}

    def fit(rows):
        hist: dict[str, list[int]] = {}
        for c, due, done in rows:
            hist.setdefault(c, []).append(int(done > due))
        return hist, sum(map(sum, hist.values())) / len(rows)

    evaluation = None
    if n >= MIN_EVALUATION_INVOICES:
        cut = int(n * 0.7)  # learn from the earlier payments, test on the later ones
        hist, base = fit(paid[:cut])
        y = np.array([int(done > due) for _, due, done in paid[cut:]], dtype=float)
        p = np.array([_late_rate(sum(hist.get(c, [])), len(hist.get(c, [])), base) for c, _, _ in paid[cut:]])
        brier, ref = float(((p - y) ** 2).mean()), float(((base - y) ** 2).mean())
        evaluation = {"test_invoices": len(y), "brier": round(brier, 4), "brier_portfolio_rate_only": round(ref, 4), "better_than_baseline": brier < ref}

    hist, base = fit(paid)
    out = []
    for inv, c in open_:
        h = hist.get(c, [])
        out.append({"id": inv, "customer": c, "late_probability": round(_late_rate(sum(h), len(h), base), 3), "customer_paid_invoices": len(h)})
    out.sort(key=lambda r: -r["late_probability"])
    return {"insufficient_data": False, "paid_invoices": n, "portfolio_late_rate": round(base, 3), "invoices": out, "evaluation": evaluation}
