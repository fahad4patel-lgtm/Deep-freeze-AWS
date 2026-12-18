import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  Snowflake,
  Thermometer,
  WifiOff,
  X,
  Warehouse,
} from "lucide-react";
import { api } from "./api";
import { CompareView } from "./components/CompareView";
import { HubCapacityView } from "./components/HubCapacityView";
import { RescueMap } from "./components/RescueMap";
import { TrajectoryChart } from "./components/TrajectoryChart";
import { DEFAULT_THEME_ID, THEME_LIST, THEMES } from "./themes";

function formatCargoName(cargoType) {
  return cargoType
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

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

function formatTierLabel(tier) {
  switch (tier) {
    case "CRITICAL":
      return "Critical";
    case "HIGH":
      return "High Risk";
    case "MODERATE":
      return "Watch";
    case "LOW":
      return "Safe";
    default:
      return tier || "Unknown";
  }
}

function formatTtbHero(assessment) {
  if (!assessment || assessment.time_to_breach_p50_min === null) {
    return "Safe (>120m)";
  }
  return `~${Math.round(assessment.time_to_breach_p50_min)} min`;
}

function formatTtbWindow(assessment) {
  if (!assessment || assessment.time_to_breach_p50_min === null) {
    return "Stable within the next 2 hours";
  }
  const low = Math.round(assessment.time_to_breach_p10_min ?? 0);
  const high = Math.round(
    assessment.time_to_breach_p90_min ?? assessment.time_to_breach_p50_min
  );
  return `Expected window: ${low} to ${high} min`;
}

function shortHubName(facilitiesById, facilityId) {
  if (!facilityId) return "";
  const facility = facilitiesById[facilityId];
  if (facility) {
    return facility.name.replace(/\s+(Hub|Depot|Center|Facility)$/i, "");
  }
  return facilityId.replace(/^FAC-/, "");
}

function nowTimeLabel() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function App() {
  const [activeTab, setActiveTab] = useState("dispatch");
  const [queueFilter, setQueueFilter] = useState("rescue");
  const [seedInput, setSeedInput] = useState("42");
  const [themeId, setThemeId] = useState(() => {
    try {
      const saved = localStorage.getItem("deepfreeze_theme");
      return saved && THEMES[saved] ? saved : DEFAULT_THEME_ID;
    } catch {
      return DEFAULT_THEME_ID;
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", themeId);
    try {
      localStorage.setItem("deepfreeze_theme", themeId);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }, [themeId]);

  const activePalette = THEMES[themeId] || THEMES[DEFAULT_THEME_ID];

  const [bundle, setBundle] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [benchmarkReport, setBenchmarkReport] = useState(null);

  const [selectedShipmentId, setSelectedShipmentId] = useState(null);
  const [dispatchedIds, setDispatchedIds] = useState(() => new Set());
  const [eventLog, setEventLog] = useState([]);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const appendLog = useCallback((kind, title, detail) => {
    setEventLog((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
        timestamp: nowTimeLabel(),
        kind,
        title,
        detail,
      },
      ...prev.slice(0, 14),
    ]);
  }, []);

  const loadScenario = useCallback(async (seed) => {
    setBusy(true);
    setNotice(null);
    setDispatchedIds(new Set());
    try {
      const data = await api.generateScenario(seed, 10);
      setBundle(data);
      const sorted = [...data.assessments].sort(
        (a, b) => b.breach_probability - a.breach_probability
      );
      setSelectedShipmentId(
        sorted[0]?.shipment_id || data.scenario.shipments[0]?.shipment_id || null
      );

      const [comp, bmk] = await Promise.all([
        api.compareOnScenario(data.scenario.scenario_id),
        api.getLatestBenchmark(),
      ]);
      setComparison(comp);
      setBenchmarkReport(bmk);
      setEventLog([]);
    } catch (err) {
      setNotice({
        type: "error",
        text: err.message || "Could not connect to DEEPFREEZE backend API.",
      });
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

  const shipmentsById = useMemo(() => {
    if (!bundle) return {};
    return Object.fromEntries(bundle.scenario.shipments.map((s) => [s.shipment_id, s]));
  }, [bundle]);

  const sortedShipments = useMemo(() => {
    if (!bundle) return [];
    return [...bundle.scenario.shipments].sort((a, b) => {
      const ra = assessmentsById[a.shipment_id]?.breach_probability ?? 0;
      const rb = assessmentsById[b.shipment_id]?.breach_probability ?? 0;
      return rb - ra;
    });
  }, [bundle, assessmentsById]);

  const rescueQueueCount = useMemo(() => {
    return sortedShipments.filter((s) => {
      const assessment = assessmentsById[s.shipment_id];
      const assignment = assignmentsById[s.shipment_id];
      return assignment?.action === "RESCUE" || assessment?.risk_tier !== "LOW";
    }).length;
  }, [sortedShipments, assessmentsById, assignmentsById]);

  const visibleShipments = useMemo(() => {
    if (queueFilter === "all") return sortedShipments;
    return sortedShipments.filter((s) => {
      const assessment = assessmentsById[s.shipment_id];
      const assignment = assignmentsById[s.shipment_id];
      return assignment?.action === "RESCUE" || assessment?.risk_tier !== "LOW";
    });
  }, [queueFilter, sortedShipments, assessmentsById, assignmentsById]);

  const selectedShipment = selectedShipmentId
    ? shipmentsById[selectedShipmentId] || null
    : null;
  const selectedAssessment = selectedShipment
    ? assessmentsById[selectedShipment.shipment_id]
    : null;
  const selectedAssignment = selectedShipment
    ? assignmentsById[selectedShipment.shipment_id]
    : null;

  const onlineHubsCount = bundle
    ? bundle.scenario.facilities.filter((f) => f.operational).length
    : 0;
  const totalHubsCount = bundle ? bundle.scenario.facilities.length : 0;

  const handleSeedSubmit = (event) => {
    event.preventDefault();
    const parsed = Number.parseInt(seedInput, 10);
    const validSeed = Number.isFinite(parsed) && parsed >= 0 ? parsed : 42;
    setSeedInput(String(validSeed));
    loadScenario(validSeed);
  };

  const handleDisruption = async (eventType, customTargetId) => {
    if (!bundle) return;
    setBusy(true);
    setNotice(null);
    try {
      let targetId = customTargetId || "";
      let description = "";

      if (eventType === "FACILITY_OUTAGE") {
        if (!targetId) {
          const operational = bundle.scenario.facilities.find((f) => f.operational);
          targetId = operational?.facility_id || "";
        }
        description = `Power and chiller outage at ${targetId}`;
      } else if (eventType === "SENSOR_BLACKOUT") {
        targetId =
          selectedShipment?.shipment_id ||
          bundle.scenario.shipments[0]?.shipment_id ||
          "";
        description = `Sensor telemetry blackout on ${targetId}`;
      } else {
        targetId =
          selectedShipment?.shipment_id ||
          bundle.scenario.shipments[0]?.shipment_id ||
          "";
        description = `Cooling compressor failure on ${targetId}`;
      }

      if (!targetId) {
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

      const comp = await api.compareOnScenario(updated.scenario.scenario_id);
      setComparison(comp);

      let title = "Disruption simulated";
      let summary = `Re-evaluated ${updated.scenario.shipments.length} shipments with ${updated.plan.capacity_conflicts} hub conflicts.`;

      if (eventType === "FACILITY_OUTAGE") {
        const hubName = facilitiesById[targetId]?.name || targetId;
        title = `Hub outage at ${hubName}`;
        summary = `Planner automatically moved affected rescues to online hubs (${updated.plan.rescued_count} active rescues, ${updated.plan.capacity_conflicts} conflicts).`;
      } else if (eventType === "SENSOR_BLACKOUT") {
        title = `Telemetry lost on ${targetId}`;
        summary =
          "Risk engine expanded uncertainty interval and recalculated hub priority.";
      } else {
        title = `Cooling fault on ${targetId}`;
        summary =
          "Projected warming rate increased and emergency diversion check completed.";
      }

      appendLog("disruption", title, summary);
      setNotice({ type: "info", text: `${title}. ${summary}` });
    } catch (err) {
      setNotice({
        type: "error",
        text: err.message || "Disruption update failed.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDispatchRescue = () => {
    if (!selectedShipment || selectedAssignment?.action !== "RESCUE") return;
    const hubName = shortHubName(
      facilitiesById,
      selectedAssignment.primary_facility_id
    );
    setDispatchedIds((prev) => {
      const next = new Set(prev);
      next.add(selectedShipment.shipment_id);
      return next;
    });
    const text = `Rescue dispatch confirmed for ${selectedShipment.shipment_id} (${formatCargoName(
      selectedShipment.cargo_type
    )}) to ${hubName}.`;
    appendLog("dispatch", `Dispatched ${selectedShipment.shipment_id}`, text);
    setNotice({ type: "info", text });
  };

  const handleRunBenchmark = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const fresh = await api.runBenchmark([42, 43, 44, 45, 46, 47, 48, 49, 50, 51]);
      setBenchmarkReport(fresh);
      setNotice({
        type: "info",
        text: `10-seed ground-truth benchmark updated (${fresh.scenarios_evaluated} scenarios evaluated).`,
      });
    } catch (err) {
      setNotice({
        type: "error",
        text: err.message || "Failed to execute multi-seed benchmark.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSelectShipmentFromHub = (shipmentId) => {
    setSelectedShipmentId(shipmentId);
    setActiveTab("dispatch");
  };

  const isDispatched = selectedShipment
    ? dispatchedIds.has(selectedShipment.shipment_id)
    : false;
  const isRescueRecommended = selectedAssignment?.action === "RESCUE";

  return (
    <div className="app-layout">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Snowflake size={18} color="var(--accent)" />
          </div>
          <div>
            <h1 className="brand-title">DEEPFREEZE</h1>
            <p className="brand-sub">Cold-Chain Rescue Operations</p>
          </div>
        </div>

        <nav className="nav-pills" role="tablist" aria-label="Workspace views">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "dispatch"}
            className="nav-pill"
            onClick={() => setActiveTab("dispatch")}
          >
            Live Dispatch
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "hubs"}
            className="nav-pill"
            onClick={() => setActiveTab("hubs")}
          >
            Hub Capacity
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "compare"}
            className="nav-pill"
            onClick={() => setActiveTab("compare")}
          >
            Compare Baselines
          </button>
        </nav>

        <form className="top-controls" onSubmit={handleSeedSubmit}>
          <label className="theme-box">
            <span className="theme-swatch" aria-hidden="true" />
            <span>Palette</span>
            <select
              className="theme-select"
              value={themeId}
              onChange={(e) => setThemeId(e.target.value)}
              aria-label="Color palette"
            >
              {THEME_LIST.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.name}
                </option>
              ))}
            </select>
          </label>
          <label className="seed-box">
            <span>Seed</span>
            <input
              type="number"
              min="0"
              max="999999"
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value)}
              aria-label="Scenario seed number"
            />
          </label>
          <button type="submit" className="btn btn-secondary" disabled={busy}>
            <RefreshCw size={14} />
            {busy ? "Loading..." : "New Scenario"}
          </button>
        </form>
      </header>

      {notice ? (
        <div
          className={notice.type === "error" ? "notice-bar error" : "notice-bar"}
          role="status"
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notification"
            style={{
              background: "transparent",
              border: 0,
              color: "inherit",
              cursor: "pointer",
              display: "grid",
              placeItems: "center",
              padding: "2px",
            }}
          >
            <X size={15} />
          </button>
        </div>
      ) : null}

      {bundle ? (
        <section className="overview-bar" aria-label="Regional operations overview">
          <div className="overview-copy">
            <div className="overview-eyebrow">
              <span className="status-indicator" aria-hidden="true" />
              Regional operations
              <span className="overview-divider" />
              Scenario <span className="mono">{bundle.scenario.scenario_id}</span>
            </div>
            <h2>Regional network overview</h2>
            <p>Monitor shipments, direct rescues, and review hub capacity.</p>
          </div>
          <div className="overview-metrics">
            <div className="overview-metric">
              <span className="overview-metric-icon risk-icon">
                <Activity size={16} />
              </span>
              <span>
                <strong className="mono">{rescueQueueCount}</strong>
                <small>Need attention</small>
              </span>
            </div>
            <div className="overview-metric">
              <span className="overview-metric-icon rescue-icon">
                <ShieldCheck size={16} />
              </span>
              <span>
                <strong className="mono">{bundle.plan.rescued_count}</strong>
                <small>Rescue routes</small>
              </span>
            </div>
            <div className="overview-metric">
              <span className="overview-metric-icon hub-icon">
                <Warehouse size={16} />
              </span>
              <span>
                <strong className="mono">
                  {onlineHubsCount}<span className="metric-total"> / {totalHubsCount}</span>
                </strong>
                <small>Hubs online</small>
              </span>
            </div>
          </div>
        </section>
      ) : null}

      {!bundle ? (
        <div
          className="card"
          style={{
            padding: "48px 24px",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--text-sub)",
          }}
        >
          Loading regional fleet scenario...
        </div>
      ) : null}

      {bundle && activeTab === "dispatch" ? (
        <main className="dispatch-grid" role="tabpanel">
          {/* Left Column: Simple Shipment Queue */}
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Shipments</h2>
              <span className="card-meta">{rescueQueueCount} need attention</span>
            </div>

            <div className="filter-row">
              <button
                type="button"
                className="filter-tab"
                aria-pressed={queueFilter === "rescue"}
                onClick={() => setQueueFilter("rescue")}
              >
                Needs Rescue ({rescueQueueCount})
              </button>
              <button
                type="button"
                className="filter-tab"
                aria-pressed={queueFilter === "all"}
                onClick={() => setQueueFilter("all")}
              >
                All ({sortedShipments.length})
              </button>
            </div>

            <div className="queue-body">
              {visibleShipments.length === 0 ? (
                <div style={{ padding: "18px 8px", fontSize: "13px", color: "var(--text-sub)" }}>
                  No shipments require emergency intervention in this view.
                </div>
              ) : (
                visibleShipments.map((shipment) => {
                  const assessment = assessmentsById[shipment.shipment_id];
                  const assignment = assignmentsById[shipment.shipment_id];
                  const isSelected = shipment.shipment_id === selectedShipmentId;
                  const queued = dispatchedIds.has(shipment.shipment_id);
                  const hubName = shortHubName(
                    facilitiesById,
                    assignment?.primary_facility_id
                  );

                  return (
                    <button
                      key={shipment.shipment_id}
                      type="button"
                      className={
                        isSelected ? "shipment-card selected" : "shipment-card"
                      }
                      onClick={() => setSelectedShipmentId(shipment.shipment_id)}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "8px",
                        }}
                      >
                        <span className="mono" style={{ fontSize: "13px", fontWeight: 700 }}>
                          {shipment.shipment_id}
                        </span>
                        <span
                          className={`risk-pill risk-${assessment?.risk_tier || "LOW"}`}
                        >
                          {formatTierLabel(assessment?.risk_tier)}{" "}
                          <span className="mono">
                            {Math.round((assessment?.breach_probability ?? 0) * 100)}%
                          </span>
                        </span>
                      </div>

                      <div style={{ fontSize: "13px", fontWeight: 500 }}>
                        {formatCargoName(shipment.cargo_type)} &middot;{" "}
                        <span className="mono">{formatUsd(shipment.cargo_value_usd)}</span>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          fontSize: "12px",
                          color: "var(--text-sub)",
                        }}
                      >
                        <span>
                          {assignment?.action === "RESCUE"
                            ? `Divert to ${hubName} (${Math.round(
                                assignment.travel_time_min || 0
                              )}m)`
                            : "Stay on planned route"}
                        </span>
                        {queued ? (
                          <span
                            style={{
                              color: "var(--green-fg)",
                              fontWeight: 600,
                              fontSize: "11.5px",
                            }}
                          >
                            Dispatched
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Center Column: Clean, Unobstructed Operational Map */}
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Regional Rescue Map</h2>
              <span className="card-meta">
                {bundle.plan.rescued_count} active rescues &middot; {onlineHubsCount}/
                {totalHubsCount} hubs online
              </span>
            </div>

            <div className="map-stage-wrap">
              <RescueMap
                scenario={bundle.scenario}
                assessmentsById={assessmentsById}
                assignmentsById={assignmentsById}
                selectedShipmentId={selectedShipmentId}
                onSelectShipment={setSelectedShipmentId}
                palette={activePalette}
              />
            </div>

            <div className="map-legend">
              <div className="legend-items">
                <span className="legend-item">
                  <span className="legend-dot" style={{ background: "var(--red)" }} />
                  Needs rescue
                </span>
                <span className="legend-item">
                  <span className="legend-dot" style={{ background: "var(--green)" }} />
                  Safe on route
                </span>
                <span className="legend-item">
                  <span className="legend-dot" style={{ background: "var(--accent)" }} />
                  Cold storage hub
                </span>
                <span className="legend-item">
                  <span
                    className="legend-dot"
                    style={{ background: "var(--text-dim)" }}
                  />
                  Hub offline
                </span>
              </div>
              <span>Click any truck or hub on the map to inspect</span>
            </div>
          </section>

          {/* Right Column: Clear Plain-English Decision Inspector */}
          <aside className="card inspector-card">
            {selectedShipment && selectedAssessment && selectedAssignment ? (
              <>
                <div className="card-header">
                  <div>
                    <h2 className="card-title">
                      {selectedShipment.shipment_id} &middot;{" "}
                      {formatCargoName(selectedShipment.cargo_type)}
                    </h2>
                    <span className="card-meta">
                      Cargo value {formatUsd(selectedShipment.cargo_value_usd)} &middot; Safe
                      band {selectedShipment.min_temp_c} to {selectedShipment.max_temp_c}{" "}
                      &deg;C
                    </span>
                  </div>
                  <span
                    className={`risk-pill risk-${selectedAssessment.risk_tier}`}
                  >
                    {formatTierLabel(selectedAssessment.risk_tier)}
                  </span>
                </div>

                <div className="inspector-body">
                  <div className="hero-metric">
                    <span className="card-meta">Time before spoilage</span>
                    <span
                      className="hero-metric-val mono"
                      style={{
                        color:
                          selectedAssessment.risk_tier === "CRITICAL"
                            ? "var(--red-fg)"
                            : selectedAssessment.risk_tier === "LOW"
                            ? "var(--green-fg)"
                            : "var(--amber-fg)",
                      }}
                    >
                      {formatTtbHero(selectedAssessment)}
                    </span>
                    <span className="card-meta">
                      {formatTtbWindow(selectedAssessment)} &middot; Now{" "}
                      <span className="mono">
                        {selectedAssessment.estimated_current_temp_c.toFixed(1)} &deg;C
                      </span>
                    </span>
                  </div>

                  <div className="pair-grid">
                    <div className="stat-tile">
                      <span className="card-meta">If left on road</span>
                      <span className="mono" style={{ fontSize: "19px", fontWeight: 700 }}>
                        {Math.round(selectedAssignment.breach_prob_unrescued * 100)}% risk
                      </span>
                      <span className="card-meta">
                        Est. loss {formatUsd(selectedAssessment.expected_unrescued_loss_usd)}
                      </span>
                    </div>

                    <div
                      className={
                        isRescueRecommended ? "stat-tile highlight" : "stat-tile"
                      }
                    >
                      <span className="card-meta">
                        {isRescueRecommended ? "If rescued now" : "On current route"}
                      </span>
                      <span
                        className="mono"
                        style={{
                          fontSize: "19px",
                          fontWeight: 700,
                          color: isRescueRecommended ? "var(--accent-fg)" : "var(--green-fg)",
                        }}
                      >
                        {Math.round(selectedAssignment.breach_prob_before_arrival * 100)}%
                        risk
                      </span>
                      <span className="card-meta">
                        {isRescueRecommended
                          ? `Saves ${formatUsd(selectedAssignment.expected_net_savings_usd)}`
                          : "No diversion needed"}
                      </span>
                    </div>
                  </div>

                  <TrajectoryChart
                    shipment={selectedShipment}
                    assessment={selectedAssessment}
                    palette={activePalette}
                  />

                  <div
                    className={isRescueRecommended ? "plan-box" : "plan-box neutral"}
                  >
                    {isRescueRecommended ? (
                      <>
                        <div style={{ fontSize: "13.5px", fontWeight: 700 }}>
                          Recommended Hub:{" "}
                          {facilitiesById[selectedAssignment.primary_facility_id]?.name ||
                            selectedAssignment.primary_facility_id}
                        </div>
                        <div style={{ fontSize: "12.5px", color: "var(--text-sub)" }}>
                          {Math.round(selectedAssignment.travel_time_min || 0)} min diversion
                          drive &middot; Backup ready:{" "}
                          {selectedAssignment.backup_facility_id
                            ? shortHubName(
                                facilitiesById,
                                selectedAssignment.backup_facility_id
                              )
                            : "None"}
                        </div>
                      </>
                    ) : (
                      <>
                        <div style={{ fontSize: "13.5px", fontWeight: 700 }}>
                          Continue to Planned Destination
                        </div>
                        <div style={{ fontSize: "12.5px", color: "var(--text-sub)" }}>
                          Arrival ETA {Math.round(selectedShipment.eta_destination_min)} min
                          &middot; Sensor {selectedShipment.sensor_status.toLowerCase()}
                        </div>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    className={isDispatched ? "btn btn-primary done" : "btn btn-primary"}
                    disabled={busy || !isRescueRecommended || isDispatched}
                    onClick={handleDispatchRescue}
                  >
                    {isDispatched ? <CheckCircle2 size={16} /> : null}
                    {isDispatched
                      ? "Rescue Dispatched"
                      : isRescueRecommended
                      ? "Dispatch Rescue"
                      : "No Rescue Needed"}
                  </button>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: "8px",
                      paddingTop: "6px",
                      borderTop: "1px solid var(--border)",
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() =>
                        handleDisruption("COOLING_FAILURE", selectedShipment.shipment_id)
                      }
                      style={{ fontSize: "12px", padding: "0 10px" }}
                    >
                      <Thermometer size={14} />
                      Test Cooling Fault
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() =>
                        handleDisruption("SENSOR_BLACKOUT", selectedShipment.shipment_id)
                      }
                      style={{ fontSize: "12px", padding: "0 10px" }}
                    >
                      <WifiOff size={14} />
                      Test Sensor Drop
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div style={{ padding: "24px", color: "var(--text-sub)" }}>
                Select a shipment to inspect risk and rescue options.
              </div>
            )}
          </aside>
        </main>
      ) : null}

      {bundle && activeTab === "hubs" ? (
        <main role="tabpanel">
          <HubCapacityView
            facilities={bundle.scenario.facilities}
            assignments={bundle.plan.assignments}
            shipmentsById={shipmentsById}
            eventLog={eventLog}
            busy={busy}
            onTriggerOutage={(facilityId) =>
              handleDisruption("FACILITY_OUTAGE", facilityId)
            }
            onSelectShipment={handleSelectShipmentFromHub}
          />
        </main>
      ) : null}

      {bundle && activeTab === "compare" ? (
        <main role="tabpanel">
          <CompareView
            comparison={comparison}
            benchmarkReport={benchmarkReport}
            busy={busy}
            onRunBenchmark={handleRunBenchmark}
          />
        </main>
      ) : null}
    </div>
  );
}

export default App;
