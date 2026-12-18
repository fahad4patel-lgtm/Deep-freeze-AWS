"""Reproducible ground-truth benchmarking across DEEPFREEZE and baseline strategies."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Callable

import numpy as np

from deepfreeze.baselines import (
    run_nearest_available_baseline,
    run_urgency_greedy_baseline,
)
from deepfreeze.models import (
    BenchmarkReport,
    DisruptionEvent,
    RescuePlan,
    Scenario,
    StrategyOutcome,
)
from deepfreeze.rescue_planner import RescuePlanner
from deepfreeze.risk_engine import MonteCarloRollout, RiskEngine
from deepfreeze.simulator import (
    apply_disruption,
    generate_scenario,
    simulate_ground_truth_horizon,
)


def _evaluate_plan_ground_truth(
    scenario: Scenario,
    plan: RescuePlan,
    eval_seed: int,
) -> tuple[int, int, int, float, int, list[float]]:
    """Simulate true physical outcomes of executing `plan` against hidden ground truth."""
    rng = np.random.default_rng(eval_seed)
    facility_by_id = {f.facility_id: f for f in scenario.facilities}
    shipment_by_id = {s.shipment_id: s for s in scenario.shipments}

    # Count actual ground-truth at-risk shipments (would breach without rescue)
    at_risk_count = 0
    for s in scenario.shipments:
        probe_rng = np.random.default_rng(eval_seed + hash(s.shipment_id) % 10_000)
        would_breach, _, _, _ = simulate_ground_truth_horizon(
            s, s.eta_destination_min, probe_rng
        )
        if would_breach:
            at_risk_count += 1

    # Detect facility bay oversubscription (conflicts force later arrivals to wait)
    bay_queues: dict[str, list[tuple[str, float]]] = {}
    for assignment in plan.assignments:
        if assignment.action == "RESCUE" and assignment.primary_facility_id:
            bay_queues.setdefault(assignment.primary_facility_id, []).append(
                (assignment.shipment_id, assignment.travel_time_min or 0.0)
            )

    wait_penalties: dict[str, float] = {}
    capacity_conflicts = 0
    for fid, arrivals in bay_queues.items():
        cap = facility_by_id[fid].available_capacity
        arrivals.sort(key=lambda item: item[1])
        if len(arrivals) > cap:
            capacity_conflicts += len(arrivals) - cap
            for idx, (sid, _) in enumerate(arrivals):
                if idx >= cap:
                    # Excess truck waits at full dock / reroutes locally
                    wait_penalties[sid] = 30.0 * (1 + idx - cap)

    rescued_success = 0
    breach_incidents = 0
    total_loss = 0.0
    intervention_times: list[float] = []

    for assignment in plan.assignments:
        shipment = shipment_by_id[assignment.shipment_id]
        severity_factor = min(1.0, 0.85 + 0.03 * shipment.priority)

        if assignment.action == "RESCUE" and assignment.primary_facility_id:
            extra_wait = wait_penalties.get(shipment.shipment_id, 0.0)
            effective_time = (assignment.travel_time_min or 0.0) + extra_wait
            breached, _, _, _ = simulate_ground_truth_horizon(
                shipment, effective_time, rng
            )
            total_loss += assignment.intervention_cost_usd
            if not breached:
                rescued_success += 1
                intervention_times.append(effective_time)
            else:
                breach_incidents += 1
                total_loss += shipment.cargo_value_usd * severity_factor
        else:
            breached, _, _, _ = simulate_ground_truth_horizon(
                shipment, shipment.eta_destination_min, rng
            )
            if breached:
                breach_incidents += 1
                total_loss += shipment.cargo_value_usd * severity_factor

    return (
        at_risk_count,
        rescued_success,
        breach_incidents,
        total_loss,
        capacity_conflicts,
        intervention_times,
    )


def _pick_realistic_disruption(scenario: Scenario, plan: RescuePlan) -> DisruptionEvent:
    """Pick the most contended operational rescue hub for a mid-flight outage test."""
    counts: dict[str, int] = {}
    for assignment in plan.assignments:
        if assignment.action == "RESCUE" and assignment.primary_facility_id:
            counts[assignment.primary_facility_id] = (
                counts.get(assignment.primary_facility_id, 0) + 1
            )
    if counts:
        target_fid = max(counts.items(), key=lambda kv: kv[1])[0]
    else:
        target_fid = scenario.facilities[0].facility_id
    return DisruptionEvent(
        event_type="FACILITY_OUTAGE",
        target_id=target_fid,
        description=f"Grid & chiller failure at {target_fid}",
    )


def run_benchmark(
    seeds: list[int] | None = None,
    num_shipments: int = 12,
    num_simulations: int = 500,
) -> BenchmarkReport:
    """Evaluate DEEPFREEZE against baselines over fixed reproducible random seeds."""
    eval_seeds = seeds or [42, 43, 44, 45, 46, 47, 48, 49, 50, 51]
    risk_engine = RiskEngine(num_simulations=num_simulations)
    planner = RescuePlanner(risk_engine=risk_engine)

    StrategyFn = Callable[
        [Scenario, dict[str, MonteCarloRollout], RescuePlan | None], RescuePlan
    ]
    strategies: list[tuple[str, StrategyFn]] = [
        (
            "DEEPFREEZE Min-Cost",
            lambda scn, _rollouts, prev: planner.create_plan(
                scn, previous_plan=prev
            )[1],
        ),
        (
            "Baseline: Urgency-First Greedy",
            lambda scn, rollouts, prev: run_urgency_greedy_baseline(
                scn, rollouts, risk_engine, previous_plan=prev
            ),
        ),
        (
            "Baseline: Nearest Available",
            lambda scn, rollouts, prev: run_nearest_available_baseline(
                scn, rollouts, risk_engine, previous_plan=prev
            ),
        ),
    ]

    agg: dict[str, dict[str, float | list[float]]] = {
        name: {
            "total_shipments": 0,
            "at_risk": 0,
            "rescued": 0,
            "breaches": 0,
            "loss": 0.0,
            "conflicts": 0,
            "times": [],
            "stabilities": [],
        }
        for name, _ in strategies
    }

    for seed in eval_seeds:
        scenario = generate_scenario(seed=seed, num_shipments=num_shipments)
        rollouts = planner.assess_fleet(scenario, seed_base=seed * 100 + 1)

        # Evaluate initial plans against ground truth and test adaptive replanning stability
        for name, fn in strategies:
            plan = fn(scenario, rollouts, None)
            (
                at_risk,
                rescued,
                breaches,
                loss,
                conflicts,
                times,
            ) = _evaluate_plan_ground_truth(scenario, plan, eval_seed=seed * 997)

            disruption = _pick_realistic_disruption(scenario, plan)
            shocked = apply_disruption(scenario, disruption)
            shocked_rollouts = planner.assess_fleet(shocked, seed_base=seed * 100 + 50)
            replanned = fn(shocked, shocked_rollouts, plan)

            bucket = agg[name]
            bucket["total_shipments"] = int(bucket["total_shipments"]) + len(
                scenario.shipments
            )
            bucket["at_risk"] = int(bucket["at_risk"]) + at_risk
            bucket["rescued"] = int(bucket["rescued"]) + rescued
            bucket["breaches"] = int(bucket["breaches"]) + breaches
            bucket["loss"] = float(bucket["loss"]) + loss
            bucket["conflicts"] = int(bucket["conflicts"]) + conflicts
            times_list = bucket["times"]
            assert isinstance(times_list, list)
            times_list.extend(times)
            stab_list = bucket["stabilities"]
            assert isinstance(stab_list, list)
            stab_list.append(
                replanned.replanning_stability
                if replanned.replanning_stability is not None
                else 1.0
            )

    outcomes: list[StrategyOutcome] = []
    for name, _ in strategies:
        b = agg[name]
        times_list = b["times"]
        stab_list = b["stabilities"]
        assert isinstance(times_list, list) and isinstance(stab_list, list)
        avg_time = float(np.mean(times_list)) if times_list else 0.0
        avg_stab = float(np.mean(stab_list)) if stab_list else 1.0
        outcomes.append(
            StrategyOutcome(
                strategy_name=name,
                total_shipments=int(b["total_shipments"]),
                at_risk_shipments=int(b["at_risk"]),
                rescued_shipments=int(b["rescued"]),
                breach_incidents=int(b["breaches"]),
                total_operational_loss_usd=round(float(b["loss"]), 2),
                capacity_conflicts=int(b["conflicts"]),
                avg_intervention_time_min=round(avg_time, 1),
                replanning_stability=round(avg_stab, 3),
            )
        )

    return BenchmarkReport(
        benchmark_id=f"BMK-{uuid.uuid4().hex[:8].upper()}",
        seeds=eval_seeds,
        scenarios_evaluated=len(eval_seeds),
        outcomes=outcomes,
        generated_at_iso=datetime.now(timezone.utc).isoformat(),
    )
