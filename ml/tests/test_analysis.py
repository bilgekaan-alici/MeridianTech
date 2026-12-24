from datetime import date, timedelta

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.analysis import anomalies, receivables_risk, trend
from app.main import app

client = TestClient(app)
D = date(2026, 1, 5)


def test_anomalies_finds_the_outlier_and_skips_short_groups():
    amounts = [100, 104, 98, 101, 99, 103, 97, 102, 900, 5, 5000]
    r = anomalies(["rent"] * 9 + ["misc"] * 2, [str(i) for i in range(11)], amounts)
    assert [a["id"] for a in r["anomalies"]] == ["8"]
    assert r["skipped_groups"] == ["misc"] and r["checked"] == 9


def test_anomalies_identical_amounts_and_no_data():
    assert anomalies(["a"] * 10, list("0123456789"), [50.0] * 10)["anomalies"] == []
    assert anomalies([], [], [])["insufficient_data"] is True


def test_trend_direction_and_honesty():
    rng = np.random.default_rng(1)
    assert trend([100 + 10 * i for i in range(20)])["direction"] == "up"
    assert trend([100 - 10 * i for i in range(20)])["direction"] == "down"
    assert trend(rng.normal(0, 100, 30).tolist())["direction"] == "none"
    assert trend([1, 2, 3])["insufficient_data"] is True


def _paid(customer: str, late_every: int, n: int, start: int = 0):
    return [(customer, D + timedelta(days=3 * i + start), D + timedelta(days=3 * i + start + (9 if i % late_every == 0 else -1))) for i in range(n)]


def test_receivables_risk_ranks_by_history_and_is_evaluated_on_later_payments():
    r = receivables_risk(_paid("late", 1, 30) + _paid("good", 1000, 30, 1), [("i1", "good"), ("i2", "late"), ("i3", "new")])
    assert [x["id"] for x in r["invoices"]] == ["i2", "i3", "i1"]
    assert r["invoices"][1]["late_probability"] == r["portfolio_late_rate"]  # nothing known about a new customer
    assert r["evaluation"]["test_invoices"] == 18 and r["evaluation"]["better_than_baseline"] is True


def test_receivables_risk_small_samples():
    assert receivables_risk(_paid("a", 2, 5), [("i", "a")])["insufficient_data"] is True
    assert receivables_risk(_paid("a", 2, 20), [("i", "a")])["evaluation"] is None


def test_v1_endpoints_need_the_token(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("ML_SERVICE_TOKEN", "t")
    bodies = {"/v1/forecast/cashflow": {"points": []}, "/v1/anomalies": {"items": []}, "/v1/trend": {"points": []}, "/v1/receivables-risk": {"paid": [], "open": []}}
    for path, body in bodies.items():
        assert client.post(path, json=body).status_code == 401
        r = client.post(path, json=body, headers={"Authorization": "Bearer t"})
        assert r.status_code == 200 and r.json()["insufficient_data"] is True and r.json()["model_version"]


def test_production_without_a_token_is_closed(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("ML_SERVICE_TOKEN", raising=False)
    monkeypatch.setenv("ENVIRONMENT", "production")
    assert client.post("/v1/trend", json={"points": []}).status_code == 503
    assert client.get("/health").status_code == 200


def test_rejects_bad_numbers_and_large_bodies(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("ML_SERVICE_TOKEN", raising=False)
    assert client.post("/v1/anomalies", json={"items": [{"id": "1", "group": "g", "amount": -5}]}).status_code == 422
    assert client.post("/v1/trend", content=b"{}", headers={"Content-Length": str(9 * 1024 * 1024)}).status_code == 413
