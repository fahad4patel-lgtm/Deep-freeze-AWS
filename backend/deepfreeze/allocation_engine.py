"""Global minimum-cost shipment-to-facility rescue allocation solver."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.optimize import linear_sum_assignment

from deepfreeze.models import (
    Facility,
    RescueAssignment,
    Shipment,
    estimate_travel_time_min,
)
from deepfreeze.risk_engine import MonteCarloRollout, RiskEngine

INFEASIBLE_COST = 1e12


@dataclass(frozen=True)
class CandidateOption:
    """Evaluated cost and survival metrics for assigning a shipment to a facility."""

    facility: Facility
    travel_time_min: float
    breach_prob_before_arrival: float
    expected_loss_usd: float
    intervention_cost_usd: float
    total_cost_usd: float


class AllocationEngine:
    """Solves optimal multi-shipment rescue allocation under capacity and compatibility."""

    def __init__(
        self,
        risk_engine: RiskEngine,
        travel_cost_per_min_usd: float = 18.0,
        replanning_switch_penalty_usd: float = 32_000.0,
        minimum_net_savings_usd: float = 500.0,
    ) -> None:
        self.risk_engine = risk_engine
        self.travel_cost_per_min_usd = travel_cost_per_min_usd
        self.replanning_switch_penalty_usd = replanning_switch_penalty_usd
        self.minimum_net_savings_usd = minimum_net_savings_usd

    def evaluate_candidate_facility(
        self,
        shipment: Shipment,
        rollout: MonteCarloRollout,
        facility: Facility,
    ) -> CandidateOption | None:
        """Compute rescue feasibility, survival probability, and total expected cost."""
        if not facility.is_compatible(shipment):
            return None

        travel_time = estimate_travel_time_min(
            shipment.location, facility.location, shipment.speed_kmh
        )
        p_breach_rescue = self.risk_engine.evaluate_rescue_breach_probability(
            rollout=rollout,
            travel_time_min=travel_time,
            facility_reliability=facility.cooling_reliability,
        )
        severity_factor = min(1.0, 0.85 + 0.03 * shipment.priority)
        expected_loss = (
            p_breach_rescue * shipment.cargo_value_usd * severity_factor
        )
        intervention_cost = (
            facility.handling_cost_usd + travel_time * self.travel_cost_per_min_usd
        )
        return CandidateOption(
            facility=facility,
            travel_time_min=round(travel_time, 1),
            breach_prob_before_arrival=round(p_breach_rescue, 4),
            expected_loss_usd=round(expected_loss, 2),
            intervention_cost_usd=round(intervention_cost, 2),
            total_cost_usd=expected_loss + intervention_cost,
        )

    def solve(
        self,
        shipments: list[Shipment],
        facilities: list[Facility],
        rollouts: dict[str, MonteCarloRollout],
        previous_facility_by_shipment: dict[str, str | None] | None = None,
        committed_shipments: set[str] | None = None,
    ) -> dict[str, tuple[CandidateOption | None, list[CandidateOption]]]:
        """Solve global min-cost assignment via Hungarian linear sum assignment.

        Returns a mapping `shipment_id -> (selected_primary_option, ranked_candidates)`.
        `selected_primary_option` is None when CONTINUE_ROUTE is globally optimal.
        """
        if not shipments:
            return {}

        prev_map = previous_facility_by_shipment or {}
        committed_set = committed_shipments or set()
        facility_by_id = {f.facility_id: f for f in facilities}

        # Precompute all compatible candidate options per shipment
        candidates_by_shipment: dict[str, list[CandidateOption]] = {}
        option_lookup: dict[tuple[str, str], CandidateOption] = {}
        for shipment in shipments:
            rollout = rollouts[shipment.shipment_id]
            opts: list[CandidateOption] = []
            for fac in facilities:
                opt = self.evaluate_candidate_facility(shipment, rollout, fac)
                if opt is not None:
                    opts.append(opt)
                    option_lookup[(shipment.shipment_id, fac.facility_id)] = opt
            opts.sort(key=lambda o: o.total_cost_usd)
            candidates_by_shipment[shipment.shipment_id] = opts

        # Expand each operational facility's available capacity into discrete slots
        slot_facilities: list[Facility] = []
        for fac in facilities:
            for _ in range(fac.available_capacity):
                slot_facilities.append(fac)

        num_shipments = len(shipments)
        num_slots = len(slot_facilities)
        # Add 1 dedicated CONTINUE_ROUTE column per shipment so feasibility is guaranteed
        total_cols = num_slots + num_shipments
        cost_matrix = np.full((num_shipments, total_cols), INFEASIBLE_COST, dtype=float)

        for row_idx, shipment in enumerate(shipments):
            sid = shipment.shipment_id
            unrescued_loss = rollouts[sid].assessment.expected_unrescued_loss_usd
            prev_fid = prev_map.get(sid)
            prev_still_valid = (
                prev_fid is not None
                and prev_fid in facility_by_id
                and facility_by_id[prev_fid].is_compatible(shipment)
                and facility_by_id[prev_fid].available_capacity > 0
            )

            # Diagonal CONTINUE_ROUTE column for this shipment
            continue_col = num_slots + row_idx
            lock_penalty = (
                1e7
                if prev_still_valid and sid in committed_set
                else (self.replanning_switch_penalty_usd if prev_still_valid else 0.0)
            )
            cost_matrix[row_idx, continue_col] = unrescued_loss + lock_penalty

            # Facility bay columns
            for col_idx, fac in enumerate(slot_facilities):
                opt = option_lookup.get((sid, fac.facility_id))
                if opt is None:
                    continue
                # Avoid rescuing if it saves less than minimum_net_savings_usd
                net_savings = unrescued_loss - opt.total_cost_usd
                if net_savings < self.minimum_net_savings_usd and not prev_still_valid:
                    continue

                switch_penalty = (
                    lock_penalty
                    if prev_still_valid and fac.facility_id != prev_fid
                    else 0.0
                )
                cost_matrix[row_idx, col_idx] = opt.total_cost_usd + switch_penalty

        row_ind, col_ind = linear_sum_assignment(cost_matrix)

        result: dict[str, tuple[CandidateOption | None, list[CandidateOption]]] = {}
        for r, c in zip(row_ind, col_ind):
            shipment = shipments[r]
            sid = shipment.shipment_id
            ranked = candidates_by_shipment[sid]
            if c < num_slots and cost_matrix[r, c] < INFEASIBLE_COST * 0.5:
                chosen_fac = slot_facilities[c]
                chosen_opt = option_lookup[(sid, chosen_fac.facility_id)]
                result[sid] = (chosen_opt, ranked)
            else:
                result[sid] = (None, ranked)

        return result


def compute_replanning_stability(
    previous_assignments: list[RescueAssignment],
    new_assignments: list[RescueAssignment],
    facilities: list[Facility],
    shipments_by_id: dict[str, Shipment],
) -> float:
    """Measure fraction of still-feasible prior commitments preserved after replanning."""
    facility_by_id = {f.facility_id: f for f in facilities}
    new_by_id = {a.shipment_id: a for a in new_assignments}

    feasible_prior_rescues = []
    for prev in previous_assignments:
        if prev.action != "RESCUE" or prev.primary_facility_id is None:
            continue
        fac = facility_by_id.get(prev.primary_facility_id)
        shipment = shipments_by_id.get(prev.shipment_id)
        if fac is not None and shipment is not None and fac.is_compatible(shipment) and fac.available_capacity > 0:
            feasible_prior_rescues.append(prev)

    if feasible_prior_rescues:
        preserved = sum(
            1
            for prev in feasible_prior_rescues
            if new_by_id.get(prev.shipment_id) is not None
            and new_by_id[prev.shipment_id].action == "RESCUE"
            and new_by_id[prev.shipment_id].primary_facility_id == prev.primary_facility_id
        )
        return round(preserved / len(feasible_prior_rescues), 3)

    # Fallback if no prior rescue remained physically feasible
    if not previous_assignments:
        return 1.0
    preserved_all = sum(
        1
        for prev in previous_assignments
        if new_by_id.get(prev.shipment_id) is not None
        and new_by_id[prev.shipment_id].action == prev.action
        and new_by_id[prev.shipment_id].primary_facility_id == prev.primary_facility_id
    )
    return round(preserved_all / len(previous_assignments), 3)
