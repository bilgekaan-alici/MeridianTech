"""MeridianTech ML service (FastAPI).

Stateless: the Next.js backend sends already-authorized, org-scoped data and
receives predictions. This service never talks to the database directly and
holds no tenant data, which keeps the isolation boundary in one place.
"""
from __future__ import annotations

import hmac
import logging
import os
import time
from dataclasses import asdict
from datetime import date

import pandas as pd
from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .analysis import anomalies, receivables_risk, trend
from .forecasting import forecast, weekly_net

MODEL_VERSION = "cashflow-weekly-0.1.0"
VERSIONS = {"forecast": MODEL_VERSION, "anomalies": "mad-log-1.0.0", "trend": "theil-sen-1.0.0", "receivables_risk": "shrunk-late-rate-1.0.0"}
MAX_BODY = 8 * 1024 * 1024
log = logging.getLogger("meridian.ml")
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")

PRODUCTION = os.getenv("ENVIRONMENT") == "production"
app = FastAPI(title="MeridianTech ML", version="1.0.0", docs_url=None if PRODUCTION else "/docs", redoc_url=None, openapi_url=None if PRODUCTION else "/openapi.json")


@app.middleware("http")
async def guard(request: Request, call_next):
    size = request.headers.get("content-length")
    if request.method == "POST" and (size is None or not size.isdigit()):
        return JSONResponse({"detail": "length required"}, status_code=411)
    if size and size.isdigit() and int(size) > MAX_BODY:
        return JSONResponse({"detail": "too large"}, status_code=413)
    t0 = time.perf_counter()
    response = await call_next(request)
    # Path, status and time only: never the body, which holds a company's figures.
    log.info("%s %s %s %.0fms", request.method, request.url.path, response.status_code, (time.perf_counter() - t0) * 1000)
    return response


def require_token(authorization: str | None = Header(default=None)) -> None:
    expected = os.getenv("ML_SERVICE_TOKEN")
    if not expected:
        if os.getenv("ENVIRONMENT") == "production":  # never open by accident
            raise HTTPException(status_code=503, detail="ML_SERVICE_TOKEN is not set")
        return
    if not hmac.compare_digest((authorization or "").encode(), f"Bearer {expected}".encode()):
        raise HTTPException(status_code=401, detail="unauthorized")


class Point(BaseModel):
    date: date
    net: float = Field(allow_inf_nan=False)


class ForecastRequest(BaseModel):
    points: list[Point] = Field(max_length=100_000)
    horizon_weeks: int = Field(default=13, ge=1, le=52)


class Amount(BaseModel):
    id: str = Field(max_length=64)
    group: str = Field(max_length=200)
    amount: float = Field(gt=0, allow_inf_nan=False)


class AnomalyRequest(BaseModel):
    items: list[Amount] = Field(max_length=50_000)


class TrendRequest(BaseModel):
    points: list[Point] = Field(max_length=100_000)


class PaidInvoice(BaseModel):
    customer: str = Field(max_length=64)
    due: date
    paid: date


class OpenInvoice(BaseModel):
    id: str = Field(max_length=64)
    customer: str = Field(max_length=64)


class RiskRequest(BaseModel):
    paid: list[PaidInvoice] = Field(max_length=50_000)
    open: list[OpenInvoice] = Field(max_length=20_000)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "model_version": MODEL_VERSION, "versions": VERSIONS}


api = APIRouter(dependencies=[Depends(require_token)])


def _weekly(points: list[Point]) -> pd.Series:
    return weekly_net(pd.DataFrame([p.model_dump() for p in points], columns=["date", "net"]))


@api.post("/v1/forecast/cashflow")
@api.post("/forecast/cashflow", include_in_schema=False)  # address before versioning
def forecast_cashflow(req: ForecastRequest) -> dict:
    return {"model_version": VERSIONS["forecast"], **asdict(forecast(_weekly(req.points), req.horizon_weeks))}


@api.post("/v1/anomalies")
def detect_anomalies(req: AnomalyRequest) -> dict:
    i = req.items
    return {"model_version": VERSIONS["anomalies"], **anomalies([x.group for x in i], [x.id for x in i], [x.amount for x in i])}


@api.post("/v1/trend")
def weekly_trend(req: TrendRequest) -> dict:
    return {"model_version": VERSIONS["trend"], **trend(_weekly(req.points).tolist())}


@api.post("/v1/receivables-risk")
def late_payment_risk(req: RiskRequest) -> dict:
    return {"model_version": VERSIONS["receivables_risk"], **receivables_risk([(p.customer, p.due, p.paid) for p in req.paid], [(o.id, o.customer) for o in req.open])}


app.include_router(api)
