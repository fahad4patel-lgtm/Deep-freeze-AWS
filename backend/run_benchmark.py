"""CLI runner for reproducible DEEPFREEZE benchmark, calibration, and ablations."""

from __future__ import annotations

import sys
from pathlib import Path

from rich.console import Console
from rich.table import Table

# Allow direct script execution without editable install
sys.path.insert(0, str(Path(__file__).resolve().parent))

from deepfreeze.benchmark import run_benchmark


def main() -> None:
    console = Console(width=150)
    console.print("[bold cyan]Running DEEPFREEZE Reproducible Benchmark (50 Scenarios)...[/]")
    report = run_benchmark()

    table = Table(title=f"DEEPFREEZE Benchmark Report ({report.scenarios_evaluated} Scenarios)")
    table.add_column("Strategy", style="bold", no_wrap=True)
    table.add_column("Rescued", justify="right", no_wrap=True)
    table.add_column("Failed Resc.", justify="right", no_wrap=True)
    table.add_column("Breaches", justify="right", no_wrap=True)
    table.add_column("Op. Loss (USD)", justify="right", no_wrap=True)
    table.add_column("95% CI/Scn", justify="right", no_wrap=True)
    table.add_column("Conflicts", justify="right", no_wrap=True)
    table.add_column("Avg Time (m)", justify="right", no_wrap=True)
    table.add_column("Replan Stab.", justify="right", no_wrap=True)

    for row in report.outcomes:
        table.add_row(
            row.strategy_name,
            f"{row.rescued_shipments}/{row.at_risk_shipments}",
            str(row.failed_rescues),
            str(row.breach_incidents),
            f"${row.total_operational_loss_usd:,.0f}",
            f"+/-${row.loss_ci95_usd:,.0f}",
            str(row.capacity_conflicts),
            f"{row.avg_intervention_time_min:.1f}",
            f"{row.replanning_stability * 100:.1f}%",
        )

    console.print(table)

    if report.ablations:
        ab_table = Table(title="Controlled Ablation Study (15 Scenarios)")
        ab_table.add_column("Variant", style="bold")
        ab_table.add_column("Rescued", justify="right")
        ab_table.add_column("Breaches", justify="right")
        ab_table.add_column("Op. Loss (USD)", justify="right")
        ab_table.add_column("Conflicts", justify="right")
        ab_table.add_column("Stability", justify="right")
        for ab in report.ablations:
            ab_table.add_row(
                ab.variant_name,
                str(ab.rescued_shipments),
                str(ab.breach_incidents),
                f"${ab.total_operational_loss_usd:,.0f}",
                str(ab.capacity_conflicts),
                f"{ab.replanning_stability * 100:.1f}%",
            )
        console.print(ab_table)

    if report.prediction_validation:
        pv = report.prediction_validation
        console.print(
            f"[bold]Prediction Validation ({pv.sample_count} shipments):[/] "
            f"Current MAE={pv.mae_current_temp_c:.3f}C, Horizon(+30m) MAE={pv.mae_horizon_temp_c:.3f}C, "
            f"Brier={pv.brier_score:.4f} (Nominal={pv.nominal_brier:.4f}, Offline={pv.disconnected_brier:.4f}), "
            f"80% PI Coverage={pv.interval_coverage_80pct * 100:.1f}%"
        )

    if report.regime_breakdown:
        rg_table = Table(title="Scenario Regime Breakdown")
        rg_table.add_column("Regime", style="bold")
        rg_table.add_column("Scenarios", justify="right")
        rg_table.add_column("DF Rescued", justify="right")
        rg_table.add_column("Greedy Rescued", justify="right")
        rg_table.add_column("Nearest Rescued", justify="right")
        rg_table.add_column("DF Loss", justify="right")
        rg_table.add_column("Greedy Loss", justify="right")
        for rg in report.regime_breakdown:
            rg_table.add_row(
                rg.regime,
                str(rg.scenario_count),
                str(rg.deepfreeze_rescued),
                str(rg.greedy_rescued),
                str(rg.nearest_rescued),
                f"${rg.deepfreeze_loss_usd:,.0f}",
                f"${rg.greedy_loss_usd:,.0f}",
            )
        console.print(rg_table)

    if report.failure_cases:
        console.print(f"[yellow]Honest Baseline-Favorable Cases ({len(report.failure_cases)} shown):[/]")
        for fc in report.failure_cases:
            console.print(f"  - {fc}")


if __name__ == "__main__":
    main()
