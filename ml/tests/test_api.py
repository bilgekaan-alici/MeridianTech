"""HTTP layer: routing, token check and request validation (FastAPI / Starlette)."""
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.main import MODEL_VERSION, app

client = TestClient(app)


def _points(weeks: int) -> list[dict]:
    start = date(2026, 1, 5)
    return [{"date": (start + timedelta(weeks=i)).isoformat(), "net": 1000.0 + 10 * i} for i in range(weeks)]


def test_health_is_open():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok" and r.json()["model_version"] == MODEL_VERSION


def test_forecast_requires_token_when_configured(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("ML_SERVICE_TOKEN", "secret-for-test")
    body = {"points": _points(30), "horizon_weeks": 4}
    assert client.post("/forecast/cashflow", json=body).status_code == 401
    assert client.post("/forecast/cashflow", json=body, headers={"Authorization": "Bearer wrong"}).status_code == 401

    r = client.post("/forecast/cashflow", json=body, headers={"Authorization": "Bearer secret-for-test"})
    assert r.status_code == 200
    data = r.json()
    assert data["model_version"] == MODEL_VERSION
    assert len(data["weekly_forecast"]) == 4


def test_forecast_validates_input(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("ML_SERVICE_TOKEN", raising=False)
    assert client.post("/forecast/cashflow", json={"points": _points(5), "horizon_weeks": 0}).status_code == 422
    assert client.post("/forecast/cashflow", json={"points": _points(5), "horizon_weeks": 53}).status_code == 422
    assert client.post("/forecast/cashflow", json={"points": [{"date": "not-a-date", "net": 1}]}).status_code == 422


def test_unknown_route_and_wrong_method():
    assert client.get("/nope").status_code == 404
    assert client.get("/forecast/cashflow").status_code == 405
