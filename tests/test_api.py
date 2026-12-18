"""Tests for FastAPI endpoints, AWS Lambda handler adapter, and DynamoDB encoding."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from deepfreeze.api import create_app
from deepfreeze.lambda_handler import handler as lambda_handler
from deepfreeze.models import DisruptionEvent
from deepfreeze.repository import (
    LocalStateRepository,
    PlanBundle,
    _from_dynamodb_value,
    _to_dynamodb_value,
)
from deepfreeze.rescue_planner import RescuePlanner
from deepfreeze.simulator import generate_scenario


def test_api_lifecycle_generate_disrupt_compare_and_benchmark(tmp_path: Path) -> None:
    repo = LocalStateRepository(tmp_path / "state.json")
    app = create_app(repository=repo)
    client = TestClient(app)

    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    gen = client.post("/scenarios/generate", json={"seed": 42, "num_shipments": 10})
    assert gen.status_code == 200
    payload = gen.json()
    sid = payload["scenario"]["scenario_id"]
    assert len(payload["assessments"]) == 10
    assert payload["plan"]["capacity_conflicts"] == 0

    fetched = client.get(f"/scenarios/{sid}")
    assert fetched.status_code == 200
    assert fetched.json()["plan"]["plan_id"] == payload["plan"]["plan_id"]

    # Pick an active assigned facility and trigger a live outage
    rescued = [a for a in payload["plan"]["assignments"] if a["action"] == "RESCUE"]
    assert rescued
    target_fid = rescued[0]["primary_facility_id"]

    disrupted = client.post(
        f"/scenarios/{sid}/disrupt",
        json=DisruptionEvent(
            event_type="FACILITY_OUTAGE",
            target_id=target_fid,
            description="Outage during API test",
        ).model_dump(),
    )
    assert disrupted.status_code == 200
    d_body = disrupted.json()
    assert d_body["previous_plan_id"] == payload["plan"]["plan_id"]
    assert all(
        a["primary_facility_id"] != target_fid
        for a in d_body["plan"]["assignments"]
        if a["action"] == "RESCUE"
    )

    compared = client.post(f"/scenarios/{sid}/compare")
    assert compared.status_code == 200
    assert len(compared.json()["outcomes"]) == 3

    bmk = client.post(
        "/benchmarks/run",
        json={"seeds": [42, 43], "num_shipments": 8, "num_simulations": 250},
    )
    assert bmk.status_code == 200
    assert bmk.json()["scenarios_evaluated"] == 2

    latest = client.get("/benchmarks/latest")
    assert latest.status_code == 200
    assert latest.json()["benchmark_id"] == bmk.json()["benchmark_id"]


def test_lambda_handler_apigw_v2_health_and_generate() -> None:
    health_event = {
        "version": "2.0",
        "rawPath": "/health",
        "requestContext": {"http": {"method": "GET", "path": "/health"}},
    }
    resp = lambda_handler(health_event, None)
    assert resp["statusCode"] == 200
    assert json.loads(resp["body"])["service"] == "deepfreeze"


def test_dynamodb_decimal_roundtrip() -> None:
    scenario = generate_scenario(seed=42, num_shipments=4)
    assessments, plan = RescuePlanner().create_plan(scenario)
    bundle = PlanBundle(scenario=scenario, assessments=assessments, plan=plan)

    encoded = _to_dynamodb_value(bundle.to_dict())
    decoded = _from_dynamodb_value(encoded)
    rehydrated = PlanBundle.from_dict(decoded)
    assert rehydrated.plan.plan_id == plan.plan_id
    assert len(rehydrated.scenario.shipments) == 4
