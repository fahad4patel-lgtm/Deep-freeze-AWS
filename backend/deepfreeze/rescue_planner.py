"""Adaptive Rescue Planner combining RiskEngine, AllocationEngine, and contingency backups."""

from __future__ import annotations

import uuid

from deepfreeze.allocation_engine import (
    AllocationEngine,
    CandidateOption,
    compute_replanning_stability,
)
from deepfreeze.models import (
    DisruptionEvent,
    Facility,
    RescueAssignment,
    RescuePlan,
    RiskAssessment,
    Scenario,
    Shipment,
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


def build_plan_from_selections(
    plan_id: str,
    strategy_name: str,
    shipments: list[Shipment],
    facilities: list[Facility],
    rollouts: dict[str, MonteCarloRollout],
    selections: dict[str, tuple[CandidateOption | None, list[CandidateOption]]],
    previous_plan: RescuePlan | None = None,
) -> RescuePlan:
    """Assemble a RescuePlan with contingency backups and fleet-level metrics."""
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
                + (" (open bay)." if backup_spare else " (preemption needed).")
                if backup_fid
                else " No compatible backup hub available."
            )
            rationale = (
                f"Divert to {chosen_opt.facility.name} ({chosen_opt.travel_time_min:.0f}m away); "
                f"reduces breach risk {assessment.breach_probability * 100:.0f}% -> "
                f"{chosen_opt.breach_prob_before_arrival * 100:.0f}% "
                f"(net savings ${net_savings:,.0f}).{backup_note}"
            )
            assignments.append(
                RescueAssignment(
                    shipment_id=sid,
                    action="RESCUE",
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
                )
            )
        else:
            unassigned_count += 1
            total_expected_loss += assessment.expected_unrescued_loss_usd
            reason = (
                "Healthy thermal outlook; continue to destination."
                if assessment.breach_probability < 0.15
                else "No capacity-feasible rescue yields positive net savings; monitor closely."
            )
            assignments.append(
                RescueAssignment(
                    shipment_id=sid,
                    action="CONTINUE_ROUTE",
                    primary_facility_id=None,
                    backup_facility_id=ranked[0].facility.facility_id if ranked else None,
                    backup_has_spare_capacity=False,
                    travel_time_min=None,
                    breach_prob_before_arrival=assessment.breach_probability,
                    breach_prob_unrescued=assessment.breach_probability,
                    expected_loss_usd=assessment.expected_unrescued_loss_usd,
                    intervention_cost_usd=0.0,
                    expected_net_savings_usd=0.0,
                    rationale=reason,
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
        if previous_plan is not None:
            prev_map = {
                a.shipment_id: a.primary_facility_id
                for a in previous_plan.assignments
                if a.action == "RESCUE"
            }

        selections = self.allocation_engine.solve(
            shipments=scenario.shipments,
            facilities=scenario.facilities,
            rollouts=rollouts,
            previous_facility_by_shipment=prev_map,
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
