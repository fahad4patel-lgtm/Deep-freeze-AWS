import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Code2,
  Download,
  FileSpreadsheet,
  KeyRound,
  LogIn,
  Plus,
  Rocket,
  Thermometer,
  Truck,
  Upload,
  Warehouse,
} from "lucide-react";
import { API_BASE_URL, api } from "../api";
import { DeepfreezeLogo } from "./DeepfreezeLogo";

const CARGO_OPTIONS = [
  { id: "MRNA_ULTRA_COLD", label: "mRNA Ultra-Cold" },
  { id: "VACCINES_REFRIGERATED", label: "Vaccines (2–8°C)" },
  { id: "BIOLOGICS_CHILLED", label: "Biologics Chilled" },
  { id: "FROZEN_PLASMA", label: "Frozen Plasma" },
  { id: "FRESH_PERISHABLES", label: "Fresh Perishables" },
];

const FLEET_SIZES = ["1-10", "11-50", "51-200", "200+"];

const SAMPLE_SHIPMENTS_CSV = `shipment_id,name,cargo_type,lat,lon,dest_lat,dest_lon,eta_destination_min,min_temp_c,max_temp_c,target_temp_c,cargo_value_usd,priority,current_temp_c,ambient_temp_c
SHP-1001,Insulin Batch Alpha,BIOLOGICS_CHILLED,19.12,72.90,18.52,73.85,140,2,8,5,180000,5,7.2,33
SHP-1002,MMR Vaccine Pallet,VACCINES_REFRIGERATED,19.04,72.86,18.52,73.85,160,2,8,4,240000,4,,32
SHP-1003,Frozen Plasma Lot C,FROZEN_PLASMA,19.18,72.94,18.52,73.85,130,-25,-15,-20,120000,4,-16.5,31`;

const SAMPLE_TELEMETRY_CSV = `shipment_id,timestamp_min,observed_temp_c,lat,lon,sensor_status
SHP-1001,5,7.6,19.11,72.91,NOMINAL
SHP-1002,5,,19.03,72.86,DISCONNECTED
SHP-1003,5,-15.8,19.17,72.94,NOISY`;

const TARGET_FIELDS = [
  { key: "shipment_id", label: "Shipment ID" },
  { key: "name", label: "Name / Label" },
  { key: "cargo_type", label: "Cargo Type" },
  { key: "lat", label: "Current Lat *" },
  { key: "lon", label: "Current Lon *" },
  { key: "dest_lat", label: "Dest Lat *" },
  { key: "dest_lon", label: "Dest Lon *" },
  { key: "current_temp_c", label: "Current Temp (°C)" },
  { key: "cargo_value_usd", label: "Value (USD)" },
  { key: "priority", label: "Priority (1–5)" },
];

function downloadCsv(filename, content) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function OrgOnboardingView({
  session,
  onSessionChange,
  onExploreDemo,
  onActivated,
  onNotice,
}) {
  // mode: "welcome" | "login" | "wizard"
  const [mode, setMode] = useState(session ? "wizard" : "welcome");
  const [step, setStep] = useState(session ? 2 : 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Login form
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");

  // Step 1: Organisation registration
  const [orgForm, setOrgForm] = useState({
    company_name: "",
    industry: "Pharmaceuticals & Biologics",
    country: "India",
    operating_regions: "Mumbai, Pune",
    fleet_size: "11-50",
    contact_name: "",
    contact_email: "",
    contact_phone: "",
    password: "",
  });

  // Step 2: Facilities
  const [facilities, setFacilities] = useState([]);
  const [facForm, setFacForm] = useState({
    name: "",
    lat: "19.076",
    lon: "72.8777",
    supported_cargo_types: ["BIOLOGICS_CHILLED", "VACCINES_REFRIGERATED", "FROZEN_PLASMA"],
    min_storage_temp_c: "-30",
    max_storage_temp_c: "10",
    total_capacity: "5",
    occupied_capacity: "1",
    handling_cost_usd: "1100",
    cooling_reliability: "0.98",
  });

  // Step 3: Shipments (manual / csv / api)
  const [shipTab, setShipTab] = useState("manual");
  const [shipments, setShipments] = useState([]);
  const [shpForm, setShpForm] = useState({
    shipment_id: "",
    name: "",
    cargo_type: "BIOLOGICS_CHILLED",
    lat: "19.12",
    lon: "72.90",
    dest_lat: "18.52",
    dest_lon: "73.85",
    eta_destination_min: "140",
    min_temp_c: "2",
    max_temp_c: "8",
    target_temp_c: "5",
    cargo_value_usd: "180000",
    priority: "5",
    current_temp_c: "7.2",
    ambient_temp_c: "32",
  });
  const [csvText, setCsvText] = useState(SAMPLE_SHIPMENTS_CSV);
  const [columnMapping, setColumnMapping] = useState({});
  const [csvReport, setCsvReport] = useState(null);

  // Step 4: Telemetry
  const [telForm, setTelForm] = useState({
    shipment_id: "",
    observed_temp_c: "",
    sensor_status: "NOMINAL",
  });
  const [telCsvText, setTelCsvText] = useState(SAMPLE_TELEMETRY_CSV);
  const [telReport, setTelReport] = useState(null);

  const csvHeaders = useMemo(() => {
    const first = csvText.trim().split(/\r?\n/)[0] || "";
    return first
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean);
  }, [csvText]);

  const handleRegister = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const regions = orgForm.operating_regions
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean);
      const res = await api.registerOrg({
        ...orgForm,
        operating_regions: regions,
      });
      onSessionChange({
        org: res.organisation,
        token: res.session_token,
        apiKey: res.api_key,
      });
      setStep(2);
      onNotice?.({
        type: "info",
        text: `Workspace created for ${res.organisation.company_name}. Save your REST API key shown in Step 3.`,
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (emailVal, passVal) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.loginOrg(emailVal, passVal);
      onSessionChange({
        org: res.organisation,
        token: res.session_token,
        apiKey: null,
      });
      if (res.organisation.is_demo) {
        onExploreDemo();
        return;
      }
      const [facs, shps] = await Promise.all([
        api.listOrgFacilities(res.organisation.org_id, res.session_token),
        api.listOrgShipments(res.organisation.org_id, res.session_token),
      ]);
      setFacilities(facs);
      setShipments(shps);
      setMode("wizard");
      setStep(facs.length ? (shps.length ? 5 : 3) : 2);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddFacility = async (e) => {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createOrgFacility(session.org.org_id, session.token, {
        name: facForm.name,
        lat: Number(facForm.lat),
        lon: Number(facForm.lon),
        supported_cargo_types: facForm.supported_cargo_types,
        min_storage_temp_c: Number(facForm.min_storage_temp_c),
        max_storage_temp_c: Number(facForm.max_storage_temp_c),
        total_capacity: Number(facForm.total_capacity),
        occupied_capacity: Number(facForm.occupied_capacity),
        handling_cost_usd: Number(facForm.handling_cost_usd),
        cooling_reliability: Number(facForm.cooling_reliability),
      });
      setFacilities((prev) => [...prev, created]);
      setFacForm((prev) => ({ ...prev, name: "" }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddShipment = async (e) => {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createOrgShipment(session.org.org_id, session.token, {
        shipment_id: shpForm.shipment_id || undefined,
        name: shpForm.name,
        cargo_type: shpForm.cargo_type,
        lat: Number(shpForm.lat),
        lon: Number(shpForm.lon),
        dest_lat: Number(shpForm.dest_lat),
        dest_lon: Number(shpForm.dest_lon),
        eta_destination_min: Number(shpForm.eta_destination_min),
        min_temp_c: Number(shpForm.min_temp_c),
        max_temp_c: Number(shpForm.max_temp_c),
        target_temp_c: Number(shpForm.target_temp_c),
        cargo_value_usd: Number(shpForm.cargo_value_usd),
        priority: Number(shpForm.priority),
        current_temp_c:
          shpForm.current_temp_c.trim() === "" ? null : Number(shpForm.current_temp_c),
        ambient_temp_c: Number(shpForm.ambient_temp_c),
      });
      setShipments((prev) => [...prev, created]);
      setTelForm((prev) => ({ ...prev, shipment_id: created.shipment_id }));
      setShpForm((prev) => ({ ...prev, shipment_id: "", name: "" }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleImportShipmentsCsv = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    setCsvReport(null);
    try {
      const report = await api.importOrgShipmentsCsv(
        session.org.org_id,
        session.token,
        csvText,
        columnMapping
      );
      setCsvReport(report);
      const refreshed = await api.listOrgShipments(session.org.org_id, session.token);
      setShipments(refreshed);
      if (refreshed.length && !telForm.shipment_id) {
        setTelForm((prev) => ({ ...prev, shipment_id: refreshed[0].shipment_id }));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadFile = (e, setter) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setter(String(reader.result || ""));
    reader.readAsText(file);
  };

  const handleManualTelemetry = async (e) => {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      await api.ingestOrgTelemetry(session.org.org_id, session.token, {
        shipment_id: telForm.shipment_id,
        observed_temp_c:
          telForm.observed_temp_c.trim() === "" ? null : Number(telForm.observed_temp_c),
        sensor_status:
          telForm.observed_temp_c.trim() === "" ? "DISCONNECTED" : telForm.sensor_status,
      });
      const refreshed = await api.listOrgShipments(session.org.org_id, session.token);
      setShipments(refreshed);
      setTelReport({
        imported_count: 1,
        skipped_count: 0,
        errors: [],
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleImportTelemetryCsv = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const report = await api.importOrgTelemetryCsv(
        session.org.org_id,
        session.token,
        telCsvText
      );
      setTelReport(report);
      const refreshed = await api.listOrgShipments(session.org.org_id, session.token);
      setShipments(refreshed);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const workspace = await api.activateOrg(session.org.org_id, session.token);
      onActivated(workspace);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleCargoType = (cargoId) => {
    setFacForm((prev) => {
      const exists = prev.supported_cargo_types.includes(cargoId);
      const next = exists
        ? prev.supported_cargo_types.filter((c) => c !== cargoId)
        : [...prev.supported_cargo_types, cargoId];
      return { ...prev, supported_cargo_types: next.length ? next : [cargoId] };
    });
  };

  // --- WELCOME SCREEN ---
  if (mode === "welcome") {
    return (
      <div className="onb-shell hud-corners">
        <div className="onb-welcome-grid">
          <div className="onb-welcome-left">
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <div className="brand-mark">
                <DeepfreezeLogo size={26} />
              </div>
              <div>
                <h2 className="brand-title" style={{ fontSize: "18px" }}>
                  DEEPFREEZE
                </h2>
                <p className="brand-sub">Multi-Organisation Cold-Chain Operations</p>
              </div>
            </div>

            <h1 className="onb-hero">
              Get your cold-chain operations up &amp; running in minutes.
            </h1>
            <p className="onb-lead">
              Register your organisation, onboard cold-storage hubs, import active shipments via
              CSV or REST API, and activate uncertainty-aware rescue dispatch—completely isolated
              from simulation data.
            </p>

            <div className="onb-welcome-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setError(null);
                  setMode("wizard");
                  setStep(1);
                }}
              >
                <Building2 size={15} />
                Set Up Organisation
                <ArrowRight size={15} />
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onExploreDemo}
              >
                <Rocket size={15} />
                Explore Demo Environment (Seed 42)
              </button>
            </div>

            <div className="onb-demo-box">
              <div>
                <span className="entry-badge mono">DEMO SHOWCASE ACCOUNT</span>
                <p className="card-meta" style={{ margin: "6px 0 0" }}>
                  Email: <strong className="mono">demo@deepfreeze.ops</strong> &middot; Password:{" "}
                  <strong className="mono">demo123</strong>
                </p>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => handleLogin("demo@deepfreeze.ops", "demo123")}
                >
                  <LogIn size={14} />
                  1-Click Demo Login
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setError(null);
                    setMode("login");
                  }}
                >
                  Organisation Sign In
                </button>
              </div>
            </div>
          </div>

          <div className="onb-steps-preview">
            <div className="onb-step-card done">
              <span className="mono walk-num">01</span>
              <div>
                <strong>Create Organisation Workspace</strong>
                <small>Company profile, regions, fleet size &amp; isolated DynamoDB partition</small>
              </div>
            </div>
            <div className="onb-step-card">
              <span className="mono walk-num">02</span>
              <div>
                <strong>Register Cold-Storage Facilities</strong>
                <small>GPS coordinates, cargo compatibility, temperature range &amp; bay slots</small>
              </div>
            </div>
            <div className="onb-step-card">
              <span className="mono walk-num">03</span>
              <div>
                <strong>Import Shipments (Manual / CSV / API)</strong>
                <small>Column-mapped spreadsheet import or authenticated REST API key ingestion</small>
              </div>
            </div>
            <div className="onb-step-card">
              <span className="mono walk-num">04</span>
              <div>
                <strong>Stream Telemetry &amp; Activate</strong>
                <small>Run RiskEngine &amp; Hungarian AllocationEngine on your real fleet</small>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // --- LOGIN SCREEN ---
  if (mode === "login") {
    return (
      <div className="onb-shell hud-corners" style={{ maxWidth: "520px", margin: "24px auto" }}>
        <div className="entry-deck-head">
          <div>
            <span className="entry-badge mono">WORKSPACE ACCESS</span>
            <h2 className="onb-form-title">Sign In to Your Organisation</h2>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => setMode("welcome")}>
            <ArrowLeft size={14} />
            Back
          </button>
        </div>
        {error ? <div className="notice-bar error">{error}</div> : null}
        <form
          className="onb-form"
          onSubmit={(e) => {
            e.preventDefault();
            handleLogin(loginEmail, loginPassword);
          }}
        >
          <label className="onb-field">
            <span>Work Email</span>
            <input
              type="email"
              required
              placeholder="ops@yourcompany.com"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
            />
          </label>
          <label className="onb-field">
            <span>Password</span>
            <input
              type="password"
              required
              placeholder="••••••••"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <LogIn size={14} />
            {busy ? "Signing in..." : "Sign In"}
          </button>
        </form>
      </div>
    );
  }

  // --- 5-STEP SETUP WIZARD (Split Layout Inspired by Reference 4 & 7) ---
  const stepsMeta = [
    { num: 1, label: "Organisation", sub: "Profile & auth" },
    { num: 2, label: "Facilities", sub: `${facilities.length} added` },
    { num: 3, label: "Shipments", sub: `${shipments.length} imported` },
    { num: 4, label: "Telemetry", sub: "Readings / CSV" },
    { num: 5, label: "Activate", sub: "Launch live plan" },
  ];

  const progressPct = Math.round(((step - 1) / (stepsMeta.length - 1)) * 100);

  return (
    <div className="onb-wizard hud-corners">
      <aside className="onb-stepper-rail">
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "18px" }}>
          <DeepfreezeLogo size={24} />
          <div>
            <div className="mono" style={{ fontSize: "12px", fontWeight: 700, letterSpacing: "0.1em" }}>
              SETUP WIZARD
            </div>
            <div className="card-meta">{progressPct}% complete</div>
          </div>
        </div>

        <div className="onb-progress-track">
          <div className="onb-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="onb-stepper-list">
          {stepsMeta.map((item) => {
            const done = step > item.num || (item.num === 1 && Boolean(session));
            const current = step === item.num;
            return (
              <button
                key={item.num}
                type="button"
                disabled={item.num > 1 && !session}
                className={
                  current ? "onb-step-item active" : done ? "onb-step-item done" : "onb-step-item"
                }
                onClick={() => {
                  setError(null);
                  setStep(item.num);
                }}
              >
                <span className="onb-step-circle mono">
                  {done && !current ? <CheckCircle2 size={14} /> : item.num}
                </span>
                <div>
                  <strong>{item.label}</strong>
                  <small>{item.sub}</small>
                </div>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="btn btn-secondary"
          style={{ marginTop: "auto", width: "100%" }}
          onClick={onExploreDemo}
        >
          Switch to Demo (Seed 42)
        </button>
      </aside>

      <div className="onb-wizard-body">
        {error ? <div className="notice-bar error">{error}</div> : null}

        {/* STEP 1: ORGANISATION */}
        {step === 1 ? (
          <form className="onb-form" onSubmit={handleRegister}>
            <div className="onb-step-head">
              <span className="entry-badge mono">STEP 1 OF 5</span>
              <h2 className="onb-form-title">Create your organisation workspace</h2>
              <p className="card-meta">
                All facilities, shipments, and telemetry are isolated under a dedicated organisation ID
                in DynamoDB (`ORG#&lt;id&gt;`).
              </p>
            </div>

            <div className="onb-form-grid">
              <label className="onb-field">
                <span>Company Name *</span>
                <input
                  required
                  placeholder="e.g. Apex ColdChain Logistics"
                  value={orgForm.company_name}
                  onChange={(e) => setOrgForm({ ...orgForm, company_name: e.target.value })}
                />
              </label>
              <label className="onb-field">
                <span>Industry *</span>
                <select
                  value={orgForm.industry}
                  onChange={(e) => setOrgForm({ ...orgForm, industry: e.target.value })}
                >
                  <option>Pharmaceuticals &amp; Biologics</option>
                  <option>Vaccines &amp; Healthcare</option>
                  <option>Fresh Food &amp; Perishables</option>
                  <option>Cold-Chain 3PL Carrier</option>
                </select>
              </label>
              <label className="onb-field">
                <span>Country *</span>
                <input
                  required
                  value={orgForm.country}
                  onChange={(e) => setOrgForm({ ...orgForm, country: e.target.value })}
                />
              </label>
              <label className="onb-field">
                <span>Operating Regions (comma-separated)</span>
                <input
                  placeholder="Mumbai, Pune, Bengaluru"
                  value={orgForm.operating_regions}
                  onChange={(e) => setOrgForm({ ...orgForm, operating_regions: e.target.value })}
                />
              </label>
              <label className="onb-field">
                <span>Contact Name</span>
                <input
                  placeholder="Operations Lead"
                  value={orgForm.contact_name}
                  onChange={(e) => setOrgForm({ ...orgForm, contact_name: e.target.value })}
                />
              </label>
              <label className="onb-field">
                <span>Contact Phone</span>
                <input
                  placeholder="+91 98765 43210"
                  value={orgForm.contact_phone}
                  onChange={(e) => setOrgForm({ ...orgForm, contact_phone: e.target.value })}
                />
              </label>
              <label className="onb-field">
                <span>Work Email *</span>
                <input
                  type="email"
                  required
                  placeholder="ops@company.com"
                  value={orgForm.contact_email}
                  onChange={(e) => setOrgForm({ ...orgForm, contact_email: e.target.value })}
                />
              </label>
              <label className="onb-field">
                <span>Password (min 6 chars) *</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="••••••••"
                  value={orgForm.password}
                  onChange={(e) => setOrgForm({ ...orgForm, password: e.target.value })}
                />
              </label>
            </div>

            <div className="onb-field">
              <span>Fleet Size</span>
              <div className="onb-tile-row">
                {FLEET_SIZES.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={orgForm.fleet_size === sz ? "onb-tile active" : "onb-tile"}
                    onClick={() => setOrgForm({ ...orgForm, fleet_size: sz })}
                  >
                    <Truck size={15} />
                    <span>{sz} trucks</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="onb-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setMode("welcome")}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Creating..." : "Create Organisation & Continue"}
                <ArrowRight size={14} />
              </button>
            </div>
          </form>
        ) : null}

        {/* STEP 2: FACILITIES */}
        {step === 2 ? (
          <div className="onb-form">
            <div className="onb-step-head">
              <span className="entry-badge mono">STEP 2 OF 5</span>
              <h2 className="onb-form-title">Register cold-storage facilities</h2>
              <p className="card-meta">
                These hubs connect directly to the Hungarian <code>AllocationEngine</code> for rescue
                bay matching.
              </p>
            </div>

            <form onSubmit={handleAddFacility} className="onb-subcard">
              <div className="onb-form-grid">
                <label className="onb-field">
                  <span>Facility Name *</span>
                  <input
                    required
                    placeholder="e.g. Mumbai Cold Hub A"
                    value={facForm.name}
                    onChange={(e) => setFacForm({ ...facForm, name: e.target.value })}
                  />
                </label>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                  <label className="onb-field">
                    <span>Latitude *</span>
                    <input
                      type="number"
                      step="any"
                      required
                      value={facForm.lat}
                      onChange={(e) => setFacForm({ ...facForm, lat: e.target.value })}
                    />
                  </label>
                  <label className="onb-field">
                    <span>Longitude *</span>
                    <input
                      type="number"
                      step="any"
                      required
                      value={facForm.lon}
                      onChange={(e) => setFacForm({ ...facForm, lon: e.target.value })}
                    />
                  </label>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                  <label className="onb-field">
                    <span>Min Temp (°C)</span>
                    <input
                      type="number"
                      step="any"
                      value={facForm.min_storage_temp_c}
                      onChange={(e) => setFacForm({ ...facForm, min_storage_temp_c: e.target.value })}
                    />
                  </label>
                  <label className="onb-field">
                    <span>Max Temp (°C)</span>
                    <input
                      type="number"
                      step="any"
                      value={facForm.max_storage_temp_c}
                      onChange={(e) => setFacForm({ ...facForm, max_storage_temp_c: e.target.value })}
                    />
                  </label>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px" }}>
                  <label className="onb-field">
                    <span>Total Bays</span>
                    <input
                      type="number"
                      min="1"
                      value={facForm.total_capacity}
                      onChange={(e) => setFacForm({ ...facForm, total_capacity: e.target.value })}
                    />
                  </label>
                  <label className="onb-field">
                    <span>Occupied</span>
                    <input
                      type="number"
                      min="0"
                      value={facForm.occupied_capacity}
                      onChange={(e) => setFacForm({ ...facForm, occupied_capacity: e.target.value })}
                    />
                  </label>
                  <label className="onb-field">
                    <span>Reliability</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      value={facForm.cooling_reliability}
                      onChange={(e) => setFacForm({ ...facForm, cooling_reliability: e.target.value })}
                    />
                  </label>
                </div>
              </div>

              <div className="onb-field" style={{ marginTop: "8px" }}>
                <span>Supported Cargo Types</span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                  {CARGO_OPTIONS.map((c) => {
                    const active = facForm.supported_cargo_types.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={active ? "filter-tab active-chip" : "filter-tab"}
                        aria-pressed={active}
                        onClick={() => toggleCargoType(c.id)}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button type="submit" className="btn btn-secondary" disabled={busy} style={{ marginTop: "10px" }}>
                <Plus size={14} />
                Add Facility
              </button>
            </form>

            {facilities.length === 0 ? (
              <div className="onb-empty">
                <Warehouse size={18} color="var(--text-dim)" />
                <span>No facilities registered yet. Add at least one operational hub above.</span>
              </div>
            ) : (
              <div className="onb-mini-grid">
                {facilities.map((f) => (
                  <div key={f.facility_id} className="onb-subcard">
                    <strong className="mono">{f.facility_id}</strong> &middot; {f.name}
                    <div className="card-meta">
                      {f.min_storage_temp_c}°C to {f.max_storage_temp_c}°C &middot;{" "}
                      {f.total_capacity - f.occupied_capacity} open / {f.total_capacity} bays
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="onb-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStep(1)}>
                <ArrowLeft size={14} />
                Back
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={facilities.length === 0}
                onClick={() => setStep(3)}
              >
                Continue to Shipments
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        ) : null}

        {/* STEP 3: SHIPMENTS (Manual / CSV Import / REST API) */}
        {step === 3 ? (
          <div className="onb-form">
            <div className="onb-step-head">
              <span className="entry-badge mono">STEP 3 OF 5</span>
              <h2 className="onb-form-title">Import active shipments</h2>
              <p className="card-meta">
                Add shipments manually, upload CSV with column mapping, or push from your TMS via
                REST API. Blank temperatures stay marked as missing—never fabricated.
              </p>
            </div>

            <div className="nav-pills" style={{ width: "fit-content" }}>
              <button
                type="button"
                className="nav-pill"
                aria-selected={shipTab === "manual"}
                onClick={() => setShipTab("manual")}
              >
                <Plus size={13} style={{ marginRight: "5px" }} />
                Manual Entry
              </button>
              <button
                type="button"
                className="nav-pill"
                aria-selected={shipTab === "csv"}
                onClick={() => setShipTab("csv")}
              >
                <FileSpreadsheet size={13} style={{ marginRight: "5px" }} />
                CSV Import Wizard
              </button>
              <button
                type="button"
                className="nav-pill"
                aria-selected={shipTab === "api"}
                onClick={() => setShipTab("api")}
              >
                <Code2 size={13} style={{ marginRight: "5px" }} />
                REST API Integration
              </button>
            </div>

            {shipTab === "manual" ? (
              <form onSubmit={handleAddShipment} className="onb-subcard">
                <div className="onb-form-grid">
                  <label className="onb-field">
                    <span>Shipment Name *</span>
                    <input
                      required
                      placeholder="e.g. Insulin Lot #402"
                      value={shpForm.name}
                      onChange={(e) => setShpForm({ ...shpForm, name: e.target.value })}
                    />
                  </label>
                  <label className="onb-field">
                    <span>Cargo Type</span>
                    <select
                      value={shpForm.cargo_type}
                      onChange={(e) => setShpForm({ ...shpForm, cargo_type: e.target.value })}
                    >
                      {CARGO_OPTIONS.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                    <label className="onb-field">
                      <span>Current Lat *</span>
                      <input
                        type="number"
                        step="any"
                        required
                        value={shpForm.lat}
                        onChange={(e) => setShpForm({ ...shpForm, lat: e.target.value })}
                      />
                    </label>
                    <label className="onb-field">
                      <span>Current Lon *</span>
                      <input
                        type="number"
                        step="any"
                        required
                        value={shpForm.lon}
                        onChange={(e) => setShpForm({ ...shpForm, lon: e.target.value })}
                      />
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                    <label className="onb-field">
                      <span>Dest Lat *</span>
                      <input
                        type="number"
                        step="any"
                        required
                        value={shpForm.dest_lat}
                        onChange={(e) => setShpForm({ ...shpForm, dest_lat: e.target.value })}
                      />
                    </label>
                    <label className="onb-field">
                      <span>Dest Lon *</span>
                      <input
                        type="number"
                        step="any"
                        required
                        value={shpForm.dest_lon}
                        onChange={(e) => setShpForm({ ...shpForm, dest_lon: e.target.value })}
                      />
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px" }}>
                    <label className="onb-field">
                      <span>Temp (°C, blank = offline)</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="missing"
                        value={shpForm.current_temp_c}
                        onChange={(e) => setShpForm({ ...shpForm, current_temp_c: e.target.value })}
                      />
                    </label>
                    <label className="onb-field">
                      <span>Value (USD)</span>
                      <input
                        type="number"
                        min="0"
                        value={shpForm.cargo_value_usd}
                        onChange={(e) => setShpForm({ ...shpForm, cargo_value_usd: e.target.value })}
                      />
                    </label>
                    <label className="onb-field">
                      <span>Priority (1–5)</span>
                      <input
                        type="number"
                        min="1"
                        max="5"
                        value={shpForm.priority}
                        onChange={(e) => setShpForm({ ...shpForm, priority: e.target.value })}
                      />
                    </label>
                  </div>
                </div>
                <button type="submit" className="btn btn-secondary" disabled={busy} style={{ marginTop: "10px" }}>
                  <Plus size={14} />
                  Add Shipment
                </button>
              </form>
            ) : null}

            {shipTab === "csv" ? (
              <div className="onb-subcard" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                  <label className="btn btn-secondary" style={{ cursor: "pointer" }}>
                    <Upload size={14} />
                    Choose CSV File
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      style={{ display: "none" }}
                      onChange={(e) => handleUploadFile(e, setCsvText)}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => downloadCsv("deepfreeze-shipments-template.csv", SAMPLE_SHIPMENTS_CSV)}
                  >
                    <Download size={14} />
                    Download Sample CSV
                  </button>
                </div>

                <textarea
                  className="onb-textarea mono"
                  rows={5}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  aria-label="Shipments CSV content"
                />

                {csvHeaders.length > 0 ? (
                  <div>
                    <div className="card-meta" style={{ marginBottom: "6px" }}>
                      Column Mapping (optional — auto-matches standard header names)
                    </div>
                    <div className="onb-map-grid">
                      {TARGET_FIELDS.map((tf) => (
                        <label key={tf.key} className="onb-field" style={{ fontSize: "11px" }}>
                          <span>{tf.label}</span>
                          <select
                            value={columnMapping[tf.key] || ""}
                            onChange={(e) =>
                              setColumnMapping((prev) => ({
                                ...prev,
                                [tf.key]: e.target.value,
                              }))
                            }
                          >
                            <option value="">Auto ({tf.key})</option>
                            {csvHeaders.map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || !csvText.trim()}
                    onClick={handleImportShipmentsCsv}
                  >
                    Validate &amp; Import CSV Rows
                  </button>
                  {csvReport ? (
                    <span className="mono" style={{ fontSize: "12px", color: "var(--green-fg)" }}>
                      Imported {csvReport.imported_count} &middot; Skipped {csvReport.skipped_count}
                    </span>
                  ) : null}
                </div>
                {csvReport?.errors?.length ? (
                  <div className="notice-bar error">{csvReport.errors.join(" | ")}</div>
                ) : null}
              </div>
            ) : null}

            {shipTab === "api" ? (
              <div className="onb-subcard" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <KeyRound size={15} color="var(--accent)" />
                  <strong>Authenticated REST API Ingestion</strong>
                </div>
                <div className="card-meta">
                  API Key:{" "}
                  <code className="mono">
                    {session?.apiKey || `${session?.org?.api_key_prefix || "dfk_"}•••••••• (saved at signup)`}
                  </code>
                </div>
                <pre className="onb-code mono">{`curl -X POST "${API_BASE_URL}/orgs/${session?.org?.org_id || "ORG-ID"}/shipments" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ${session?.apiKey || "YOUR_API_KEY"}" \\
  -d '{
    "shipment_id": "SHP-EXT-1",
    "name": "Biologics Crate 1",
    "cargo_type": "BIOLOGICS_CHILLED",
    "lat": 19.12, "lon": 72.90,
    "dest_lat": 18.52, "dest_lon": 73.85,
    "current_temp_c": 6.8,
    "cargo_value_usd": 150000,
    "priority": 5
  }'`}</pre>
              </div>
            ) : null}

            <div className="card-meta">
              {shipments.length} shipment(s) currently stored for{" "}
              <strong>{session?.org?.company_name}</strong>.
            </div>

            <div className="onb-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStep(2)}>
                <ArrowLeft size={14} />
                Back
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={shipments.length === 0}
                onClick={() => setStep(4)}
              >
                Continue to Telemetry
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        ) : null}

        {/* STEP 4: TELEMETRY */}
        {step === 4 ? (
          <div className="onb-form">
            <div className="onb-step-head">
              <span className="entry-badge mono">STEP 4 OF 5</span>
              <h2 className="onb-form-title">Connect or upload telemetry</h2>
              <p className="card-meta">
                Leave temperature blank to record a missing sensor reading honestly—DEEPFREEZE widens
                uncertainty rather than inventing values.
              </p>
            </div>

            <form onSubmit={handleManualTelemetry} className="onb-subcard">
              <div style={{ fontWeight: 700, marginBottom: "8px", display: "flex", gap: "6px", alignItems: "center" }}>
                <Thermometer size={14} color="var(--accent)" />
                Manual Reading Update
              </div>
              <div className="onb-form-grid">
                <label className="onb-field">
                  <span>Shipment</span>
                  <select
                    required
                    value={telForm.shipment_id || shipments[0]?.shipment_id || ""}
                    onChange={(e) => setTelForm({ ...telForm, shipment_id: e.target.value })}
                  >
                    {shipments.map((s) => (
                      <option key={s.shipment_id} value={s.shipment_id}>
                        {s.shipment_id} — {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="onb-field">
                  <span>Observed Temp (°C, blank = missing)</span>
                  <input
                    type="number"
                    step="any"
                    placeholder="leave blank for missing"
                    value={telForm.observed_temp_c}
                    onChange={(e) => setTelForm({ ...telForm, observed_temp_c: e.target.value })}
                  />
                </label>
              </div>
              <button type="submit" className="btn btn-secondary" disabled={busy} style={{ marginTop: "8px" }}>
                Record Reading
              </button>
            </form>

            <div className="onb-subcard" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => downloadCsv("deepfreeze-telemetry-template.csv", SAMPLE_TELEMETRY_CSV)}
                >
                  <Download size={14} />
                  Sample Telemetry CSV
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={handleImportTelemetryCsv}
                >
                  Upload Telemetry CSV
                </button>
              </div>
              <textarea
                className="onb-textarea mono"
                rows={4}
                value={telCsvText}
                onChange={(e) => setTelCsvText(e.target.value)}
              />
              {telReport ? (
                <div className="card-meta" style={{ color: "var(--green-fg)" }}>
                  Recorded {telReport.imported_count} reading(s) ({telReport.skipped_count} error(s)).
                </div>
              ) : null}
            </div>

            <pre className="onb-code mono">{`# External IoT / GPS Device Ingestion (X-API-Key authenticated)
curl -X POST "${API_BASE_URL}/orgs/${session?.org?.org_id || "ORG-ID"}/telemetry" \\
  -H "X-API-Key: ${session?.apiKey || "YOUR_API_KEY"}" \\
  -H "Content-Type: application/json" \\
  -d '{"shipment_id":"${shipments[0]?.shipment_id || "SHP-1001"}","observed_temp_c":7.4,"lat":19.10,"lon":72.88}'`}</pre>

            <div className="onb-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStep(3)}>
                <ArrowLeft size={14} />
                Back
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setStep(5)}>
                Review &amp; Activate
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        ) : null}

        {/* STEP 5: ACTIVATE */}
        {step === 5 ? (
          <div className="onb-form">
            <div className="onb-step-head">
              <span className="entry-badge mono">STEP 5 OF 5</span>
              <h2 className="onb-form-title">Validate &amp; activate Live Dispatch</h2>
              <p className="card-meta">
                DEEPFREEZE will run the real Monte Carlo <code>RiskEngine</code> and Hungarian{" "}
                <code>AllocationEngine</code> on your actual fleet—zero synthetic data mixed in.
              </p>
            </div>

            <div className="summary-cards">
              <div className="summary-card">
                <span className="card-meta">Organisation</span>
                <strong style={{ fontSize: "16px" }}>{session?.org?.company_name}</strong>
                <span className="card-meta mono">{session?.org?.org_id}</span>
              </div>
              <div className="summary-card">
                <span className="card-meta">Facilities Ready</span>
                <strong className="mono" style={{ fontSize: "20px" }}>
                  {facilities.filter((f) => f.operational).length} / {facilities.length}
                </strong>
                <span className="card-meta">Operational cold hubs</span>
              </div>
              <div className="summary-card">
                <span className="card-meta">Shipments Loaded</span>
                <strong className="mono" style={{ fontSize: "20px" }}>
                  {shipments.length}
                </strong>
                <span className="card-meta">
                  {shipments.filter((s) => s.sensor_status === "DISCONNECTED").length} missing sensor
                </span>
              </div>
            </div>

            <div className="onb-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStep(4)}>
                <ArrowLeft size={14} />
                Back
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={handleActivate}>
                <Rocket size={15} />
                {busy ? "Running Risk & Allocation..." : "Activate Live Operations Dashboard"}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
