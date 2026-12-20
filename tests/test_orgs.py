"""Tests for multi-organisation onboarding, auth, CSV import, telemetry, and tenant isolation."""

from __future__ import annotations

from fastapi.testclient import TestClient

from deepfreeze.api import create_app
from deepfreeze.orgs import LocalOrgRepository
from deepfreeze.repository import LocalStateRepository


def _make_client() -> TestClient:
    app = create_app(
        repository=LocalStateRepository(state_file=None),
        org_repository=LocalOrgRepository(state_file=None),
    )
    return TestClient(app)


def _register(client: TestClient, name: str, email: str, password: str = "securepass1") -> dict:
    resp = client.post(
        "/orgs/register",
        json={
            "company_name": name,
            "industry": "Pharmaceuticals & Biologics",
            "country": "India",
            "operating_regions": ["Mumbai", "Pune"],
            "fleet_size": "11-50",
            "contact_name": "Ops Manager",
            "contact_email": email,
            "contact_phone": "+91-90000-00001",
            "password": password,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_org_registration_duplicate_check_login_and_demo_account() -> None:
    client = _make_client()
    reg = _register(client, "ColdPulse Logistics", "ops@coldpulse.example")
    assert reg["organisation"]["org_id"].startswith("ORG-")
    assert reg["api_key"].startswith("dfk_")
    assert "password_hash" not in reg["organisation"]

    dup = client.post(
        "/orgs/register",
        json={
            "company_name": "ColdPulse Duplicate",
            "contact_email": "ops@coldpulse.example",
            "password": "password123",
        },
    )
    assert dup.status_code == 409

    bad_login = client.post("/orgs/login", json={"email": "ops@coldpulse.example", "password": "wrong"})
    assert bad_login.status_code == 401

    good_login = client.post("/orgs/login", json={"email": "ops@coldpulse.example", "password": "securepass1"})
    assert good_login.status_code == 200
    assert good_login.json()["organisation"]["org_id"] == reg["organisation"]["org_id"]

    # Built-in Demo showcase login
    demo = client.post("/orgs/login", json={"email": "demo@deepfreeze.ops", "password": "demo123"})
    assert demo.status_code == 200
    assert demo.json()["organisation"]["is_demo"] is True


def test_full_onboarding_facility_csv_telemetry_activation_and_isolation() -> None:
    client = _make_client()
    org_a = _register(client, "Apex Biologics", "ops@apexbio.example")
    org_b = _register(client, "Polar Freight", "ops@polarfreight.example")

    aid = org_a["organisation"]["org_id"]
    bid = org_b["organisation"]["org_id"]
    hdr_a = {"Authorization": f"Bearer {org_a['session_token']}"}
    hdr_b = {"Authorization": f"Bearer {org_b['session_token']}"}
    api_key_a = {"X-API-Key": org_a["api_key"]}

    # 1. Missing auth rejected (401)
    assert client.get(f"/orgs/{aid}/facilities").status_code == 401

    # 2. Facility CRUD (create, edit, deactivate)
    fac_resp = client.post(
        f"/orgs/{aid}/facilities",
        headers=hdr_a,
        json={
            "facility_id": "FAC-MUM-1",
            "name": "Mumbai Cold Hub",
            "lat": 19.076,
            "lon": 72.8777,
            "supported_cargo_types": ["BIOLOGICS_CHILLED", "VACCINES_REFRIGERATED"],
            "min_storage_temp_c": 0.0,
            "max_storage_temp_c": 10.0,
            "total_capacity": 4,
            "occupied_capacity": 1,
            "handling_cost_usd": 1100.0,
            "cooling_reliability": 0.99,
        },
    )
    assert fac_resp.status_code == 201
    fac = fac_resp.json()
    assert fac["facility_id"] == "FAC-MUM-1"

    edit_resp = client.put(
        f"/orgs/{aid}/facilities/FAC-MUM-1",
        headers=hdr_a,
        json={"occupied_capacity": 2},
    )
    assert edit_resp.status_code == 200
    assert edit_resp.json()["occupied_capacity"] == 2

    # 3. Manual shipment creation via REST API Key (missing temp stays None / DISCONNECTED)
    manual_shp = client.post(
        f"/orgs/{aid}/shipments",
        headers=api_key_a,
        json={
            "shipment_id": "SHP-API-1",
            "name": "Insulin Batch A",
            "cargo_type": "BIOLOGICS_CHILLED",
            "lat": 19.12,
            "lon": 72.91,
            "dest_lat": 18.52,
            "dest_lon": 73.85,
            "eta_destination_min": 140.0,
            "min_temp_c": 2.0,
            "max_temp_c": 8.0,
            "target_temp_c": 5.0,
            "cargo_value_usd": 180000.0,
            "priority": 5,
            "current_temp_c": None,
        },
    )
    assert manual_shp.status_code == 201
    s1 = manual_shp.json()
    assert s1["sensor_status"] == "DISCONNECTED"
    assert s1["telemetry_history"][0]["observed_temp_c"] is None
    assert s1["ground_truth"] is None

    # 4. CSV import with custom column mapping + invalid row reporting
    csv_text = "\n".join(
        [
            "id,label,type,cur_lat,cur_lon,d_lat,d_lon,temp,value",
            "SHP-CSV-1,Vaccine Crate 1,VACCINES,19.10,72.88,18.52,73.85,7.4,240000",
            "SHP-CSV-2,Vaccine Crate 2,VACCINES,19.05,72.85,18.52,73.85,,150000",
            "BAD-ROW,Broken Lat,VACCINES,not-a-lat,72.85,18.52,73.85,5.0,10000",
        ]
    )
    imp = client.post(
        f"/orgs/{aid}/shipments/import-csv",
        headers=hdr_a,
        json={
            "csv_text": csv_text,
            "column_mapping": {
                "shipment_id": "id",
                "name": "label",
                "cargo_type": "type",
                "lat": "cur_lat",
                "lon": "cur_lon",
                "dest_lat": "d_lat",
                "dest_lon": "d_lon",
                "current_temp_c": "temp",
                "cargo_value_usd": "value",
            },
        },
    )
    assert imp.status_code == 200
    imp_data = imp.json()
    assert imp_data["imported_count"] == 2
    assert imp_data["skipped_count"] == 1

    # Verify blank CSV reading stayed missing (None), never fabricated
    shps_a = client.get(f"/orgs/{aid}/shipments", headers=hdr_a).json()
    csv2 = next(s for s in shps_a if s["shipment_id"] == "SHP-CSV-2")
    assert csv2["sensor_status"] == "DISCONNECTED"
    assert csv2["telemetry_history"][0]["observed_temp_c"] is None

    # 5. Telemetry ingestion via X-API-Key (preserves missing reading as None)
    tel_missing = client.post(
        f"/orgs/{aid}/telemetry",
        headers=api_key_a,
        json={"shipment_id": "SHP-CSV-1", "observed_temp_c": None},
    )
    assert tel_missing.status_code == 200
    assert tel_missing.json()["sensor_status"] == "DISCONNECTED"
    assert tel_missing.json()["telemetry_history"][-1]["observed_temp_c"] is None

    tel_ok = client.post(
        f"/orgs/{aid}/telemetry",
        headers=api_key_a,
        json={"shipment_id": "SHP-CSV-1", "observed_temp_c": 7.9, "lat": 19.09, "lon": 72.88},
    )
    assert tel_ok.status_code == 200
    assert tel_ok.json()["sensor_status"] == "NOMINAL"
    assert tel_ok.json()["telemetry_history"][-1]["observed_temp_c"] == 7.9

    # 6. Activate customer workspace using real RiskEngine + AllocationEngine
    act = client.post(f"/orgs/{aid}/activate", headers=hdr_a)
    assert act.status_code == 200, act.text
    ws = act.json()
    assert ws["activation"]["valid"] is True
    assert ws["activation"]["shipments_evaluated"] == 3
    assert ws["plan"]["capacity_conflicts"] == 0
    assert len(ws["assessments"]) == 3
    assert all(s["ground_truth"] is None for s in ws["scenario"]["shipments"])

    # 7. Strict Tenant Isolation (Org B cannot access Org A with Bearer OR API Key)
    assert client.get(f"/orgs/{aid}", headers=hdr_b).status_code == 403
    assert client.get(f"/orgs/{aid}/facilities", headers=hdr_b).status_code == 403
    assert client.get(f"/orgs/{aid}/shipments", headers=hdr_b).status_code == 403
    assert client.get(f"/orgs/{aid}/workspace", headers=hdr_b).status_code == 403
    assert (
        client.post(
            f"/orgs/{aid}/telemetry",
            headers={"X-API-Key": org_b["api_key"]},
            json={"shipment_id": "SHP-CSV-1", "observed_temp_c": 4.0},
        ).status_code
        == 403
    )

    # Org B's own list is completely empty (zero data bleed)
    assert client.get(f"/orgs/{bid}/facilities", headers=hdr_b).json() == []
    assert client.get(f"/orgs/{bid}/shipments", headers=hdr_b).json() == []

    # 8. Existing Seed 42 demo simulation remains completely unaffected
    demo_gen = client.post("/scenarios/generate", json={"seed": 42, "num_shipments": 12})
    assert demo_gen.status_code == 200
    assert demo_gen.json()["scenario"]["scenario_id"] == "SCN-SEED-42"
