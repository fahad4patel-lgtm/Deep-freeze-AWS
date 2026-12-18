"""FastAPI service & API Gateway compatible backend for DEEPFREEZE."""

from __future__ import annotations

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
    DisruptionEvent,
    RescuePlan,
    RiskAssessment,
    Scenario,
    StrategyOutcome,
)
from deepfreeze.repository import PlanBundle, StateRepository, create_repository
from deepfreeze.rescue_planner import RescuePlanner
from deepfreeze.risk_engine import RiskEngine
from deepfreeze.simulator import generate_scenario


class GenerateScenarioRequest(BaseModel):
    seed: int = Field(42, ge=0, le=999_999)
    num_shipments: int = Field(12, ge=3, le=30)


class RunBenchmarkRequest(BaseModel):
    seeds: list[int] = Field(
        default_factory=lambda: [42, 43, 44, 45, 46, 47, 48, 49, 50, 51],
        min_length=1,
        max_length=25,
    )
    num_shipments: int = Field(12, ge=4, le=24)
    num_simulations: int = Field(400, ge=100, le=2000)


class ScenarioPlanResponse(BaseModel):
    scenario: Scenario
    assessments: list[RiskAssessment]
    plan: RescuePlan
    updated_at_iso: str
    previous_plan_id: str | None = None


class ScenarioComparisonResponse(BaseModel):
    scenario_id: str
    outcomes: list[StrategyOutcome]
    plans: list[RescuePlan]


def create_app(repository: StateRepository | None = None) -> FastAPI:
    """Construct configured FastAPI application."""
    repo = repository or create_repository()
    risk_engine = RiskEngine(num_simulations=500)
    planner = RescuePlanner(risk_engine=risk_engine)

    app = FastAPI(
        title="DEEPFREEZE Cold-Chain Rescue API",
        version=__version__,
        description="Uncertainty-aware predictive cold-chain risk, min-cost allocation, and adaptive replanning.",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health")
    def health() -> dict[str, str]:
        return {
            "status": "ok",
            "service": "deepfreeze",
            "version": __version__,
            "storage_backend": repo.backend_name,
        }

    @app.get("/scenarios")
    def list_scenarios() -> list[dict[str, Any]]:
        return repo.list_scenario_summaries()

    @app.post("/scenarios/generate", response_model=ScenarioPlanResponse)
    def generate_and_plan(req: GenerateScenarioRequest) -> ScenarioPlanResponse:
        scenario = generate_scenario(seed=req.seed, num_shipments=req.num_shipments)
        assessments, plan = planner.create_plan(scenario)
        bundle = PlanBundle(scenario=scenario, assessments=assessments, plan=plan)
        repo.save_bundle(bundle)
        return ScenarioPlanResponse(
            scenario=scenario,
            assessments=assessments,
            plan=plan,
            updated_at_iso=bundle.updated_at_iso,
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
        new_bundle = PlanBundle(
            scenario=updated_scenario, assessments=assessments, plan=replanned
        )
        repo.save_bundle(new_bundle)
        return ScenarioPlanResponse(
            scenario=updated_scenario,
            assessments=assessments,
            plan=replanned,
            updated_at_iso=new_bundle.updated_at_iso,
            previous_plan_id=bundle.plan.plan_id,
        )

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
            report = run_benchmark(seeds=[42, 43, 44, 45, 46], num_simulations=350)
            repo.save_benchmark(report)
        return report

    return app


app = create_app()
