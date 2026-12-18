import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Map as MapIcon,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Snowflake,
  Truck,
  WifiOff,
  Zap,
} from "lucide-react";
import { api } from "./api";
import { BenchmarkView } from "./components/BenchmarkView";
import { RescueMap } from "./components/RescueMap";
import { TrajectoryChart } from "./components/TrajectoryChart";

const TABS = [
  { id: "map", label: "Operations Map & Planner", icon: MapIcon },
  { id: "telemetry", label: "Fleet Telemetry & Monte Carlo", icon: Activity },
  { id: "benchmark", label: "Baseline Benchmarks", icon: BarChart3 },
];

export function App() {
  const [activeTab, setActiveTab] = useState("map");
  const [seedInput, setSeedInput] = useState(42);
  const [bundle, setBundle] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [benchmarkReport, setBenchmarkReport] = useState(null);
  const [selectedShipmentId, setSelectedShipmentId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [bannerMsg, setBannerMsg] = useState("");
  const [motionPaused, setMotionPaused] = useState(false);
  const [gliderStyle, setGliderStyle] = useState({ inlineSize: 0, x: 0 });

  const tabRefs = useRef({});
  const tablistRef = useRef(null);

  const updateGlider = useCallback(() => {
    const activeEl = tabRefs.current[activeTab];
    const listEl = tablistRef.current;
    if (!activeEl || !listEl) return;
    const listRect = listEl.getBoundingClientRect();
    const tabRect = activeEl.getBoundingClientRect();
    setGliderStyle({
      inlineSize: tabRect.width,
      x: tabRect.left - listRect.left + listEl.scrollLeft,
    });
  }, [activeTab]);

  useEffect(() => {
    updateGlider();
    window.addEventListener("resize", updateGlider);
    return () => window.removeEventListener("resize", updateGlider);
  }, [updateGlider]);

  const loadScenario = useCallback(async (seed) => {
    setBusy(true);
    setErrorMsg("");
    try {
      const data = await api.generateScenario(seed, 12);
      setBundle(data);
      const critical = data.assessments.find((a) => a.risk_tier === "CRITICAL");
      const firstRescue = data.plan.assignments.find((a) => a.action === "RESCUE");
      setSelectedShipmentId(
        critical?.shipment_id ||
          firstRescue?.shipment_id ||
          data.scenario.shipments[0]?.shipment_id ||
          null
      );
      setBannerMsg(
        `Loaded scenario ${data.scenario.scenario_id} (Seed ${seed}): ${data.plan.rescued_count} rescues dispatched, $${data.plan.total_expected_savings_usd.toLocaleString()} expected net savings.`
      );
      const [comp, bmk] = await Promise.all([
        api.compareOnScenario(data.scenario.scenario_id),
        api.getLatestBenchmark(),
      ]);
      setComparison(comp);
      setBenchmarkReport(bmk);
    } catch (err) {
      setErrorMsg(err.message || "Failed to load scenario from DEEPFREEZE API.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    loadScenario(42);
  }, [loadScenario]);

  const assessmentsById = useMemo(() => {
    if (!bundle) return {};
    return Object.fromEntries(bundle.assessments.map((a) => [a.shipment_id, a]));
  }, [bundle]);

  const assignmentsById = useMemo(() => {
    if (!bundle) return {};
    return Object.fromEntries(bundle.plan.assignments.map((a) => [a.shipment_id, a]));
  }, [bundle]);

  const facilitiesById = useMemo(() => {
    if (!bundle) return {};
    return Object.fromEntries(bundle.scenario.facilities.map((f) => [f.facility_id, f]));
  }, [bundle]);

  const selectedShipment = useMemo(() => {
    if (!bundle || !selectedShipmentId) return null;
    return (
      bundle.scenario.shipments.find((s) => s.shipment_id === selectedShipmentId) || null
    );
  }, [bundle, selectedShipmentId]);

  const selectedAssessment = selectedShipment
    ? assessmentsById[selectedShipment.shipment_id]
    : null;
  const selectedAssignment = selectedShipment
    ? assignmentsById[selectedShipment.shipment_id]
    : null;

  const switchTab = (nextId) => {
    const apply = () => setActiveTab(nextId);
    if (document.startViewTransition) {
      document.startViewTransition(apply);
    } else {
      apply();
    }
    tabRefs.current[nextId]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  };

  const handleTabKeyDown = (e) => {
    const idx = TABS.findIndex((t) => t.id === activeTab);
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = TABS[(idx + 1) % TABS.length];
      switchTab(next.id);
      tabRefs.current[next.id]?.focus();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = TABS[(idx - 1 + TABS.length) % TABS.length];
      switchTab(prev.id);
      tabRefs.current[prev.id]?.focus();
    }
  };

  const handleDisruption = async (eventType) => {
    if (!bundle) return;
    setBusy(true);
    setErrorMsg("");
    try {
      let targetId = "";
      let description = "";

      if (eventType === "FACILITY_OUTAGE") {
        const activeRescue = bundle.plan.assignments.find(
          (a) => a.action === "RESCUE" && a.primary_facility_id
        );
        const operationalFac = bundle.scenario.facilities.find((f) => f.operational);
        targetId =
          activeRescue?.primary_facility_id || operationalFac?.facility_id || "";
        description = `Grid power & chiller failure at ${targetId}`;
      } else if (eventType === "SENSOR_BLACKOUT") {
        targetId =
          selectedShipment?.shipment_id ||
          bundle.scenario.shipments[0]?.shipment_id ||
          "";
        description = `Cellular telemetry blackout on ${targetId}`;
      } else {
        targetId =
          selectedShipment?.shipment_id ||
          bundle.scenario.shipments[0]?.shipment_id ||
          "";
        description = `Sudden compressor stall on ${targetId}`;
      }

      if (!targetId) {
        setErrorMsg("No operational target available for this disruption.");
        setBusy(false);
        return;
      }

      const updated = await api.triggerDisruption(bundle.scenario.scenario_id, {
        event_type: eventType,
        target_id: targetId,
        description,
        severity: 1.2,
      });
      setBundle(updated);
      const stabilityPct =
        updated.plan.replanning_stability !== null
          ? `${(updated.plan.replanning_stability * 100).toFixed(1)}%`
          : "N/A";
      setBannerMsg(
        `Adaptive Replan (${description}): Stability ${stabilityPct} • ${updated.plan.rescued_count} active rescues • ${updated.plan.capacity_conflicts} capacity conflicts.`
      );
      const comp = await api.compareOnScenario(updated.scenario.scenario_id);
      setComparison(comp);
    } catch (err) {
      setErrorMsg(err.message || "Disruption simulation failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleRunFullBenchmark = async () => {
    setBusy(true);
    setErrorMsg("");
    try {
      const report = await api.runBenchmark();
      setBenchmarkReport(report);
      setBannerMsg(
        `Completed ${report.scenarios_evaluated}-scenario reproducible benchmark (${report.benchmark_id}).`
      );
    } catch (err) {
      setErrorMsg(err.message || "Failed to execute benchmark.");
    } finally {
      setBusy(false);
    }
  };

  const criticalCount = bundle
    ? bundle.assessments.filter(
        (a) => a.risk_tier === "CRITICAL" || a.risk_tier === "HIGH"
      ).length
    : 0;
  const disconnectedCount = bundle
    ? bundle.scenario.shipments.filter((s) => s.sensor_status !== "NOMINAL").length
    : 0;

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main dashboard
      </a>

      <header className="top-bar">
        <div className="brand-group">
          <div className="brand-badge" aria-hidden="true">
            <Snowflake size={24} />
          </div>
          <div>
            <h1 className="brand-title">DEEPFREEZE</h1>
            <p className="brand-subtitle">
              Uncertainty-Aware Cold-Chain Rescue Intelligence • AWS Winter Hacks 2026
            </p>
          </div>
        </div>

        <div className="controls-row">
          <label className="seed-control" htmlFor="scenario-seed-input">
            <span>Seed</span>
            <input
              id="scenario-seed-input"
              type="number"
              min={1}
              max={999999}
              value={seedInput}
              onChange={(e) => setSeedInput(Number(e.target.value) || 42)}
            />
          </label>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => loadScenario(seedInput)}
            disabled={busy}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Simulate Fleet
          </button>

          <button
            type="button"
            className="btn btn-danger"
            onClick={() => handleDisruption("FACILITY_OUTAGE")}
            disabled={busy || !bundle}
          >
            <Zap size={15} aria-hidden="true" />
            Facility Outage
          </button>

          <button
            type="button"
            className="btn btn-warn"
            onClick={() => handleDisruption("SENSOR_BLACKOUT")}
            disabled={busy || !bundle}
          >
            <WifiOff size={15} aria-hidden="true" />
            Sensor Blackout
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => setMotionPaused((prev) => !prev)}
          >
            {motionPaused ? (
              <>
                <Play size={14} aria-hidden="true" />
                Resume Pulse
              </>
            ) : (
              <>
                <Pause size={14} aria-hidden="true" />
                Pause Pulse
              </>
            )}
          </button>
        </div>
      </header>

      <section aria-label="Fleet summary metrics" className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <Truck size={14} aria-hidden="true" />
            Active Consignments
          </div>
          <div className="kpi-value">
            {bundle ? bundle.scenario.shipments.length : "--"}
          </div>
          <div className="kpi-sub">
            {criticalCount} high/critical • {disconnectedCount} noisy/offline sensors
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <ShieldAlert size={14} aria-hidden="true" />
            Rescues Dispatched
          </div>
          <div className="kpi-value" style={{ color: "var(--accent-cryo)" }}>
            {bundle ? bundle.plan.rescued_count : "--"}
          </div>
          <div className="kpi-sub">
            {bundle ? `${bundle.plan.capacity_conflicts} capacity conflicts` : "Waiting..."}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <CheckCircle2 size={14} aria-hidden="true" />
            Expected Net Savings
          </div>
          <div className="kpi-value" style={{ color: "var(--accent-safe)" }}>
            {bundle
              ? `$${Math.round(bundle.plan.total_expected_savings_usd).toLocaleString()}`
              : "--"}
          </div>
          <div className="kpi-sub">
            {bundle
              ? `Intervention cost $${Math.round(
                  bundle.plan.total_intervention_cost_usd
                ).toLocaleString()}`
              : "Min-cost assignment"}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <Activity size={14} aria-hidden="true" />
            Replanning Stability
          </div>
          <div className="kpi-value">
            {bundle?.plan?.replanning_stability !== null &&
            bundle?.plan?.replanning_stability !== undefined
              ? `${(bundle.plan.replanning_stability * 100).toFixed(1)}%`
              : "Baseline"}
          </div>
          <div className="kpi-sub">
            {bundle?.previous_plan_id
              ? `Replanned from ${bundle.previous_plan_id}`
              : "Trigger outage to test adaptation"}
          </div>
        </div>
      </section>

      <div aria-live="polite">
        {errorMsg && (
          <div role="alert" className="status-banner error-banner">
            <span>
              <AlertTriangle
                size={16}
                aria-hidden="true"
                style={{ verticalAlign: "text-bottom", marginInlineEnd: "0.4rem" }}
              />
              {errorMsg}
            </span>
          </div>
        )}
        {!errorMsg && bannerMsg && (
          <div className="status-banner">
            <span>{bannerMsg}</span>
            {busy && <span>Processing Monte Carlo &amp; optimization...</span>}
          </div>
        )}
      </div>

      <nav aria-label="Dashboard sections" className="tabs-nav">
        <div
          ref={tablistRef}
          className="tablist-wrap"
          role="tablist"
          aria-label="DEEPFREEZE Workspace Views"
          onKeyDown={handleTabKeyDown}
        >
          <div
            className="tab-glider"
            aria-hidden="true"
            style={{
              inlineSize: `${gliderStyle.inlineSize}px`,
              transform: `translate3d(${gliderStyle.x}px, 0, 0)`,
            }}
          />
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                className="tab-btn"
                onClick={() => switchTab(tab.id)}
              >
                <Icon size={16} aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      <main id="main-content" tabIndex={-1}>
        {/* Tab 1: Operations Map & Rescue Inspector */}
        <div role="tabpanel" aria-labelledby="tab-map" hidden={activeTab !== "map"}>
          {bundle && (
            <div className="inspector-stack">
              <div className="ops-grid">
                <section className="panel" aria-label="Live rescue routing map">
                  <div className="panel-header">
                    <h2 className="panel-title">
                      Corridor Risk &amp; Rescue Routing ({bundle.scenario.scenario_id})
                    </h2>
                    <span className="kpi-sub">
                      Click any truck marker to inspect Monte Carlo forecast &amp; backup route
                    </span>
                  </div>
                  <RescueMap
                    scenario={bundle.scenario}
                    assessmentsById={assessmentsById}
                    assignmentsById={assignmentsById}
                    selectedShipmentId={selectedShipmentId}
                    onSelectShipment={setSelectedShipmentId}
                    motionPaused={motionPaused}
                  />
                </section>

                <aside className="panel" aria-label="Selected shipment decision inspector">
                  {selectedShipment && selectedAssessment && selectedAssignment ? (
                    <div className="inspector-stack">
                      <div className="panel-header">
                        <div>
                          <h2 className="panel-title">
                            {selectedShipment.shipment_id} • {selectedShipment.name}
                          </h2>
                          <div className="kpi-sub">
                            Target {selectedShipment.target_temp_c}°C (Safe{" "}
                            {selectedShipment.min_temp_c}°C to {selectedShipment.max_temp_c}°C)
                          </div>
                        </div>
                        <span className={`badge badge-${selectedAssessment.risk_tier}`}>
                          {selectedAssessment.risk_tier}
                        </span>
                      </div>

                      <div className="stat-pair-grid">
                        <div className="stat-box">
                          <div className="stat-box-label">Breach Probability</div>
                          <div className="stat-box-val">
                            {Math.round(selectedAssessment.breach_probability * 100)}%
                          </div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-box-label">Time-to-Breach (p10–p90)</div>
                          <div className="stat-box-val">
                            {selectedAssessment.time_to_breach_p50_min !== null
                              ? `${selectedAssessment.time_to_breach_p10_min}–${selectedAssessment.time_to_breach_p90_min} min`
                              : "Safe >120m"}
                          </div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-box-label">Forecast Confidence</div>
                          <div className="stat-box-val">
                            {Math.round(selectedAssessment.confidence_score * 100)}% (
                            {selectedShipment.sensor_status})
                          </div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-box-label">Cargo Value / Net Saved</div>
                          <div className="stat-box-val">
                            ${Math.round(selectedShipment.cargo_value_usd).toLocaleString()} /{" "}
                            <span style={{ color: "var(--accent-safe)" }}>
                              ${Math.round(selectedAssignment.expected_net_savings_usd).toLocaleString()}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="rationale-box">
                        <strong>Decision ({selectedAssignment.action}):</strong>{" "}
                        {selectedAssignment.rationale}
                      </div>

                      <TrajectoryChart
                        shipment={selectedShipment}
                        assessment={selectedAssessment}
                      />

                      <div className="disruption-grid">
                        <button
                          type="button"
                          className="btn btn-warn"
                          disabled={busy}
                          onClick={() => handleDisruption("COOLING_FAILURE")}
                        >
                          <Zap size={14} aria-hidden="true" />
                          Inject Cooling Failure on {selectedShipment.shipment_id}
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          onClick={() => handleDisruption("SENSOR_BLACKOUT")}
                        >
                          <WifiOff size={14} aria-hidden="true" />
                          Blackout Sensor
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p>Select a shipment on the map to inspect its trajectory.</p>
                  )}
                </aside>
              </div>

              <section className="panel" aria-label="Cold storage facility availability">
                <div className="panel-header">
                  <h2 className="panel-title">Cold-Storage Rescue Facilities</h2>
                </div>
                <div className="facility-cards">
                  {bundle.scenario.facilities.map((fac) => {
                    const available = fac.operational
                      ? Math.max(0, fac.total_capacity - fac.occupied_capacity)
                      : 0;
                    const assignedHere = bundle.plan.assignments.filter(
                      (a) =>
                        a.action === "RESCUE" &&
                        a.primary_facility_id === fac.facility_id
                    ).length;
                    return (
                      <div
                        key={fac.facility_id}
                        className={`facility-card ${fac.operational ? "" : "offline"}`}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            gap: "0.5rem",
                            alignItems: "center",
                          }}
                        >
                          <strong>{fac.name}</strong>
                          <span
                            className={`badge ${
                              fac.operational ? "badge-LOW" : "badge-CRITICAL"
                            }`}
                          >
                            {fac.operational ? "ONLINE" : "OFFLINE"}
                          </span>
                        </div>
                        <div className="kpi-sub" style={{ marginBlockStart: "0.3rem" }}>
                          {fac.facility_id} • Band {fac.min_storage_temp_c}°C to{" "}
                          {fac.max_storage_temp_c}°C
                        </div>
                        <div className="kpi-sub">
                          Assigned: <strong>{assignedHere}</strong> / {available} open bays
                          (Total {fac.total_capacity})
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          )}
        </div>

        {/* Tab 2: Fleet Telemetry Table & Monte Carlo Details */}
        <div
          role="tabpanel"
          aria-labelledby="tab-telemetry"
          hidden={activeTab !== "telemetry"}
        >
          {bundle && (
            <div className="panel">
              <div className="panel-header">
                <h2 className="panel-title">
                  Fleet Risk &amp; Assignment Matrix (Click row to inspect)
                </h2>
              </div>
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="fleet-table-caption"
                className="table-wrapper"
              >
                <table className="data-table">
                  <caption id="fleet-table-caption">
                    Active shipment risk assessments and primary/backup assignments
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Shipment</th>
                      <th scope="col">Cargo &amp; Value</th>
                      <th scope="col">Sensor</th>
                      <th scope="col">Est Temp</th>
                      <th scope="col">Breach Risk</th>
                      <th scope="col">TTB Range</th>
                      <th scope="col">Confidence</th>
                      <th scope="col">Rescue Decision</th>
                      <th scope="col">Backup Hub</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bundle.scenario.shipments.map((s) => {
                      const a = assessmentsById[s.shipment_id];
                      const r = assignmentsById[s.shipment_id];
                      const primaryFac = r?.primary_facility_id
                        ? facilitiesById[r.primary_facility_id]
                        : null;
                      const backupFac = r?.backup_facility_id
                        ? facilitiesById[r.backup_facility_id]
                        : null;
                      const isSelected = s.shipment_id === selectedShipmentId;
                      return (
                        <tr
                          key={s.shipment_id}
                          className={isSelected ? "selected-row" : undefined}
                          onClick={() => {
                            setSelectedShipmentId(s.shipment_id);
                            switchTab("map");
                          }}
                        >
                          <th scope="row">{s.shipment_id}</th>
                          <td data-label="Cargo & Value">
                            {s.cargo_type.replaceAll("_", " ")} ($
                            {Math.round(s.cargo_value_usd).toLocaleString()})
                          </td>
                          <td data-label="Sensor">{s.sensor_status}</td>
                          <td data-label="Est Temp">
                            {a.estimated_current_temp_c}°C (±
                            {a.current_temp_uncertainty_std_c}°)
                          </td>
                          <td data-label="Breach Risk">
                            <span className={`badge badge-${a.risk_tier}`}>
                              {a.risk_tier} {Math.round(a.breach_probability * 100)}%
                            </span>
                          </td>
                          <td data-label="TTB Range">
                            {a.time_to_breach_p50_min !== null
                              ? `${a.time_to_breach_p10_min}–${a.time_to_breach_p90_min}m`
                              : "Safe"}
                          </td>
                          <td data-label="Confidence">
                            {Math.round(a.confidence_score * 100)}%
                          </td>
                          <td data-label="Rescue Decision">
                            <span
                              className={`badge ${
                                r.action === "RESCUE" ? "badge-RESCUE" : "badge-CONTINUE"
                              }`}
                            >
                              {r.action === "RESCUE"
                                ? `${primaryFac?.name || r.primary_facility_id} (${r.travel_time_min}m)`
                                : "Continue Route"}
                            </span>
                          </td>
                          <td data-label="Backup Hub">
                            {backupFac ? backupFac.name : "None"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Tab 3: Benchmarks */}
        <div
          role="tabpanel"
          aria-labelledby="tab-benchmark"
          hidden={activeTab !== "benchmark"}
        >
          <BenchmarkView
            scenarioComparison={comparison}
            benchmarkReport={benchmarkReport}
            onRunFullBenchmark={handleRunFullBenchmark}
            busy={busy}
          />
        </div>
      </main>
    </div>
  );
}
