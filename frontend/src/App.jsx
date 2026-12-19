import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  FastForward,
  Pause,
  Play,
  RefreshCw,
  Server,
  ShieldAlert,
  Snowflake,
  Thermometer,
  Truck,
  WifiOff,
  X,
  ZapOff,
} from "lucide-react";
import { api } from "./api";
import { AwsArchitectureView } from "./components/AwsArchitectureView";
import { CompareView } from "./components/CompareView";
import { HubCapacityView } from "./components/HubCapacityView";
import { RescueMap } from "./components/RescueMap";
import { TrajectoryChart } from "./components/TrajectoryChart";
import { DEFAULT_THEME_ID, THEMES } from "./themes";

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

function formatSensorLabel(shipment) {
  if (!shipment) return "Nominal";
  if (shipment.sensor_status === "DISCONNECTED") {
    return `Offline (${Math.round(shipment.sensor_staleness_min)}m gap)`;
  }
  if (shipment.sensor_status === "NOISY") {
    return `Noisy (+/-${shipment.sensor_noise_std_c.toFixed(1)} C)`;
  }
  return "Connected";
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
    return facility.name.replace(/\s+(Hub|Depot|Center|Facility|ColdVault|Terminal|ColdStore|FreezePort)$/i, "");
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
  const [themeId] = useState(DEFAULT_THEME_ID);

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
  const [health, setHealth] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [benchmarkReport, setBenchmarkReport] = useState(null);

  const [selectedShipmentId, setSelectedShipmentId] = useState(null);
  const [dispatchedIds, setDispatchedIds] = useState(() => new Set());
  const [eventLog, setEventLog] = useState([]);
  const [simMinute, setSimMinute] = useState(0);
  const [autoPlaying, setAutoPlaying] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const busyRef = useRef(false);
  busyRef.current = busy;

  const appendLog = useCallback((kind, title, detail) => {
    setEventLog((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
        timestamp: nowTimeLabel(),
        kind,
        title,
        detail,
      },
      ...prev.slice(0, 19),
    ]);
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const info = await api.health();
      setHealth(info);
    } catch {
      // Handled by main loader notice if backend offline
    }
  }, []);

  const loadScenario = useCallback(async (seed) => {
    setAutoPlaying(false);
    setBusy(true);
    setNotice(null);
    setDispatchedIds(new Set());
    setSimMinute(0);
    try {
      const [data, healthInfo] = await Promise.all([
        api.generateScenario(seed, 12),
        api.health().catch(() => null),
      ]);
      setBundle(data);
      if (healthInfo) setHealth(healthInfo);

      const sorted = [...data.assessments].sort(
        (a, b) => b.breach_probability - a.breach_probability
      );
      setSelectedShipmentId(
        sorted[0]?.shipment_id || data.scenario.shipments[0]?.shipment_id || null
      );

      const totalOpenBays = data.scenario.facilities.reduce(
        (acc, fac) => acc + (fac.operational ? Math.max(0, fac.total_capacity - fac.occupied_capacity) : 0),
        0
      );
      const atRiskCount = data.assessments.filter((a) => a.risk_tier !== "LOW").length;

      setEventLog([
        {
          id: `init-${Date.now()}`,
          timestamp: nowTimeLabel(),
          kind: "triage",
          title: `Fleet triage ready (${data.scenario.scenario_id})`,
          detail: `${atRiskCount} at-risk shipments evaluated against ${totalOpenBays} open cold-storage bays; ${data.plan.rescued_count} optimal rescues planned.`,
        },
      ]);

      const [comp, bmk] = await Promise.all([
        api.compareOnScenario(data.scenario.scenario_id),
        api.getLatestBenchmark(),
      ]);
      setComparison(comp);
      setBenchmarkReport(bmk);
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

  const handleStepTime = useCallback(
    async (dtMin = 5.0) => {
      if (!bundle || busyRef.current) return;
      setBusy(true);
      try {
        const stepped = await api.stepScenario(bundle.scenario.scenario_id, dtMin);
        setBundle(stepped);
        setSimMinute((m) => m + dtMin);
        const comp = await api.compareOnScenario(stepped.scenario.scenario_id);
        setComparison(comp);
      } catch (err) {
        setAutoPlaying(false);
        setNotice({
          type: "error",
          text: err.message || "Telemetry step update failed.",
        });
      } finally {
        setBusy(false);
      }
    },
    [bundle]
  );

  useEffect(() => {
    if (!autoPlaying) return undefined;
    const timer = window.setInterval(() => {
      handleStepTime(5.0);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [autoPlaying, handleStepTime]);

  const handleDisruption = async (eventType, customTargetId) => {
    if (!bundle) return;
    setAutoPlaying(false);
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
      } else if (eventType === "TRAFFIC_DELAY") {
        targetId =
          selectedShipment?.shipment_id ||
          bundle.scenario.shipments[0]?.shipment_id ||
          "";
        description = `Highway congestion slowdown on ${targetId}`;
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

      const stabilityPct = Math.round(
        (updated.plan.replanning_stability ?? 1.0) * 100
      );

      let title = "Disruption simulated";
      let summary = `Re-evaluated ${updated.scenario.shipments.length} shipments (${stabilityPct}% plan stability, ${updated.plan.capacity_conflicts} conflicts).`;

      if (eventType === "FACILITY_OUTAGE") {
        const hubName = facilitiesById[targetId]?.name || targetId;
        title = `Hub outage at ${hubName}`;
        summary = `Affected shipments rerouted automatically (${updated.plan.rescued_count} rescues, ${stabilityPct}% plan stability, ${updated.plan.capacity_conflicts} conflicts).`;
      } else if (eventType === "SENSOR_BLACKOUT") {
        title = `Telemetry lost on ${targetId}`;
        summary = `Risk engine widened uncertainty interval and checked spare hub priority (${stabilityPct}% stability).`;
      } else if (eventType === "TRAFFIC_DELAY") {
        title = `Transit delay on ${targetId}`;
        summary = `ETA extended and rescue routing updated (${stabilityPct}% plan stability).`;
      } else {
        title = `Cooling fault on ${targetId}`;
        summary = `Projected warming rate increased and emergency hub priority updated (${stabilityPct}% stability).`;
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

  const handleRunBenchmark = async (count = 50) => {
    setBusy(true);
    setNotice(null);
    try {
      const seeds = Array.from({ length: count }, (_, idx) => 42 + idx);
      const fresh = await api.runBenchmark(seeds);
      setBenchmarkReport(fresh);
      setNotice({
        type: "info",
        text: `${count}-scenario ground-truth benchmark updated (${fresh.scenarios_evaluated} crises evaluated).`,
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
  const targetOutageHubId =
    selectedAssignment?.primary_facility_id ||
    bundle?.scenario.facilities.find((f) => f.operational)?.facility_id ||
    null;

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
            Compare &amp; Benchmarks
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "aws"}
            className="nav-pill"
            onClick={() => setActiveTab("aws")}
          >
            AWS Architecture
          </button>
        </nav>

        <form className="top-controls" onSubmit={handleSeedSubmit}>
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
            {busy ? "Working..." : "New"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!bundle || busy}
            onClick={() => handleStepTime(5.0)}
            title="Advance fleet movement and sensor telemetry by 5 minutes"
          >
            <FastForward size={14} />
            Step +5m
          </button>
          <button
            type="button"
            className={autoPlaying ? "btn btn-primary" : "btn btn-secondary"}
            disabled={!bundle}
            onClick={() => setAutoPlaying((prev) => !prev)}
            title="Auto-stream live telemetry every few seconds"
          >
            {autoPlaying ? <Pause size={14} /> : <Play size={14} />}
            {autoPlaying ? "Live" : "Auto"}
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
        <>
          <section className="overview-bar" aria-label="Fleet operational summary">
            <div className="overview-copy">
              <div className="overview-eyebrow">
                <span className="status-indicator" aria-hidden="true" />
                <span>Live Corridor Telemetry</span>
                <span className="overview-divider" aria-hidden="true" />
                <span className="mono">{bundle.scenario.scenario_id}</span>
                <span className="overview-divider" aria-hidden="true" />
                <span className="mono">t+{simMinute}m</span>
              </div>
              <h2>Predictive Cold-Chain Rescue</h2>
              <p>
                Monte Carlo risk intervals paired with capacity-constrained min-cost hub routing.
              </p>
            </div>

            <div className="overview-metrics">
              <div className="overview-metric">
                <div className="overview-metric-icon risk-icon">
                  <ShieldAlert size={16} />
                </div>
                <div>
                  <strong className="mono">
                    {rescueQueueCount}{" "}
                    <span className="metric-total">/ {sortedShipments.length}</span>
                  </strong>
                  <small>At-Risk Shipments</small>
                </div>
              </div>

              <div className="overview-metric">
                <div className="overview-metric-icon rescue-icon">
                  <Truck size={16} />
                </div>
                <div>
                  <strong className="mono">{bundle.plan.rescued_count}</strong>
                  <small>Optimal Rescues</small>
                </div>
              </div>

              <div className="overview-metric">
                <div className="overview-metric-icon hub-icon">
                  <Server size={16} />
                </div>
                <div>
                  <strong className="mono">
                    {onlineHubsCount}{" "}
                    <span className="metric-total">/ {totalHubsCount}</span>
                  </strong>
                  <small>Hubs Online</small>
                </div>
              </div>
            </div>
          </section>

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
                          gap: "8px",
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
                        ) : shipment.sensor_status !== "NOMINAL" ? (
                          <span
                            style={{
                              color:
                                shipment.sensor_status === "DISCONNECTED"
                                  ? "var(--red-fg)"
                                  : "var(--amber-fg)",
                              fontWeight: 600,
                              fontSize: "11px",
                            }}
                          >
                            {shipment.sensor_status === "DISCONNECTED"
                              ? `Sensor offline`
                              : "Noisy sensor"}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Center Column: Clean, Unobstructed Operational Map + Compact Hub Strip */}
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Regional Rescue Map</h2>
              <span className="card-meta mono">
                t+{simMinute}m &middot; {bundle.plan.rescued_count} rescues &middot;{" "}
                {onlineHubsCount}/{totalHubsCount} hubs online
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
              <span>Dashed ring = sensor offline &middot; Click any truck to inspect</span>
            </div>

            {/* Compact Hub Bay Availability Strip */}
            <div className="hub-strip" aria-label="Cold storage hub capacity overview">
              {bundle.scenario.facilities.map((fac) => {
                const incoming = bundle.plan.assignments.filter(
                  (a) => a.action === "RESCUE" && a.primary_facility_id === fac.facility_id
                ).length;
                const remaining = fac.operational
                  ? Math.max(0, fac.total_capacity - fac.occupied_capacity - incoming)
                  : 0;
                const isTargeted =
                  selectedAssignment?.action === "RESCUE" &&
                  selectedAssignment.primary_facility_id === fac.facility_id;

                return (
                  <button
                    key={fac.facility_id}
                    type="button"
                    className={
                      !fac.operational
                        ? "hub-chip offline"
                        : isTargeted
                        ? "hub-chip targeted"
                        : "hub-chip"
                    }
                    onClick={() => setActiveTab("hubs")}
                    title={`Inspect ${fac.name} bays`}
                  >
                    <span
                      style={{
                        fontSize: "12px",
                        fontWeight: 700,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {shortHubName(facilitiesById, fac.facility_id)}
                    </span>
                    <span
                      className="mono"
                      style={{
                        fontSize: "11px",
                        color: !fac.operational
                          ? "var(--red-fg)"
                          : remaining === 0
                          ? "var(--amber-fg)"
                          : "var(--text-sub)",
                      }}
                    >
                      {!fac.operational
                        ? "Offline"
                        : `${remaining} open (${incoming} in)`}
                    </span>
                  </button>
                );
              })}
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
                      Cargo {formatUsd(selectedShipment.cargo_value_usd)} &middot; Safe{" "}
                      {selectedShipment.min_temp_c} to {selectedShipment.max_temp_c} &deg;C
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
                      {formatTtbWindow(selectedAssessment)} &middot; Est.{" "}
                      <span className="mono">
                        {selectedAssessment.estimated_current_temp_c.toFixed(1)} &deg;C
                      </span>
                    </span>
                  </div>

                  {/* Sensor Uncertainty & Model Confidence */}
                  <div className="meta-strip">
                    <div>
                      <div className="card-meta">Sensor Telemetry</div>
                      <div
                        style={{
                          fontWeight: 600,
                          color:
                            selectedShipment.sensor_status === "DISCONNECTED"
                              ? "var(--red-fg)"
                              : selectedShipment.sensor_status === "NOISY"
                              ? "var(--amber-fg)"
                              : "var(--text-main)",
                        }}
                      >
                        {formatSensorLabel(selectedShipment)}
                      </div>
                    </div>
                    <div>
                      <div className="card-meta">Prediction Confidence</div>
                      <div className="mono" style={{ fontWeight: 600 }}>
                        {Math.round(selectedAssessment.confidence_score * 100)}% (
                        &plusmn;
                        {selectedAssessment.current_temp_uncertainty_std_c.toFixed(1)} &deg;C)
                      </div>
                    </div>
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
                          {Math.round(selectedAssignment.travel_time_min || 0)}m diversion
                          &middot; Backup:{" "}
                          {selectedAssignment.backup_facility_id
                            ? `${shortHubName(
                                facilitiesById,
                                selectedAssignment.backup_facility_id
                              )} (${
                                selectedAssignment.backup_has_spare_capacity
                                  ? "open bay"
                                  : "rebalance"
                              })`
                            : "None"}
                        </div>
                      </>
                    ) : (
                      <>
                        <div style={{ fontSize: "13.5px", fontWeight: 700 }}>
                          Continue to Planned Destination
                        </div>
                        <div style={{ fontSize: "12.5px", color: "var(--text-sub)" }}>
                          Destination ETA {Math.round(selectedShipment.eta_destination_min)} min
                          &middot; Speed {Math.round(selectedShipment.speed_kmh)} km/h
                        </div>
                      </>
                    )}
                    {bundle.plan.replanning_stability !== null ? (
                      <div
                        className="mono"
                        style={{ fontSize: "11.5px", color: "var(--accent-fg)" }}
                      >
                        Last replan stability:{" "}
                        {Math.round(bundle.plan.replanning_stability * 100)}% commitments kept
                      </div>
                    ) : null}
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
                      style={{ fontSize: "12px", padding: "0 8px" }}
                    >
                      <Thermometer size={14} />
                      Cooling Fault
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() =>
                        handleDisruption("SENSOR_BLACKOUT", selectedShipment.shipment_id)
                      }
                      style={{ fontSize: "12px", padding: "0 8px" }}
                    >
                      <WifiOff size={14} />
                      Sensor Drop
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() =>
                        handleDisruption("TRAFFIC_DELAY", selectedShipment.shipment_id)
                      }
                      style={{ fontSize: "12px", padding: "0 8px" }}
                    >
                      <Clock size={14} />
                      Traffic Delay
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={busy || !targetOutageHubId}
                      onClick={() =>
                        handleDisruption("FACILITY_OUTAGE", targetOutageHubId)
                      }
                      style={{ fontSize: "12px", padding: "0 8px" }}
                    >
                      <ZapOff size={14} />
                      Hub Outage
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
        </>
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

      {activeTab === "aws" ? (
        <main role="tabpanel">
          <AwsArchitectureView
            health={health}
            scenario={bundle?.scenario}
            plan={bundle?.plan}
            benchmarkReport={benchmarkReport}
            busy={busy}
            onRefreshHealth={refreshHealth}
          />
        </main>
      ) : null}
    </div>
  );
}

export default App;
