"""Adaptive Rescue Planner combining RiskEngine, AllocationEngine, and explainability."""

from __future__ import annotations

import uuid

from deepfreeze.allocation_engine import (
    AllocationEngine,
    CandidateOption,
    compute_replanning_stability,
)
from deepfreeze.models import (
    AlternativeFacilityEval,
    AssignmentState,
    DecisionExplanation,
    DisruptionEvent,
    Facility,
    RescueAssignment,
    RescuePlan,
    RiskAssessment,
    Scenario,
    SensorStatus,
    Shipment,
    haversine_km,
)
from deepfreeze.risk_engine import MonteCarloRollout, RiskEngine
from deepfreeze.simulator import apply_disruption


def select_backup_option(
    primary_facility_id: str | None,
    ranked_candidates: list[CandidateOption],
    remaining_capacity: dict[str, int],
) -> tuple[str | None, bool]:
    """Select best contingency facility preferring those with open spare capacity."""
    alternatives = [
        opt
        for opt in ranked_candidates
        if opt.facility.facility_id != primary_facility_id
    ]
    if not alternatives:
        return None, False

    spare = [
        opt for opt in alternatives if remaining_capacity.get(opt.facility.facility_id, 0) > 0
    ]
    if spare:
        return spare[0].facility.facility_id, True
    return alternatives[0].facility.facility_id, False


def _sensor_policy_text(shipment: Shipment, assessment: RiskAssessment) -> str:
    """Explain explicit sensor-failure and uncertainty handling without leaking ground truth."""
    if shipment.sensor_status == SensorStatus.DISCONNECTED:
        return (
            f"Telemetry offline for {shipment.sensor_staleness_min:.0f}m: last valid reading preserved, "
            f"physical passive-drift prior added (+/-{assessment.current_temp_uncertainty_std_c:.1f}C std), "
            f"and bay opportunity cost weighed against ${assessment.expected_unrescued_loss_usd:,.0f} expected loss."
        )
    if shipment.sensor_status == SensorStatus.NOISY:
        return (
            f"Noisy telemetry (+/-{shipment.sensor_noise_std_c:.2f}C): Kalman-weighted recency smoothing "
            f"prevents transient spikes from falsely triggering scarce rescue dispatches."
        )
    return (
        f"Live connected telemetry (confidence {assessment.confidence_score * 100:.0f}%): "
        "uncertainty reflects insulation variability and transit-time jitter."
    )


def _derive_assignment_state(
    shipment: Shipment,
    chosen_opt: CandidateOption | None,
    previous_assignment: RescueAssignment | None,
    facilities_by_id: dict[str, Facility],
) -> AssignmentState:
    """Compute observable operational lifecycle state (no hidden ground_truth inspection)."""
    # If previous rescue arrived safely within ~0.5 km of its hub, mark COMPLETED
    if previous_assignment and previous_assignment.state == "COMPLETED":
        return "COMPLETED"
    if (
        chosen_opt is not None
        and haversine_km(shipment.location, chosen_opt.facility.location) <= 0.5
    ):
        return "COMPLETED"

    # Detect observable thermal excursion if last live observation breached bounds and unrescued
    valid_obs = [
        r.observed_temp_c
        for r in shipment.telemetry_history
        if r.observed_temp_c is not None
    ]
    if (
        chosen_opt is None
        and valid_obs
        and (valid_obs[-1] > shipment.max_temp_c or valid_obs[-1] < shipment.min_temp_c)
    ):
        return "FAILED"

    if previous_assignment is not None:
        prev_fid = previous_assignment.primary_facility_id
        prev_fac = facilities_by_id.get(prev_fid) if prev_fid else None
        if previous_assignment.state == "COMMITTED":
            if (
                chosen_opt is not None
                and prev_fid == chosen_opt.facility.facility_id
                and prev_fac is not None
                and prev_fac.operational
            ):
                return "COMMITTED"
            # Committed truck had its assigned hub fail or lost rescue feasibility
            if chosen_opt is None:
                return "DISRUPTED"
            return "PENDING"
        if previous_assignment.action == "RESCUE" and chosen_opt is None:
            return "DISRUPTED"

    return "PENDING"


def _build_explanation(
    shipment: Shipment,
    assessment: RiskAssessment,
    chosen_opt: CandidateOption | None,
    ranked_candidates: list[CandidateOption],
    facilities: list[Facility],
    remaining_cap: dict[str, int],
    backup_fid: str | None,
    backup_spare: bool,
    previous_assignment: RescueAssignment | None,
    state: AssignmentState,
) -> DecisionExplanation:
    """Construct verifiable decision explanation consistent with solver inputs/outputs."""
    facility_by_id = {f.facility_id: f for f in facilities}
    opt_by_fid = {opt.facility.facility_id: opt for opt in ranked_candidates}

    ttb_phrase = (
        f"median TTB {assessment.time_to_breach_p50_min:.0f}m (P10-P90 {assessment.time_to_breach_p10_min:.0f}-{assessment.time_to_breach_p90_min:.0f}m)"
        if assessment.time_to_breach_p50_min is not None
        else "no breach projected within 120m horizon"
    )
    priority_reason = (
        f"Priority P{shipment.priority} {shipment.cargo_type.value.replace('_', ' ').lower()} "
        f"valued at ${shipment.cargo_value_usd:,.0f} carries {assessment.breach_probability * 100:.0f}% "
        f"unrescued breach risk ({ttb_phrase}, expected loss ${assessment.expected_unrescued_loss_usd:,.0f})."
    )

    alternatives: list[AlternativeFacilityEval] = []
    for fac in facilities:
        opt = opt_by_fid.get(fac.facility_id)
        if chosen_opt and fac.facility_id == chosen_opt.facility.facility_id:
            alternatives.append(
                AlternativeFacilityEval(
                    facility_id=fac.facility_id,
                    facility_name=fac.name,
                    status="SELECTED",
                    travel_time_min=opt.travel_time_min if opt else None,
                    expected_total_cost_usd=round(opt.total_cost_usd, 2) if opt else None,
                    rejection_reason="Globally optimal min-cost rescue assignment.",
                )
            )
            continue

        if not fac.operational:
            reason = "Hub offline (outage / unavailable)."
        elif shipment.cargo_type not in fac.supported_cargo_types or not (
            fac.min_storage_temp_c <= shipment.min_temp_c
            and fac.max_storage_temp_c >= shipment.max_temp_c
        ):
            reason = f"Incompatible cargo or storage range ({fac.min_storage_temp_c} to {fac.max_storage_temp_c}C)."
        elif opt is None:
            reason = "Infeasible candidate."
        elif fac.available_capacity == 0:
            reason = "Zero available bays prior to fleet allocation."
        elif remaining_cap.get(fac.facility_id, 0) == 0:
            reason = (
                f"All {fac.available_capacity} open bays allocated to higher-marginal-savings trucks "
                f"(cost here ${opt.total_cost_usd:,.0f} at {opt.travel_time_min:.0f}m)."
            )
        elif chosen_opt is not None:
            reason = (
                f"Higher expected loss + diversion cost (${opt.total_cost_usd:,.0f} vs "
                f"selected ${chosen_opt.total_cost_usd:,.0f}; {opt.travel_time_min:.0f}m drive)."
            )
        else:
            net_here = assessment.expected_unrescued_loss_usd - opt.total_cost_usd
            reason = (
                f"Net savings ${net_here:,.0f} is below $500 minimum threshold or outweighed by arrival risk "
                f"({opt.breach_prob_before_arrival * 100:.0f}% breach risk during {opt.travel_time_min:.0f}m drive)."
            )

        alternatives.append(
            AlternativeFacilityEval(
                facility_id=fac.facility_id,
                facility_name=fac.name,
                status="REJECTED",
                travel_time_min=opt.travel_time_min if opt else None,
                expected_total_cost_usd=round(opt.total_cost_usd, 2) if opt else None,
                rejection_reason=reason,
            )
        )

    constraints: list[str] = [
        f"Cargo compatibility [{shipment.min_temp_c}, {shipment.max_temp_c}]C",
        "Strict non-oversubscribed discrete hub bay slots (0 conflicts)",
        "Minimum $500 net expected savings threshold",
    ]
    if previous_assignment and previous_assignment.state == "COMMITTED":
        constraints.append("Active commitment stability lock applied")

    if chosen_opt is not None:
        net_sav = (
            assessment.expected_unrescued_loss_usd - chosen_opt.total_cost_usd
        )
        selection_reason = (
            f"Selected {chosen_opt.facility.name} ({chosen_opt.travel_time_min:.0f}m drive): "
            f"cuts breach risk from {assessment.breach_probability * 100:.0f}% to "
            f"{chosen_opt.breach_prob_before_arrival * 100:.0f}% with ${net_sav:,.0f} net expected savings."
        )
        if backup_fid and backup_fid in facility_by_id:
            bname = facility_by_id[backup_fid].name
            failure_contingency = (
                f"Contingency backup: {bname} ("
                + (
                    "open spare bay available for zero-conflict fallback"
                    if backup_spare
                    else "requires capacity rebalancing across lower-priority assignments"
                )
                + ")."
            )
        else:
            failure_contingency = (
                "No alternate compatible hub exists; failure escalates cargo directly to emergency thermal loss risk."
            )
        reversal_conditions = (
            f"Reassigns if {chosen_opt.facility.name} loses power/capacity, or if highway delay raises "
            f"en-route breach probability so net savings drop below $500."
        )
    else:
        if assessment.breach_probability < 0.15:
            selection_reason = (
                f"Continue route: unrescued risk is low ({assessment.breach_probability * 100:.0f}%), "
                "preserving scarce cold-storage bays for critical cargo."
            )
            reversal_conditions = (
                "Triggers diversion if cooling compressor degrades or telemetry drift elevates breach risk above ~20%."
            )
        else:
            selection_reason = (
                f"Continue route ({state}): available compatible bays were exhausted by higher net-savings "
                "competitors or diversion travel time cannot materially reduce spoilage risk."
            )
            reversal_conditions = (
                "Rescues immediately if a compatible hub bay opens or a higher-risk truck completes stabilization."
            )
        failure_contingency = (
            f"Nearest compatible backup hub: {facility_by_id[backup_fid].name} (monitoring only; not bay-reserved)."
            if backup_fid and backup_fid in facility_by_id
            else "No compatible cold-storage depot available in corridor."
        )

    return DecisionExplanation(
        priority_reason=priority_reason,
        selection_reason=selection_reason,
        alternatives_considered=alternatives,
        active_constraints=constraints,
        failure_contingency=failure_contingency,
        reversal_conditions=reversal_conditions,
        sensor_policy_note=_sensor_policy_text(shipment, assessment),
    )


def build_plan_from_selections(
    plan_id: str,
    strategy_name: str,
    shipments: list[Shipment],
    facilities: list[Facility],
    rollouts: dict[str, MonteCarloRollout],
    selections: dict[str, tuple[CandidateOption | None, list[CandidateOption]]],
    previous_plan: RescuePlan | None = None,
) -> RescuePlan:
    """Assemble a RescuePlan with contingency backups, states, explanations, and stability."""
    remaining_cap: dict[str, int] = {
        f.facility_id: f.available_capacity for f in facilities
    }
    assigned_counts: dict[str, int] = {f.facility_id: 0 for f in facilities}

    for chosen_opt, _ in selections.values():
        if chosen_opt is not None:
            fid = chosen_opt.facility.facility_id
            remaining_cap[fid] = max(0, remaining_cap.get(fid, 0) - 1)
            assigned_counts[fid] = assigned_counts.get(fid, 0) + 1

    facility_by_id = {f.facility_id: f for f in facilities}
    prev_by_sid = (
        {a.shipment_id: a for a in previous_plan.assignments}
        if previous_plan is not None
        else {}
    )
    capacity_conflicts = sum(
        max(0, count - facility_by_id[fid].available_capacity)
        for fid, count in assigned_counts.items()
    )

    assignments: list[RescueAssignment] = []
    total_expected_loss = 0.0
    total_intervention_cost = 0.0
    total_savings = 0.0
    rescued_count = 0
    unassigned_count = 0

    for shipment in shipments:
        sid = shipment.shipment_id
        rollout = rollouts[sid]
        assessment = rollout.assessment
        chosen_opt, ranked = selections[sid]
        prev_assignment = prev_by_sid.get(sid)
        state = _derive_assignment_state(
            shipment, chosen_opt, prev_assignment, facility_by_id
        )

        if chosen_opt is not None:
            rescued_count += 1
            backup_fid, backup_spare = select_backup_option(
                chosen_opt.facility.facility_id, ranked, remaining_cap
            )
            net_savings = round(
                assessment.expected_unrescued_loss_usd
                - chosen_opt.expected_loss_usd
                - chosen_opt.intervention_cost_usd,
                2,
            )
            total_expected_loss += chosen_opt.expected_loss_usd
            total_intervention_cost += chosen_opt.intervention_cost_usd
            total_savings += net_savings

            backup_note = (
                f" Backup: {facility_by_id[backup_fid].name}"
                + (" (open bay)." if backup_spare else " (rebalance needed).")
                if backup_fid
                else " No compatible backup hub available."
            )
            rationale = (
                f"Divert to {chosen_opt.facility.name} ({chosen_opt.travel_time_min:.0f}m away); "
                f"reduces breach risk {assessment.breach_probability * 100:.0f}% -> "
                f"{chosen_opt.breach_prob_before_arrival * 100:.0f}% "
                f"(net savings ${net_savings:,.0f}).{backup_note}"
            )
            explanation = _build_explanation(
                shipment=shipment,
                assessment=assessment,
                chosen_opt=chosen_opt,
                ranked_candidates=ranked,
                facilities=facilities,
                remaining_cap=remaining_cap,
                backup_fid=backup_fid,
                backup_spare=backup_spare,
                previous_assignment=prev_assignment,
                state=state,
            )
            assignments.append(
                RescueAssignment(
                    shipment_id=sid,
                    action="RESCUE",
                    state=state,
                    primary_facility_id=chosen_opt.facility.facility_id,
                    backup_facility_id=backup_fid,
                    backup_has_spare_capacity=backup_spare,
                    travel_time_min=chosen_opt.travel_time_min,
                    breach_prob_before_arrival=chosen_opt.breach_prob_before_arrival,
                    breach_prob_unrescued=assessment.breach_probability,
                    expected_loss_usd=chosen_opt.expected_loss_usd,
                    intervention_cost_usd=chosen_opt.intervention_cost_usd,
                    expected_net_savings_usd=net_savings,
                    rationale=rationale,
                    explanation=explanation,
                )
            )
        else:
            unassigned_count += 1
            total_expected_loss += assessment.expected_unrescued_loss_usd
            backup_fid = ranked[0].facility.facility_id if ranked else None
            reason = (
                "Healthy thermal outlook; continue to destination."
                if assessment.breach_probability < 0.15
                else "No capacity-feasible rescue yields positive net savings; monitor closely."
            )
            explanation = _build_explanation(
                shipment=shipment,
                assessment=assessment,
                chosen_opt=None,
                ranked_candidates=ranked,
                facilities=facilities,
                remaining_cap=remaining_cap,
                backup_fid=backup_fid,
                backup_spare=False,
                previous_assignment=prev_assignment,
                state=state,
            )
            assignments.append(
                RescueAssignment(
                    shipment_id=sid,
                    action="CONTINUE_ROUTE",
                    state=state,
                    primary_facility_id=None,
                    backup_facility_id=backup_fid,
                    backup_has_spare_capacity=False,
                    travel_time_min=None,
                    breach_prob_before_arrival=assessment.breach_probability,
                    breach_prob_unrescued=assessment.breach_probability,
                    expected_loss_usd=assessment.expected_unrescued_loss_usd,
                    intervention_cost_usd=0.0,
                    expected_net_savings_usd=0.0,
                    rationale=reason,
                    explanation=explanation,
                )
            )

    stability: float | None = None
    if previous_plan is not None:
        stability = compute_replanning_stability(
            previous_assignments=previous_plan.assignments,
            new_assignments=assignments,
            facilities=facilities,
            shipments_by_id={s.shipment_id: s for s in shipments},
        )

    return RescuePlan(
        plan_id=plan_id,
        strategy_name=strategy_name,
        assignments=assignments,
        total_expected_loss_usd=round(total_expected_loss, 2),
        total_intervention_cost_usd=round(total_intervention_cost, 2),
        total_expected_savings_usd=round(total_savings, 2),
        rescued_count=rescued_count,
        unassigned_count=unassigned_count,
        capacity_conflicts=capacity_conflicts,
        replanning_stability=stability,
    )


def commit_assignment(plan: RescuePlan, shipment_id: str) -> RescuePlan:
    """Transition an operator-confirmed RESCUE assignment to COMMITTED state."""
    updated = plan.model_copy(deep=True)
    for assignment in updated.assignments:
        if assignment.shipment_id == shipment_id and assignment.action == "RESCUE":
            assignment.state = "COMMITTED"
            break
    return updated


class RescuePlanner:
    """High-level orchestrator for predictive assessment, allocation, and replanning."""

    def __init__(
        self,
        risk_engine: RiskEngine | None = None,
        allocation_engine: AllocationEngine | None = None,
    ) -> None:
        self.risk_engine = risk_engine or RiskEngine()
        self.allocation_engine = allocation_engine or AllocationEngine(self.risk_engine)

    def assess_fleet(
        self, scenario: Scenario, seed_base: int = 1000
    ) -> dict[str, MonteCarloRollout]:
        """Run Monte Carlo risk estimation for every shipment in the scenario."""
        return {
            shipment.shipment_id: self.risk_engine.assess_with_rollout(
                shipment, seed=seed_base + idx
            )
            for idx, shipment in enumerate(scenario.shipments)
        }

    def create_plan(
        self,
        scenario: Scenario,
        previous_plan: RescuePlan | None = None,
        plan_id: str | None = None,
    ) -> tuple[list[RiskAssessment], RescuePlan]:
        """Assess fleet risk and compute optimal primary + backup rescue plan."""
        rollouts = self.assess_fleet(scenario, seed_base=scenario.seed * 100 + 1)
        prev_map: dict[str, str | None] | None = None
        committed_set: set[str] | None = None
        if previous_plan is not None:
            prev_map = {
                a.shipment_id: a.primary_facility_id
                for a in previous_plan.assignments
                if a.action == "RESCUE"
            }
            committed_set = {
                a.shipment_id
                for a in previous_plan.assignments
                if a.state == "COMMITTED"
            }

        selections = self.allocation_engine.solve(
            shipments=scenario.shipments,
            facilities=scenario.facilities,
            rollouts=rollouts,
            previous_facility_by_shipment=prev_map,
            committed_shipments=committed_set,
        )

        assessments = [
            rollouts[s.shipment_id].assessment for s in scenario.shipments
        ]
        plan = build_plan_from_selections(
            plan_id=plan_id or f"PLN-{uuid.uuid4().hex[:8].upper()}",
            strategy_name="DEEPFREEZE Min-Cost",
            shipments=scenario.shipments,
            facilities=scenario.facilities,
            rollouts=rollouts,
            selections=selections,
            previous_plan=previous_plan,
        )
        return assessments, plan

    def replan_after_disruption(
        self,
        scenario: Scenario,
        previous_plan: RescuePlan,
        event: DisruptionEvent,
    ) -> tuple[Scenario, list[RiskAssessment], RescuePlan]:
        """Apply a disruption event and adaptively replan with minimal operational churn."""
        updated_scenario = apply_disruption(scenario, event)
        assessments, updated_plan = self.create_plan(
            updated_scenario, previous_plan=previous_plan
        )
        return updated_scenario, assessments, updated_plan
