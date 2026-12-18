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
  triggerDisruption: (scenarioId, event) =>
    request(`/scenarios/${encodeURIComponent(scenarioId)}/disrupt`, {
      method: "POST",
      body: JSON.stringify(event),
    }),
  compareOnScenario: (scenarioId) =>
    request(`/scenarios/${encodeURIComponent(scenarioId)}/compare`, {
      method: "POST",
    }),
  getLatestBenchmark: () => request("/benchmarks/latest"),
  runBenchmark: (seeds = [42, 43, 44, 45, 46, 47, 48, 49, 50, 51]) =>
    request("/benchmarks/run", {
      method: "POST",
      body: JSON.stringify({ seeds, num_shipments: 12, num_simulations: 400 }),
    }),
};
