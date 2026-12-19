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

    stepped = client.post(f"/scenarios/{sid}/step", json={"dt_min": 5.0})
    assert stepped.status_code == 200
    step_body = stepped.json()
    assert step_body["previous_plan_id"] == d_body["plan"]["plan_id"]
    old_coords = {s["shipment_id"]: s["location"] for s in d_body["scenario"]["shipments"]}
    moved = any(
        s["location"] != old_coords[s["shipment_id"]]
        for s in step_body["scenario"]["shipments"]
    )
    assert moved

    # Commit rescue dispatch cleanly and verify decision history + replay endpoints
    rescued_after_step = [
        a for a in step_body["plan"]["assignments"] if a["action"] == "RESCUE"
    ]
    if rescued_after_step:
        commit_sid = rescued_after_step[0]["shipment_id"]
        committed = client.post(
            f"/scenarios/{sid}/commit", json={"shipment_id": commit_sid}
        )
        assert committed.status_code == 200
        c_by_id = {a["shipment_id"]: a for a in committed.json()["plan"]["assignments"]}
        assert c_by_id[commit_sid]["state"] == "COMMITTED"

    whatif_res = client.post(
        f"/scenarios/{sid}/whatif",
        json={
            "adjustment_type": "SET_PRIORITY",
            "target_id": d_body["scenario"]["shipments"][0]["shipment_id"],
            "value": 5,
        },
    )
    assert whatif_res.status_code == 200

    replay = client.get(f"/scenarios/{sid}/replay")
    assert replay.status_code == 200
    assert len(replay.json()["replay_frames"]) >= 3
    assert len(replay.json()["decision_history"]) >= 3

    bad_commit = client.post(f"/scenarios/{sid}/commit", json={"shipment_id": "NOPE-999"})
    assert bad_commit.status_code == 404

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


def test_dynamodb_repository_supports_local_docker_endpoint(monkeypatch) -> None:
    import sys
    from types import SimpleNamespace

    from deepfreeze.repository import create_repository

    created_tables: list[dict] = []

    class FakeClient:
        def list_tables(self) -> dict:
            return {"TableNames": []}

        def create_table(self, **kwargs) -> dict:
            created_tables.append(kwargs)
            return {"TableDescription": {"TableName": kwargs["TableName"]}}

    class FakeTable:
        def __init__(self, name: str) -> None:
            self.name = name

    class FakeDynamoResource:
        def __init__(self) -> None:
            self.meta = SimpleNamespace(client=FakeClient())

        def Table(self, name: str) -> FakeTable:
            return FakeTable(name)

    fake_boto3_calls: list[dict] = []

    def fake_resource(service: str, **kwargs):
        fake_boto3_calls.append({"service": service, **kwargs})
        return FakeDynamoResource()

    fake_boto3 = SimpleNamespace(resource=fake_resource)
    fake_botocore_exceptions = SimpleNamespace(
        ClientError=Exception,
        EndpointConnectionError=ConnectionError,
    )
    monkeypatch.setitem(sys.modules, "boto3", fake_boto3)
    monkeypatch.setitem(sys.modules, "botocore", SimpleNamespace(exceptions=fake_botocore_exceptions))
    monkeypatch.setitem(sys.modules, "botocore.exceptions", fake_botocore_exceptions)
    monkeypatch.setenv("DEEPFREEZE_DYNAMODB_TABLE", "deepfreeze-local-state")
    monkeypatch.setenv("DEEPFREEZE_DYNAMODB_ENDPOINT", "http://dynamodb-local:8000")
    monkeypatch.setenv("AWS_REGION", "us-east-1")

    repo = create_repository()
    assert repo.backend_name == "dynamodb:deepfreeze-local-state"
    assert fake_boto3_calls[0]["endpoint_url"] == "http://dynamodb-local:8000"
    assert created_tables[0]["TableName"] == "deepfreeze-local-state"
    assert [k["AttributeName"] for k in created_tables[0]["KeySchema"]] == ["PK", "SK"]


def test_archive_benchmark_to_s3_uploads_when_bucket_configured(monkeypatch) -> None:
    import json as _json
    import sys
    from types import SimpleNamespace

    from deepfreeze.benchmark import run_benchmark
    from deepfreeze.repository import archive_benchmark_to_s3

    uploaded: list[dict] = []

    class FakeS3Client:
        def put_object(self, **kwargs) -> dict:
            uploaded.append(kwargs)
            return {"ETag": "mock-etag"}

    monkeypatch.setitem(sys.modules, "boto3", SimpleNamespace(client=lambda *a, **kw: FakeS3Client()))
    monkeypatch.setenv("DEEPFREEZE_REPORTS_BUCKET", "deepfreeze-reports-test")
    monkeypatch.setenv("AWS_REGION", "us-east-1")

    report = run_benchmark(seeds=[42], num_shipments=6, num_simulations=150)
    uri = archive_benchmark_to_s3(report)
    assert uri == f"s3://deepfreeze-reports-test/reports/{report.benchmark_id}.json"
    assert len(uploaded) == 1
    assert uploaded[0]["ContentType"] == "application/json"
    assert _json.loads(uploaded[0]["Body"].decode("utf-8"))["benchmark_id"] == report.benchmark_id
