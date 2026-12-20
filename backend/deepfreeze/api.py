"""FastAPI service & API Gateway compatible backend for DEEPFREEZE."""

from __future__ import annotations

import os
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, Header, HTTPException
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
    Facility,
    GeoPoint,
    PredictionValidationReport,
    ReplayFrame,
    RescuePlan,
    RiskAssessment,
    Scenario,
    SensorStatus,
    Shipment,
    StrategyOutcome,
    TelemetryReading,
    WhatIfAdjustment,
)
from deepfreeze.orgs import (
    AuthSessionResponse,
    CsvImportReport,
    LoginRequest,
    OrgActivationSummary,
    Organisation,
    OrganisationPublic,
    OrgFacilityCreate,
    OrgFacilityUpdate,
    OrgRepository,
    OrgShipmentCreate,
    OrgWorkspaceState,
    RegisterOrgRequest,
    ShipmentCsvImportRequest,
    TelemetryCsvImportRequest,
    TelemetryIngestRequest,
    create_org_repository,
    ensure_demo_org_seeded,
    generate_api_key,
    hash_api_key,
    hash_password,
    issue_session_token,
    parse_shipments_csv,
    parse_telemetry_csv,
    verify_password,
    verify_session_token,
)
from deepfreeze.repository import PlanBundle, StateRepository, create_repository
from deepfreeze.rescue_planner import RescuePlanner, commit_assignment
from deepfreeze.risk_engine import RiskEngine, validate_prediction_calibration
from deepfreeze.simulator import (
    advance_scenario_step,
    apply_whatif_adjustment,
    generate_scenario,
)
from deepfreeze.winter_catalog import (
    CommodityProfile,
    get_default_catalog,
)
from deepfreeze.winter_engine import (
    WINTER_SCENARIO_PRESETS,
    WinterBenchmarkRow,
    WinterScenarioPreset,
    WinterScenarioResponse,
    run_winter_benchmark,
    run_winter_scenario,
)


class RunWinterScenarioRequest(BaseModel):
    preset_id: str = Field("W02-COLD-WAVE-NORTH")
    seed: int = Field(42, ge=0, le=999_999)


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


def create_app(
    repository: StateRepository | None = None,
    org_repository: OrgRepository | None = None,
) -> FastAPI:
    """Construct configured FastAPI application."""
    repo = repository or create_repository()
    org_repo = org_repository or create_org_repository()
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
        allow_methods=["GET", "POST", "PUT", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-API-Key"],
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

    # -----------------------------------------------------------------------
    # Winter-Only Cargo Protection & Commodity Intelligence Endpoints
    # -----------------------------------------------------------------------
    winter_catalog = get_default_catalog()

    @app.get("/winter/commodities", response_model=list[CommodityProfile])
    def list_winter_commodities() -> list[CommodityProfile]:
        return list(winter_catalog.values())

    @app.post("/winter/commodities", response_model=CommodityProfile, status_code=201)
    def add_winter_commodity(profile: CommodityProfile) -> CommodityProfile:
        winter_catalog[profile.product_id] = profile
        return profile

    @app.get("/winter/scenarios", response_model=list[WinterScenarioPreset])
    def list_winter_scenarios() -> list[WinterScenarioPreset]:
        return WINTER_SCENARIO_PRESETS

    @app.post("/winter/scenarios/run", response_model=WinterScenarioResponse)
    def execute_winter_scenario(req: RunWinterScenarioRequest) -> WinterScenarioResponse:
        return run_winter_scenario(req.preset_id, winter_catalog, seed=req.seed)

    @app.post("/winter/benchmarks/run", response_model=list[WinterBenchmarkRow])
    def execute_winter_benchmark() -> list[WinterBenchmarkRow]:
        return run_winter_benchmark(winter_catalog)

    # -----------------------------------------------------------------------
    # Multi-Organisation Onboarding, Tenant Isolation & Customer Operations
    # -----------------------------------------------------------------------

    def _org_public(org: Organisation) -> OrganisationPublic:
        facs = org_repo.list_facilities(org.org_id)
        shps = org_repo.list_shipments(org.org_id)
        return OrganisationPublic.from_org(org, facility_count=len(facs), shipment_count=len(shps))

    def _require_bearer(org_id: str, authorization: str | None) -> Organisation:
        if not authorization or not authorization.lower().startswith("bearer "):
            raise HTTPException(status_code=401, detail="Missing Bearer session token.")
        token = authorization.split(" ", 1)[1].strip()
        claims = verify_session_token(token)
        if not claims:
            raise HTTPException(status_code=401, detail="Invalid or expired session token.")
        if claims["org_id"] != org_id:
            raise HTTPException(status_code=403, detail="Access denied: token belongs to another organisation.")
        org = org_repo.get_org(org_id)
        if not org:
            raise HTTPException(status_code=404, detail="Organisation not found.")
        return org

    def _require_bearer_or_api_key(
        org_id: str,
        authorization: str | None,
        x_api_key: str | None,
    ) -> Organisation:
        if x_api_key:
            key_org = org_repo.get_org_by_api_key_hash(hash_api_key(x_api_key))
            if not key_org:
                raise HTTPException(status_code=401, detail="Invalid X-API-Key.")
            if key_org.org_id != org_id:
                raise HTTPException(status_code=403, detail="Access denied: API key belongs to another organisation.")
            return key_org
        return _require_bearer(org_id, authorization)

    def _apply_telemetry_reading(org_id: str, reading: TelemetryIngestRequest) -> Shipment:
        shp = org_repo.get_shipment(org_id, reading.shipment_id)
        if shp is None:
            raise HTTPException(status_code=404, detail=f"Shipment {reading.shipment_id} not found in organisation.")
        ts = reading.timestamp_min
        if ts is None:
            ts = (shp.telemetry_history[-1].timestamp_min + 5.0) if shp.telemetry_history else 0.0
        history = [
            *shp.telemetry_history,
            TelemetryReading(timestamp_min=ts, observed_temp_c=reading.observed_temp_c),
        ][-48:]

        new_loc = (
            GeoPoint(lat=reading.lat, lon=reading.lon)
            if reading.lat is not None and reading.lon is not None
            else shp.location
        )
        # Preserve missing sensor readings strictly as DISCONNECTED / stale (never fabricate!)
        if reading.observed_temp_c is None:
            new_status = SensorStatus.DISCONNECTED
            new_staleness = (
                reading.sensor_staleness_min
                if reading.sensor_staleness_min is not None
                else shp.sensor_staleness_min + 5.0
            )
        else:
            new_status = reading.sensor_status or SensorStatus.NOMINAL
            new_staleness = reading.sensor_staleness_min if reading.sensor_staleness_min is not None else 0.0

        updated = shp.model_copy(
            update={
                "location": new_loc,
                "telemetry_history": history,
                "sensor_status": new_status,
                "sensor_staleness_min": new_staleness,
                "ground_truth": None,
            }
        )
        org_repo.save_shipment(org_id, updated)
        return updated

    @app.post("/orgs/register", response_model=AuthSessionResponse, status_code=201)
    def register_organisation(req: RegisterOrgRequest) -> AuthSessionResponse:
        email = req.contact_email.strip().lower()
        if "@" not in email or "." not in email.split("@")[-1]:
            raise HTTPException(status_code=422, detail="Please enter a valid contact email address.")
        if org_repo.get_org_by_email(email) is not None:
            raise HTTPException(status_code=409, detail="An organisation with this email already exists.")
        salt, pw_hash = hash_password(req.password)
        raw_key, key_hash = generate_api_key()
        org = Organisation(
            org_id=f"ORG-{uuid.uuid4().hex[:8].upper()}",
            company_name=req.company_name.strip(),
            industry=req.industry.strip(),
            country=req.country.strip(),
            operating_regions=[r.strip() for r in req.operating_regions if r.strip()],
            fleet_size=req.fleet_size,
            contact_name=req.contact_name.strip(),
            contact_email=email,
            contact_phone=req.contact_phone.strip(),
            password_salt=salt,
            password_hash=pw_hash,
            api_key_hash=key_hash,
            api_key_prefix=raw_key[:10],
            is_demo=False,
            activated=False,
        )
        org_repo.save_org(org)
        token = issue_session_token(org.org_id, org.contact_email)
        return AuthSessionResponse(
            organisation=_org_public(org),
            session_token=token,
            api_key=raw_key,
        )

    @app.post("/orgs/login", response_model=AuthSessionResponse)
    def login_organisation(req: LoginRequest) -> AuthSessionResponse:
        email = req.email.strip().lower()
        if email == "demo@deepfreeze.ops":
            ensure_demo_org_seeded(org_repo)
        org = org_repo.get_org_by_email(email)
        if org is None or not verify_password(req.password, org.password_salt, org.password_hash):
            raise HTTPException(status_code=401, detail="Invalid email or password.")
        token = issue_session_token(org.org_id, org.contact_email)
        return AuthSessionResponse(
            organisation=_org_public(org),
            session_token=token,
        )

    @app.get("/orgs/{org_id}", response_model=OrganisationPublic)
    def get_organisation(
        org_id: str,
        authorization: str | None = Header(default=None),
    ) -> OrganisationPublic:
        org = _require_bearer(org_id, authorization)
        return _org_public(org)

    @app.get("/orgs/{org_id}/facilities", response_model=list[Facility])
    def list_org_facilities(
        org_id: str,
        authorization: str | None = Header(default=None),
    ) -> list[Facility]:
        _require_bearer(org_id, authorization)
        return org_repo.list_facilities(org_id)

    @app.post("/orgs/{org_id}/facilities", response_model=Facility, status_code=201)
    def create_org_facility(
        org_id: str,
        req: OrgFacilityCreate,
        authorization: str | None = Header(default=None),
    ) -> Facility:
        _require_bearer(org_id, authorization)
        if req.min_storage_temp_c >= req.max_storage_temp_c:
            raise HTTPException(status_code=422, detail="min_storage_temp_c must be lower than max_storage_temp_c.")
        if req.occupied_capacity > req.total_capacity:
            raise HTTPException(status_code=422, detail="occupied_capacity cannot exceed total_capacity.")
        fid = (req.facility_id or f"FAC-{uuid.uuid4().hex[:6].upper()}").strip().upper()
        facility = Facility(
            facility_id=fid,
            name=req.name.strip(),
            location=GeoPoint(lat=req.lat, lon=req.lon),
            supported_cargo_types=req.supported_cargo_types,
            min_storage_temp_c=req.min_storage_temp_c,
            max_storage_temp_c=req.max_storage_temp_c,
            total_capacity=req.total_capacity,
            occupied_capacity=req.occupied_capacity,
            operational=req.operational,
            handling_cost_usd=req.handling_cost_usd,
            cooling_reliability=req.cooling_reliability,
        )
        org_repo.save_facility(org_id, facility)
        return facility

    @app.put("/orgs/{org_id}/facilities/{facility_id}", response_model=Facility)
    def update_org_facility(
        org_id: str,
        facility_id: str,
        req: OrgFacilityUpdate,
        authorization: str | None = Header(default=None),
    ) -> Facility:
        _require_bearer(org_id, authorization)
        existing = org_repo.get_facility(org_id, facility_id)
        if existing is None:
            raise HTTPException(status_code=404, detail=f"Facility {facility_id} not found.")
        loc = GeoPoint(
            lat=req.lat if req.lat is not None else existing.location.lat,
            lon=req.lon if req.lon is not None else existing.location.lon,
        )
        total = req.total_capacity if req.total_capacity is not None else existing.total_capacity
        occ = req.occupied_capacity if req.occupied_capacity is not None else existing.occupied_capacity
        if occ > total:
            raise HTTPException(status_code=422, detail="occupied_capacity cannot exceed total_capacity.")
        min_t = req.min_storage_temp_c if req.min_storage_temp_c is not None else existing.min_storage_temp_c
        max_t = req.max_storage_temp_c if req.max_storage_temp_c is not None else existing.max_storage_temp_c
        if min_t >= max_t:
            raise HTTPException(status_code=422, detail="min_storage_temp_c must be lower than max_storage_temp_c.")
        updated = existing.model_copy(
            update={
                "name": req.name.strip() if req.name is not None else existing.name,
                "location": loc,
                "supported_cargo_types": req.supported_cargo_types
                if req.supported_cargo_types is not None
                else existing.supported_cargo_types,
                "min_storage_temp_c": min_t,
                "max_storage_temp_c": max_t,
                "total_capacity": total,
                "occupied_capacity": occ,
                "operational": req.operational if req.operational is not None else existing.operational,
                "handling_cost_usd": req.handling_cost_usd
                if req.handling_cost_usd is not None
                else existing.handling_cost_usd,
                "cooling_reliability": req.cooling_reliability
                if req.cooling_reliability is not None
                else existing.cooling_reliability,
            }
        )
        org_repo.save_facility(org_id, updated)
        return updated

    @app.get("/orgs/{org_id}/shipments", response_model=list[Shipment])
    def list_org_shipments(
        org_id: str,
        authorization: str | None = Header(default=None),
    ) -> list[Shipment]:
        _require_bearer(org_id, authorization)
        return org_repo.list_shipments(org_id)

    @app.post("/orgs/{org_id}/shipments", response_model=Shipment, status_code=201)
    def create_org_shipment(
        org_id: str,
        req: OrgShipmentCreate,
        authorization: str | None = Header(default=None),
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    ) -> Shipment:
        _require_bearer_or_api_key(org_id, authorization, x_api_key)
        if req.min_temp_c >= req.max_temp_c:
            raise HTTPException(status_code=422, detail="min_temp_c must be lower than max_temp_c.")
        sid = (req.shipment_id or f"SHP-{uuid.uuid4().hex[:6].upper()}").strip().upper()
        # Preserve missing sensor readings honestly (never fabricate temperature!)
        if req.current_temp_c is None:
            status = SensorStatus.DISCONNECTED
            staleness = max(req.sensor_staleness_min, 15.0)
            history = [TelemetryReading(timestamp_min=0.0, observed_temp_c=None)]
        else:
            status = req.sensor_status
            staleness = req.sensor_staleness_min
            history = [TelemetryReading(timestamp_min=0.0, observed_temp_c=req.current_temp_c)]
        shp = Shipment(
            shipment_id=sid,
            name=req.name.strip(),
            cargo_type=req.cargo_type,
            location=GeoPoint(lat=req.lat, lon=req.lon),
            destination=GeoPoint(lat=req.dest_lat, lon=req.dest_lon),
            eta_destination_min=req.eta_destination_min,
            speed_kmh=req.speed_kmh,
            min_temp_c=req.min_temp_c,
            max_temp_c=req.max_temp_c,
            target_temp_c=req.target_temp_c,
            cargo_value_usd=req.cargo_value_usd,
            priority=req.priority,
            sensor_status=status,
            sensor_noise_std_c=req.sensor_noise_std_c,
            sensor_staleness_min=staleness,
            ambient_temp_c=req.ambient_temp_c,
            telemetry_history=history,
            ground_truth=None,
        )
        org_repo.save_shipment(org_id, shp)
        return shp

    @app.post("/orgs/{org_id}/shipments/import-csv", response_model=CsvImportReport)
    def import_org_shipments_csv(
        org_id: str,
        req: ShipmentCsvImportRequest,
        authorization: str | None = Header(default=None),
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    ) -> CsvImportReport:
        _require_bearer_or_api_key(org_id, authorization, x_api_key)
        shipments, errors = parse_shipments_csv(req.csv_text, req.column_mapping)
        imported_ids: list[str] = []
        for shp in shipments:
            org_repo.save_shipment(org_id, shp)
            imported_ids.append(shp.shipment_id)
        return CsvImportReport(
            imported_count=len(imported_ids),
            skipped_count=len(errors),
            errors=errors,
            imported_ids=imported_ids,
        )

    @app.post("/orgs/{org_id}/telemetry", response_model=Shipment)
    def ingest_org_telemetry(
        org_id: str,
        req: TelemetryIngestRequest,
        authorization: str | None = Header(default=None),
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    ) -> Shipment:
        _require_bearer_or_api_key(org_id, authorization, x_api_key)
        return _apply_telemetry_reading(org_id, req)

    @app.post("/orgs/{org_id}/telemetry/import-csv", response_model=CsvImportReport)
    def import_org_telemetry_csv(
        org_id: str,
        req: TelemetryCsvImportRequest,
        authorization: str | None = Header(default=None),
    ) -> CsvImportReport:
        _require_bearer(org_id, authorization)
        readings, errors = parse_telemetry_csv(req.csv_text)
        imported_ids: list[str] = []
        for item in readings:
            try:
                _apply_telemetry_reading(org_id, item)
                imported_ids.append(item.shipment_id)
            except HTTPException as exc:
                errors.append(f"{item.shipment_id}: {exc.detail}")
        return CsvImportReport(
            imported_count=len(imported_ids),
            skipped_count=len(errors),
            errors=errors,
            imported_ids=imported_ids,
        )

    @app.post("/orgs/{org_id}/activate", response_model=OrgWorkspaceState)
    def activate_org_workspace(
        org_id: str,
        authorization: str | None = Header(default=None),
    ) -> OrgWorkspaceState:
        org = _require_bearer(org_id, authorization)
        facilities = org_repo.list_facilities(org_id)
        shipments = org_repo.list_shipments(org_id)
        operational_facs = [f for f in facilities if f.operational]
        open_bays = sum(f.available_capacity for f in operational_facs)
        missing_sensor = sum(1 for s in shipments if s.sensor_status == SensorStatus.DISCONNECTED)

        errors: list[str] = []
        warnings: list[str] = []
        if not operational_facs:
            errors.append("Add at least one operational cold-storage facility before activation.")
        if not shipments:
            errors.append("Add or import at least one shipment before activation.")
        if errors:
            raise HTTPException(status_code=400, detail=" ".join(errors))

        if open_bays == 0:
            warnings.append("All operational facilities currently have 0 open rescue bays.")
        if missing_sensor > 0:
            warnings.append(
                f"{missing_sensor} shipment(s) have missing sensor readings; uncertainty widening is active."
            )

        avg_lat = sum(s.location.lat for s in shipments) / len(shipments)
        avg_lon = sum(s.location.lon for s in shipments) / len(shipments)
        scn = Scenario(
            scenario_id=f"ORG-{org.org_id}",
            seed=0,
            name=f"{org.company_name} Live Operations",
            description=f"Customer operational workspace for {org.company_name} ({org.country})",
            region_center=GeoPoint(lat=round(avg_lat, 4), lon=round(avg_lon, 4)),
            shipments=shipments,
            facilities=facilities,
        )
        assessments, plan = planner.create_plan(scn)
        activation = OrgActivationSummary(
            valid=True,
            warnings=warnings,
            errors=[],
            operational_facilities=len(operational_facs),
            total_open_bays=open_bays,
            shipments_evaluated=len(shipments),
            missing_sensor_shipments=missing_sensor,
        )
        updated_org = org.model_copy(update={"activated": True})
        org_repo.save_org(updated_org)

        now_iso = datetime.now(timezone.utc).isoformat()
        state = OrgWorkspaceState(
            organisation=_org_public(updated_org),
            scenario=scn,
            assessments=assessments,
            plan=plan,
            activation=activation,
            updated_at_iso=now_iso,
        )
        org_repo.save_workspace(org_id, state.model_dump())
        return state

    @app.get("/orgs/{org_id}/workspace", response_model=OrgWorkspaceState)
    def get_org_workspace(
        org_id: str,
        authorization: str | None = Header(default=None),
    ) -> OrgWorkspaceState:
        _require_bearer(org_id, authorization)
        raw = org_repo.get_workspace(org_id)
        if not raw:
            raise HTTPException(
                status_code=404,
                detail="Workspace not yet activated. Complete onboarding and click Activate.",
            )
        return OrgWorkspaceState.model_validate(raw)

    @app.post("/orgs/{org_id}/commit", response_model=OrgWorkspaceState)
    def commit_org_rescue(
        org_id: str,
        req: CommitAssignmentRequest,
        authorization: str | None = Header(default=None),
    ) -> OrgWorkspaceState:
        _require_bearer(org_id, authorization)
        raw = org_repo.get_workspace(org_id)
        if not raw:
            raise HTTPException(status_code=404, detail="Workspace not activated.")
        ws = OrgWorkspaceState.model_validate(raw)
        updated_plan = commit_assignment(ws.plan, req.shipment_id)
        updated_ws = ws.model_copy(
            update={
                "plan": updated_plan,
                "updated_at_iso": datetime.now(timezone.utc).isoformat(),
            }
        )
        org_repo.save_workspace(org_id, updated_ws.model_dump())
        return updated_ws

    return app


app = create_app()
