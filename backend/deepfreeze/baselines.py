"""Baseline cold-chain rescue strategies for reproducible benchmarking."""

from __future__ import annotations

import uuid

from deepfreeze.allocation_engine import CandidateOption, compute_replanning_stability
from deepfreeze.models import (
    RescueAssignment,
    RescuePlan,
    Scenario,
    Shipment,
    estimate_travel_time_min,
)
from deepfreeze.rescue_planner import build_plan_from_selections
from deepfreeze.risk_engine import MonteCarloRollout, RiskEngine


def _latest_observed_temp(shipment: Shipment) -> float:
    """Return latest non-null sensor reading, falling back to target temperature."""
    for reading in reversed(shipment.telemetry_history):
        if reading.observed_temp_c is not None:
            return reading.observed_temp_c
    return shipment.target_temp_c


def _reactive_slope(shipment: Shipment) -> float:
    """Compute naive two-point observed warming slope without uncertainty modeling."""
    valid = [
        (r.timestamp_min, r.observed_temp_c)
        for r in shipment.telemetry_history
        if r.observed_temp_c is not None
    ]
    if len(valid) < 2:
        return 0.0
    dt = max(1.0, valid[-1][0] - valid[0][0])
    return (valid[-1][1] - valid[0][1]) / dt


def _is_reactively_alerted(shipment: Shipment) -> bool:
    """Traditional threshold/slope rule that ignores missing-sensor uncertainty."""
    latest = _latest_observed_temp(shipment)
    margin = shipment.max_temp_c - latest
    slope = _reactive_slope(shipment)
    return margin <= 2.2 or slope >= 0.08 or latest < shipment.min_temp_c + 0.5


def _candidate_options_by_distance(
    shipment: Shipment,
    scenario: Scenario,
    rollout: MonteCarloRollout,
    risk_engine: RiskEngine,
) -> list[CandidateOption]:
    opts: list[CandidateOption] = []
    for fac in scenario.facilities:
        if not fac.is_compatible(shipment):
            continue
        travel = estimate_travel_time_min(shipment.location, fac.location, shipment.speed_kmh)
        p_breach = risk_engine.evaluate_rescue_breach_probability(
            rollout=rollout,
            travel_time_min=travel,
            facility_reliability=fac.cooling_reliability,
        )
        sev = min(1.0, 0.85 + 0.03 * shipment.priority)
        expected_loss = p_breach * shipment.cargo_value_usd * sev
        intervention_cost = fac.handling_cost_usd + travel * 18.0
        opts.append(
            CandidateOption(
                facility=fac,
                travel_time_min=round(travel, 1),
                breach_prob_before_arrival=round(p_breach, 4),
                expected_loss_usd=round(expected_loss, 2),
                intervention_cost_usd=round(intervention_cost, 2),
                total_cost_usd=expected_loss + intervention_cost,
            )
        )
    opts.sort(key=lambda o: o.travel_time_min)
    return opts


def run_nearest_available_baseline(
    scenario: Scenario,
    rollouts: dict[str, MonteCarloRollout],
    risk_engine: RiskEngine,
    previous_plan: RescuePlan | None = None,
) -> RescuePlan:
    """Baseline 1: Dispatches reactively alerted trucks to nearest open facility without fleet locking."""
    selections: dict[str, tuple[CandidateOption | None, list[CandidateOption]]] = {}

    for shipment in scenario.shipments:
        sid = shipment.shipment_id
        ranked_by_dist = _candidate_options_by_distance(
            shipment, scenario, rollouts[sid], risk_engine
        )
        if not _is_reactively_alerted(shipment):
            selections[sid] = (None, ranked_by_dist)
            continue

        # Naive dispatch picks nearest facility that currently shows available_capacity > 0
        # without coordinating reservations across simultaneous alerts.
        open_opts = [o for o in ranked_by_dist if o.facility.available_capacity > 0]
        chosen = open_opts[0] if open_opts else None
        selections[sid] = (chosen, ranked_by_dist)

    return build_plan_from_selections(
        plan_id=f"PLN-NEAR-{uuid.uuid4().hex[:6].upper()}",
        strategy_name="Baseline: Nearest Available",
        shipments=scenario.shipments,
        facilities=scenario.facilities,
        rollouts=rollouts,
        selections=selections,
        previous_plan=previous_plan,
    )


def run_urgency_greedy_baseline(
    scenario: Scenario,
    rollouts: dict[str, MonteCarloRollout],
    risk_engine: RiskEngine,
    previous_plan: RescuePlan | None = None,
) -> RescuePlan:
    """Baseline 2: Sequential greedy allocation ordered by smallest remaining temperature margin."""
    remaining_cap = {f.facility_id: f.available_capacity for f in scenario.facilities}
    options_map: dict[str, list[CandidateOption]] = {
        s.shipment_id: _candidate_options_by_distance(
            s, scenario, rollouts[s.shipment_id], risk_engine
        )
        for s in scenario.shipments
    }

    # Urgency score: smallest apparent margin to upper temperature threshold first
    ordered_shipments = sorted(
        scenario.shipments,
        key=lambda s: (
            s.max_temp_c - _latest_observed_temp(s) - 10.0 * max(0.0, _reactive_slope(s))
        ),
    )

    selections: dict[str, tuple[CandidateOption | None, list[CandidateOption]]] = {}
    for shipment in ordered_shipments:
        sid = shipment.shipment_id
        ranked_by_dist = options_map[sid]
        if not _is_reactively_alerted(shipment):
            selections[sid] = (None, ranked_by_dist)
            continue

        chosen: CandidateOption | None = None
        for opt in ranked_by_dist:
            fid = opt.facility.facility_id
            if remaining_cap.get(fid, 0) > 0:
                chosen = opt
                remaining_cap[fid] -= 1
                break
        selections[sid] = (chosen, ranked_by_dist)

    return build_plan_from_selections(
        plan_id=f"PLN-URG-{uuid.uuid4().hex[:6].upper()}",
        strategy_name="Baseline: Urgency-First Greedy",
        shipments=scenario.shipments,
        facilities=scenario.facilities,
        rollouts=rollouts,
        selections=selections,
        previous_plan=previous_plan,
    )
