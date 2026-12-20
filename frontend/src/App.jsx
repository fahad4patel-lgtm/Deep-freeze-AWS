import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  Building2,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  FastForward,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  RefreshCw,
  Scale,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  Snowflake,
  Thermometer,
  Truck,
  Warehouse,
  WifiOff,
  X,
  ZapOff,
} from "lucide-react";
import { api } from "./api";
import { AwsArchitectureView } from "./components/AwsArchitectureView";
import { CompareView } from "./components/CompareView";
import { CsvImportWizard } from "./components/CsvImportWizard";
import { DeepfreezeLogo } from "./components/DeepfreezeLogo";
import { HubCapacityView } from "./components/HubCapacityView";
import {
  OperatorEntryDeck,
  OperatorGuideModal,
} from "./components/OperatorGuideModal";
import { OrgOnboardingView } from "./components/OrgOnboardingView";
import { RescueMap } from "./components/RescueMap";
import { ShipmentsTableView } from "./components/ShipmentsTableView";
import { ThermalGaugeStrip } from "./components/ThermalGaugeStrip";
import { TrajectoryChart } from "./components/TrajectoryChart";
import { WinterCommandView } from "./components/WinterCommandView";
import { WinterProductsStrip } from "./components/WinterProductsStrip";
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
  if (!shipment) return "Live feed";
  if (shipment.sensor_status === "DISCONNECTED") {
    return `Signal gap (${Math.round(shipment.sensor_staleness_min)}m)`;
  }
  if (shipment.sensor_status === "NOISY") {
    return `Noisy (+/-${shipment.sensor_noise_std_c.toFixed(1)} C)`;
  }
  return "Live feed";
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
    return facility.name.replace(
      /\s+(Hub|Depot|Center|Facility|ColdVault|Terminal|ColdStore|FreezePort)$/i,
      ""
    );
  }
  return facilityId.replace(/^FAC-/, "");
}

export function App() {
  const [activeTab, setActiveTab] = useState("dispatch");
  const [queueFilter, setQueueFilter] = useState("rescue");
  const [seedInput, setSeedInput] = useState("42");
  const themeId = DEFAULT_THEME_ID;
  const activePalette = THEMES[themeId] || THEMES.carbon;

  const [bundle, setBundle] = useState(null);
  const [replayIndex, setReplayIndex] = useState(null);
  const [health, setHealth] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [benchmarkReport, setBenchmarkReport] = useState(null);

  const [selectedShipmentId, setSelectedShipmentId] = useState(null);
  const [autoPlaying, setAutoPlaying] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [activeGuideStep, setActiveGuideStep] = useState(1);
  const [orgSession, setOrgSession] = useState(null);
  const [orgMode, setOrgMode] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [entryDismissed, setEntryDismissed] = useState(() => {
    try {
      return window.localStorage.getItem("deepfreeze_entry_dismissed") === "1";
    } catch {
      return false;
    }
  });
  const busyRef = useRef(false);
  busyRef.current = busy;

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", themeId);
  }, [themeId]);

  const refreshHealth = useCallback(async () => {
    try {
      const info = await api.health();
      setHealth(info);
    } catch {
      // Main loader handles unreachable API error banner cleanly
    }
  }, []);

  const loadScenario = useCallback(async (seed) => {
    setAutoPlaying(false);
    setReplayIndex(null);
    setBusy(true);
    setNotice(null);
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

  const replayFrames = bundle?.replay_frames || [];
  const activeReplayFrame =
    replayIndex !== null && replayFrames[replayIndex]
      ? replayFrames[replayIndex]
      : null;

  const displayScenario = activeReplayFrame
    ? activeReplayFrame.scenario
    : bundle?.scenario || null;
  const displayAssessments = activeReplayFrame
    ? activeReplayFrame.assessments
    : bundle?.assessments || [];
  const displayPlan = activeReplayFrame ? activeReplayFrame.plan : bundle?.plan || null;
  const displaySimMinute = activeReplayFrame
    ? activeReplayFrame.sim_minute
    : replayFrames.length
    ? replayFrames[replayFrames.length - 1].sim_minute
    : 0;

  const assessmentsById = useMemo(() => {
    return Object.fromEntries(displayAssessments.map((a) => [a.shipment_id, a]));
  }, [displayAssessments]);

  const assignmentsById = useMemo(() => {
    if (!displayPlan) return {};
    return Object.fromEntries(displayPlan.assignments.map((a) => [a.shipment_id, a]));
  }, [displayPlan]);

  const facilitiesById = useMemo(() => {
    if (!displayScenario) return {};
    return Object.fromEntries(displayScenario.facilities.map((f) => [f.facility_id, f]));
  }, [displayScenario]);

  const shipmentsById = useMemo(() => {
    if (!displayScenario) return {};
    return Object.fromEntries(displayScenario.shipments.map((s) => [s.shipment_id, s]));
  }, [displayScenario]);

  const sortedShipments = useMemo(() => {
    if (!displayScenario) return [];
    return [...displayScenario.shipments].sort((a, b) => {
      const ra = assessmentsById[a.shipment_id]?.breach_probability ?? 0;
      const rb = assessmentsById[b.shipment_id]?.breach_probability ?? 0;
      return rb - ra;
    });
  }, [displayScenario, assessmentsById]);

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

  const onlineHubsCount = displayScenario
    ? displayScenario.facilities.filter((f) => f.operational).length
    : 0;
  const totalHubsCount = displayScenario ? displayScenario.facilities.length : 0;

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
      setReplayIndex(null);
      setBusy(true);
      try {
        const stepped = await api.stepScenario(bundle.scenario.scenario_id, dtMin);
        setBundle(stepped);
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

  const handleDisruption = async (eventType, customTargetId, severity = 1.2) => {
    if (!bundle) return;
    setAutoPlaying(false);
    setReplayIndex(null);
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
        description = `Telemetry signal drop on ${targetId}`;
      } else if (eventType === "TRAFFIC_DELAY") {
        targetId =
          selectedShipment?.shipment_id ||
          bundle.scenario.shipments[0]?.shipment_id ||
          "";
        description = `Highway transit delay on ${targetId}`;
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
        severity,
      });
      setBundle(updated);

      const comp = await api.compareOnScenario(updated.scenario.scenario_id);
      setComparison(comp);

      const stabilityPct = Math.round(
        (updated.plan.replanning_stability ?? 1.0) * 100
      );
      setNotice({
        type: "info",
        text: `${description}. Replanned with ${stabilityPct}% plan stability and ${updated.plan.capacity_conflicts} bay conflicts.`,
      });
    } catch (err) {
      setNotice({
        type: "error",
        text: err.message || "Disruption update failed.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleWhatIf = async (adjustment) => {
    if (!bundle) return;
    setAutoPlaying(false);
    setReplayIndex(null);
    setBusy(true);
    setNotice(null);
    try {
      const updated = await api.applyWhatIf(bundle.scenario.scenario_id, adjustment);
      setBundle(updated);
      const comp = await api.compareOnScenario(updated.scenario.scenario_id);
      setComparison(comp);
      setNotice({
        type: "info",
        text: `Applied simulated what-if (${adjustment.adjustment_type} on ${adjustment.target_id}).`,
      });
    } catch (err) {
      setNotice({
        type: "error",
        text: err.message || "What-if simulation adjustment failed.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCommitRescue = async () => {
    if (!bundle || !selectedShipment || selectedAssignment?.action !== "RESCUE") return;
    setReplayIndex(null);
    setBusy(true);
    setNotice(null);
    try {
      let updated;
      if (orgMode && orgSession) {
        const ws = await api.commitOrgRescue(
          orgSession.org.org_id,
          orgSession.token,
          selectedShipment.shipment_id
        );
        updated = {
          scenario: ws.scenario,
          assessments: ws.assessments,
          plan: ws.plan,
          decision_history: bundle.decision_history || [],
          replay_frames: bundle.replay_frames || [],
        };
      } else {
        updated = await api.commitRescue(
          bundle.scenario.scenario_id,
          selectedShipment.shipment_id
        );
      }
      setBundle(updated);
      const hubName = shortHubName(
        facilitiesById,
        selectedAssignment.primary_facility_id
      );
      setNotice({
        type: "info",
        text: `Dispatch committed for ${selectedShipment.shipment_id} -> ${hubName} (locked against unnecessary reshuffling).`,
      });
    } catch (err) {
      setNotice({
        type: "error",
        text: err.message || "Failed to commit rescue dispatch.",
      });
    } finally {
      setBusy(false);
    }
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

  const handleOrgActivated = (workspace) => {
    setOrgMode(true);
    setBundle({
      scenario: workspace.scenario,
      assessments: workspace.assessments,
      plan: workspace.plan,
      decision_history: [],
      replay_frames: [],
      updated_at_iso: workspace.updated_at_iso,
    });
    const sorted = [...workspace.assessments].sort(
      (a, b) => b.breach_probability - a.breach_probability
    );
    setSelectedShipmentId(sorted[0]?.shipment_id || workspace.scenario.shipments[0]?.shipment_id || null);
    setActiveTab("dispatch");
    setEntryDismissed(true);
    setNotice({
      type: "info",
      text: `Live operations activated for ${workspace.organisation.company_name} (${workspace.activation.shipments_evaluated} shipments, ${workspace.activation.operational_facilities} operational hubs).`,
    });
  };

  const handleExploreDemo = () => {
    setOrgMode(false);
    setActiveTab("dispatch");
    loadScenario(42);
  };

  const handleSelectShipmentFromHub = (shipmentId) => {
    setSelectedShipmentId(shipmentId);
    setActiveTab("dispatch");
  };

  const handleDismissEntry = () => {
    setEntryDismissed(true);
    try {
      window.localStorage.setItem("deepfreeze_entry_dismissed", "1");
    } catch {
      // Ignore storage failures in private browsing
    }
  };

  const handleSelectMissionPreset = (seed) => {
    setSeedInput(String(seed));
    setActiveTab("dispatch");
    loadScenario(seed);
  };

  const handleRunGuideStep = (stepNum) => {
    setActiveGuideStep(stepNum);
    if (stepNum === 1) {
      setActiveTab("dispatch");
      setQueueFilter("rescue");
      if (sortedShipments.length > 0) {
        setSelectedShipmentId(sortedShipments[0].shipment_id);
      }
      setNotice({
        type: "info",
        text: "Step 1: Inspect the highest-risk truck's P10-P90 spoilage cone and signal telemetry on the right.",
      });
    } else if (stepNum === 2) {
      setActiveTab("dispatch");
      setNotice({
        type: "info",
        text: "Step 2: Try 'Dispatch & Commit Rescue' on the right panel, then click 'Sensor Drop' or 'Hub Outage' to watch adaptive replanning.",
      });
    } else if (stepNum === 3) {
      setActiveTab("compare");
      setNotice({
        type: "info",
        text: "Step 3: Review 50-scenario ground-truth benchmarks here, then open 'AWS Architecture' to inspect live Lambda & DynamoDB telemetry.",
      });
    }
  };

  const isCommitted = selectedAssignment?.state === "COMMITTED";
  const isCompleted = selectedAssignment?.state === "COMPLETED";
  const isRescueRecommended = selectedAssignment?.action === "RESCUE";
  const targetOutageHubId =
    selectedAssignment?.primary_facility_id ||
    displayScenario?.facilities.find((f) => f.operational)?.facility_id ||
    null;

  return (
    <div className={sidebarCollapsed ? "app-shell sidebar-collapsed" : "app-shell"}>
      <aside className="sidebar-rail" aria-label="Primary navigation">
        <div
          className="brand"
          style={{ marginBottom: "14px", justifyContent: "space-between", width: "100%" }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div className="brand-mark">
              <DeepfreezeLogo size={26} />
            </div>
            <div className="brand-copy">
              <h1 className="brand-title">DEEPFREEZE</h1>
              <p className="brand-sub">Cold-Chain Ops</p>
            </div>
          </div>
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
          </button>
        </div>

        <nav className="sidebar-nav" role="tablist" aria-label="Workspace views">
          <div className="sidebar-section-label">Overview</div>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "dispatch"}
            className="sidebar-link"
            onClick={() => setActiveTab("dispatch")}
          >
            <LayoutDashboard size={16} />
            <span>Live Dispatch</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "winter"}
            className="sidebar-link"
            onClick={() => setActiveTab("winter")}
          >
            <Snowflake size={16} />
            <span>Winter Shield</span>
          </button>

          <div className="sidebar-section-label">Operations</div>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "shipments"}
            className="sidebar-link"
            onClick={() => setActiveTab("shipments")}
          >
            <Truck size={16} />
            <span>Shipments</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "hubs"}
            className="sidebar-link"
            onClick={() => setActiveTab("hubs")}
          >
            <Warehouse size={16} />
            <span>Hub Capacity</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "import"}
            className="sidebar-link"
            onClick={() => setActiveTab("import")}
          >
            <FileSpreadsheet size={16} />
            <span>CSV Import</span>
          </button>

          <div className="sidebar-section-label">Intelligence</div>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "compare"}
            className="sidebar-link"
            onClick={() => setActiveTab("compare")}
          >
            <Scale size={16} />
            <span>Compare &amp; Validation</span>
          </button>

          <div className="sidebar-section-label">Management</div>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "onboarding"}
            className="sidebar-link"
            onClick={() => setActiveTab("onboarding")}
          >
            <Building2 size={16} />
            <span>Org Onboarding</span>
          </button>

          <div className="sidebar-section-label">System</div>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "aws"}
            className="sidebar-link"
            onClick={() => setActiveTab("aws")}
          >
            <Server size={16} />
            <span>AWS Architecture</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="workspace-chip">
            <span className="entry-badge mono">
              {orgMode && orgSession ? "CUSTOMER WORKSPACE" : "DEMO ENVIRONMENT"}
            </span>
            <strong style={{ fontSize: "12.5px" }}>
              {orgMode && orgSession
                ? orgSession.org.company_name
                : `Seed ${displayScenario?.seed ?? 42} Simulation`}
            </strong>
            <small className="card-meta">
              {orgMode && orgSession
                ? orgSession.org.org_id
                : "demo@deepfreeze.ops / demo123"}
            </small>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ width: "100%", fontSize: "12px" }}
            onClick={() => setActiveTab("onboarding")}
            title="Manage organisation workspace"
          >
            <Building2 size={14} />
            {!sidebarCollapsed ? (orgSession ? "Manage Org" : "Set Up Organisation") : null}
          </button>
        </div>
      </aside>

      <div className="app-layout">
      <header className="topbar hud-corners">
        <div className="topbar-context">
          <span className="entry-badge mono">
            {orgMode && orgSession ? orgSession.org.org_id : "DEMO ENVIRONMENT · SEED 42"}
          </span>
          <span className="card-meta">
            {orgMode && orgSession
              ? `${orgSession.org.company_name} — Isolated Customer Workspace`
              : "Winter Cargo Protection & Rescue Intelligence Platform"}
          </span>
          <span
            className="mono"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              fontSize: "11px",
              color: rescueQueueCount > 0 ? "var(--amber-fg)" : "var(--green-fg)",
            }}
            title={`${rescueQueueCount} active risk alerts`}
          >
            <Bell size={13} /> {rescueQueueCount}
          </span>
        </div>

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
            title="Advance simulated fleet positions and thermal telemetry by 5 minutes"
          >
            <FastForward size={14} />
            Step +5m
          </button>
          <button
            type="button"
            className={autoPlaying ? "btn btn-primary" : "btn btn-secondary"}
            disabled={!bundle}
            onClick={() => setAutoPlaying((prev) => !prev)}
            title="Auto-stream simulated telemetry every few seconds"
          >
            {autoPlaying ? <Pause size={14} /> : <Play size={14} />}
            {autoPlaying ? "Live" : "Auto"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setGuideOpen(true)}
            title="Open new operator mission briefing"
          >
            <Compass size={14} />
            Guide
          </button>
        </form>
      </header>

      {activeTab !== "winter" && activeTab !== "onboarding" ? (
        <WinterProductsStrip onOpenWinter={() => setActiveTab("winter")} />
      ) : null}

      {bundle && !entryDismissed ? (
        <OperatorEntryDeck
          activeSeed={bundle.scenario.seed}
          busy={busy}
          activeStep={activeGuideStep}
          onSelectPreset={handleSelectMissionPreset}
          onRunStepAction={handleRunGuideStep}
          onOpenBriefing={() => setGuideOpen(true)}
          onDismiss={handleDismissEntry}
        />
      ) : null}

      <OperatorGuideModal
        open={guideOpen}
        activeSeed={bundle?.scenario?.seed ?? (Number.parseInt(seedInput, 10) || 42)}
        onClose={() => setGuideOpen(false)}
        onSelectPreset={handleSelectMissionPreset}
      />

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
            gap: "12px",
            color: "var(--text-sub)",
          }}
        >
          {notice?.type === "error" ? (
            <>
              <span>Could not reach DEEPFREEZE backend service.</span>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => loadScenario(Number.parseInt(seedInput, 10) || 42)}
              >
                Retry Connection
              </button>
            </>
          ) : (
            <span>Loading regional fleet scenario...</span>
          )}
        </div>
      ) : null}

      {bundle && displayScenario && displayPlan && activeTab === "dispatch" ? (
        <>
          <section className="overview-bar" aria-label="Fleet operational summary">
            <div className="overview-copy">
              <div className="overview-eyebrow">
                <span className="status-indicator" aria-hidden="true" />
                <span>
                  {activeReplayFrame ? "Simulated Replay Snapshot" : "Simulated Corridor Feed"}
                </span>
                <span className="overview-divider" aria-hidden="true" />
                <span className="mono">{displayScenario.scenario_id}</span>
                <span className="overview-divider" aria-hidden="true" />
                <span className="mono">t+{Math.round(displaySimMinute)}m</span>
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
                  <strong className="mono">{displayPlan.rescued_count}</strong>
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

          <ThermalGaugeStrip
            shipments={sortedShipments}
            assessmentsById={assessmentsById}
            assignmentsById={assignmentsById}
            selectedShipmentId={selectedShipmentId}
            onSelectShipment={setSelectedShipmentId}
            decisionHistory={bundle.decision_history || []}
          />

          <main className="dispatch-grid" role="tabpanel">
            {/* Left Column: Shipment Queue */}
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
                          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <span className="mono" style={{ fontSize: "13px", fontWeight: 700 }}>
                              {shipment.shipment_id}
                            </span>
                            {assignment?.state && assignment.state !== "PENDING" ? (
                              <span className={`state-tag ${assignment.state}`}>
                                {assignment.state}
                              </span>
                            ) : null}
                          </div>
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
                          {shipment.sensor_status !== "NOMINAL" ? (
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
                                ? `Signal gap (${Math.round(shipment.sensor_staleness_min)}m)`
                                : "Noisy feed"}
                            </span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            {/* Center Column: Map + Hub Capacity Strip + Operational Replay Scrubber */}
            <section className="card">
              <div className="card-header">
                <h2 className="card-title">Regional Rescue Map</h2>
                <span className="card-meta mono">
                  t+{Math.round(displaySimMinute)}m &middot; {displayPlan.rescued_count}{" "}
                  rescues &middot; {onlineHubsCount}/{totalHubsCount} hubs online
                </span>
              </div>

              <div className="map-stage-wrap">
                <RescueMap
                  scenario={displayScenario}
                  assessmentsById={assessmentsById}
                  assignmentsById={assignmentsById}
                  selectedShipmentId={selectedShipmentId}
                  onSelectShipment={setSelectedShipmentId}
                  onSelectFacility={() => setActiveTab("hubs")}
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
                <span>Dashed ring = signal gap &middot; Click any truck or hub</span>
              </div>

              <div className="hub-strip" aria-label="Cold storage hub capacity overview">
                {displayScenario.facilities.map((fac) => {
                  const incoming = displayPlan.assignments.filter(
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

              {/* Operational Replay Bar */}
              {replayFrames.length > 0 ? (
                <div className="replay-bar" aria-label="Operational replay timeline">
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <History size={14} color="var(--accent)" />
                    <span style={{ fontWeight: 600 }}>Replay</span>
                    <span className="sim-tag">
                      {activeReplayFrame ? "SIMULATED REPLAY" : "LIVE SIM"}
                    </span>
                    <span className="card-meta">
                      {activeReplayFrame
                        ? activeReplayFrame.label
                        : replayFrames[replayFrames.length - 1].label}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    {replayFrames.map((frame, idx) => (
                      <button
                        key={frame.frame_index}
                        type="button"
                        className="filter-tab"
                        aria-pressed={
                          replayIndex !== null
                            ? replayIndex === idx
                            : idx === replayFrames.length - 1
                        }
                        onClick={() =>
                          setReplayIndex(idx === replayFrames.length - 1 ? null : idx)
                        }
                        style={{ padding: "3px 8px", fontSize: "11px" }}
                        title={frame.label}
                      >
                        {idx}
                      </button>
                    ))}
                    {activeReplayFrame ? (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ minBlockSize: "26px", padding: "2px 8px", fontSize: "11.5px" }}
                        onClick={() => setReplayIndex(null)}
                      >
                        Return to Live
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>

            {/* Right Column: Decision Inspector + Structured Explainability + What-If Sandbox */}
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
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <span className={`state-tag ${selectedAssignment.state}`}>
                        {selectedAssignment.state}
                      </span>
                      <span
                        className={`risk-pill risk-${selectedAssessment.risk_tier}`}
                      >
                        {formatTierLabel(selectedAssessment.risk_tier)}
                      </span>
                    </div>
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
                      {selectedShipment.sensor_status !== "NOMINAL" ? (
                        <div
                          style={{
                            gridColumn: "1 / -1",
                            fontSize: "11.5px",
                            color: "var(--text-sub)",
                          }}
                        >
                          {selectedShipment.sensor_status === "DISCONNECTED"
                            ? `Simulated truck cellular drop (${Math.round(
                                selectedShipment.sensor_staleness_min
                              )}m): forecast widens uncertainty bounds instead of assuming cargo is safe.`
                            : "High sensor noise detected: Kalman trend smoothing filters jitter before predicting spoilage."}
                        </div>
                      ) : null}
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
                            &middot; Priority P{selectedShipment.priority}
                          </div>
                        </>
                      )}
                      {displayPlan.replanning_stability !== null ? (
                        <div
                          className="mono"
                          style={{ fontSize: "11.5px", color: "var(--accent-fg)" }}
                        >
                          Last replan stability:{" "}
                          {Math.round(displayPlan.replanning_stability * 100)}% commitments kept
                        </div>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      className={
                        isCommitted || isCompleted ? "btn btn-primary done" : "btn btn-primary"
                      }
                      disabled={
                        busy ||
                        Boolean(activeReplayFrame) ||
                        !isRescueRecommended ||
                        isCommitted ||
                        isCompleted
                      }
                      onClick={handleCommitRescue}
                    >
                      {isCommitted || isCompleted ? <CheckCircle2 size={16} /> : null}
                      {isCompleted
                        ? "Stabilized at Hub"
                        : isCommitted
                        ? "Rescue Committed"
                        : isRescueRecommended
                        ? "Dispatch & Commit Rescue"
                        : "No Rescue Needed"}
                    </button>

                    {/* Structured Explainability Breakdown */}
                    {selectedAssignment.explanation ? (
                      <details className="explain-details">
                        <summary>
                          <span>Why This Decision</span>
                          <ChevronDown size={14} />
                        </summary>
                        <div className="explain-list">
                          <div>
                            <strong>Priority:</strong>{" "}
                            {selectedAssignment.explanation.priority_reason}
                          </div>
                          <div>
                            <strong>Selection:</strong>{" "}
                            {selectedAssignment.explanation.selection_reason}
                          </div>
                          <div>
                            <strong>Sensor Policy:</strong>{" "}
                            {selectedAssignment.explanation.sensor_policy_note}
                          </div>
                          <div>
                            <strong>Failure Contingency:</strong>{" "}
                            {selectedAssignment.explanation.failure_contingency}
                          </div>
                          <div>
                            <strong>Would Change If:</strong>{" "}
                            {selectedAssignment.explanation.reversal_conditions}
                          </div>
                          {selectedAssignment.explanation.alternatives_considered?.length ? (
                            <div>
                              <strong>Hub Alternatives Evaluated:</strong>
                              <ul style={{ margin: "4px 0 0", paddingLeft: "16px" }}>
                                {selectedAssignment.explanation.alternatives_considered.map(
                                  (alt) => (
                                    <li key={alt.facility_id}>
                                      <span className="mono">{alt.facility_id}</span> (
                                      {alt.status}): {alt.rejection_reason}
                                    </li>
                                  )
                                )}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      </details>
                    ) : null}

                    {/* Simulation Disruption Quick Triggers */}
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

                    {/* Explicit What-If Sandbox Controls (distinct from live telemetry) */}
                    <details className="whatif-box">
                      <summary>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                          <SlidersHorizontal size={13} color="var(--accent)" />
                          What-If Sandbox Controls
                        </span>
                        <span className="sim-tag">SIMULATED</span>
                      </summary>
                      <div className="whatif-grid">
                        <div className="whatif-row">
                          <span>Priority (P{selectedShipment.priority})</span>
                          <div style={{ display: "flex", gap: "4px" }}>
                            {[1, 3, 5].map((pVal) => (
                              <button
                                key={pVal}
                                type="button"
                                className="filter-tab"
                                aria-pressed={selectedShipment.priority === pVal}
                                disabled={busy}
                                onClick={() =>
                                  handleWhatIf({
                                    adjustment_type: "SET_PRIORITY",
                                    target_id: selectedShipment.shipment_id,
                                    value: pVal,
                                  })
                                }
                              >
                                P{pVal}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="whatif-row">
                          <span>Sensor Feed</span>
                          <div style={{ display: "flex", gap: "4px" }}>
                            {["NOMINAL", "NOISY", "DISCONNECTED"].map((mode) => (
                              <button
                                key={mode}
                                type="button"
                                className="filter-tab"
                                aria-pressed={selectedShipment.sensor_status === mode}
                                disabled={busy}
                                onClick={() =>
                                  handleWhatIf({
                                    adjustment_type: "SET_SENSOR_MODE",
                                    target_id: selectedShipment.shipment_id,
                                    sensor_mode: mode,
                                    value: mode === "DISCONNECTED" ? 1.5 : 1.0,
                                  })
                                }
                              >
                                {mode === "DISCONNECTED" ? "Dark" : mode === "NOISY" ? "Noisy" : "Live"}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="whatif-row">
                          <span>Cooling Shock Severity</span>
                          <div style={{ display: "flex", gap: "4px" }}>
                            <button
                              type="button"
                              className="filter-tab"
                              disabled={busy}
                              onClick={() =>
                                handleWhatIf({
                                  adjustment_type: "COOLING_DEGRADATION",
                                  target_id: selectedShipment.shipment_id,
                                  value: 0.7,
                                })
                              }
                            >
                              0.7x Mild
                            </button>
                            <button
                              type="button"
                              className="filter-tab"
                              disabled={busy}
                              onClick={() =>
                                handleWhatIf({
                                  adjustment_type: "COOLING_DEGRADATION",
                                  target_id: selectedShipment.shipment_id,
                                  value: 1.8,
                                })
                              }
                            >
                              1.8x Severe
                            </button>
                          </div>
                        </div>
                      </div>
                    </details>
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

      {bundle && displayScenario && displayPlan && activeTab === "hubs" ? (
        <main role="tabpanel">
          <HubCapacityView
            facilities={displayScenario.facilities}
            assignments={displayPlan.assignments}
            shipmentsById={shipmentsById}
            decisionHistory={bundle.decision_history || []}
            busy={busy}
            onTriggerOutage={(facilityId) =>
              handleDisruption("FACILITY_OUTAGE", facilityId)
            }
            onRestoreFacility={(facilityId) =>
              handleWhatIf({
                adjustment_type: "RESTORE_FACILITY",
                target_id: facilityId,
                value: 1.0,
              })
            }
            onAdjustCapacity={(facilityId, newCap) =>
              handleWhatIf({
                adjustment_type: "ADJUST_CAPACITY",
                target_id: facilityId,
                value: newCap,
              })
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
            scenario={displayScenario}
            plan={displayPlan}
            benchmarkReport={benchmarkReport}
            busy={busy}
            onRefreshHealth={refreshHealth}
          />
        </main>
      ) : null}

      {bundle && displayScenario && displayPlan && activeTab === "shipments" ? (
        <main role="tabpanel">
          <ShipmentsTableView
            shipments={sortedShipments}
            assessmentsById={assessmentsById}
            assignmentsById={assignmentsById}
            facilitiesById={facilitiesById}
            onOpenImport={() => setActiveTab("import")}
            onOpenOnboarding={() => setActiveTab("onboarding")}
            onInspectInDispatch={(shipmentId) => {
              setSelectedShipmentId(shipmentId);
              setActiveTab("dispatch");
            }}
          />
        </main>
      ) : null}

      {activeTab === "import" ? (
        <main role="tabpanel">
          <CsvImportWizard
            session={orgSession}
            onOpenOnboarding={() => setActiveTab("onboarding")}
            onImported={async () => {
              if (orgSession) {
                setNotice({
                  type: "info",
                  text: "Shipments imported. Open Org Onboarding -> Activate to recompute Live Dispatch.",
                });
              }
            }}
          />
        </main>
      ) : null}

      {activeTab === "winter" ? (
        <main role="tabpanel">
          <WinterCommandView />
        </main>
      ) : null}

      {activeTab === "onboarding" ? (
        <main role="tabpanel">
          <OrgOnboardingView
            session={orgSession}
            onSessionChange={setOrgSession}
            onExploreDemo={handleExploreDemo}
            onActivated={handleOrgActivated}
            onNotice={setNotice}
          />
        </main>
      ) : null}
      </div>
    </div>
  );
}

export default App;
