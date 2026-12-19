"""Persistence repository abstraction supporting local state and Amazon DynamoDB."""

from __future__ import annotations

import json
import os
import time
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

from deepfreeze.models import (
    BenchmarkReport,
    RescuePlan,
    RiskAssessment,
    Scenario,
)


class PlanBundle:
    """Stored operational state combining scenario snapshot, assessments, and rescue plan."""

    def __init__(
        self,
        scenario: Scenario,
        assessments: list[RiskAssessment],
        plan: RescuePlan,
        updated_at_iso: str | None = None,
    ) -> None:
        self.scenario = scenario
        self.assessments = assessments
        self.plan = plan
        self.updated_at_iso = updated_at_iso or datetime.now(timezone.utc).isoformat()

    def to_dict(self) -> dict[str, Any]:
        return {
            "scenario": self.scenario.model_dump(),
            "assessments": [a.model_dump() for a in self.assessments],
            "plan": self.plan.model_dump(),
            "updated_at_iso": self.updated_at_iso,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PlanBundle:
        return cls(
            scenario=Scenario.model_validate(data["scenario"]),
            assessments=[
                RiskAssessment.model_validate(a) for a in data["assessments"]
            ],
            plan=RescuePlan.model_validate(data["plan"]),
            updated_at_iso=data.get("updated_at_iso"),
        )


class StateRepository(ABC):
    """Abstract storage interface decoupled from DynamoDB or local disk."""

    @property
    @abstractmethod
    def backend_name(self) -> str:
        """Identify active storage backend."""

    @abstractmethod
    def save_bundle(self, bundle: PlanBundle) -> None:
        """Persist latest scenario, risk assessments, and rescue plan."""

    @abstractmethod
    def get_bundle(self, scenario_id: str) -> PlanBundle | None:
        """Retrieve latest bundle for scenario_id."""

    @abstractmethod
    def list_scenario_summaries(self) -> list[dict[str, Any]]:
        """Return lightweight metadata for stored scenarios."""

    @abstractmethod
    def save_benchmark(self, report: BenchmarkReport) -> None:
        """Persist latest reproducible benchmark report."""

    @abstractmethod
    def get_latest_benchmark(self) -> BenchmarkReport | None:
        """Retrieve most recently persisted benchmark report."""


class LocalStateRepository(StateRepository):
    """In-memory repository with optional JSON file persistence for local development."""

    def __init__(self, state_file: Path | None = None) -> None:
        self._bundles: dict[str, PlanBundle] = {}
        self._benchmark: BenchmarkReport | None = None
        self._state_file = state_file
        if self._state_file and self._state_file.exists():
            self._load()

    @property
    def backend_name(self) -> str:
        return "local-file" if self._state_file else "local-memory"

    def _load(self) -> None:
        assert self._state_file is not None
        raw = json.loads(self._state_file.read_text(encoding="utf-8"))
        for sid, payload in raw.get("bundles", {}).items():
            self._bundles[sid] = PlanBundle.from_dict(payload)
        if raw.get("benchmark"):
            self._benchmark = BenchmarkReport.model_validate(raw["benchmark"])

    def _flush(self) -> None:
        if self._state_file is None:
            return
        self._state_file.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "bundles": {sid: b.to_dict() for sid, b in self._bundles.items()},
            "benchmark": self._benchmark.model_dump() if self._benchmark else None,
        }
        self._state_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    def save_bundle(self, bundle: PlanBundle) -> None:
        self._bundles[bundle.scenario.scenario_id] = bundle
        self._flush()

    def get_bundle(self, scenario_id: str) -> PlanBundle | None:
        return self._bundles.get(scenario_id)

    def list_scenario_summaries(self) -> list[dict[str, Any]]:
        return [
            {
                "scenario_id": b.scenario.scenario_id,
                "name": b.scenario.name,
                "seed": b.scenario.seed,
                "shipments": len(b.scenario.shipments),
                "rescued_count": b.plan.rescued_count,
                "updated_at_iso": b.updated_at_iso,
            }
            for b in self._bundles.values()
        ]

    def save_benchmark(self, report: BenchmarkReport) -> None:
        self._benchmark = report
        self._flush()
        archive_benchmark_to_s3(report)

    def get_latest_benchmark(self) -> BenchmarkReport | None:
        return self._benchmark


def _to_dynamodb_value(obj: Any) -> Any:
    """Recursively convert floats to Decimal for Amazon DynamoDB compatibility."""
    if isinstance(obj, float):
        return Decimal(str(obj))
    if isinstance(obj, dict):
        return {k: _to_dynamodb_value(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_to_dynamodb_value(v) for v in obj]
    return obj


def _from_dynamodb_value(obj: Any) -> Any:
    """Recursively convert DynamoDB Decimals back to native float/int."""
    if isinstance(obj, Decimal):
        return int(obj) if obj % 1 == 0 else float(obj)
    if isinstance(obj, dict):
        return {k: _from_dynamodb_value(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_from_dynamodb_value(v) for v in obj]
    return obj


class DynamoDBRepository(StateRepository):
    """Single-table Amazon DynamoDB persistence for serverless AWS and local Docker."""

    def __init__(
        self,
        table_name: str,
        region_name: str | None = None,
        endpoint_url: str | None = None,
    ) -> None:
        import boto3  # Imported lazily so local dev runs without boto3 installed

        self._table_name = table_name
        self._endpoint_url = endpoint_url
        resource_kwargs: dict[str, Any] = {"region_name": region_name}
        if endpoint_url:
            resource_kwargs["endpoint_url"] = endpoint_url
        dynamodb = boto3.resource("dynamodb", **resource_kwargs)
        if endpoint_url:
            self._ensure_local_table(dynamodb, table_name)
        self._table = dynamodb.Table(table_name)

    @staticmethod
    def _ensure_local_table(dynamodb: Any, table_name: str) -> None:
        """Create the single-table schema on local DynamoDB (Docker) if missing."""
        from botocore.exceptions import ClientError, EndpointConnectionError

        for attempt in range(8):
            try:
                client = dynamodb.meta.client
                existing = client.list_tables().get("TableNames", [])
                if table_name in existing:
                    return
                client.create_table(
                    TableName=table_name,
                    BillingMode="PAY_PER_REQUEST",
                    AttributeDefinitions=[
                        {"AttributeName": "PK", "AttributeType": "S"},
                        {"AttributeName": "SK", "AttributeType": "S"},
                    ],
                    KeySchema=[
                        {"AttributeName": "PK", "KeyType": "HASH"},
                        {"AttributeName": "SK", "KeyType": "RANGE"},
                    ],
                )
                return
            except ClientError as exc:
                if exc.response.get("Error", {}).get("Code") == "ResourceInUseException":
                    return
                raise
            except (EndpointConnectionError, OSError):
                if attempt == 7:
                    raise
                time.sleep(1.0)

    @property
    def backend_name(self) -> str:
        return f"dynamodb:{self._table_name}"

    def save_bundle(self, bundle: PlanBundle) -> None:
        sid = bundle.scenario.scenario_id
        item = _to_dynamodb_value(
            {
                "PK": f"SCN#{sid}",
                "SK": "LATEST",
                "entity_type": "SCENARIO_BUNDLE",
                "scenario_id": sid,
                "name": bundle.scenario.name,
                "seed": bundle.scenario.seed,
                "shipments_count": len(bundle.scenario.shipments),
                "rescued_count": bundle.plan.rescued_count,
                "updated_at_iso": bundle.updated_at_iso,
                "payload": bundle.to_dict(),
            }
        )
        self._table.put_item(Item=item)

    def get_bundle(self, scenario_id: str) -> PlanBundle | None:
        resp = self._table.get_item(Key={"PK": f"SCN#{scenario_id}", "SK": "LATEST"})
        item = resp.get("Item")
        if not item:
            return None
        payload = _from_dynamodb_value(item["payload"])
        return PlanBundle.from_dict(payload)

    def list_scenario_summaries(self) -> list[dict[str, Any]]:
        from boto3.dynamodb.conditions import Attr

        resp = self._table.scan(
            FilterExpression=Attr("entity_type").eq("SCENARIO_BUNDLE"),
            ProjectionExpression="scenario_id, #n, seed, shipments_count, rescued_count, updated_at_iso",
            ExpressionAttributeNames={"#n": "name"},
        )
        items = _from_dynamodb_value(resp.get("Items", []))
        return [
            {
                "scenario_id": it["scenario_id"],
                "name": it["name"],
                "seed": it["seed"],
                "shipments": it["shipments_count"],
                "rescued_count": it["rescued_count"],
                "updated_at_iso": it["updated_at_iso"],
            }
            for it in items
        ]

    def save_benchmark(self, report: BenchmarkReport) -> None:
        item = _to_dynamodb_value(
            {
                "PK": "BENCHMARK",
                "SK": "LATEST",
                "entity_type": "BENCHMARK",
                "payload": report.model_dump(),
            }
        )
        self._table.put_item(Item=item)
        archive_benchmark_to_s3(report)

    def get_latest_benchmark(self) -> BenchmarkReport | None:
        resp = self._table.get_item(Key={"PK": "BENCHMARK", "SK": "LATEST"})
        item = resp.get("Item")
        if not item:
            return None
        return BenchmarkReport.model_validate(_from_dynamodb_value(item["payload"]))


def archive_benchmark_to_s3(report: BenchmarkReport) -> str | None:
    """Persist benchmark JSON report to Amazon S3 when DEEPFREEZE_REPORTS_BUCKET is set."""
    bucket = os.getenv("DEEPFREEZE_REPORTS_BUCKET", "").strip()
    if not bucket:
        return None
    import boto3

    key = f"reports/{report.benchmark_id}.json"
    client = boto3.client("s3", region_name=os.getenv("AWS_REGION"))
    client.put_object(
        Bucket=bucket,
        Key=key,
        Body=report.model_dump_json(indent=2).encode("utf-8"),
        ContentType="application/json",
    )
    return f"s3://{bucket}/{key}"


def create_repository() -> StateRepository:
    """Create DynamoDB repository when configured, otherwise local file persistence."""
    table_name = os.getenv("DEEPFREEZE_DYNAMODB_TABLE", "").strip()
    if table_name:
        endpoint_url = os.getenv("DEEPFREEZE_DYNAMODB_ENDPOINT", "").strip() or None
        return DynamoDBRepository(
            table_name=table_name,
            region_name=os.getenv("AWS_REGION"),
            endpoint_url=endpoint_url,
        )
    local_path = os.getenv("DEEPFREEZE_LOCAL_STATE_PATH", "").strip()
    if local_path:
        return LocalStateRepository(Path(local_path))
    return LocalStateRepository(Path(".deepfreeze_state.json"))
