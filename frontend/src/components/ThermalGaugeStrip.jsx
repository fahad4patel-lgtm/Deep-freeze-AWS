import { AlertTriangle, CheckCircle2, ShieldAlert, TrendingUp } from "lucide-react";

function computeGaugeFraction(temp, minT, maxT) {
  const span = Math.max(0.5, maxT - minT);
  const raw = (temp - minT) / span;
  return Math.max(0.08, Math.min(1, raw));
}

function buildSparklinePath(values, width = 180, height = 38) {
  if (!values.length) return "";
  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const span = Math.max(0.01, maxV - minV);
  return values
    .map((v, i) => {
      const x = values.length === 1 ? width / 2 : (i / (values.length - 1)) * width;
      const y = height - 4 - ((v - minV) / span) * (height - 8);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

export function ThermalGaugeStrip({
  shipments,
  assessmentsById,
  assignmentsById,
  selectedShipmentId,
  onSelectShipment,
  decisionHistory = [],
}) {
  const topThree = shipments.slice(0, 3);
  const r = 34;
  const circumference = 2 * Math.PI * r;

  const safeOrRescued = shipments.filter((s) => {
    const asmt = assessmentsById[s.shipment_id];
    const asn = assignmentsById[s.shipment_id];
    return asmt?.risk_tier === "LOW" || asn?.action === "RESCUE";
  }).length;
  const protectionPct = shipments.length
    ? ((safeOrRescued / shipments.length) * 100).toFixed(1)
    : "0.0";

  const activeAlerts = shipments.filter((s) => {
    const asmt = assessmentsById[s.shipment_id];
    return asmt?.risk_tier === "CRITICAL" || s.sensor_status === "DISCONNECTED";
  });

  const riskSeries = shipments.map(
    (s) => Math.round((assessmentsById[s.shipment_id]?.breach_probability ?? 0) * 100)
  );
  const confSeries = shipments.map(
    (s) => Math.round((assessmentsById[s.shipment_id]?.confidence_score ?? 0) * 100)
  );
  const riskPath = buildSparklinePath(riskSeries);
  const confPath = buildSparklinePath(confSeries);

  const recentEvents = [...decisionHistory].reverse().slice(0, 3);

  return (
    <section className="frigidus-strip" aria-label="Fleet thermal gauges and telemetry summary">
      {/* Radial Route Thermal Gauges (Frigidus Global reference) */}
      <div className="gauge-row">
        {topThree.map((shp) => {
          const asmt = assessmentsById[shp.shipment_id];
          const temp = asmt?.estimated_current_temp_c ?? shp.target_temp_c;
          const frac = computeGaugeFraction(temp, shp.min_temp_c, shp.max_temp_c);
          const dashOffset = circumference * (1 - frac * 0.78);
          const tier = asmt?.risk_tier || "LOW";
          const strokeColor =
            tier === "CRITICAL"
              ? "var(--red)"
              : tier === "HIGH" || tier === "MODERATE"
              ? "var(--amber)"
              : "#f7b5d0";
          const statusLabel =
            tier === "CRITICAL"
              ? "Critical"
              : tier === "HIGH"
              ? "At Risk"
              : tier === "MODERATE"
              ? "Watch"
              : "Optimal";
          const isSelected = shp.shipment_id === selectedShipmentId;

          return (
            <button
              key={shp.shipment_id}
              type="button"
              className={isSelected ? "radial-gauge-card selected" : "radial-gauge-card"}
              onClick={() => onSelectShipment(shp.shipment_id)}
            >
              <svg width="88" height="88" viewBox="0 0 88 88" className="radial-svg">
                <circle
                  cx="44"
                  cy="44"
                  r={r}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="6"
                  strokeDasharray={`${circumference * 0.78} ${circumference}`}
                  strokeLinecap="round"
                  transform="rotate(130 44 44)"
                />
                <circle
                  cx="44"
                  cy="44"
                  r={r}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="6"
                  strokeDasharray={`${circumference * 0.78} ${circumference}`}
                  strokeDashoffset={dashOffset}
                  strokeLinecap="round"
                  transform="rotate(130 44 44)"
                />
                <text
                  x="44"
                  y="41"
                  textAnchor="middle"
                  fill="var(--text-main)"
                  fontSize="13.5"
                  fontWeight="700"
                  className="mono"
                >
                  {temp >= 0 ? `+${temp.toFixed(1)}` : temp.toFixed(1)}°
                </text>
                <text
                  x="44"
                  y="55"
                  textAnchor="middle"
                  fill={strokeColor}
                  fontSize="9.5"
                  fontWeight="700"
                >
                  {statusLabel}
                </text>
              </svg>
              <div className="radial-meta">
                <strong className="mono">{shp.shipment_id}</strong>
                <span className="card-meta">
                  {shp.min_temp_c.toFixed(0)}°C to {shp.max_temp_c.toFixed(0)}°C
                </span>
                <span className="card-meta">
                  {shp.sensor_status === "DISCONNECTED"
                    ? "Signal gap"
                    : `${Math.round((asmt?.breach_probability ?? 0) * 100)}% breach risk`}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Bottom 3 KPI + Sparkline + Alerts Strip */}
      <div className="frigidus-kpi-row">
        <div className="spark-card">
          <div className="spark-head">
            <span>ACTIVE SHIPMENTS</span>
            <TrendingUp size={14} color="#f7b5d0" />
          </div>
          <div className="spark-value">
            <strong className="mono">{shipments.length}</strong>
            <span className="card-meta">
              {activeAlerts.length} critical/dark
            </span>
          </div>
          <svg viewBox="0 0 180 38" className="spark-svg" aria-hidden="true">
            <path d={riskPath} fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </div>

        <div className="spark-card">
          <div className="spark-head">
            <span>FLEET PROTECTION</span>
            <CheckCircle2 size={14} color="#5ba4ff" />
          </div>
          <div className="spark-value">
            <strong className="mono" style={{ color: "#8fc4ff" }}>
              {protectionPct}%
            </strong>
            <span className="card-meta">Safe or routed</span>
          </div>
          <svg viewBox="0 0 180 38" className="spark-svg" aria-hidden="true">
            <path d={confPath} fill="none" stroke="#f7b5d0" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </div>

        <div className="spark-card alerts-card">
          <div className="spark-head">
            <span>RECENT ALERTS</span>
            <span className="mono" style={{ fontSize: "11px", color: activeAlerts.length ? "var(--red-fg)" : "#8fc4ff" }}>
              {activeAlerts.length} Active
            </span>
          </div>
          <div className="alerts-list">
            {recentEvents.length > 0 ? (
              recentEvents.map((ev) => (
                <div key={`${ev.step_index}-${ev.trigger}`} className="alert-line">
                  <AlertTriangle size={12} color="var(--amber)" />
                  <span className="alert-text">{ev.summary}</span>
                </div>
              ))
            ) : activeAlerts.slice(0, 3).map((s) => (
              <div key={s.shipment_id} className="alert-line">
                <ShieldAlert size={12} color="var(--red-fg)" />
                <span className="alert-text">
                  {s.shipment_id}: {s.sensor_status === "DISCONNECTED" ? "Telemetry signal gap" : "Elevated spoilage risk"}
                </span>
              </div>
            ))}
            {recentEvents.length === 0 && activeAlerts.length === 0 ? (
              <div className="card-meta">All monitored shipments nominal.</div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
