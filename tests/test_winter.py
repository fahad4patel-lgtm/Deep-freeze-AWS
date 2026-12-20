"""Tests for DEEPFREEZE Winter-Only Cargo Protection & Commodity Intelligence."""

from __future__ import annotations

from fastapi.testclient import TestClient

from deepfreeze.api import create_app
from deepfreeze.models import GeoPoint
from deepfreeze.orgs import LocalOrgRepository
from deepfreeze.repository import LocalStateRepository
from deepfreeze.winter_catalog import WinterCategory, get_default_catalog
from deepfreeze.winter_engine import (
    WINTER_SCENARIO_PRESETS,
    WinterShipment,
    assess_winter_cold_risk,
    run_winter_benchmark,
    run_winter_scenario,
)


def test_all_nine_winter_categories_present_and_chilling_distinct_from_freezing() -> None:
    catalog = get_default_catalog()
    cats = {c.category for c in catalog.values()}
    assert cats == set(WinterCategory)

    banana = catalog["AGR-BANANA-01"]
    assert banana.chilling_threshold_c == 13.0
    assert banana.requires_freezing_for_damage is False

    paint = catalog["PNT-LATEX-01"]
    assert paint.freeze_thaw_sensitive is True
    assert paint.separation_sensitive is True

    battery = catalog["BAT-LION-01"]
    assert battery.condensation_sensitive is True


def test_cold_only_engine_ignores_overheating_and_models_chilling_freezing_condensation() -> None:
    catalog = get_default_catalog()
    banana = catalog["AGR-BANANA-01"]

    # Warm ambient should NEVER produce a cold-limit violation
    warm = WinterShipment(
        shipment_id="W-WARM",
        product_id="AGR-BANANA-01",
        name="Warm Banana",
        origin_city="Pune",
        destination_city="Mumbai",
        location=GeoPoint(lat=18.5, lon=73.8),
        cargo_temp_c=16.0,
        ambient_temp_c=28.0,
        heater_health=0.5,
        cargo_value_usd=26000.0,
    )
    res_warm = assess_winter_cold_risk(warm, banana, num_simulations=200, seed=1)
    assert res_warm.cold_limit_violation_prob == 0.0
    assert res_warm.freezing_probability == 0.0

    # Chilling (>0 C) triggers chilling_probability without requiring freezing
    chilled = WinterShipment(
        shipment_id="W-CHILL",
        product_id="AGR-BANANA-01",
        name="Chilled Banana",
        origin_city="Indore",
        destination_city="Delhi",
        location=GeoPoint(lat=27.0, lon=76.5),
        cargo_temp_c=9.0,
        ambient_temp_c=5.0,
        heater_health=0.1,
        cargo_value_usd=26000.0,
    )
    res_chill = assess_winter_cold_risk(chilled, banana, num_simulations=200, seed=2)
    assert res_chill.chilling_probability > 0.5
    assert res_chill.freezing_probability == 0.0

    # Battery cold-to-warm transition flags condensation risk
    bat = catalog["BAT-LION-01"]
    bat_shp = WinterShipment(
        shipment_id="W-BAT",
        product_id="BAT-LION-01",
        name="EV Pack",
        origin_city="Delhi",
        destination_city="Mundra",
        location=GeoPoint(lat=28.3, lon=76.9),
        cargo_temp_c=2.0,
        ambient_temp_c=1.0,
        cold_to_warm_transition=True,
        cargo_value_usd=140000.0,
    )
    res_bat = assess_winter_cold_risk(bat_shp, bat, num_simulations=200, seed=3)
    assert res_bat.condensation_risk >= 0.5


def test_winter_scenarios_api_custom_commodity_and_benchmark() -> None:
    app = create_app(
        repository=LocalStateRepository(state_file=None),
        org_repository=LocalOrgRepository(state_file=None),
    )
    client = TestClient(app)

    assert len(WINTER_SCENARIO_PRESETS) == 15
    assert client.get("/winter/scenarios").status_code == 200
    assert len(client.get("/winter/commodities").json()) >= 15

    # Add custom commodity without changing risk engine code
    custom = client.post(
        "/winter/commodities",
        json={
            "product_id": "CUST-SEED-01",
            "product_name": "Liquid Bio-Seed Treatment",
            "category": "ADHESIVES_FORMULATIONS",
            "min_safe_temp_c": 4.0,
            "critical_freezing_threshold_c": 0.0,
            "freeze_thaw_sensitive": True,
        },
    )
    assert custom.status_code == 201

    scn = client.post("/winter/scenarios/run", json={"preset_id": "W15-MULTI-DISRUPTION", "seed": 42})
    assert scn.status_code == 200
    data = scn.json()
    assert len(data["results"]) == 8
    assert data["total_value_at_risk_usd"] > 0

    bmk = client.post("/winter/benchmarks/run")
    assert bmk.status_code == 200
    rows = bmk.json()
    assert len(rows) == 3
    df_row = next(r for r in rows if "DEEPFREEZE" in r["strategy_name"])
    assert df_row["capacity_conflicts"] == 0
