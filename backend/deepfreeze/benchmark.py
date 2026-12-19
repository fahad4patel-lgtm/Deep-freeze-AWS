"""Reproducible ground-truth benchmarking, calibration validation, and ablations."""

from __future__ import annotations

import math
import uuid
from datetime import datetime, timezone
from typing import Callable

import numpy as np

from deepfreeze.allocation_engine import AllocationEngine
from deepfreeze.baselines import (
    run_nearest_available_baseline,
    run_urgency_greedy_baseline,
)
from deepfreeze.models import (
    AblationOutcome,
    BenchmarkReport,
    DisruptionEvent,
    RescuePlan,
    Scenario,
    ScenarioRegimeMetrics,
    SensorStatus,
    StrategyOutcome,
)
from deepfreeze.rescue_planner import RescuePlanner
from deepfreeze.risk_engine import (
    MonteCarloRollout,
    RiskEngine,
    validate_prediction_calibration,
)
from deepfreeze.simulator import (
    apply_disruption,
    generate_scenario,
    simulate_ground_truth_horizon,
)


def _evaluate_plan_ground_truth(
    scenario: Scenario,
    plan: RescuePlan,
    eval_seed: int,
) -> tuple[int, int, int, int, float, int, list[float]]:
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
                    wait_penalties[sid] = 30.0 * (1 + idx - cap)

    rescued_success = 0
    failed_rescues = 0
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
                failed_rescues += 1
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
        failed_rescues,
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


def _classify_scenario_regimes(scenario: Scenario) -> list[str]:
    """Identify stress regimes present in a generated scenario for stratified analysis."""
    tags = ["All Scenarios (incl. Mid-Flight Outage)"]
    offline_count = sum(
        1 for s in scenario.shipments if s.sensor_status == SensorStatus.DISCONNECTED
    )
    open_bays = sum(f.available_capacity for f in scenario.facilities)
    if offline_count >= 3:
        tags.append("Heavy Sensor Outages (>=3 dark)")
    if open_bays <= 7:
        tags.append("Scarce Hub Capacity (<=7 bays)")
    if offline_count < 3 and open_bays > 7:
        tags.append("Standard Contention")
    return tags


def run_ablation_suite(
    seeds: list[int],
    num_shipments: int = 12,
    num_simulations: int = 250,
) -> list[AblationOutcome]:
    """Evaluate controlled ablations isolating each DEEPFREEZE mechanism."""
    full_risk = RiskEngine(num_simulations=num_simulations, uncertainty_aware=True)
    full_planner = RescuePlanner(risk_engine=full_risk)

    no_unc_risk = RiskEngine(num_simulations=num_simulations, uncertainty_aware=False)
    no_unc_planner = RescuePlanner(risk_engine=no_unc_risk)

    no_stab_alloc = AllocationEngine(full_risk, replanning_switch_penalty_usd=0.0)
    no_stab_planner = RescuePlanner(risk_engine=full_risk, allocation_engine=no_stab_alloc)

    variants: list[tuple[str, str, Callable[[Scenario, RescuePlan | None], RescuePlan]]] = [
        (
            "Full DEEPFREEZE",
            "Uncertainty-aware MC + Min-Cost Hungarian + Replan stability lock",
            lambda scn, prev: full_planner.create_plan(scn, previous_plan=prev)[1],
        ),
        (
            "Ablation: No Sensor Uncertainty",
            "Disables blackout drift bias & noise/staleness variance widening",
            lambda scn, prev: no_unc_planner.create_plan(scn, previous_plan=prev)[1],
        ),
        (
            "Ablation: Unpenalized Replan",
            "Sets replanning switch penalty to $0 (allows full fleet reshuffling)",
            lambda scn, prev: no_stab_planner.create_plan(scn, previous_plan=prev)[1],
        ),
        (
            "Ablation: Greedy Capacity Dispatch",
            "Replaces global Hungarian min-cost solver with urgency-first greedy",
            lambda scn, prev: run_urgency_greedy_baseline(
                scn, full_planner.assess_fleet(scn, seed_base=scn.seed * 100 + 1), full_risk, previous_plan=prev
            ),
        ),
    ]

    results: list[AblationOutcome] = []
    for name, desc, fn in variants:
        rescued_sum = 0
        breach_sum = 0
        loss_sum = 0.0
        conflict_sum = 0
        stabilities: list[float] = []

        for seed in seeds:
            scn = generate_scenario(seed=seed, num_shipments=num_shipments)
            plan = fn(scn, None)
            _, rescued, _, breaches, loss, conflicts, _ = _evaluate_plan_ground_truth(
                scn, plan, eval_seed=seed * 997
            )
            disruption = _pick_realistic_disruption(scn, plan)
            shocked = apply_disruption(scn, disruption)
            replanned = fn(shocked, plan)

            rescued_sum += rescued
            breach_sum += breaches
            loss_sum += loss
            conflict_sum += conflicts
            stabilities.append(
                replanned.replanning_stability
                if replanned.replanning_stability is not None
                else 1.0
            )

        results.append(
            AblationOutcome(
                variant_name=name,
                description=desc,
                rescued_shipments=rescued_sum,
                breach_incidents=breach_sum,
                total_operational_loss_usd=round(loss_sum, 2),
                capacity_conflicts=conflict_sum,
                replanning_stability=round(float(np.mean(stabilities)) if stabilities else 1.0, 3),
            )
        )

    return results


def run_benchmark(
    seeds: list[int] | None = None,
    num_shipments: int = 12,
    num_simulations: int = 300,
    include_ablations: bool = True,
) -> BenchmarkReport:
    """Evaluate DEEPFREEZE against baselines over fixed reproducible random seeds."""
    eval_seeds = seeds or list(range(42, 92))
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

    agg: dict[str, dict[str, object]] = {
        name: {
            "total_shipments": 0,
            "at_risk": 0,
            "rescued": 0,
            "failed_rescues": 0,
            "breaches": 0,
            "loss": 0.0,
            "conflicts": 0,
            "times": [],
            "stabilities": [],
            "seed_losses": [],
            "seed_rescue_rates": [],
        }
        for name, _ in strategies
    }

    regime_acc: dict[str, dict[str, float | int]] = {}
    failure_cases: list[str] = []

    for seed in eval_seeds:
        scenario = generate_scenario(seed=seed, num_shipments=num_shipments)
        rollouts = planner.assess_fleet(scenario, seed_base=seed * 100 + 1)

        per_seed_summary: dict[str, tuple[int, float]] = {}

        for name, fn in strategies:
            plan = fn(scenario, rollouts, None)
            (
                at_risk,
                rescued,
                failed_r,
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
            bucket["total_shipments"] = int(bucket["total_shipments"]) + len(scenario.shipments)  # type: ignore[arg-type]
            bucket["at_risk"] = int(bucket["at_risk"]) + at_risk  # type: ignore[arg-type]
            bucket["rescued"] = int(bucket["rescued"]) + rescued  # type: ignore[arg-type]
            bucket["failed_rescues"] = int(bucket["failed_rescues"]) + failed_r  # type: ignore[arg-type]
            bucket["breaches"] = int(bucket["breaches"]) + breaches  # type: ignore[arg-type]
            bucket["loss"] = float(bucket["loss"]) + loss  # type: ignore[arg-type]
            bucket["conflicts"] = int(bucket["conflicts"]) + conflicts  # type: ignore[arg-type]

            bucket["times"].extend(times)  # type: ignore[attr-defined]
            bucket["stabilities"].append(  # type: ignore[attr-defined]
                replanned.replanning_stability
                if replanned.replanning_stability is not None
                else 1.0
            )
            bucket["seed_losses"].append(loss)  # type: ignore[attr-defined]
            bucket["seed_rescue_rates"].append(  # type: ignore[attr-defined]
                (rescued / at_risk) if at_risk > 0 else 1.0
            )
            per_seed_summary[name] = (rescued, loss)

        # Record honest failure/tie cases where a baseline yielded lower loss or >= rescues
        df_res, df_loss = per_seed_summary["DEEPFREEZE Min-Cost"]
        for bname in ("Baseline: Urgency-First Greedy", "Baseline: Nearest Available"):
            bres, bloss = per_seed_summary[bname]
            if bloss < df_loss or bres > df_res:
                failure_cases.append(
                    f"Seed {seed}: {bname} ({bres} rescued, ${bloss:,.0f} loss) vs DEEPFREEZE ({df_res} rescued, ${df_loss:,.0f} loss)"
                )

        # Accumulate scenario-regime breakdowns
        urg_res, urg_loss = per_seed_summary["Baseline: Urgency-First Greedy"]
        near_res, near_loss = per_seed_summary["Baseline: Nearest Available"]
        for tag in _classify_scenario_regimes(scenario):
            entry = regime_acc.setdefault(
                tag,
                {
                    "count": 0,
                    "df_res": 0,
                    "urg_res": 0,
                    "near_res": 0,
                    "df_loss": 0.0,
                    "urg_loss": 0.0,
                    "near_loss": 0.0,
                },
            )
            entry["count"] += 1
            entry["df_res"] += df_res
            entry["urg_res"] += urg_res
            entry["near_res"] += near_res
            entry["df_loss"] = float(entry["df_loss"]) + df_loss
            entry["urg_loss"] = float(entry["urg_loss"]) + urg_loss
            entry["near_loss"] = float(entry["near_loss"]) + near_loss

    outcomes: list[StrategyOutcome] = []
    n_seeds = max(1, len(eval_seeds))
    for name, _ in strategies:
        b = agg[name]
        times_list: list[float] = b["times"]  # type: ignore[assignment]
        stab_list: list[float] = b["stabilities"]  # type: ignore[assignment]
        seed_losses: list[float] = b["seed_losses"]  # type: ignore[assignment]
        seed_rates: list[float] = b["seed_rescue_rates"]  # type: ignore[assignment]

        avg_time = float(np.mean(times_list)) if times_list else 0.0
        avg_stab = float(np.mean(stab_list)) if stab_list else 1.0
        loss_std = float(np.std(seed_losses, ddof=1)) if len(seed_losses) > 1 else 0.0
        loss_ci95 = 1.96 * loss_std / math.sqrt(n_seeds)
        rate_mean = float(np.mean(seed_rates)) if seed_rates else 0.0
        rate_std = float(np.std(seed_rates, ddof=1)) if len(seed_rates) > 1 else 0.0
        rate_ci95 = 1.96 * rate_std / math.sqrt(n_seeds)

        outcomes.append(
            StrategyOutcome(
                strategy_name=name,
                total_shipments=int(b["total_shipments"]),  # type: ignore[arg-type]
                at_risk_shipments=int(b["at_risk"]),  # type: ignore[arg-type]
                rescued_shipments=int(b["rescued"]),  # type: ignore[arg-type]
                breach_incidents=int(b["breaches"]),  # type: ignore[arg-type]
                failed_rescues=int(b["failed_rescues"]),  # type: ignore[arg-type]
                total_operational_loss_usd=round(float(b["loss"]), 2),  # type: ignore[arg-type]
                loss_std_usd=round(loss_std, 2),
                loss_ci95_usd=round(loss_ci95, 2),
                rescue_rate_mean=round(rate_mean, 3),
                rescue_rate_ci95=round(rate_ci95, 3),
                capacity_conflicts=int(b["conflicts"]),  # type: ignore[arg-type]
                avg_intervention_time_min=round(avg_time, 1),
                replanning_stability=round(avg_stab, 3),
            )
        )

    regime_breakdown = [
        ScenarioRegimeMetrics(
            regime=tag,
            scenario_count=int(vals["count"]),
            deepfreeze_rescued=int(vals["df_res"]),
            greedy_rescued=int(vals["urg_res"]),
            nearest_rescued=int(vals["near_res"]),
            deepfreeze_loss_usd=round(float(vals["df_loss"]), 2),
            greedy_loss_usd=round(float(vals["urg_loss"]), 2),
            nearest_loss_usd=round(float(vals["near_loss"]), 2),
        )
        for tag, vals in regime_acc.items()
    ]

    val_seeds = eval_seeds[: min(20, len(eval_seeds))]
    prediction_validation = validate_prediction_calibration(
        seeds=val_seeds, num_shipments=num_shipments, num_simulations=num_simulations
    )

    ablations = (
        run_ablation_suite(
            seeds=eval_seeds[: min(15, len(eval_seeds))],
            num_shipments=num_shipments,
            num_simulations=min(250, num_simulations),
        )
        if include_ablations
        else []
    )

    return BenchmarkReport(
        benchmark_id=f"BMK-{uuid.uuid4().hex[:8].upper()}",
        seeds=eval_seeds,
        scenarios_evaluated=len(eval_seeds),
        outcomes=outcomes,
        prediction_validation=prediction_validation,
        regime_breakdown=regime_breakdown,
        ablations=ablations,
        failure_cases=failure_cases[:10],
        generated_at_iso=datetime.now(timezone.utc).isoformat(),
    )
