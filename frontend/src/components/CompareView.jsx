import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  Award,
  Download,
  FlaskConical,
  Play,
  ShieldCheck,
  TrendingDown,
} from "lucide-react";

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

function OutcomeTable({ outcomes, busy = false, showCi = false }) {
  if (!outcomes || outcomes.length === 0) {
    return (
      <div style={{ padding: "18px", color: "var(--text-sub)", fontSize: "13.5px" }}>
        {busy
          ? "Evaluating Monte Carlo trajectories and ground-truth outcomes..."
          : "No comparison data loaded yet."}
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
            <th>Failed Rescues</th>
            <th>Spoilage Breaches</th>
            <th>Total Loss {showCi ? "(mean ± 95% CI)" : ""}</th>
            <th>Bay Conflicts</th>
            <th>Avg Drive</th>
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
                      Optimized
                    </span>
                  ) : null}
                </td>
                <td className="mono">
                  {row.rescued_shipments} / {row.at_risk_shipments}
                  {showCi && row.rescue_rate_ci95 > 0 ? (
                    <span style={{ color: "var(--text-dim)", fontSize: "11.5px" }}>
                      {" "}
                      ({Math.round(row.rescue_rate_mean * 100)}±
                      {Math.round(row.rescue_rate_ci95 * 100)}%)
                    </span>
                  ) : null}
                </td>
                <td className="mono">{row.failed_rescues ?? 0}</td>
                <td className="mono">{row.breach_incidents}</td>
                <td className="mono">
                  {formatUsd(row.total_operational_loss_usd)}
                  {showCi && row.loss_ci95_usd > 0 ? (
                    <span style={{ color: "var(--text-dim)", fontSize: "11.5px" }}>
                      {" "}
                      (±{formatUsd(row.loss_ci95_usd)}/scn)
                    </span>
                  ) : null}
                </td>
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

  const val = benchmarkReport?.prediction_validation;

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
    <div className="light-workspace" style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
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
              ? `${dfRow.rescued_shipments} rescued vs. ${greedyRow.rescued_shipments} greedy`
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
              ? `${lossReductionPct}% lower loss (${formatUsd(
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
            Discrete bay-slot capacity enforced globally
          </span>
        </div>

        <div className="summary-card">
          <span
            className="card-meta"
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <Activity size={14} color="var(--accent)" />
            80% P10-P90 Interval Coverage
          </span>
          <span className="hero-metric-val mono" style={{ fontSize: "28px" }}>
            {val ? `${Math.round(val.interval_coverage_80pct * 100)}%` : "--"}
          </span>
          <span className="card-meta">
            {val
              ? `Brier ${val.brier_score.toFixed(3)} · MAE ${val.mae_horizon_temp_c.toFixed(2)} C (+30m)`
              : "Calibration metrics load with benchmark"}
          </span>
        </div>
      </div>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Current Scenario Comparison</h2>
            <p className="card-meta" style={{ margin: "3px 0 0" }}>
              Live head-to-head results on active fleet ({comparison?.scenario_id || "..."})
            </p>
          </div>
        </div>
        <OutcomeTable outcomes={comparison?.outcomes} busy={busy} />
      </section>

      <section className="card">
        <div className="card-header" style={{ flexWrap: "wrap" }}>
          <div>
            <h2 className="card-title">Reproducible Ground-Truth Benchmark</h2>
            <p className="card-meta" style={{ margin: "3px 0 0" }}>
              {benchmarkReport
                ? `${benchmarkReport.scenarios_evaluated} independent cold-chain crises evaluated (seeds ${benchmarkReport.seeds[0]}..${benchmarkReport.seeds[benchmarkReport.seeds.length - 1]}, with mid-flight hub outages)`
                : "Aggregated evaluation across reproducible fleet crises"}
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <label className="seed-box">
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
        <OutcomeTable outcomes={benchmarkReport?.outcomes} busy={busy} showCi />
      </section>

      {benchmarkReport?.ablations?.length ? (
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <FlaskConical size={15} color="var(--accent)" />
                Controlled Ablation Study
              </h2>
              <p className="card-meta" style={{ margin: "3px 0 0" }}>
                Isolates empirical contribution of sensor uncertainty, Hungarian capacity matching, and replan stability lock
              </p>
            </div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Variant</th>
                  <th>Mechanism Tested</th>
                  <th>Rescued</th>
                  <th>Breaches</th>
                  <th>Op. Loss</th>
                  <th>Conflicts</th>
                  <th>Stability</th>
                </tr>
              </thead>
              <tbody>
                {benchmarkReport.ablations.map((ab, idx) => (
                  <tr key={ab.variant_name} className={idx === 0 ? "ours" : ""}>
                    <td style={{ fontWeight: idx === 0 ? 700 : 500 }}>{ab.variant_name}</td>
                    <td style={{ color: "var(--text-sub)" }}>{ab.description}</td>
                    <td className="mono">{ab.rescued_shipments}</td>
                    <td className="mono">{ab.breach_incidents}</td>
                    <td className="mono">{formatUsd(ab.total_operational_loss_usd)}</td>
                    <td className="mono">{ab.capacity_conflicts}</td>
                    <td className="mono">{Math.round(ab.replanning_stability * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {val ? (
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Prediction Calibration &amp; Outage Accuracy</h2>
              <p className="card-meta" style={{ margin: "3px 0 0" }}>
                Evaluated on {val.sample_count} shipments: Nominal Brier {val.nominal_brier.toFixed(4)} vs. Offline Sensor Brier{" "}
                {val.disconnected_brier.toFixed(4)} (current MAE {val.mae_current_temp_c.toFixed(2)} C; offline MAE{" "}
                {val.disconnected_mae_c.toFixed(2)} C)
              </p>
            </div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Environmental Stratum</th>
                  <th>Shipments</th>
                  <th>Brier Score</th>
                  <th>MAE +30m Horizon</th>
                  <th>80% PI Coverage</th>
                </tr>
              </thead>
              <tbody>
                {val.ambient_strata.map((st) => (
                  <tr key={st.stratum}>
                    <td>{st.stratum}</td>
                    <td className="mono">{st.sample_count}</td>
                    <td className="mono">{st.brier_score.toFixed(4)}</td>
                    <td className="mono">{st.mae_horizon_temp_c.toFixed(3)} C</td>
                    <td className="mono">{Math.round(st.interval_coverage_80pct * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {benchmarkReport?.regime_breakdown?.length ? (
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Scenario Regime Breakdown</h2>
              <p className="card-meta" style={{ margin: "3px 0 0" }}>
                Stratified performance across high sensor-blackout and scarce bay capacity crises
              </p>
            </div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Stress Regime</th>
                  <th>Scenarios</th>
                  <th>DEEPFREEZE Rescued</th>
                  <th>Greedy Rescued</th>
                  <th>Nearest Rescued</th>
                  <th>DEEPFREEZE Loss</th>
                  <th>Greedy Loss</th>
                </tr>
              </thead>
              <tbody>
                {benchmarkReport.regime_breakdown.map((reg) => (
                  <tr key={reg.regime}>
                    <td style={{ fontWeight: 600 }}>{reg.regime}</td>
                    <td className="mono">{reg.scenario_count}</td>
                    <td className="mono" style={{ color: "var(--green-fg)", fontWeight: 600 }}>
                      {reg.deepfreeze_rescued}
                    </td>
                    <td className="mono">{reg.greedy_rescued}</td>
                    <td className="mono">{reg.nearest_rescued}</td>
                    <td className="mono">{formatUsd(reg.deepfreeze_loss_usd)}</td>
                    <td className="mono">{formatUsd(reg.greedy_loss_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {benchmarkReport?.failure_cases?.length ? (
        <section className="card">
          <div className="card-header">
            <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <AlertTriangle size={15} color="var(--amber)" />
              Honest Edge / Baseline-Favorable Seeds
            </h2>
            <span className="card-meta">{benchmarkReport.failure_cases.length} reported</span>
          </div>
          <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: "6px" }}>
            {benchmarkReport.failure_cases.map((note) => (
              <div key={note} className="card-meta mono">
                {note}
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
