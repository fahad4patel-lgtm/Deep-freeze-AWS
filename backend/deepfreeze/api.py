"""FastAPI service & API Gateway compatible backend for DEEPFREEZE."""

from __future__ import annotations

import os
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from deepfreeze import __version__
from deepfreeze.baselines import (
    run_nearest_available_baseline,
    run_urgency_greedy_baseline,
)
from deepfreeze.benchmark import _evaluate_plan_ground_truth, run_benchmark
from deepfreeze.models import (
    BenchmarkReport,
    DecisionRecord,
    DisruptionEvent,
    PredictionValidationReport,
    ReplayFrame,
    RescuePlan,
    RiskAssessment,
    Scenario,
    StrategyOutcome,
    WhatIfAdjustment,
)
from deepfreeze.repository import PlanBundle, StateRepository, create_repository
from deepfreeze.rescue_planner import RescuePlanner, commit_assignment
from deepfreeze.risk_engine import RiskEngine, validate_prediction_calibration
from deepfreeze.simulator import (
    advance_scenario_step,
    apply_whatif_adjustment,
    generate_scenario,
)


class GenerateScenarioRequest(BaseModel):
    seed: int = Field(42, ge=0, le=999_999)
    num_shipments: int = Field(12, ge=3, le=30)


class StepScenarioRequest(BaseModel):
    dt_min: float = Field(5.0, ge=1.0, le=20.0)


class CommitAssignmentRequest(BaseModel):
    shipment_id: str = Field(..., min_length=1, max_length=64)


class RunBenchmarkRequest(BaseModel):
    seeds: list[int] = Field(
        default_factory=lambda: list(range(42, 92)),
        min_length=1,
        max_length=100,
    )
    num_shipments: int = Field(12, ge=4, le=24)
    num_simulations: int = Field(300, ge=100, le=2000)


class ScenarioPlanResponse(BaseModel):
    scenario: Scenario
    assessments: list[RiskAssessment]
    plan: RescuePlan
    updated_at_iso: str
    previous_plan_id: str | None = None
    decision_history: list[DecisionRecord] = Field(default_factory=list)
    replay_frames: list[ReplayFrame] = Field(default_factory=list)


class ScenarioComparisonResponse(BaseModel):
    scenario_id: str
    outcomes: list[StrategyOutcome]
    plans: list[RescuePlan]


def _diff_assignments(
    prev_plan: RescuePlan, new_plan: RescuePlan
) -> tuple[list[str], int]:
    """Identify shipments whose rescue destination changed and count preserved commitments."""
    prev_by_sid = {a.shipment_id: a for a in prev_plan.assignments}
    affected: list[str] = []
    preserved_committed = 0

    for new_a in new_plan.assignments:
        old_a = prev_by_sid.get(new_a.shipment_id)
        if old_a is None:
            continue
        if (
            old_a.action != new_a.action
            or old_a.primary_facility_id != new_a.primary_facility_id
        ):
            affected.append(new_a.shipment_id)
        elif old_a.state == "COMMITTED" and new_a.state == "COMMITTED":
            preserved_committed += 1
    return affected, preserved_committed


def _compact_frame_snapshot(
    frame_index: int,
    sim_minute: float,
    label: str,
    trigger: str,
    scenario: Scenario,
    assessments: list[RiskAssessment],
    plan: RescuePlan,
) -> ReplayFrame:
    return ReplayFrame(
        frame_index=frame_index,
        sim_minute=sim_minute,
        label=label,
        trigger=trigger,
        is_simulated=True,
        scenario=scenario,
        assessments=assessments,
        plan=plan,
    )


def create_app(repository: StateRepository | None = None) -> FastAPI:
    """Construct configured FastAPI application."""
    repo = repository or create_repository()
    risk_engine = RiskEngine(num_simulations=500)
    planner = RescuePlanner(risk_engine=risk_engine)

    raw_origins = os.getenv("DEEPFREEZE_CORS_ORIGINS", "*").strip()
    allow_origins = (
        ["*"]
        if raw_origins == "*"
        else [o.strip() for o in raw_origins.split(",") if o.strip()]
    )

    app = FastAPI(
        title="DEEPFREEZE Cold-Chain Rescue API",
        version=__version__,
        description=(
            "Uncertainty-aware predictive cold-chain risk, min-cost allocation, "
            "and minimal-disruption adaptive replanning."
        ),
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allow_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
    )

    @app.get("/health")
    def health() -> dict[str, str]:
        return {
            "status": "ok",
            "service": "deepfreeze",
            "version": __version__,
            "storage_backend": repo.backend_name,
            "runtime": "aws-lambda"
            if os.getenv("AWS_LAMBDA_FUNCTION_NAME")
            else "uvicorn-local",
            "reports_bucket": os.getenv("DEEPFREEZE_REPORTS_BUCKET", "").strip()
            or "local",
            "region": os.getenv("AWS_REGION", "").strip() or "local",
        }

    @app.get("/scenarios")
    def list_scenarios() -> list[dict[str, Any]]:
        return repo.list_scenario_summaries()

    @app.post("/scenarios/generate", response_model=ScenarioPlanResponse)
    def generate_and_plan(req: GenerateScenarioRequest) -> ScenarioPlanResponse:
        scenario = generate_scenario(seed=req.seed, num_shipments=req.num_shipments)
        assessments, plan = planner.create_plan(scenario)
        open_bays = sum(f.available_capacity for f in scenario.facilities)
        at_risk = sum(1 for a in assessments if a.risk_tier != "LOW")

        init_record = DecisionRecord(
            step_index=0,
            sim_minute=0.0,
            trigger="SCENARIO_INIT",
            summary=(
                f"Initial fleet triage: {at_risk} at-risk shipments evaluated against "
                f"{open_bays} open bays; {plan.rescued_count} rescues allocated."
            ),
            affected_shipments=[
                a.shipment_id for a in plan.assignments if a.action == "RESCUE"
            ],
            preserved_commitments=0,
            replanning_stability=1.0,
            rescued_count=plan.rescued_count,
            capacity_conflicts=plan.capacity_conflicts,
        )
        init_frame = _compact_frame_snapshot(
            frame_index=0,
            sim_minute=0.0,
            label="t+0m Initial Triage",
            trigger="SCENARIO_INIT",
            scenario=scenario,
            assessments=assessments,
            plan=plan,
        )
        bundle = PlanBundle(
            scenario=scenario,
            assessments=assessments,
            plan=plan,
            decision_history=[init_record],
            replay_frames=[init_frame],
        )
        repo.save_bundle(bundle)
        return ScenarioPlanResponse(
            scenario=scenario,
            assessments=assessments,
            plan=plan,
            updated_at_iso=bundle.updated_at_iso,
            decision_history=bundle.decision_history,
            replay_frames=bundle.replay_frames,
        )

    @app.get("/scenarios/{scenario_id}", response_model=ScenarioPlanResponse)
    def get_scenario(scenario_id: str) -> ScenarioPlanResponse:
        bundle = repo.get_bundle(scenario_id)
        if bundle is None:
            raise HTTPException(
                status_code=404, detail=f"Scenario {scenario_id} not found"
            )
        return ScenarioPlanResponse(
            scenario=bundle.scenario,
            assessments=bundle.assessments,
            plan=bundle.plan,
            updated_at_iso=bundle.updated_at_iso,
            decision_history=bundle.decision_history,
            replay_frames=bundle.replay_frames,
        )

    @app.post("/scenarios/{scenario_id}/commit", response_model=ScenarioPlanResponse)
    def commit_shipment_rescue(
        scenario_id: str, req: CommitAssignmentRequest
    ) -> ScenarioPlanResponse:
        bundle = repo.get_bundle(scenario_id)
        if bundle is None:
            raise HTTPException(
                status_code=404, detail=f"Scenario {scenario_id} not found"
            )
        target_assignment = next(
            (a for a in bundle.plan.assignments if a.shipment_id == req.shipment_id),
            None,
        )
        if target_assignment is None:
            raise HTTPException(
                status_code=404, detail=f"Shipment {req.shipment_id} not found"
            )
        if target_assignment.action != "RESCUE":
            raise HTTPException(
                status_code=400,
                detail=f"Shipment {req.shipment_id} has CONTINUE_ROUTE plan and cannot commit rescue bay.",
            )

        updated_plan = commit_assignment(bundle.plan, req.shipment_id)
        last_min = bundle.replay_frames[-1].sim_minute if bundle.replay_frames else 0.0
        step_idx = len(bundle.decision_history)
        record = DecisionRecord(
            step_index=step_idx,
            sim_minute=last_min,
            trigger="DISPATCH_COMMIT",
            summary=(
                f"Operator committed rescue dispatch for {req.shipment_id} -> "
                f"{target_assignment.primary_facility_id}."
            ),
            affected_shipments=[req.shipment_id],
            preserved_commitments=sum(
                1 for a in updated_plan.assignments if a.state == "COMMITTED"
            ),
            replanning_stability=1.0,
            rescued_count=updated_plan.rescued_count,
            capacity_conflicts=updated_plan.capacity_conflicts,
        )
        history = [*bundle.decision_history, record]
        frames = [
            *bundle.replay_frames,
            _compact_frame_snapshot(
                frame_index=len(bundle.replay_frames),
                sim_minute=last_min,
                label=f"t+{int(last_min)}m Committed {req.shipment_id}",
                trigger="DISPATCH_COMMIT",
                scenario=bundle.scenario,
                assessments=bundle.assessments,
                plan=updated_plan,
            ),
        ][-12:]
        new_bundle = PlanBundle(
            scenario=bundle.scenario,
            assessments=bundle.assessments,
            plan=updated_plan,
            decision_history=history,
            replay_frames=frames,
        )
        repo.save_bundle(new_bundle)
        return ScenarioPlanResponse(
            scenario=new_bundle.scenario,
            assessments=new_bundle.assessments,
            plan=new_bundle.plan,
            updated_at_iso=new_bundle.updated_at_iso,
            previous_plan_id=bundle.plan.plan_id,
            decision_history=new_bundle.decision_history,
            replay_frames=new_bundle.replay_frames,
        )

    @app.post("/scenarios/{scenario_id}/disrupt", response_model=ScenarioPlanResponse)
    def trigger_disruption(
        scenario_id: str, event: DisruptionEvent
    ) -> ScenarioPlanResponse:
        bundle = repo.get_bundle(scenario_id)
        if bundle is None:
            raise HTTPException(
                status_code=404, detail=f"Scenario {scenario_id} not found"
            )

        updated_scenario, assessments, replanned = planner.replan_after_disruption(
            scenario=bundle.scenario,
            previous_plan=bundle.plan,
            event=event,
        )
        affected, preserved = _diff_assignments(bundle.plan, replanned)
        last_min = bundle.replay_frames[-1].sim_minute if bundle.replay_frames else 0.0
        stab_pct = round((replanned.replanning_stability or 1.0) * 100.0, 1)
        record = DecisionRecord(
            step_index=len(bundle.decision_history),
            sim_minute=last_min,
            trigger=event.event_type,
            summary=(
                f"{event.description}: {len(affected)} route(s) adjusted, "
                f"{preserved} committed dispatch(es) preserved ({stab_pct}% stability, "
                f"{replanned.capacity_conflicts} conflicts)."
            ),
            affected_shipments=affected,
            preserved_commitments=preserved,
            replanning_stability=replanned.replanning_stability,
            rescued_count=replanned.rescued_count,
            capacity_conflicts=replanned.capacity_conflicts,
        )
        history = [*bundle.decision_history, record]
        frames = [
            *bundle.replay_frames,
            _compact_frame_snapshot(
                frame_index=len(bundle.replay_frames),
                sim_minute=last_min,
                label=f"t+{int(last_min)}m {event.event_type.replace('_', ' ').title()}",
                trigger=event.event_type,
                scenario=updated_scenario,
                assessments=assessments,
                plan=replanned,
            ),
        ][-12:]
        new_bundle = PlanBundle(
            scenario=updated_scenario,
            assessments=assessments,
            plan=replanned,
            decision_history=history,
            replay_frames=frames,
        )
        repo.save_bundle(new_bundle)
        return ScenarioPlanResponse(
            scenario=updated_scenario,
            assessments=assessments,
            plan=replanned,
            updated_at_iso=new_bundle.updated_at_iso,
            previous_plan_id=bundle.plan.plan_id,
            decision_history=new_bundle.decision_history,
            replay_frames=new_bundle.replay_frames,
        )

    @app.post("/scenarios/{scenario_id}/whatif", response_model=ScenarioPlanResponse)
    def run_whatif_sandbox(
        scenario_id: str, adj: WhatIfAdjustment
    ) -> ScenarioPlanResponse:
        bundle = repo.get_bundle(scenario_id)
        if bundle is None:
            raise HTTPException(
                status_code=404, detail=f"Scenario {scenario_id} not found"
            )

        updated_scenario = apply_whatif_adjustment(bundle.scenario, adj)
        assessments, updated_plan = planner.create_plan(
            updated_scenario, previous_plan=bundle.plan
        )
        affected, preserved = _diff_assignments(bundle.plan, updated_plan)
        last_min = bundle.replay_frames[-1].sim_minute if bundle.replay_frames else 0.0
        record = DecisionRecord(
            step_index=len(bundle.decision_history),
            sim_minute=last_min,
            trigger=f"WHATIF_{adj.adjustment_type}",
            summary=(
                f"What-if simulation ({adj.adjustment_type} on {adj.target_id}): "
                f"{updated_plan.rescued_count} rescues, {len(affected)} updated route(s), "
                f"{updated_plan.capacity_conflicts} conflicts."
            ),
            affected_shipments=affected,
            preserved_commitments=preserved,
            replanning_stability=updated_plan.replanning_stability,
            rescued_count=updated_plan.rescued_count,
            capacity_conflicts=updated_plan.capacity_conflicts,
        )
        history = [*bundle.decision_history, record]
        frames = [
            *bundle.replay_frames,
            _compact_frame_snapshot(
                frame_index=len(bundle.replay_frames),
                sim_minute=last_min,
                label=f"t+{int(last_min)}m What-If ({adj.target_id})",
                trigger=f"WHATIF_{adj.adjustment_type}",
                scenario=updated_scenario,
                assessments=assessments,
                plan=updated_plan,
            ),
        ][-12:]
        new_bundle = PlanBundle(
            scenario=updated_scenario,
            assessments=assessments,
            plan=updated_plan,
            decision_history=history,
            replay_frames=frames,
        )
        repo.save_bundle(new_bundle)
        return ScenarioPlanResponse(
            scenario=updated_scenario,
            assessments=assessments,
            plan=updated_plan,
            updated_at_iso=new_bundle.updated_at_iso,
            previous_plan_id=bundle.plan.plan_id,
            decision_history=new_bundle.decision_history,
            replay_frames=new_bundle.replay_frames,
        )

    @app.post("/scenarios/{scenario_id}/step", response_model=ScenarioPlanResponse)
    def step_scenario(
        scenario_id: str, req: StepScenarioRequest | None = None
    ) -> ScenarioPlanResponse:
        bundle = repo.get_bundle(scenario_id)
        if bundle is None:
            raise HTTPException(
                status_code=404, detail=f"Scenario {scenario_id} not found"
            )
        dt = req.dt_min if req is not None else 5.0
        stepped = advance_scenario_step(bundle.scenario, bundle.plan, dt_min=dt)
        assessments, updated_plan = planner.create_plan(
            stepped, previous_plan=bundle.plan
        )
        last_min = (
            (bundle.replay_frames[-1].sim_minute if bundle.replay_frames else 0.0) + dt
        )
        affected, preserved = _diff_assignments(bundle.plan, updated_plan)
        completed_count = sum(1 for a in updated_plan.assignments if a.state == "COMPLETED")
        record = DecisionRecord(
            step_index=len(bundle.decision_history),
            sim_minute=last_min,
            trigger="TELEMETRY_STEP",
            summary=(
                f"Simulated +{(int(dt))}m corridor advance (t+{int(last_min)}m): "
                f"{updated_plan.rescued_count} active rescues, {completed_count} docked safe."
            ),
            affected_shipments=affected,
            preserved_commitments=preserved,
            replanning_stability=updated_plan.replanning_stability,
            rescued_count=updated_plan.rescued_count,
            capacity_conflicts=updated_plan.capacity_conflicts,
        )
        history = [*bundle.decision_history, record][-25:]
        frames = [
            *bundle.replay_frames,
            _compact_frame_snapshot(
                frame_index=len(bundle.replay_frames),
                sim_minute=last_min,
                label=f"t+{int(last_min)}m Telemetry Tick",
                trigger="TELEMETRY_STEP",
                scenario=stepped,
                assessments=assessments,
                plan=updated_plan,
            ),
        ][-12:]
        new_bundle = PlanBundle(
            scenario=stepped,
            assessments=assessments,
            plan=updated_plan,
            decision_history=history,
            replay_frames=frames,
        )
        repo.save_bundle(new_bundle)
        return ScenarioPlanResponse(
            scenario=stepped,
            assessments=assessments,
            plan=updated_plan,
            updated_at_iso=new_bundle.updated_at_iso,
            previous_plan_id=bundle.plan.plan_id,
            decision_history=new_bundle.decision_history,
            replay_frames=new_bundle.replay_frames,
        )

    @app.get("/scenarios/{scenario_id}/replay")
    def get_scenario_replay(scenario_id: str) -> dict[str, Any]:
        bundle = repo.get_bundle(scenario_id)
        if bundle is None:
            raise HTTPException(
                status_code=404, detail=f"Scenario {scenario_id} not found"
            )
        return {
            "scenario_id": scenario_id,
            "decision_history": [d.model_dump() for d in bundle.decision_history],
            "replay_frames": [f.model_dump() for f in bundle.replay_frames],
        }

    @app.post(
        "/scenarios/{scenario_id}/compare", response_model=ScenarioComparisonResponse
    )
    def compare_on_scenario(scenario_id: str) -> ScenarioComparisonResponse:
        bundle = repo.get_bundle(scenario_id)
        if bundle is None:
            raise HTTPException(
                status_code=404, detail=f"Scenario {scenario_id} not found"
            )

        scn = bundle.scenario
        rollouts = planner.assess_fleet(scn, seed_base=scn.seed * 100 + 1)
        df_plan = bundle.plan
        urg_plan = run_urgency_greedy_baseline(scn, rollouts, risk_engine)
        near_plan = run_nearest_available_baseline(scn, rollouts, risk_engine)

        plans = [df_plan, urg_plan, near_plan]
        outcomes: list[StrategyOutcome] = []
        for plan in plans:
            (
                at_risk,
                rescued,
                failed_r,
                breaches,
                loss,
                conflicts,
                times,
            ) = _evaluate_plan_ground_truth(scn, plan, eval_seed=scn.seed * 997)
            avg_t = sum(times) / len(times) if times else 0.0
            outcomes.append(
                StrategyOutcome(
                    strategy_name=plan.strategy_name,
                    total_shipments=len(scn.shipments),
                    at_risk_shipments=at_risk,
                    rescued_shipments=rescued,
                    breach_incidents=breaches,
                    failed_rescues=failed_r,
                    total_operational_loss_usd=round(loss, 2),
                    capacity_conflicts=conflicts,
                    avg_intervention_time_min=round(avg_t, 1),
                    replanning_stability=plan.replanning_stability
                    if plan.replanning_stability is not None
                    else 1.0,
                )
            )
        return ScenarioComparisonResponse(
            scenario_id=scenario_id, outcomes=outcomes, plans=plans
        )

    @app.post("/benchmarks/run", response_model=BenchmarkReport)
    def execute_benchmark(req: RunBenchmarkRequest) -> BenchmarkReport:
        report = run_benchmark(
            seeds=req.seeds,
            num_shipments=req.num_shipments,
            num_simulations=req.num_simulations,
        )
        repo.save_benchmark(report)
        return report

    @app.get("/benchmarks/latest", response_model=BenchmarkReport)
    def get_latest_benchmark() -> BenchmarkReport:
        report = repo.get_latest_benchmark()
        if report is None:
            report = run_benchmark(seeds=list(range(42, 92)), num_simulations=300)
            repo.save_benchmark(report)
        return report

    @app.get("/validation/calibration", response_model=PredictionValidationReport)
    def get_prediction_calibration() -> PredictionValidationReport:
        return validate_prediction_calibration(
            seeds=list(range(42, 62)), num_shipments=12, num_simulations=300
        )

    return app


app = create_app()
