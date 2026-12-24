"""Honest cash-flow forecasting.

Strategy:
  * Aggregate daily net cash flow into weekly buckets.
  * Candidate models: naive mean, moving average, simple exponential smoothing,
    and (if >= 26 weeks history) a ridge regression on lag features.
  * Chronological train/test split (last 20% of weeks, min 4) -> MAE / RMSE.
  * Pick the model with the lowest test MAE. With < 8 weeks of history we
    refuse to rank models and return a transparent mean baseline flagged
    `insufficient_data`.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd

MIN_WEEKS_FOR_VALIDATION = 8
MIN_WEEKS_FOR_REGRESSION = 26


@dataclass
class ModelResult:
    name: str
    mae: float | None
    rmse: float | None
    forecast: list[float]


@dataclass
class ForecastResponse:
    selected_model: str
    horizon_weeks: int
    weekly_forecast: list[float]
    history_weeks: int
    insufficient_data: bool
    candidates: list[ModelResult] = field(default_factory=list)
    split_index: int | None = None


def weekly_net(df: pd.DataFrame) -> pd.Series:
    """df columns: date (datetime-like), net (signed float in base currency)."""
    if df.empty:
        return pd.Series(dtype=float)
    s = df.assign(date=pd.to_datetime(df["date"])).set_index("date")["net"]
    return s.resample("W-MON", label="left", closed="left").sum().astype(float)


def _mean(train: np.ndarray, h: int) -> np.ndarray:
    return np.full(h, train.mean() if len(train) else 0.0)


def _moving_avg(train: np.ndarray, h: int, w: int = 4) -> np.ndarray:
    return np.full(h, train[-w:].mean() if len(train) else 0.0)


def _ses(train: np.ndarray, h: int, alpha: float = 0.3) -> np.ndarray:
    if not len(train):
        return np.zeros(h)
    level = train[0]
    for x in train[1:]:
        level = alpha * x + (1 - alpha) * level
    return np.full(h, level)


def _ridge_lags(train: np.ndarray, h: int, lags: int = 4) -> np.ndarray:
    from sklearn.linear_model import Ridge

    X = np.array([train[i - lags:i] for i in range(lags, len(train))])
    y = train[lags:]
    model = Ridge(alpha=1.0).fit(X, y)
    window = list(train[-lags:])
    out = []
    for _ in range(h):
        nxt = float(model.predict(np.array(window[-lags:]).reshape(1, -1))[0])
        out.append(nxt)
        window.append(nxt)
    return np.array(out)


MODELS = {
    "mean": _mean,
    "moving_average_4w": _moving_avg,
    "exp_smoothing_a0.3": _ses,
}


def _metrics(y: np.ndarray, p: np.ndarray) -> tuple[float, float]:
    err = y - p
    return float(np.abs(err).mean()), float(np.sqrt((err ** 2).mean()))


def forecast(series: pd.Series, horizon_weeks: int = 13) -> ForecastResponse:
    y = series.to_numpy(dtype=float)
    n = len(y)
    if n < MIN_WEEKS_FOR_VALIDATION:
        return ForecastResponse(
            selected_model="mean",
            horizon_weeks=horizon_weeks,
            weekly_forecast=_mean(y, horizon_weeks).round(2).tolist(),
            history_weeks=n,
            insufficient_data=True,
        )

    models = dict(MODELS)
    if n >= MIN_WEEKS_FOR_REGRESSION:
        models["ridge_lag4"] = _ridge_lags

    split = n - max(4, n // 5)
    train, test = y[:split], y[split:]
    candidates: list[ModelResult] = []
    for name, fn in models.items():
        pred = fn(train, len(test))
        mae, rmse = _metrics(test, pred)
        candidates.append(ModelResult(name, round(mae, 2), round(rmse, 2), fn(y, horizon_weeks).round(2).tolist()))

    best = min(candidates, key=lambda c: c.mae if c.mae is not None else float("inf"))
    return ForecastResponse(
        selected_model=best.name,
        horizon_weeks=horizon_weeks,
        weekly_forecast=best.forecast,
        history_weeks=n,
        insufficient_data=False,
        candidates=candidates,
        split_index=split,
    )
