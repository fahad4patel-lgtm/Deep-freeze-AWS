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
};
