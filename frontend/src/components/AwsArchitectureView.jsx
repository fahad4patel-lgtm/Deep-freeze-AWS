import { Archive, Cloud, Cpu, Database, RefreshCw, Shield } from "lucide-react";

export function AwsArchitectureView({
  health,
  scenario,
  plan,
  benchmarkReport,
  busy,
  onRefreshHealth,
}) {
  const isLambda = health?.runtime === "aws-lambda";
  const isDynamo = (health?.storage_backend || "").startsWith("dynamodb");
  const hasS3Reports =
    health?.reports_bucket && health.reports_bucket !== "local";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">AWS Serverless &amp; Cloud Architecture</h2>
            <p className="card-meta" style={{ margin: "3px 0 0" }}>
              Live runtime telemetry paired with Infrastructure-as-Code (infra/template.yaml)
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={onRefreshHealth}
          >
            <RefreshCw size={14} />
            Refresh Live Health
          </button>
        </div>

        <div style={{ padding: "18px", display: "flex", flexDirection: "column", gap: "18px" }}>
          <div className="arch-flow">
            <div className="arch-node">
              <div className="arch-node-head">
                <Cloud size={15} color="var(--accent)" />
                <span>Amazon S3 + Optional CloudFront</span>
                <span className="risk-pill risk-LOW">HTTPS</span>
              </div>
              <p className="card-meta" style={{ margin: 0 }}>
                Serves compiled React SPA over Amazon S3 HTTPS (with CloudFront OAC configurable via `EnableCloudFront=true`).
              </p>
            </div>

            <div className="arch-node">
              <div className="arch-node-head">
                <Shield size={15} color="var(--accent)" />
                <span>Amazon API Gateway (HTTP API)</span>
                <span className="risk-pill risk-LOW">REST/JSON</span>
              </div>
              <p className="card-meta" style={{ margin: 0 }}>
                Exposes /{`{proxy+}`} endpoints (`/scenarios/generate`, `/step`, `/disrupt`, `/compare`, `/benchmarks/run`).
              </p>
            </div>

            <div className="arch-node">
              <div className="arch-node-head">
                <Cpu size={15} color="var(--accent)" />
                <span>AWS Lambda Container</span>
                <span
                  className={
                    isLambda ? "risk-pill risk-LOW" : "risk-pill risk-MODERATE"
                  }
                >
                  {health?.runtime || "checking..."}
                </span>
              </div>
              <p className="card-meta" style={{ margin: 0 }}>
                Python 3.12 container (`Mangum` ASGI + SciPy Hungarian solver + Monte Carlo engine) in `infra/Dockerfile`.
              </p>
            </div>

            <div className="arch-node">
              <div className="arch-node-head">
                <Database size={15} color="var(--accent)" />
                <span>Amazon DynamoDB + S3 Archive</span>
                <span
                  className={
                    isDynamo ? "risk-pill risk-LOW" : "risk-pill risk-MODERATE"
                  }
                >
                  {health?.storage_backend || "local-file"}
                </span>
              </div>
              <p className="card-meta" style={{ margin: 0 }}>
                Single-table `PK`/`SK` scenario snapshots (`SCN#...`, `BENCHMARK`) plus optional S3 JSON report archiving.
              </p>
            </div>
          </div>

          <div className="summary-cards">
            <div className="summary-card">
              <span className="card-meta">Active Runtime Endpoint</span>
              <span className="mono" style={{ fontSize: "17px", fontWeight: 700 }}>
                {health ? `${health.service} v${health.version}` : "Unavailable"}
              </span>
              <span className="card-meta">
                Region: <span className="mono">{health?.region || "local"}</span> &middot;{" "}
                Status: <span className="mono">{health?.status || "unknown"}</span>
              </span>
            </div>

            <div className="summary-card">
              <span className="card-meta">State Persistence Backend</span>
              <span className="mono" style={{ fontSize: "17px", fontWeight: 700 }}>
                {health?.storage_backend || "local-file"}
              </span>
              <span className="card-meta">
                Active Scenario:{" "}
                <span className="mono">{scenario?.scenario_id || "--"}</span> &middot; Plan{" "}
                <span className="mono">{plan?.plan_id || "--"}</span>
              </span>
            </div>

            <div className="summary-card">
              <span
                className="card-meta"
                style={{ display: "flex", alignItems: "center", gap: "6px" }}
              >
                <Archive size={14} color="var(--accent)" />
                Simulation Reports Archive
              </span>
              <span className="mono" style={{ fontSize: "17px", fontWeight: 700 }}>
                {hasS3Reports ? health.reports_bucket : "Local JSON Export"}
              </span>
              <span className="card-meta">
                Latest benchmark:{" "}
                <span className="mono">{benchmarkReport?.benchmark_id || "--"}</span> (
                {benchmarkReport?.scenarios_evaluated || 0} scenarios)
              </span>
            </div>
          </div>

          <div className="plan-box neutral">
            <div style={{ fontSize: "13.5px", fontWeight: 700 }}>
              DynamoDB Single-Table Key Design (`infra/template.yaml` + `repository.py`)
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Entity</th>
                    <th>Partition Key (PK)</th>
                    <th>Sort Key (SK)</th>
                    <th>Stored State</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Active Scenario + Plan</td>
                    <td className="mono">SCN#{scenario?.scenario_id || "SCN-SEED-42"}</td>
                    <td className="mono">LATEST</td>
                    <td>Shipments, noisy/offline telemetry, Monte Carlo trajectories, primary &amp; backup assignments</td>
                  </tr>
                  <tr>
                    <td>Reproducible Benchmark</td>
                    <td className="mono">BENCHMARK</td>
                    <td className="mono">LATEST</td>
                    <td>50-scenario ground-truth comparison across DEEPFREEZE and both reactive baselines</td>
                  </tr>
                  <tr>
                    <td>S3 Benchmark Archive</td>
                    <td className="mono">s3://&lt;ReportsBucket&gt;/</td>
                    <td className="mono">reports/{benchmarkReport?.benchmark_id || "BMK-*"}.json</td>
                    <td>Immutable JSON audit report persisted via `archive_benchmark_to_s3()`</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
