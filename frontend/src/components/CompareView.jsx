import { useState } from "react";
import { Award, Download, Play, ShieldCheck, TrendingDown } from "lucide-react";

function formatUsd(amount) {
  if (amount === undefined || amount === null) return "$0";
  if (Math.abs(amount) >= 1_000_000) {
    return `$${(amount / 1_000_000).toFixed(2)}M`;
  }
  if (Math.abs(amount) >= 1_000) {
    return `$${Math.round(amount / 1_000).toLocaleString()}k`;
  }
  return `$${Math.round(amount).toLocaleString()}`;
}

function findStrategy(outcomes, keyword) {
  if (!outcomes) return null;
  return outcomes.find((row) =>
    row.strategy_name.toLowerCase().includes(keyword.toLowerCase())
  );
}

function OutcomeTable({ outcomes }) {
  if (!outcomes || outcomes.length === 0) {
    return (
      <div style={{ padding: "18px", color: "var(--text-sub)", fontSize: "13.5px" }}>
        No comparison data loaded yet.
      </div>
    );
  }

  return (
    <div style={{ overflowX: "auto" }}>
      <table className="data-table">
        <thead>
          <tr>
            <th>Strategy</th>
            <th>Rescued</th>
            <th>Spoilage Breaches</th>
            <th>Total Cost &amp; Loss</th>
            <th>Bay Conflicts</th>
            <th>Avg Drive Time</th>
            <th>Plan Stability</th>
          </tr>
        </thead>
        <tbody>
          {outcomes.map((row) => {
            const isOurs = row.strategy_name.toUpperCase().includes("DEEPFREEZE");
            return (
              <tr key={row.strategy_name} className={isOurs ? "ours" : ""}>
                <td style={{ fontWeight: isOurs ? 700 : 500 }}>
                  {row.strategy_name}
                  {isOurs ? (
                    <span
                      className="risk-pill risk-LOW"
                      style={{ marginLeft: "10px", fontSize: "11px" }}
                    >
                      Recommended
                    </span>
                  ) : null}
                </td>
                <td className="mono">
                  {row.rescued_shipments} / {row.at_risk_shipments}
                </td>
                <td className="mono">{row.breach_incidents}</td>
                <td className="mono">{formatUsd(row.total_operational_loss_usd)}</td>
                <td
                  className="mono"
                  style={{
                    color: row.capacity_conflicts > 0 ? "var(--red-fg)" : "var(--green-fg)",
                    fontWeight: 600,
                  }}
                >
                  {row.capacity_conflicts}
                </td>
                <td className="mono">{row.avg_intervention_time_min.toFixed(1)} min</td>
                <td className="mono">{Math.round(row.replanning_stability * 100)}%</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function CompareView({ comparison, benchmarkReport, busy, onRunBenchmark }) {
  const [scenarioCount, setScenarioCount] = useState(50);

  const headlineOutcomes = benchmarkReport?.outcomes || comparison?.outcomes || [];
  const dfRow = findStrategy(headlineOutcomes, "deepfreeze");
  const greedyRow = findStrategy(headlineOutcomes, "greedy");
  const nearestRow = findStrategy(headlineOutcomes, "nearest");

  const extraSaved =
    dfRow && greedyRow ? dfRow.rescued_shipments - greedyRow.rescued_shipments : null;
  const lossPrevented =
    dfRow && greedyRow
      ? Math.max(0, greedyRow.total_operational_loss_usd - dfRow.total_operational_loss_usd)
      : null;
  const lossReductionPct =
    dfRow && greedyRow && greedyRow.total_operational_loss_usd > 0
      ? Math.round((lossPrevented / greedyRow.total_operational_loss_usd) * 100)
      : null;

  const handleExportJson = () => {
    const payload = benchmarkReport || comparison;
    if (!payload) return;
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${payload.benchmark_id || payload.scenario_id || "deepfreeze-report"}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      <div className="summary-cards">
        <div className="summary-card">
          <span
            className="card-meta"
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <Award size={14} color="var(--green-fg)" />
            Extra Shipments Saved vs. Greedy
          </span>
          <span
            className="hero-metric-val mono"
            style={{ fontSize: "28px", color: "var(--green-fg)" }}
          >
            {extraSaved !== null ? `${extraSaved >= 0 ? "+" : ""}${extraSaved}` : "--"}
          </span>
          <span className="card-meta">
            {dfRow && greedyRow
              ? `${dfRow.rescued_shipments} rescued vs. ${greedyRow.rescued_shipments} with greedy dispatch`
              : "Waiting for benchmark data"}
          </span>
        </div>

        <div className="summary-card">
          <span
            className="card-meta"
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <TrendingDown size={14} color="var(--accent)" />
            Cargo Loss Prevented
          </span>
          <span
            className="hero-metric-val mono"
            style={{ fontSize: "28px", color: "var(--accent-fg)" }}
          >
            {lossPrevented !== null ? formatUsd(lossPrevented) : "--"}
          </span>
          <span className="card-meta">
            {lossReductionPct !== null && nearestRow
              ? `${lossReductionPct}% lower loss vs. greedy (${formatUsd(
                  nearestRow.total_operational_loss_usd
                )} under nearest-hub)`
              : "Evaluated with hidden ground-truth simulator"}
          </span>
        </div>

        <div className="summary-card">
          <span
            className="card-meta"
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <ShieldCheck size={14} color="var(--green-fg)" />
            Hub Bay Double-Bookings
          </span>
          <span className="hero-metric-val mono" style={{ fontSize: "28px" }}>
            {dfRow ? dfRow.capacity_conflicts : "--"}
          </span>
          <span className="card-meta">
            Fleet capacity enforced mathematically via min-cost network flow
          </span>
        </div>
      </div>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Current Scenario Comparison</h2>
            <p className="card-meta" style={{ margin: "3px 0 0" }}>
              Live head-to-head results on the active fleet ({comparison?.scenario_id || "..."})
            </p>
          </div>
        </div>
        <OutcomeTable outcomes={comparison?.outcomes} />
      </section>

      <section className="card">
        <div className="card-header" style={{ flexWrap: "wrap" }}>
          <div>
            <h2 className="card-title">Reproducible Ground-Truth Benchmark</h2>
            <p className="card-meta" style={{ margin: "3px 0 0" }}>
              {benchmarkReport
                ? `${benchmarkReport.scenarios_evaluated} independent cold-chain crises evaluated (seeds ${benchmarkReport.seeds[0]}..${benchmarkReport.seeds[benchmarkReport.seeds.length - 1]}, with mid-flight hub outage tests)`
                : "Aggregated evaluation across reproducible fleet crises"}
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <label className="theme-box">
              <span>Scenarios</span>
              <select
                className="theme-select"
                value={scenarioCount}
                onChange={(e) => setScenarioCount(Number(e.target.value))}
                aria-label="Benchmark scenario count"
                disabled={busy}
              >
                <option value={10}>10 (Quick)</option>
                <option value={50}>50 (Standard)</option>
                <option value={100}>100 (Full Stress)</option>
              </select>
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => onRunBenchmark(scenarioCount)}
            >
              <Play size={14} />
              {busy ? "Running..." : `Run ${scenarioCount}-Seed Benchmark`}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!benchmarkReport && !comparison}
              onClick={handleExportJson}
            >
              <Download size={14} />
              Export JSON
            </button>
          </div>
        </div>
        <OutcomeTable outcomes={benchmarkReport?.outcomes} />
      </section>
    </div>
  );
}
