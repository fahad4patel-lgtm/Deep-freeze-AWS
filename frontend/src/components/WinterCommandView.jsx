import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Droplets,
  Package,
  Play,
  Plus,
  Snowflake,
  ThermometerSnowflake,
  Warehouse,
} from "lucide-react";
import { api } from "../api";

const CATEGORY_LABELS = {
  WATER_BASED_PAINTS: "Water-Based Paints & Coatings",
  ADHESIVES_FORMULATIONS: "Adhesives & Industrial Formulations",
  PHARMACEUTICALS: "Pharmaceuticals & Healthcare",
  WINTER_PRODUCE: "Winter Agricultural Produce",
  FLOWERS_HORTICULTURE: "Flowers & Horticulture",
  COSMETICS_PERSONAL_CARE: "Cosmetics & Personal Care",
  CLEANING_LIQUIDS: "Cleaning & Household Liquids",
  BEVERAGES_LIQUID_FOODS: "Beverages & Liquid Foods",
  BATTERIES_ELECTRONICS: "Batteries & Sensitive Electronics",
};

function fmtUsd(v) {
  return `$${Math.round(v || 0).toLocaleString()}`;
}

export function WinterCommandView() {
  const [presets, setPresets] = useState([]);
  const [commodities, setCommodities] = useState([]);
  const [selectedPreset, setSelectedPreset] = useState("W02-COLD-WAVE-NORTH");
  const [scenarioData, setScenarioData] = useState(null);
  const [selectedShipmentId, setSelectedShipmentId] = useState(null);
  const [benchRows, setBenchRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [activeSubTab, setActiveSubTab] = useState("command"); // command | catalog | benchmark
  const [customForm, setCustomForm] = useState({
    product_id: "",
    product_name: "",
    category: "WATER_BASED_PAINTS",
    min_safe_temp_c: "5",
    critical_freezing_threshold_c: "0",
    chilling_threshold_c: "4",
    freeze_thaw_sensitive: true,
  });

  const loadPreset = async (presetId) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.runWinterScenario(presetId, 42);
      setScenarioData(res);
      setSelectedShipmentId(res.results[0]?.shipment_id || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    Promise.all([api.listWinterScenarios(), api.listWinterCommodities()])
      .then(([p, c]) => {
        setPresets(p);
        setCommodities(c);
        return loadPreset("W02-COLD-WAVE-NORTH");
      })
      .catch((err) => setError(err.message));
  }, []);

  const handleRunBench = async () => {
    setBusy(true);
    setError(null);
    try {
      const rows = await api.runWinterBenchmark();
      setBenchRows(rows);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddCommodity = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api.addWinterCommodity({
        product_id: customForm.product_id.trim().toUpperCase(),
        product_name: customForm.product_name.trim(),
        category: customForm.category,
        min_safe_temp_c: Number(customForm.min_safe_temp_c),
        critical_freezing_threshold_c:
          customForm.critical_freezing_threshold_c === ""
            ? null
            : Number(customForm.critical_freezing_threshold_c),
        chilling_threshold_c:
          customForm.chilling_threshold_c === ""
            ? null
            : Number(customForm.chilling_threshold_c),
        freeze_thaw_sensitive: customForm.freeze_thaw_sensitive,
      });
      setCommodities((prev) => [...prev.filter((x) => x.product_id !== created.product_id), created]);
      setCustomForm({ ...customForm, product_id: "", product_name: "" });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const selected = scenarioData?.results?.find((r) => r.shipment_id === selectedShipmentId) || null;
  const openHeatedBays = scenarioData
    ? scenarioData.facilities.reduce((acc, f) => acc + Math.max(0, f.total_capacity - f.occupied_capacity), 0)
    : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="overview-bar hud-corners">
        <div className="overview-copy">
          <div className="overview-eyebrow">
            <Snowflake size={13} color="var(--accent)" />
            <span>WINTER CARGO PROTECTION &amp; RESCUE INTELLIGENCE</span>
            <span className="overview-divider" />
            <span className="mono">{scenarioData?.preset?.region_label || "SIMULATED"}</span>
          </div>
          <h2>Predict the cold. Prevent the damage. Protect what matters.</h2>
          <p>
            Cold-only risk intelligence across 9 commodity categories: freezing injury, chilling
            injury above 0°C, freeze–thaw cycles, formulation separation, and condensation.
          </p>
        </div>

        <div className="entry-head-actions">
          <button
            type="button"
            className={activeSubTab === "command" ? "btn btn-primary" : "btn btn-secondary"}
            onClick={() => setActiveSubTab("command")}
          >
            <ThermometerSnowflake size={14} /> Cold Command
          </button>
          <button
            type="button"
            className={activeSubTab === "catalog" ? "btn btn-primary" : "btn btn-secondary"}
            onClick={() => setActiveSubTab("catalog")}
          >
            <Package size={14} /> Commodities ({commodities.length})
          </button>
          <button
            type="button"
            className={activeSubTab === "benchmark" ? "btn btn-primary" : "btn btn-secondary"}
            onClick={() => setActiveSubTab("benchmark")}
          >
            <BarChart3 size={14} /> Winter Benchmark
          </button>
        </div>
      </section>

      {error ? <div className="notice-bar error">{error}</div> : null}

      <section
        className="card"
        aria-label="Products affected by winter"
        style={{ padding: "12px 14px", gap: "10px" }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <Package size={15} color="var(--accent)" />
            <strong style={{ fontSize: "13px" }}>
              Products Affected by Winter ({commodities.length} profiles · 9 categories)
            </strong>
            <span className="card-meta" style={{ fontSize: "11px" }}>
              Illustrative cold limits · click any product to open full catalog
            </span>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: "11.5px", padding: "5px 10px" }}
            onClick={() => setActiveSubTab("catalog")}
          >
            View All / Add Custom
          </button>
        </div>

        <div
          style={{
            display: "flex",
            gap: "8px",
            overflowX: "auto",
            paddingBottom: "4px",
          }}
        >
          {commodities.map((c) => {
            const isChillOnly = c.chilling_threshold_c !== null && c.chilling_threshold_c > 0 && !c.requires_freezing_for_damage;
            const badgeColor = isChillOnly ? "var(--amber-fg)" : "var(--accent-fg)";
            const mechanism = (c.damage_mechanisms || [])[0]?.replaceAll("_", " ") || "COLD DAMAGE";
            return (
              <button
                key={c.product_id}
                type="button"
                onClick={() => setActiveSubTab("catalog")}
                style={{
                  minWidth: "184px",
                  maxWidth: "210px",
                  flex: "0 0 auto",
                  textAlign: "left",
                  padding: "9px 11px",
                  borderRadius: "8px",
                  border: "1px solid var(--border)",
                  background: "var(--surface-2, var(--bg-soft))",
                  color: "var(--text)",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "6px",
                  }}
                >
                  <span
                    style={{
                      fontSize: "10px",
                      fontWeight: 600,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      color: "var(--text-sub)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {(CATEGORY_LABELS[c.category] || c.category).split("&")[0].trim()}
                  </span>
                  <span
                    className="mono"
                    style={{
                      fontSize: "10.5px",
                      fontWeight: 700,
                      color: badgeColor,
                      whiteSpace: "nowrap",
                    }}
                  >
                    &lt;{c.min_safe_temp_c}°C
                  </span>
                </div>
                <strong
                  style={{
                    fontSize: "12.5px",
                    lineHeight: 1.25,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {c.product_name}
                </strong>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "10.5px",
                    color: "var(--accent-pink)",
                  }}
                >
                  <span
                    style={{
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {mechanism}
                  </span>
                  {c.chilling_threshold_c !== null && c.chilling_threshold_c > 0 ? (
                    <span className="mono" style={{ color: "var(--amber-fg)", flexShrink: 0 }}>
                      Chill {c.chilling_threshold_c}°C
                    </span>
                  ) : c.critical_freezing_threshold_c !== null ? (
                    <span className="mono" style={{ color: "var(--red-fg)", flexShrink: 0 }}>
                      Freeze {c.critical_freezing_threshold_c}°C
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {activeSubTab === "command" ? (
        <>
          <div className="meridian-kpi-row">
            <div className="card" style={{ padding: "14px 16px" }}>
              <span className="card-meta">Freezing Alerts</span>
              <strong className="mono" style={{ fontSize: "24px", color: "var(--red-fg)" }}>
                {scenarioData?.freezing_alerts ?? 0}
              </strong>
            </div>
            <div className="card" style={{ padding: "14px 16px" }}>
              <span className="card-meta">Chilling Alerts (&gt;0°C)</span>
              <strong className="mono" style={{ fontSize: "24px", color: "var(--amber-fg)" }}>
                {scenarioData?.chilling_alerts ?? 0}
              </strong>
            </div>
            <div className="card" style={{ padding: "14px 16px" }}>
              <span className="card-meta">Freeze–Thaw Exposure</span>
              <strong className="mono" style={{ fontSize: "24px", color: "var(--accent-pink)" }}>
                {scenarioData?.freeze_thaw_alerts ?? 0}
              </strong>
            </div>
            <div className="card" style={{ padding: "14px 16px" }}>
              <span className="card-meta">Value at Risk / Heated Bays</span>
              <strong className="mono" style={{ fontSize: "20px", color: "var(--accent-fg)" }}>
                {fmtUsd(scenarioData?.total_value_at_risk_usd)} · {openHeatedBays} bays
              </strong>
            </div>
          </div>

          <section className="card" style={{ padding: "14px 16px", gap: "10px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <strong style={{ fontSize: "13.5px" }}>
                15 Winter Scenarios (SIMULATED WEATHER — No Overheating Alerts)
              </strong>
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                <select
                  className="theme-select"
                  value={selectedPreset}
                  onChange={(e) => {
                    setSelectedPreset(e.target.value);
                    loadPreset(e.target.value);
                  }}
                  aria-label="Select winter scenario preset"
                >
                  {presets.map((p) => (
                    <option key={p.preset_id} value={p.preset_id}>
                      {p.title} ({p.ambient_temp_c}°C)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => loadPreset(selectedPreset)}
                >
                  <Play size={14} /> Run Cold Simulation
                </button>
              </div>
            </div>
            <p className="card-meta" style={{ margin: 0 }}>
              {scenarioData?.preset?.description} · Ambient:{" "}
              <strong className="mono">{scenarioData?.preset?.ambient_temp_c}°C</strong>
            </p>
          </section>

          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.55fr) minmax(0, 1fr)", gap: "16px" }}>
            <section className="card">
              <div className="card-header">
                <h3 className="card-title">Multi-Commodity Cold-Risk Fleet</h3>
                <span className="card-meta">Hungarian Heated-Hub Allocation</span>
              </div>
              <div style={{ overflowX: "auto" }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Shipment / Product</th>
                      <th>Stage</th>
                      <th>Freeze</th>
                      <th>Chill</th>
                      <th>Safe Time</th>
                      <th>Heated Rescue Hub</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(scenarioData?.results || []).map((r) => (
                      <tr
                        key={r.shipment_id}
                        className={r.shipment_id === selectedShipmentId ? "ours" : ""}
                        style={{ cursor: "pointer" }}
                        onClick={() => setSelectedShipmentId(r.shipment_id)}
                      >
                        <td>
                          <strong className="mono">{r.shipment_id}</strong>
                          <div className="card-meta">{r.product_name}</div>
                        </td>
                        <td>
                          <span className={`state-tag ${r.risk_level === "RESCUE_REQUIRED" ? "DISRUPTED" : ""}`}>
                            {r.risk_level.replaceAll("_", " ")}
                          </span>
                        </td>
                        <td className="mono">{Math.round(r.freezing_probability * 100)}%</td>
                        <td className="mono">{Math.round(r.chilling_probability * 100)}%</td>
                        <td className="mono">
                          {r.remaining_safe_exposure_p50_min != null
                            ? `${Math.round(r.remaining_safe_exposure_p50_min)}m`
                            : "Safe"}
                        </td>
                        <td>
                          {r.assigned_facility_name ? (
                            <span style={{ color: "var(--accent-fg)", fontWeight: 600 }}>
                              {r.assigned_facility_name} ({r.travel_time_min}m)
                            </span>
                          ) : (
                            <span className="card-meta">Monitor</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card" style={{ padding: "16px", gap: "12px" }}>
              {selected ? (
                <>
                  <div>
                    <span className="entry-badge mono">{selected.damage_stage}</span>
                    <h3 style={{ margin: "6px 0 2px" }}>{selected.product_name}</h3>
                    <p className="card-meta" style={{ margin: 0 }}>
                      {CATEGORY_LABELS[selected.category] || selected.category} · Confidence{" "}
                      {Math.round(selected.confidence * 100)}%
                    </p>
                  </div>

                  {/* Cold-only SVG Trajectory Chart */}
                  <div style={{ background: "var(--chart-bg)", borderRadius: "10px", padding: "10px", border: "1px solid var(--border)" }}>
                    <div className="card-meta" style={{ marginBottom: "4px" }}>
                      Cold Exposure Cooling Trajectory (P10–P90 °C, 120m)
                    </div>
                    <svg viewBox="0 0 300 110" style={{ width: "100%", height: "110px" }}>
                      {(() => {
                        const pts = selected.trajectory || [];
                        if (!pts.length) return null;
                        const vals = pts.flatMap((p) => [p.p10_temp_c, p.p90_temp_c]);
                        const minT = Math.min(...vals, -2) - 1;
                        const maxT = Math.max(...vals, 10) + 1;
                        const sx = (m) => 10 + (m / 120) * 280;
                        const sy = (t) => 98 - ((t - minT) / Math.max(1, maxT - minT)) * 84;
                        const p50 = pts.map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.minute)},${sy(p.p50_temp_c)}`).join(" ");
                        const band = `${pts.map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.minute)},${sy(p.p90_temp_c)}`).join(" ")} ${[...pts].reverse().map((p) => `L${sx(p.minute)},${sy(p.p10_temp_c)}`).join(" ")} Z`;
                        return (
                          <>
                            <line x1="10" x2="290" y1={sy(0)} y2={sy(0)} stroke="var(--red)" strokeDasharray="4 4" strokeOpacity="0.65" />
                            <path d={band} fill="rgba(91,164,255,0.20)" />
                            <path d={p50} fill="none" stroke="var(--accent)" strokeWidth="2.2" />
                            <text x="14" y={Math.max(12, sy(0) - 4)} fill="var(--red-fg)" fontSize="9">0°C Freeze</text>
                          </>
                        );
                      })()}
                    </svg>
                  </div>

                  <div className="onb-subcard" style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12.5px" }}>
                    <div>
                      <strong>Recommended Action:</strong> {selected.recommended_action}
                    </div>
                    <div>
                      <strong>Expected Cold Damage:</strong>{" "}
                      <span className="mono">{fmtUsd(selected.expected_damage_value_usd)}</span>
                    </div>
                    <div>
                      <Droplets size={12} style={{ verticalAlign: "middle", marginRight: "4px" }} />
                      <strong>Condensation Risk:</strong>{" "}
                      <span className="mono">{Math.round(selected.condensation_risk * 100)}%</span>{" "}
                      · <strong>Reversible:</strong> {selected.reversible_damage ? "Yes" : "No"}
                    </div>
                    <div className="card-meta">{selected.allocation_reason}</div>
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {selected.damage_mechanisms.map((m) => (
                      <span key={m} className="state-tag">
                        {m.replaceAll("_", " ")}
                      </span>
                    ))}
                  </div>
                </>
              ) : (
                <div className="card-meta">Select a shipment to inspect cold-damage intelligence.</div>
              )}
            </section>
          </div>
        </>
      ) : null}

      {activeSubTab === "catalog" ? (
        <div className="light-workspace">
          <div className="lw-header">
            <div>
              <h3 className="lw-title">Winter Commodity Intelligence Database</h3>
              <p className="lw-sub">
                {commodities.length} cold-sensitive products across all 9 categories — extensible without changing core risk logic.
              </p>
            </div>
          </div>

          <form onSubmit={handleAddCommodity} className="lw-card" style={{ padding: "14px", display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: "8px", alignItems: "end" }}>
            <label className="lw-field">
              <span>Product ID</span>
              <input required className="lw-select" placeholder="CUST-01" value={customForm.product_id} onChange={(e) => setCustomForm({ ...customForm, product_id: e.target.value })} />
            </label>
            <label className="lw-field">
              <span>Product Name</span>
              <input required className="lw-select" placeholder="Seed Treatment" value={customForm.product_name} onChange={(e) => setCustomForm({ ...customForm, product_name: e.target.value })} />
            </label>
            <label className="lw-field">
              <span>Category</span>
              <select className="lw-select" value={customForm.category} onChange={(e) => setCustomForm({ ...customForm, category: e.target.value })}>
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
            <label className="lw-field">
              <span>Min Safe (°C)</span>
              <input type="number" step="any" className="lw-select" value={customForm.min_safe_temp_c} onChange={(e) => setCustomForm({ ...customForm, min_safe_temp_c: e.target.value })} />
            </label>
            <button type="submit" className="lw-btn lw-btn-primary" disabled={busy}>
              <Plus size={14} /> Add Profile
            </button>
          </form>

          <div className="lw-card lw-table-wrap">
            <table className="lw-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th>Min Safe</th>
                  <th>Freeze / Chill</th>
                  <th>Mechanisms</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {commodities.map((c) => (
                  <tr key={c.product_id}>
                    <td>
                      <strong className="mono">{c.product_id}</strong>
                      <div className="lw-cell-sub">{c.product_name}</div>
                    </td>
                    <td>{CATEGORY_LABELS[c.category] || c.category}</td>
                    <td className="mono">{c.min_safe_temp_c}°C</td>
                    <td className="mono">
                      {c.critical_freezing_threshold_c ?? "—"}° / {c.chilling_threshold_c ?? "—"}°C
                    </td>
                    <td style={{ fontSize: "11.5px" }}>
                      {c.damage_mechanisms.map((m) => m.replaceAll("_", " ")).join(", ")}
                    </td>
                    <td>
                      <span className="lw-status-pill">{c.verification_status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {activeSubTab === "benchmark" ? (
        <div className="light-workspace">
          <div className="lw-header">
            <div>
              <h3 className="lw-title">Winter-Specific Benchmark (15 Scenarios)</h3>
              <p className="lw-sub">
                Simulated comparison: DEEPFREEZE Winter Min-Cost vs. Urgency-First Greedy vs. Nearest Available.
              </p>
            </div>
            <button type="button" className="lw-btn lw-btn-primary" disabled={busy} onClick={handleRunBench}>
              <Play size={14} /> {busy ? "Running..." : "Run Winter Benchmark"}
            </button>
          </div>
          <div className="lw-card lw-table-wrap">
            <table className="lw-table">
              <thead>
                <tr>
                  <th>Strategy</th>
                  <th>Rescued</th>
                  <th>Unresolved</th>
                  <th>Expected Cargo Loss</th>
                  <th>Avg Drive</th>
                  <th>Bay Conflicts</th>
                </tr>
              </thead>
              <tbody>
                {(benchRows || []).map((row) => (
                  <tr key={row.strategy_name}>
                    <td><strong>{row.strategy_name}</strong></td>
                    <td className="mono">{row.rescued_count}</td>
                    <td className="mono">{row.unresolved_count}</td>
                    <td className="mono">{fmtUsd(row.expected_cargo_loss_usd)}</td>
                    <td className="mono">{row.avg_travel_min} min</td>
                    <td className="mono">{row.capacity_conflicts}</td>
                  </tr>
                ))}
                {!benchRows ? (
                  <tr>
                    <td colSpan={6} className="lw-empty-cell">
                      Click "Run Winter Benchmark" to evaluate all 15 winter scenarios live.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
