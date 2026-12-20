const API_BASE =
  (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "") || "/api";

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  if (!response.ok) {
    const text = await response.text();
    let detail = text;
    try {
      const parsed = JSON.parse(text);
      detail = parsed.detail || text;
    } catch {
      // keep raw text
    }
    throw new Error(detail || `Request failed (${response.status})`);
  }
  return response.json();
}

export const api = {
  health: () => request("/health"),
  generateScenario: (seed = 42, numShipments = 12) =>
    request("/scenarios/generate", {
      method: "POST",
      body: JSON.stringify({ seed, num_shipments: numShipments }),
    }),
  commitRescue: (scenarioId, shipmentId) =>
    request(`/scenarios/${encodeURIComponent(scenarioId)}/commit`, {
      method: "POST",
      body: JSON.stringify({ shipment_id: shipmentId }),
    }),
  stepScenario: (scenarioId, dtMin = 5.0) =>
    request(`/scenarios/${encodeURIComponent(scenarioId)}/step`, {
      method: "POST",
      body: JSON.stringify({ dt_min: dtMin }),
    }),
  triggerDisruption: (scenarioId, event) =>
    request(`/scenarios/${encodeURIComponent(scenarioId)}/disrupt`, {
      method: "POST",
      body: JSON.stringify(event),
    }),
  applyWhatIf: (scenarioId, adjustment) =>
    request(`/scenarios/${encodeURIComponent(scenarioId)}/whatif`, {
      method: "POST",
      body: JSON.stringify(adjustment),
    }),
  getReplay: (scenarioId) =>
    request(`/scenarios/${encodeURIComponent(scenarioId)}/replay`),
  compareOnScenario: (scenarioId) =>
    request(`/scenarios/${encodeURIComponent(scenarioId)}/compare`, {
      method: "POST",
    }),
  getLatestBenchmark: () => request("/benchmarks/latest"),
  runBenchmark: (seeds = Array.from({ length: 50 }, (_, i) => 42 + i)) =>
    request("/benchmarks/run", {
      method: "POST",
      body: JSON.stringify({
        seeds,
        num_shipments: 12,
        num_simulations: seeds.length > 50 ? 150 : 300,
      }),
    }),
  getCalibration: () => request("/validation/calibration"),

  // Multi-Organisation Onboarding & Authenticated Customer Operations
  registerOrg: (payload) =>
    request("/orgs/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  loginOrg: (email, password) =>
    request("/orgs/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  getOrg: (orgId, token) =>
    request(`/orgs/${encodeURIComponent(orgId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  listOrgFacilities: (orgId, token) =>
    request(`/orgs/${encodeURIComponent(orgId)}/facilities`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  createOrgFacility: (orgId, token, payload) =>
    request(`/orgs/${encodeURIComponent(orgId)}/facilities`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    }),
  updateOrgFacility: (orgId, token, facilityId, payload) =>
    request(
      `/orgs/${encodeURIComponent(orgId)}/facilities/${encodeURIComponent(facilityId)}`,
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      }
    ),
  listOrgShipments: (orgId, token) =>
    request(`/orgs/${encodeURIComponent(orgId)}/shipments`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  createOrgShipment: (orgId, token, payload) =>
    request(`/orgs/${encodeURIComponent(orgId)}/shipments`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    }),
  importOrgShipmentsCsv: (orgId, token, csvText, columnMapping = {}) =>
    request(`/orgs/${encodeURIComponent(orgId)}/shipments/import-csv`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ csv_text: csvText, column_mapping: columnMapping }),
    }),
  ingestOrgTelemetry: (orgId, token, payload) =>
    request(`/orgs/${encodeURIComponent(orgId)}/telemetry`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    }),
  importOrgTelemetryCsv: (orgId, token, csvText) =>
    request(`/orgs/${encodeURIComponent(orgId)}/telemetry/import-csv`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ csv_text: csvText }),
    }),
  activateOrg: (orgId, token) =>
    request(`/orgs/${encodeURIComponent(orgId)}/activate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }),
  getOrgWorkspace: (orgId, token) =>
    request(`/orgs/${encodeURIComponent(orgId)}/workspace`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  commitOrgRescue: (orgId, token, shipmentId) =>
    request(`/orgs/${encodeURIComponent(orgId)}/commit`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ shipment_id: shipmentId }),
    }),

  // Winter-Only Cargo Protection & Commodity Intelligence
  listWinterCommodities: () => request("/winter/commodities"),
  addWinterCommodity: (profile) =>
    request("/winter/commodities", {
      method: "POST",
      body: JSON.stringify(profile),
    }),
  listWinterScenarios: () => request("/winter/scenarios"),
  runWinterScenario: (presetId, seed = 42) =>
    request("/winter/scenarios/run", {
      method: "POST",
      body: JSON.stringify({ preset_id: presetId, seed }),
    }),
  runWinterBenchmark: () =>
    request("/winter/benchmarks/run", { method: "POST" }),
};

export const API_BASE_URL = API_BASE;
