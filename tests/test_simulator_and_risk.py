"""Tests for ground-truth simulator and uncertainty-aware Monte Carlo RiskEngine."""

from __future__ import annotations

import copy

from deepfreeze.models import SensorStatus, TelemetryReading
from deepfreeze.risk_engine import RiskEngine
from deepfreeze.simulator import apply_disruption, generate_scenario
from deepfreeze.models import DisruptionEvent, WhatIfAdjustment
from deepfreeze.risk_engine import validate_prediction_calibration
from deepfreeze.simulator import apply_whatif_adjustment


def test_scenario_generation_is_reproducible() -> None:
    s1 = generate_scenario(seed=42, num_shipments=10)
    s2 = generate_scenario(seed=42, num_shipments=10)
    assert s1.model_dump() == s2.model_dump()
    assert len(s1.shipments) == 10
    assert len(s1.facilities) == 5


def test_risk_engine_does_not_leak_ground_truth() -> None:
    scenario = generate_scenario(seed=7, num_shipments=6)
    engine = RiskEngine(num_simulations=400)

    for idx, shipment in enumerate(scenario.shipments):
        stripped = copy.deepcopy(shipment)
        stripped.ground_truth = None
        a1 = engine.assess_shipment(shipment, seed=100 + idx)
        a2 = engine.assess_shipment(stripped, seed=100 + idx)
        assert a1.model_dump() == a2.model_dump()


def test_disconnected_sensor_increases_uncertainty_and_lowers_confidence() -> None:
    scenario = generate_scenario(seed=11, num_shipments=1)
    base = copy.deepcopy(scenario.shipments[0])
    base.sensor_status = SensorStatus.NOMINAL
    base.sensor_noise_std_c = 0.2
    base.sensor_staleness_min = 0.0
    base.telemetry_history = [
        TelemetryReading(timestamp_min=-20.0, observed_temp_c=base.target_temp_c),
        TelemetryReading(timestamp_min=-15.0, observed_temp_c=base.target_temp_c + 0.2),
        TelemetryReading(timestamp_min=-10.0, observed_temp_c=base.target_temp_c + 0.4),
        TelemetryReading(timestamp_min=-5.0, observed_temp_c=base.target_temp_c + 0.6),
        TelemetryReading(timestamp_min=0.0, observed_temp_c=base.target_temp_c + 0.8),
    ]

    disconnected = copy.deepcopy(base)
    disconnected.sensor_status = SensorStatus.DISCONNECTED
    disconnected.sensor_staleness_min = 20.0
    disconnected.telemetry_history = [
        TelemetryReading(timestamp_min=-25.0, observed_temp_c=base.target_temp_c),
        TelemetryReading(timestamp_min=-20.0, observed_temp_c=base.target_temp_c + 0.2),
        TelemetryReading(timestamp_min=-15.0, observed_temp_c=None),
        TelemetryReading(timestamp_min=-10.0, observed_temp_c=None),
        TelemetryReading(timestamp_min=-5.0, observed_temp_c=None),
        TelemetryReading(timestamp_min=0.0, observed_temp_c=None),
    ]

    engine = RiskEngine(num_simulations=500)
    a_nom = engine.assess_shipment(base, seed=55)
    a_disc = engine.assess_shipment(disconnected, seed=55)

    assert a_disc.current_temp_uncertainty_std_c > a_nom.current_temp_uncertainty_std_c
    assert a_disc.confidence_score < a_nom.confidence_score


def test_fast_rescue_reduces_breach_probability_compared_to_late_rescue() -> None:
    scenario = generate_scenario(seed=21, num_shipments=2)
    shipment = copy.deepcopy(scenario.shipments[0])
    shipment.sensor_status = SensorStatus.NOMINAL
    shipment.sensor_staleness_min = 0.0
    shipment.eta_destination_min = 120.0
    # Clear strong warming trajectory
    shipment.telemetry_history = [
        TelemetryReading(timestamp_min=-20.0, observed_temp_c=shipment.target_temp_c),
        TelemetryReading(timestamp_min=-15.0, observed_temp_c=shipment.target_temp_c + 1.0),
        TelemetryReading(timestamp_min=-10.0, observed_temp_c=shipment.target_temp_c + 2.0),
        TelemetryReading(timestamp_min=-5.0, observed_temp_c=shipment.target_temp_c + 3.0),
        TelemetryReading(timestamp_min=0.0, observed_temp_c=shipment.max_temp_c - 0.8),
    ]

    engine = RiskEngine(num_simulations=600)
    rollout = engine.assess_with_rollout(shipment, seed=99)
    p_fast = engine.evaluate_rescue_breach_probability(rollout, travel_time_min=4.0)
    p_late = engine.evaluate_rescue_breach_probability(rollout, travel_time_min=70.0)

    assert rollout.assessment.breach_probability > 0.5
    assert p_fast < p_late


def test_apply_disruption_facility_outage_zeroes_capacity() -> None:
    scenario = generate_scenario(seed=42, num_shipments=4)
    target_fac = scenario.facilities[0].facility_id
    shocked = apply_disruption(
        scenario,
        DisruptionEvent(
            event_type="FACILITY_OUTAGE",
            target_id=target_fac,
            description="Grid outage at primary depot",
        ),
    )
    fac = next(f for f in shocked.facilities if f.facility_id == target_fac)
    assert fac.operational is False
    assert fac.available_capacity == 0


def test_prediction_calibration_computes_coverage_brier_and_mae() -> None:
    report = validate_prediction_calibration(
        seeds=[42, 43, 44], num_shipments=8, num_simulations=200
    )
    assert report.sample_count == 24
    assert 0.0 <= report.brier_score <= 1.0
    assert 0.0 <= report.interval_coverage_80pct <= 1.0
    assert report.mae_current_temp_c >= 0.0
    assert report.mae_horizon_temp_c >= 0.0
    assert len(report.ambient_strata) == 3


def test_whatif_adjustments_modify_capacity_priority_and_restore_hub() -> None:
    scenario = generate_scenario(seed=42, num_shipments=4)
    fac = scenario.facilities[0]
    outage = apply_disruption(
        scenario,
        DisruptionEvent(
            event_type="FACILITY_OUTAGE",
            target_id=fac.facility_id,
            description="Outage",
        ),
    )
    assert not outage.facilities[0].operational
    restored = apply_whatif_adjustment(
        outage,
        WhatIfAdjustment(
            adjustment_type="RESTORE_FACILITY",
            target_id=fac.facility_id,
            value=1.0,
        ),
    )
    assert restored.facilities[0].operational
    scaled = apply_whatif_adjustment(
        restored,
        WhatIfAdjustment(
            adjustment_type="ADJUST_CAPACITY",
            target_id=fac.facility_id,
            value=fac.occupied_capacity + 5,
        ),
    )
    assert scaled.facilities[0].total_capacity == fac.occupied_capacity + 5
    # Original remains untouched
    assert scenario.facilities[0].operational is True
