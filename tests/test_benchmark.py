"""Tests for reproducible baseline benchmarking."""

from __future__ import annotations

from deepfreeze.benchmark import run_benchmark


def test_benchmark_is_reproducible_and_outperforms_baselines() -> None:
    r1 = run_benchmark(seeds=[42, 43, 44], num_shipments=12, num_simulations=300)
    r2 = run_benchmark(seeds=[42, 43, 44], num_shipments=12, num_simulations=300)

    assert r1.scenarios_evaluated == 3
    assert [o.model_dump() for o in r1.outcomes] == [
        o.model_dump() for o in r2.outcomes
    ]

    by_name = {o.strategy_name: o for o in r1.outcomes}
    df = by_name["DEEPFREEZE Min-Cost"]
    urg = by_name["Baseline: Urgency-First Greedy"]
    near = by_name["Baseline: Nearest Available"]

    assert df.capacity_conflicts == 0
    assert df.rescued_shipments > urg.rescued_shipments
    assert df.rescued_shipments > near.rescued_shipments
    assert df.total_operational_loss_usd < urg.total_operational_loss_usd
    assert df.total_operational_loss_usd < near.total_operational_loss_usd
    assert df.loss_ci95_usd >= 0.0
    assert r1.prediction_validation is not None
    assert len(r1.regime_breakdown) >= 1
    assert len(r1.ablations) == 4
