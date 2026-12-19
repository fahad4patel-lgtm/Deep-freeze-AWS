"""CLI runner for reproducible DEEPFREEZE benchmark experiments."""

from __future__ import annotations

import sys
from pathlib import Path

from rich.console import Console
from rich.table import Table

# Allow direct script execution without editable install
sys.path.insert(0, str(Path(__file__).resolve().parent))

from deepfreeze.benchmark import run_benchmark


def main() -> None:
    console = Console(width=140)
    console.print("[bold cyan]Running DEEPFREEZE Reproducible Benchmark (50 Scenarios)...[/]")
    report = run_benchmark()

    table = Table(title=f"DEEPFREEZE Benchmark Report ({report.scenarios_evaluated} Scenarios)")
    table.add_column("Strategy", style="bold", no_wrap=True)
    table.add_column("Rescued", justify="right", no_wrap=True)
    table.add_column("Breaches", justify="right", no_wrap=True)
    table.add_column("Op. Loss (USD)", justify="right", no_wrap=True)
    table.add_column("Cap. Conflicts", justify="right", no_wrap=True)
    table.add_column("Avg Time (m)", justify="right", no_wrap=True)
    table.add_column("Replan Stability", justify="right", no_wrap=True)

    for row in report.outcomes:
        table.add_row(
            row.strategy_name,
            str(row.rescued_shipments),
            str(row.breach_incidents),
            f"${row.total_operational_loss_usd:,.0f}",
            str(row.capacity_conflicts),
            f"{row.avg_intervention_time_min:.1f}",
            f"{row.replanning_stability * 100:.1f}%",
        )

    console.print(table)


if __name__ == "__main__":
    main()
