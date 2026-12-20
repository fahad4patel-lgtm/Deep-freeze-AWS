"""Multi-organisation cold-chain onboarding, auth, CSV import, and isolated storage."""

from __future__ import annotations

import base64
import csv
import hashlib
import hmac
import io
import json
import os
import secrets
import threading
import uuid
from abc import ABC, abstractmethod
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from deepfreeze.models import (
    CargoType,
    Facility,
    GeoPoint,
    RescuePlan,
    RiskAssessment,
    Scenario,
    SensorStatus,
    Shipment,
    TelemetryReading,
)

# ---------------------------------------------------------------------------
# Auth & Cryptography Helpers (stdlib only — zero external paid dependencies)
# ---------------------------------------------------------------------------

_PBKDF2_ITERATIONS = 120_000
_EPHEMERAL_SECRET = secrets.token_urlsafe(32)


def _auth_secret() -> bytes:
    configured = os.getenv("DEEPFREEZE_AUTH_SECRET", "").strip()
    return (configured or _EPHEMERAL_SECRET).encode("utf-8")


def hash_password(password: str, salt_hex: str | None = None) -> tuple[str, str]:
    """Return (salt_hex, pbkdf2_sha256_hex) for a user password."""
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    derived = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, _PBKDF2_ITERATIONS
    )
    return salt.hex(), derived.hex()


def verify_password(password: str, salt_hex: str, expected_hash_hex: str) -> bool:
    """Constant-time password verification."""
    _, computed = hash_password(password, salt_hex=salt_hex)
    return hmac.compare_digest(computed, expected_hash_hex)


def generate_api_key() -> tuple[str, str]:
    """Generate (raw_api_key, sha256_hash) for external IoT/REST ingestion."""
    raw = f"dfk_{secrets.token_urlsafe(24)}"
    return raw, hash_api_key(raw)


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.strip().encode("utf-8")).hexdigest()


def issue_session_token(org_id: str, email: str, hours: int = 24) -> str:
    """Create a signed HMAC-SHA256 bearer token scoped strictly to `org_id`."""
    exp = int((datetime.now(timezone.utc) + timedelta(hours=hours)).timestamp())
    payload = json.dumps({"org_id": org_id, "email": email, "exp": exp}, separators=(",", ":")).encode("utf-8")
    b64_payload = base64.urlsafe_b64encode(payload).rstrip(b"=").decode("ascii")
    sig = hmac.new(_auth_secret(), b64_payload.encode("ascii"), hashlib.sha256).digest()
    b64_sig = base64.urlsafe_b64encode(sig).rstrip(b"=").decode("ascii")
    return f"{b64_payload}.{b64_sig}"


def verify_session_token(token: str) -> dict[str, Any] | None:
    """Verify HMAC signature and expiry, returning token claims or None."""
    try:
        parts = token.strip().split(".")
        if len(parts) != 2:
            return None
        b64_payload, b64_sig = parts
        expected_sig = hmac.new(
            _auth_secret(), b64_payload.encode("ascii"), hashlib.sha256
        ).digest()
        expected_b64 = base64.urlsafe_b64encode(expected_sig).rstrip(b"=").decode("ascii")
        if not hmac.compare_digest(b64_sig, expected_b64):
            return None
        padding = "=" * (-len(b64_payload) % 4)
        claims = json.loads(base64.urlsafe_b64decode(b64_payload + padding).decode("utf-8"))
        if int(claims.get("exp", 0)) < int(datetime.now(timezone.utc).timestamp()):
            return None
        if not claims.get("org_id"):
            return None
        return claims
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Multi-Organisation Pydantic Models
# ---------------------------------------------------------------------------

class Organisation(BaseModel):
    org_id: str
    company_name: str
    industry: str = "Pharmaceuticals & Biologics"
    country: str = "United States"
    operating_regions: list[str] = Field(default_factory=list)
    fleet_size: str = "11-50"
    contact_name: str = ""
    contact_email: str
    contact_phone: str = ""
    password_salt: str
    password_hash: str
    api_key_hash: str
    api_key_prefix: str
    is_demo: bool = False
    activated: bool = False
    created_at_iso: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class OrganisationPublic(BaseModel):
    org_id: str
    company_name: str
    industry: str
    country: str
    operating_regions: list[str]
    fleet_size: str
    contact_name: str
    contact_email: str
    contact_phone: str
    api_key_prefix: str
    is_demo: bool
    activated: bool
    created_at_iso: str
    facility_count: int = 0
    shipment_count: int = 0

    @classmethod
    def from_org(cls, org: Organisation, facility_count: int = 0, shipment_count: int = 0) -> "OrganisationPublic":
        return cls(
            org_id=org.org_id,
            company_name=org.company_name,
            industry=org.industry,
            country=org.country,
            operating_regions=org.operating_regions,
            fleet_size=org.fleet_size,
            contact_name=org.contact_name,
            contact_email=org.contact_email,
            contact_phone=org.contact_phone,
            api_key_prefix=org.api_key_prefix,
            is_demo=org.is_demo,
            activated=org.activated,
            created_at_iso=org.created_at_iso,
            facility_count=facility_count,
            shipment_count=shipment_count,
        )


class RegisterOrgRequest(BaseModel):
    company_name: str = Field(..., min_length=2, max_length=120)
    industry: str = Field("Pharmaceuticals & Biologics", max_length=80)
    country: str = Field("United States", max_length=80)
    operating_regions: list[str] = Field(default_factory=list)
    fleet_size: str = Field("11-50", max_length=40)
    contact_name: str = Field("", max_length=80)
    contact_email: str = Field(..., min_length=5, max_length=120)
    contact_phone: str = Field("", max_length=40)
    password: str = Field(..., min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=1, max_length=128)


class AuthSessionResponse(BaseModel):
    organisation: OrganisationPublic
    session_token: str
    api_key: str | None = None  # Returned ONLY on registration / rotation


class OrgFacilityCreate(BaseModel):
    facility_id: str | None = None
    name: str = Field(..., min_length=2, max_length=100)
    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    supported_cargo_types: list[CargoType] = Field(
        default_factory=lambda: [CargoType.BIOLOGICS_CHILLED, CargoType.VACCINES_REFRIGERATED]
    )
    min_storage_temp_c: float = -30.0
    max_storage_temp_c: float = 10.0
    total_capacity: int = Field(..., ge=1, le=500)
    occupied_capacity: int = Field(0, ge=0, le=500)
    operational: bool = True
    handling_cost_usd: float = Field(1200.0, ge=0.0)
    cooling_reliability: float = Field(0.98, ge=0.0, le=1.0)


class OrgFacilityUpdate(BaseModel):
    name: str | None = None
    lat: float | None = Field(None, ge=-90.0, le=90.0)
    lon: float | None = Field(None, ge=-180.0, le=180.0)
    supported_cargo_types: list[CargoType] | None = None
    min_storage_temp_c: float | None = None
    max_storage_temp_c: float | None = None
    total_capacity: int | None = Field(None, ge=0, le=500)
    occupied_capacity: int | None = Field(None, ge=0, le=500)
    operational: bool | None = None
    handling_cost_usd: float | None = Field(None, ge=0.0)
    cooling_reliability: float | None = Field(None, ge=0.0, le=1.0)


class OrgShipmentCreate(BaseModel):
    shipment_id: str | None = None
    name: str = Field(..., min_length=1, max_length=120)
    cargo_type: CargoType = CargoType.BIOLOGICS_CHILLED
    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    dest_lat: float = Field(..., ge=-90.0, le=90.0)
    dest_lon: float = Field(..., ge=-180.0, le=180.0)
    eta_destination_min: float = Field(120.0, gt=0.0, le=10080.0)
    speed_kmh: float = Field(65.0, gt=0.0, le=160.0)
    min_temp_c: float = 2.0
    max_temp_c: float = 8.0
    target_temp_c: float = 5.0
    cargo_value_usd: float = Field(50000.0, ge=0.0)
    priority: int = Field(3, ge=1, le=5)
    sensor_status: SensorStatus = SensorStatus.NOMINAL
    sensor_noise_std_c: float = Field(0.25, ge=0.0)
    sensor_staleness_min: float = Field(0.0, ge=0.0)
    ambient_temp_c: float = 30.0
    current_temp_c: float | None = None  # None preserves missing reading honestly!


class ShipmentCsvImportRequest(BaseModel):
    csv_text: str = Field(..., min_length=1, max_length=500_000)
    column_mapping: dict[str, str] = Field(default_factory=dict)


class CsvImportReport(BaseModel):
    imported_count: int
    skipped_count: int
    errors: list[str] = Field(default_factory=list)
    imported_ids: list[str] = Field(default_factory=list)


class TelemetryIngestRequest(BaseModel):
    shipment_id: str = Field(..., min_length=1, max_length=64)
    timestamp_min: float | None = None
    observed_temp_c: float | None = None  # Missing sensor reading stays None
    lat: float | None = Field(None, ge=-90.0, le=90.0)
    lon: float | None = Field(None, ge=-180.0, le=180.0)
    sensor_status: SensorStatus | None = None
    sensor_staleness_min: float | None = Field(None, ge=0.0)


class TelemetryCsvImportRequest(BaseModel):
    csv_text: str = Field(..., min_length=1, max_length=500_000)


class OrgActivationSummary(BaseModel):
    valid: bool
    warnings: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)
    operational_facilities: int
    total_open_bays: int
    shipments_evaluated: int
    missing_sensor_shipments: int


class OrgWorkspaceState(BaseModel):
    organisation: OrganisationPublic
    scenario: Scenario
    assessments: list[RiskAssessment]
    plan: RescuePlan
    activation: OrgActivationSummary
    updated_at_iso: str


# ---------------------------------------------------------------------------
# CSV Parsing & Mapping Utilities (Preserves Missing Sensor Data Honestly)
# ---------------------------------------------------------------------------

def _norm_col(name: str) -> str:
    return name.strip().lower().replace(" ", "_").replace("-", "_")


def _parse_optional_float(raw: Any) -> float | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if s == "" or s.lower() in {"null", "none", "na", "n/a", "missing", "-"}:
        return None
    return float(s)


def _parse_cargo_type(raw: Any) -> CargoType:
    if raw is None or str(raw).strip() == "":
        return CargoType.BIOLOGICS_CHILLED
    val = str(raw).strip().upper().replace(" ", "_").replace("-", "_")
    aliases = {
        "MRNA": CargoType.MRNA_ULTRA_COLD,
        "ULTRA_COLD": CargoType.MRNA_ULTRA_COLD,
        "VACCINE": CargoType.VACCINES_REFRIGERATED,
        "VACCINES": CargoType.VACCINES_REFRIGERATED,
        "BIOLOGIC": CargoType.BIOLOGICS_CHILLED,
        "BIOLOGICS": CargoType.BIOLOGICS_CHILLED,
        "PLASMA": CargoType.FROZEN_PLASMA,
        "FROZEN": CargoType.FROZEN_PLASMA,
        "PERISHABLE": CargoType.FRESH_PERISHABLES,
        "PERISHABLES": CargoType.FRESH_PERISHABLES,
        "FOOD": CargoType.FRESH_PERISHABLES,
    }
    if val in aliases:
        return aliases[val]
    return CargoType(val)


def parse_shipments_csv(
    csv_text: str, column_mapping: dict[str, str] | None = None
) -> tuple[list[Shipment], list[str]]:
    """Parse CSV text into validated Pydantic Shipment models with explicit missing-sensor handling."""
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    if not reader.fieldnames:
        return [], ["CSV header row is missing."]

    mapping = {_norm_col(k): _norm_col(v) for k, v in (column_mapping or {}).items() if v}

    def get_val(row: dict[str, Any], field: str, default: Any = None) -> Any:
        # Look up mapped column first, then direct column name
        mapped_header = mapping.get(field)
        norm_row = {_norm_col(k): v for k, v in row.items() if k is not None}
        if mapped_header and mapped_header in norm_row:
            val = norm_row[mapped_header]
            if val is not None and str(val).strip() != "":
                return val
        if field in norm_row:
            val = norm_row[field]
            if val is not None and str(val).strip() != "":
                return val
        return default

    shipments: list[Shipment] = []
    errors: list[str] = []

    for idx, row in enumerate(reader, start=2):
        try:
            sid = str(get_val(row, "shipment_id") or f"SHP-{uuid.uuid4().hex[:6].upper()}").strip()
            name = str(get_val(row, "name") or f"Shipment {sid}").strip()
            cargo_type = _parse_cargo_type(get_val(row, "cargo_type", "BIOLOGICS_CHILLED"))
            lat = float(get_val(row, "lat"))
            lon = float(get_val(row, "lon"))
            dest_lat = float(get_val(row, "dest_lat"))
            dest_lon = float(get_val(row, "dest_lon"))
            eta_min = float(get_val(row, "eta_destination_min", 120.0))
            speed_kmh = float(get_val(row, "speed_kmh", 65.0))
            min_t = float(get_val(row, "min_temp_c", 2.0))
            max_t = float(get_val(row, "max_temp_c", 8.0))
            target_t = float(get_val(row, "target_temp_c", (min_t + max_t) / 2.0))
            val_usd = float(get_val(row, "cargo_value_usd", 50000.0))
            prio = int(float(get_val(row, "priority", 3)))
            ambient = float(get_val(row, "ambient_temp_c", 30.0))
            temp_now = _parse_optional_float(get_val(row, "current_temp_c"))

            raw_status = str(get_val(row, "sensor_status", "") or "").strip().upper()
            if temp_now is None:
                sensor_status = SensorStatus.DISCONNECTED
                staleness = float(get_val(row, "sensor_staleness_min", 15.0))
                history = [TelemetryReading(timestamp_min=0.0, observed_temp_c=None)]
            else:
                sensor_status = SensorStatus(raw_status) if raw_status in SensorStatus._value2member_map_ else SensorStatus.NOMINAL
                staleness = float(get_val(row, "sensor_staleness_min", 0.0))
                history = [TelemetryReading(timestamp_min=0.0, observed_temp_c=temp_now)]

            shipments.append(
                Shipment(
                    shipment_id=sid,
                    name=name,
                    cargo_type=cargo_type,
                    location=GeoPoint(lat=lat, lon=lon),
                    destination=GeoPoint(lat=dest_lat, lon=dest_lon),
                    eta_destination_min=eta_min,
                    speed_kmh=speed_kmh,
                    min_temp_c=min_t,
                    max_temp_c=max_t,
                    target_temp_c=target_t,
                    cargo_value_usd=val_usd,
                    priority=prio,
                    sensor_status=sensor_status,
                    sensor_noise_std_c=0.25,
                    sensor_staleness_min=staleness,
                    ambient_temp_c=ambient,
                    telemetry_history=history,
                    ground_truth=None,  # Real customer data NEVER uses fake ground truth
                )
            )
        except Exception as exc:
            errors.append(f"Row {idx}: {exc}")

    return shipments, errors


def parse_telemetry_csv(csv_text: str) -> tuple[list[TelemetryIngestRequest], list[str]]:
    """Parse telemetry CSV rows while strictly preserving missing temperatures as None."""
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    if not reader.fieldnames:
        return [], ["CSV header row is missing."]

    items: list[TelemetryIngestRequest] = []
    errors: list[str] = []
    for idx, row in enumerate(reader, start=2):
        norm = {_norm_col(k): v for k, v in row.items() if k is not None}
        try:
            sid = str(norm.get("shipment_id", "")).strip()
            if not sid:
                raise ValueError("Missing shipment_id")
            raw_status = str(norm.get("sensor_status", "") or "").strip().upper()
            sensor_status = (
                SensorStatus(raw_status)
                if raw_status in SensorStatus._value2member_map_
                else None
            )
            items.append(
                TelemetryIngestRequest(
                    shipment_id=sid,
                    timestamp_min=_parse_optional_float(norm.get("timestamp_min")),
                    observed_temp_c=_parse_optional_float(norm.get("observed_temp_c") or norm.get("temp_c")),
                    lat=_parse_optional_float(norm.get("lat")),
                    lon=_parse_optional_float(norm.get("lon")),
                    sensor_status=sensor_status,
                    sensor_staleness_min=_parse_optional_float(norm.get("sensor_staleness_min")),
                )
            )
        except Exception as exc:
            errors.append(f"Row {idx}: {exc}")
    return items, errors


# ---------------------------------------------------------------------------
# Organisation-Scoped Repository Abstraction (Local JSON + AWS DynamoDB)
# ---------------------------------------------------------------------------

def _to_ddb(obj: Any) -> Any:
    if isinstance(obj, float):
        return Decimal(str(obj))
    if isinstance(obj, dict):
        return {k: _to_ddb(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_to_ddb(v) for v in obj]
    return obj


def _from_ddb(obj: Any) -> Any:
    if isinstance(obj, Decimal):
        return int(obj) if obj % 1 == 0 else float(obj)
    if isinstance(obj, dict):
        return {k: _from_ddb(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_from_ddb(v) for v in obj]
    return obj


class OrgRepository(ABC):
    @abstractmethod
    def save_org(self, org: Organisation) -> None: ...

    @abstractmethod
    def get_org(self, org_id: str) -> Organisation | None: ...

    @abstractmethod
    def get_org_by_email(self, email: str) -> Organisation | None: ...

    @abstractmethod
    def get_org_by_api_key_hash(self, key_hash: str) -> Organisation | None: ...

    @abstractmethod
    def save_facility(self, org_id: str, facility: Facility) -> None: ...

    @abstractmethod
    def list_facilities(self, org_id: str) -> list[Facility]: ...

    @abstractmethod
    def get_facility(self, org_id: str, facility_id: str) -> Facility | None: ...

    @abstractmethod
    def save_shipment(self, org_id: str, shipment: Shipment) -> None: ...

    @abstractmethod
    def list_shipments(self, org_id: str) -> list[Shipment]: ...

    @abstractmethod
    def get_shipment(self, org_id: str, shipment_id: str) -> Shipment | None: ...

    @abstractmethod
    def save_workspace(self, org_id: str, state: dict[str, Any]) -> None: ...

    @abstractmethod
    def get_workspace(self, org_id: str) -> dict[str, Any] | None: ...


class LocalOrgRepository(OrgRepository):
    """Thread-safe local JSON repository with strict org_id partitioning."""

    def __init__(self, state_file: Path | None = None) -> None:
        self._lock = threading.RLock()
        self._state_file = state_file
        self._orgs: dict[str, dict[str, Any]] = {}
        self._email_index: dict[str, str] = {}
        self._apikey_index: dict[str, str] = {}
        self._facilities: dict[str, dict[str, dict[str, Any]]] = {}
        self._shipments: dict[str, dict[str, dict[str, Any]]] = {}
        self._workspaces: dict[str, dict[str, Any]] = {}
        if self._state_file and self._state_file.exists():
            self._load()

    def _load(self) -> None:
        assert self._state_file is not None
        with self._lock:
            raw = json.loads(self._state_file.read_text(encoding="utf-8"))
            self._orgs = raw.get("orgs", {})
            self._email_index = raw.get("email_index", {})
            self._apikey_index = raw.get("apikey_index", {})
            self._facilities = raw.get("facilities", {})
            self._shipments = raw.get("shipments", {})
            self._workspaces = raw.get("workspaces", {})

    def _flush(self) -> None:
        if self._state_file is None:
            return
        with self._lock:
            self._state_file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._state_file.with_suffix(".tmp")
            tmp.write_text(
                json.dumps(
                    {
                        "orgs": self._orgs,
                        "email_index": self._email_index,
                        "apikey_index": self._apikey_index,
                        "facilities": self._facilities,
                        "shipments": self._shipments,
                        "workspaces": self._workspaces,
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
            os.replace(tmp, self._state_file)

    def save_org(self, org: Organisation) -> None:
        with self._lock:
            self._orgs[org.org_id] = org.model_dump()
            self._email_index[org.contact_email.lower()] = org.org_id
            self._apikey_index[org.api_key_hash] = org.org_id
            self._flush()

    def get_org(self, org_id: str) -> Organisation | None:
        with self._lock:
            raw = self._orgs.get(org_id)
            return Organisation.model_validate(raw) if raw else None

    def get_org_by_email(self, email: str) -> Organisation | None:
        with self._lock:
            oid = self._email_index.get(email.strip().lower())
            return self.get_org(oid) if oid else None

    def get_org_by_api_key_hash(self, key_hash: str) -> Organisation | None:
        with self._lock:
            oid = self._apikey_index.get(key_hash)
            return self.get_org(oid) if oid else None

    def save_facility(self, org_id: str, facility: Facility) -> None:
        with self._lock:
            self._facilities.setdefault(org_id, {})[facility.facility_id] = facility.model_dump()
            self._flush()

    def list_facilities(self, org_id: str) -> list[Facility]:
        with self._lock:
            return [
                Facility.model_validate(v)
                for v in self._facilities.get(org_id, {}).values()
            ]

    def get_facility(self, org_id: str, facility_id: str) -> Facility | None:
        with self._lock:
            raw = self._facilities.get(org_id, {}).get(facility_id)
            return Facility.model_validate(raw) if raw else None

    def save_shipment(self, org_id: str, shipment: Shipment) -> None:
        with self._lock:
            self._shipments.setdefault(org_id, {})[shipment.shipment_id] = shipment.model_dump()
            self._flush()

    def list_shipments(self, org_id: str) -> list[Shipment]:
        with self._lock:
            return [
                Shipment.model_validate(v)
                for v in self._shipments.get(org_id, {}).values()
            ]

    def get_shipment(self, org_id: str, shipment_id: str) -> Shipment | None:
        with self._lock:
            raw = self._shipments.get(org_id, {}).get(shipment_id)
            return Shipment.model_validate(raw) if raw else None

    def save_workspace(self, org_id: str, state: dict[str, Any]) -> None:
        with self._lock:
            self._workspaces[org_id] = state
            self._flush()

    def get_workspace(self, org_id: str) -> dict[str, Any] | None:
        with self._lock:
            return self._workspaces.get(org_id)


class DynamoDBOrgRepository(OrgRepository):
    """Single-table DynamoDB repository reusing existing DeepfreezeTable (PK/SK)."""

    def __init__(
        self,
        table_name: str,
        region_name: str | None = None,
        endpoint_url: str | None = None,
    ) -> None:
        import boto3

        kwargs: dict[str, Any] = {"region_name": region_name}
        if endpoint_url:
            kwargs["endpoint_url"] = endpoint_url
        self._table = boto3.resource("dynamodb", **kwargs).Table(table_name)

    def save_org(self, org: Organisation) -> None:
        self._table.put_item(
            Item=_to_ddb(
                {
                    "PK": f"ORG#{org.org_id}",
                    "SK": "PROFILE",
                    "entity_type": "ORG_PROFILE",
                    "payload": org.model_dump(),
                }
            )
        )
        self._table.put_item(
            Item={
                "PK": f"EMAIL#{org.contact_email.lower()}",
                "SK": "ORG",
                "org_id": org.org_id,
            }
        )
        self._table.put_item(
            Item={
                "PK": f"APIKEY#{org.api_key_hash}",
                "SK": "ORG",
                "org_id": org.org_id,
            }
        )

    def get_org(self, org_id: str) -> Organisation | None:
        item = self._table.get_item(Key={"PK": f"ORG#{org_id}", "SK": "PROFILE"}).get("Item")
        if not item:
            return None
        return Organisation.model_validate(_from_ddb(item["payload"]))

    def get_org_by_email(self, email: str) -> Organisation | None:
        item = self._table.get_item(Key={"PK": f"EMAIL#{email.strip().lower()}", "SK": "ORG"}).get("Item")
        if not item:
            return None
        return self.get_org(item["org_id"])

    def get_org_by_api_key_hash(self, key_hash: str) -> Organisation | None:
        item = self._table.get_item(Key={"PK": f"APIKEY#{key_hash}", "SK": "ORG"}).get("Item")
        if not item:
            return None
        return self.get_org(item["org_id"])

    def _query_prefix(self, org_id: str, prefix: str) -> list[dict[str, Any]]:
        from boto3.dynamodb.conditions import Key

        resp = self._table.query(
            KeyConditionExpression=Key("PK").eq(f"ORG#{org_id}") & Key("SK").begins_with(prefix)
        )
        return [_from_ddb(item["payload"]) for item in resp.get("Items", [])]

    def save_facility(self, org_id: str, facility: Facility) -> None:
        self._table.put_item(
            Item=_to_ddb(
                {
                    "PK": f"ORG#{org_id}",
                    "SK": f"FAC#{facility.facility_id}",
                    "entity_type": "ORG_FACILITY",
                    "payload": facility.model_dump(),
                }
            )
        )

    def list_facilities(self, org_id: str) -> list[Facility]:
        return [Facility.model_validate(p) for p in self._query_prefix(org_id, "FAC#")]

    def get_facility(self, org_id: str, facility_id: str) -> Facility | None:
        item = self._table.get_item(Key={"PK": f"ORG#{org_id}", "SK": f"FAC#{facility_id}"}).get("Item")
        return Facility.model_validate(_from_ddb(item["payload"])) if item else None

    def save_shipment(self, org_id: str, shipment: Shipment) -> None:
        self._table.put_item(
            Item=_to_ddb(
                {
                    "PK": f"ORG#{org_id}",
                    "SK": f"SHP#{shipment.shipment_id}",
                    "entity_type": "ORG_SHIPMENT",
                    "payload": shipment.model_dump(),
                }
            )
        )

    def list_shipments(self, org_id: str) -> list[Shipment]:
        return [Shipment.model_validate(p) for p in self._query_prefix(org_id, "SHP#")]

    def get_shipment(self, org_id: str, shipment_id: str) -> Shipment | None:
        item = self._table.get_item(Key={"PK": f"ORG#{org_id}", "SK": f"SHP#{shipment_id}"}).get("Item")
        return Shipment.model_validate(_from_ddb(item["payload"])) if item else None

    def save_workspace(self, org_id: str, state: dict[str, Any]) -> None:
        self._table.put_item(
            Item=_to_ddb(
                {
                    "PK": f"ORG#{org_id}",
                    "SK": "PLAN#LATEST",
                    "entity_type": "ORG_WORKSPACE",
                    "payload": state,
                }
            )
        )

    def get_workspace(self, org_id: str) -> dict[str, Any] | None:
        item = self._table.get_item(Key={"PK": f"ORG#{org_id}", "SK": "PLAN#LATEST"}).get("Item")
        return _from_ddb(item["payload"]) if item else None


def create_org_repository() -> OrgRepository:
    table_name = os.getenv("DEEPFREEZE_DYNAMODB_TABLE", "").strip()
    if table_name:
        return DynamoDBOrgRepository(
            table_name=table_name,
            region_name=os.getenv("AWS_REGION"),
            endpoint_url=os.getenv("DEEPFREEZE_DYNAMODB_ENDPOINT", "").strip() or None,
        )
    local_path = os.getenv("DEEPFREEZE_ORGS_STATE_PATH", "").strip()
    return LocalOrgRepository(Path(local_path) if local_path else Path(".deepfreeze_orgs.json"))


def ensure_demo_org_seeded(org_repo: OrgRepository) -> Organisation:
    """Ensure the public demo showcase account (demo@deepfreeze.ops / demo123) exists."""
    existing = org_repo.get_org_by_email("demo@deepfreeze.ops")
    if existing is not None:
        return existing
    salt, pw_hash = hash_password("demo123")
    raw_key, key_hash = generate_api_key()
    org = Organisation(
        org_id="ORG-DEMO",
        company_name="Nexora ColdChain Demo",
        industry="Biologics & Vaccine Logistics",
        country="United States",
        operating_regions=["Midwest Corridor", "Great Lakes"],
        fleet_size="11-50",
        contact_name="Demo Operations Lead",
        contact_email="demo@deepfreeze.ops",
        contact_phone="+1-555-0100",
        password_salt=salt,
        password_hash=pw_hash,
        api_key_hash=key_hash,
        api_key_prefix=raw_key[:10],
        is_demo=True,
        activated=True,
    )
    org_repo.save_org(org)
    return org
