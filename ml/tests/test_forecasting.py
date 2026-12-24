import numpy as np
import pandas as pd

from app.forecasting import forecast, weekly_net


def test_insufficient_data_returns_mean_baseline():
    s = pd.Series([100.0, 200.0, 300.0])
    r = forecast(s, 4)
    assert r.insufficient_data
    assert r.selected_model == "mean"
    assert r.weekly_forecast == [200.0] * 4
    assert r.candidates == []


def test_chronological_split_and_metrics():
    s = pd.Series(np.full(20, 500.0))
    r = forecast(s, 13)
    assert not r.insufficient_data
    assert r.split_index == 16  # last 4 weeks held out, never shuffled
    for c in r.candidates:
        assert c.mae == 0.0 and c.rmse == 0.0
    assert r.weekly_forecast == [500.0] * 13


def test_regression_only_with_enough_history():
    rng = np.random.default_rng(0)
    short = forecast(pd.Series(rng.normal(0, 1, 20)), 4)
    long = forecast(pd.Series(rng.normal(0, 1, 30)), 4)
    assert "ridge_lag4" not in {c.name for c in short.candidates}
    assert "ridge_lag4" in {c.name for c in long.candidates}


def test_weekly_bucketing_sums_signed_net():
    df = pd.DataFrame({"date": ["2026-01-05", "2026-01-06", "2026-01-12"], "net": [100.0, -40.0, 10.0]})
    w = weekly_net(df)
    assert w.tolist() == [60.0, 10.0]
