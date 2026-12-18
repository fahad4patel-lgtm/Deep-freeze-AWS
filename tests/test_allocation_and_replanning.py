"""Tests for global min-cost allocation, contingency backups, and adaptive replanning."""

from __future__ import annotations

from deepfreeze.models import (
    CargoType,
    DisruptionEvent,
    Facility,
    GeoPoint,
    Scenario,
    SensorStatus,
    Shipment,
    TelemetryReading,
)
from deepfreeze.rescue_planner import RescuePlanner
from deepfreeze.simulator import generate_scenario


def _failing_shipment(
    sid: str,
    loc: GeoPoint,
    value: float,
    temps: list[float] | None = None,
    cargo_type: CargoType = CargoType.VACCINES_REFRIGERATED,
) -> Shipment:
    readings = temps or [4.5, 4.9, 5.3, 5.7, 6.1]
    timestamps = [-20.0, -15.0, -10.0, -5.0, 0.0]
    return Shipment(
        shipment_id=sid,
        name=sid,
        cargo_type=cargo_type,
        location=loc,
        destination=GeoPoint(lat=39.76, lon=-86.15),
        eta_destination_min=150.0,
        speed_kmh=65.0,
        min_temp_c=2.0,
        max_temp_c=8.0,
        target_temp_c=4.5,
        cargo_value_usd=value,
        priority=5 if value > 300_000 else 2,
        sensor_status=SensorStatus.NOMINAL,
        sensor_noise_std_c=0.2,
        sensor_staleness_min=0.0,
        ambient_temp_c=33.0,
        telemetry_history=[
            TelemetryReading(timestamp_min=t, observed_temp_c=y)
            for t, y in zip(timestamps, readings)
        ],
    )


def test_min_cost_solver_prefers_high_value_shipment_under_scarce_capacity() -> None:
    # One shared depot with capacity 1, two failing savable shipments (~20m TTB):
    # SHP-LOW is closer (3.1m), SHP-HIGH is farther (11.5m) but worth 10x more!
    fac = Facility(
        facility_id="FAC-1",
        name="Single Bay Hub",
        location=GeoPoint(lat=41.90, lon=-87.80),
        supported_cargo_types=[CargoType.VACCINES_REFRIGERATED],
        min_storage_temp_c=0.0,
        max_storage_temp_c=10.0,
        total_capacity=1,
        occupied_capacity=0,
        handling_cost_usd=1_000.0,
        cooling_reliability=0.99,
    )
    low_val = _failing_shipment(
        "SHP-LOW", GeoPoint(lat=41.92, lon=-87.82), value=40_000.0
    )
    high_val = _failing_shipment(
        "SHP-HIGH", GeoPoint(lat=41.97, lon=-87.88), value=420_000.0
    )
    scenario = Scenario(
        scenario_id="SCN-TRIAGE",
        seed=1,
        name="Triage Test",
        description="Scarce capacity prioritization",
        region_center=GeoPoint(lat=41.9, lon=-87.8),
        shipments=[low_val, high_val],
        facilities=[fac],
    )

    planner = RescuePlanner()
    _, plan = planner.create_plan(scenario)
    by_id = {a.shipment_id: a for a in plan.assignments}

    assert plan.capacity_conflicts == 0
    assert by_id["SHP-HIGH"].action == "RESCUE"
    assert by_id["SHP-HIGH"].primary_facility_id == "FAC-1"
    assert by_id["SHP-LOW"].action == "CONTINUE_ROUTE"


def test_min_cost_solver_avoids_futile_rescue_when_arrival_exceeds_ttb() -> None:
    # SHP-HIGH is ~55m away with <12m runway (futile); SHP-LOW is 3.1m away and savable.
    fac = Facility(
        facility_id="FAC-1",
        name="Single Bay Hub",
        location=GeoPoint(lat=41.90, lon=-87.80),
        supported_cargo_types=[CargoType.VACCINES_REFRIGERATED],
        min_storage_temp_c=0.0,
        max_storage_temp_c=10.0,
        total_capacity=1,
        occupied_capacity=0,
        handling_cost_usd=1_000.0,
        cooling_reliability=0.99,
    )
    imminent = [4.5, 5.3, 6.1, 6.9, 7.6]
    low_val = _failing_shipment(
        "SHP-LOW", GeoPoint(lat=41.92, lon=-87.82), value=40_000.0, temps=imminent
    )
    high_val = _failing_shipment(
        "SHP-HIGH", GeoPoint(lat=42.32, lon=-88.15), value=420_000.0, temps=imminent
    )
    scenario = Scenario(
        scenario_id="SCN-FUTILE",
        seed=2,
        name="Futile Rescue Avoidance",
        description="Avoids wasting bay on unrecoverable travel time",
        region_center=GeoPoint(lat=41.9, lon=-87.8),
        shipments=[low_val, high_val],
        facilities=[fac],
    )

    _, plan = RescuePlanner().create_plan(scenario)
    by_id = {a.shipment_id: a for a in plan.assignments}
    assert by_id["SHP-LOW"].action == "RESCUE"
    assert by_id["SHP-HIGH"].action == "CONTINUE_ROUTE"


def test_adaptive_replanning_handles_facility_outage_with_high_stability() -> None:
    scenario = generate_scenario(seed=42, num_shipments=12)
    planner = RescuePlanner()
    _, initial_plan = planner.create_plan(scenario)

    rescued_assignments = [
        a for a in initial_plan.assignments if a.action == "RESCUE" and a.primary_facility_id
    ]
    assert len(rescued_assignments) >= 2
    assert initial_plan.capacity_conflicts == 0

    # Pick a facility that currently holds at least one rescued shipment
    target_fid = rescued_assignments[0].primary_facility_id
    assert target_fid is not None

    shocked, _, replanned = planner.replan_after_disruption(
        scenario=scenario,
        previous_plan=initial_plan,
        event=DisruptionEvent(
            event_type="FACILITY_OUTAGE",
            target_id=target_fid,
            description="Substation failure at rescue hub",
        ),
    )

    # No shipment may remain assigned to the offline facility
    assert all(
        a.primary_facility_id != target_fid
        for a in replanned.assignments
        if a.action == "RESCUE"
    )
    assert replanned.capacity_conflicts == 0
    assert replanned.replanning_stability is not None
    assert replanned.replanning_stability >= 0.7
    assert any(not f.operational for f in shocked.facilities)
