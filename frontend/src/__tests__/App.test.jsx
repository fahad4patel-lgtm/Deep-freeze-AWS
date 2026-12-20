import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { api } from "../api";

function makeBundle(overrides = {}) {
  const scenario = {
    scenario_id: "SCN-SEED-42",
    seed: 42,
    name: "Test Scenario",
    description: "Cold-chain crisis",
    region_center: { lat: 41.88, lon: -87.92 },
    shipments: [
      {
        shipment_id: "SHP-001",
        name: "Biologics #1",
        cargo_type: "BIOLOGICS_CHILLED",
        location: { lat: 41.9, lon: -88.0 },
        destination: { lat: 39.76, lon: -86.15 },
        eta_destination_min: 120.0,
        speed_kmh: 65.0,
        min_temp_c: 2.0,
        max_temp_c: 6.0,
        target_temp_c: 4.0,
        cargo_value_usd: 420000,
        priority: 5,
        sensor_status: "DISCONNECTED",
        sensor_noise_std_c: 0.25,
        sensor_staleness_min: 15.0,
        ambient_temp_c: 32.0,
        telemetry_history: [
          { timestamp_min: -30, observed_temp_c: 4.0 },
          { timestamp_min: -20, observed_temp_c: 4.6 },
          { timestamp_min: -10, observed_temp_c: null },
          { timestamp_min: 0, observed_temp_c: null },
        ],
      },
      {
        shipment_id: "SHP-002",
        name: "Perishables #2",
        cargo_type: "FRESH_PERISHABLES",
        location: { lat: 41.7, lon: -87.7 },
        destination: { lat: 42.33, lon: -83.04 },
        eta_destination_min: 110.0,
        speed_kmh: 68.0,
        min_temp_c: 0.0,
        max_temp_c: 4.0,
        target_temp_c: 2.0,
        cargo_value_usd: 45000,
        priority: 2,
        sensor_status: "NOMINAL",
        sensor_noise_std_c: 0.2,
        sensor_staleness_min: 0.0,
        ambient_temp_c: 29.0,
        telemetry_history: [
          { timestamp_min: -30, observed_temp_c: 2.0 },
          { timestamp_min: 0, observed_temp_c: 2.1 },
        ],
      },
    ],
    facilities: [
      {
        facility_id: "FAC-ORD-BIO",
        name: "O'Hare AeroBio ColdVault",
        location: { lat: 41.97, lon: -87.91 },
        supported_cargo_types: ["BIOLOGICS_CHILLED", "FRESH_PERISHABLES"],
        min_storage_temp_c: -2.0,
        max_storage_temp_c: 10.0,
        total_capacity: 4,
        occupied_capacity: 2,
        operational: true,
        handling_cost_usd: 1800,
        cooling_reliability: 0.99,
      },
      {
        facility_id: "FAC-WKN-CRYO",
        name: "Waukegan CryoMed North",
        location: { lat: 42.34, lon: -87.86 },
        supported_cargo_types: ["BIOLOGICS_CHILLED"],
        min_storage_temp_c: -30.0,
        max_storage_temp_c: 10.0,
        total_capacity: 3,
        occupied_capacity: 1,
        operational: true,
        handling_cost_usd: 1500,
        cooling_reliability: 0.98,
      },
    ],
  };

  const assessments = [
    {
      shipment_id: "SHP-001",
      estimated_current_temp_c: 5.1,
      current_temp_uncertainty_std_c: 0.85,
      estimated_warming_rate_c_per_min: 0.08,
      breach_probability: 0.88,
      time_to_breach_p10_min: 14.0,
      time_to_breach_p50_min: 22.0,
      time_to_breach_p90_min: 32.0,
      confidence_score: 0.62,
      risk_tier: "CRITICAL",
      expected_unrescued_loss_usd: 369600,
      trajectory: [
        { minute: 0, p10_temp_c: 4.3, p50_temp_c: 5.1, p90_temp_c: 5.9, breach_prob_by_minute: 0.05 },
        { minute: 30, p10_temp_c: 5.4, p50_temp_c: 6.4, p90_temp_c: 7.5, breach_prob_by_minute: 0.72 },
        { minute: 60, p10_temp_c: 6.5, p50_temp_c: 7.8, p90_temp_c: 9.1, breach_prob_by_minute: 0.94 },
      ],
      reasoning: "Stale signal drift with high breach risk.",
    },
    {
      shipment_id: "SHP-002",
      estimated_current_temp_c: 2.1,
      current_temp_uncertainty_std_c: 0.22,
      estimated_warming_rate_c_per_min: 0.01,
      breach_probability: 0.04,
      time_to_breach_p10_min: null,
      time_to_breach_p50_min: null,
      time_to_breach_p90_min: null,
      confidence_score: 0.94,
      risk_tier: "LOW",
      expected_unrescued_loss_usd: 1500,
      trajectory: [
        { minute: 0, p10_temp_c: 1.9, p50_temp_c: 2.1, p90_temp_c: 2.3, breach_prob_by_minute: 0.0 },
        { minute: 60, p10_temp_c: 1.9, p50_temp_c: 2.2, p90_temp_c: 2.5, breach_prob_by_minute: 0.03 },
      ],
      reasoning: "Nominal telemetry.",
    },
  ];

  const plan = {
    plan_id: "PLN-TEST01",
    strategy_name: "DEEPFREEZE Min-Cost",
    assignments: [
      {
        shipment_id: "SHP-001",
        action: "RESCUE",
        state: "PENDING",
        primary_facility_id: "FAC-ORD-BIO",
        backup_facility_id: "FAC-WKN-CRYO",
        backup_has_spare_capacity: true,
        travel_time_min: 11.0,
        breach_prob_before_arrival: 0.08,
        breach_prob_unrescued: 0.88,
        expected_loss_usd: 33600,
        intervention_cost_usd: 1998,
        expected_net_savings_usd: 334002,
        rationale: "Divert to O'Hare.",
        explanation: {
          priority_reason: "Priority P5 biologics valued at $420k.",
          selection_reason: "Selected O'Hare AeroBio ColdVault (11m drive).",
          alternatives_considered: [
            {
              facility_id: "FAC-ORD-BIO",
              facility_name: "O'Hare AeroBio ColdVault",
              status: "SELECTED",
              travel_time_min: 11.0,
              expected_total_cost_usd: 35598,
              rejection_reason: "Globally optimal min-cost rescue assignment.",
            },
          ],
          active_constraints: ["Strict bay capacity cap"],
          failure_contingency: "Contingency backup: Waukegan CryoMed North (open spare bay).",
          reversal_conditions: "Reassigns if O'Hare loses power.",
          sensor_policy_note: "Telemetry offline for 15m: physical drift prior applied.",
        },
      },
      {
        shipment_id: "SHP-002",
        action: "CONTINUE_ROUTE",
        state: "PENDING",
        primary_facility_id: null,
        backup_facility_id: "FAC-ORD-BIO",
        backup_has_spare_capacity: false,
        travel_time_min: null,
        breach_prob_before_arrival: 0.04,
        breach_prob_unrescued: 0.04,
        expected_loss_usd: 1500,
        intervention_cost_usd: 0,
        expected_net_savings_usd: 0,
        rationale: "Healthy outlook.",
        explanation: null,
      },
    ],
    total_expected_loss_usd: 35100,
    total_intervention_cost_usd: 1998,
    total_expected_savings_usd: 334002,
    rescued_count: 1,
    unassigned_count: 1,
    capacity_conflicts: 0,
    replanning_stability: null,
  };

  return {
    scenario,
    assessments,
    plan,
    updated_at_iso: "2026-12-19T12:00:00Z",
    decision_history: [
      {
        step_index: 0,
        sim_minute: 0,
        trigger: "SCENARIO_INIT",
        summary: "Initial triage complete.",
        affected_shipments: ["SHP-001"],
        preserved_commitments: 0,
        replanning_stability: 1.0,
        rescued_count: 1,
        capacity_conflicts: 0,
      },
    ],
    replay_frames: [
      {
        frame_index: 0,
        sim_minute: 0,
        label: "t+0m Initial Triage",
        trigger: "SCENARIO_INIT",
        is_simulated: true,
        scenario,
        assessments,
        plan,
      },
    ],
    ...overrides,
  };
}

const mockComparison = {
  scenario_id: "SCN-SEED-42",
  outcomes: [
    {
      strategy_name: "DEEPFREEZE Min-Cost",
      total_shipments: 2,
      at_risk_shipments: 1,
      rescued_shipments: 1,
      failed_rescues: 0,
      breach_incidents: 0,
      total_operational_loss_usd: 1998,
      loss_std_usd: 0,
      loss_ci95_usd: 0,
      rescue_rate_mean: 1.0,
      rescue_rate_ci95: 0,
      capacity_conflicts: 0,
      avg_intervention_time_min: 11.0,
      replanning_stability: 1.0,
    },
    {
      strategy_name: "Baseline: Urgency-First Greedy",
      total_shipments: 2,
      at_risk_shipments: 1,
      rescued_shipments: 0,
      failed_rescues: 0,
      breach_incidents: 1,
      total_operational_loss_usd: 369600,
      loss_std_usd: 0,
      loss_ci95_usd: 0,
      rescue_rate_mean: 0.0,
      rescue_rate_ci95: 0,
      capacity_conflicts: 0,
      avg_intervention_time_min: 0.0,
      replanning_stability: 1.0,
    },
  ],
  plans: [],
};

const mockBenchmark = {
  benchmark_id: "BMK-TEST50",
  seeds: Array.from({ length: 50 }, (_, i) => 42 + i),
  scenarios_evaluated: 50,
  outcomes: [
    {
      strategy_name: "DEEPFREEZE Min-Cost",
      total_shipments: 600,
      at_risk_shipments: 420,
      rescued_shipments: 244,
      failed_rescues: 31,
      breach_incidents: 257,
      total_operational_loss_usd: 59242096,
      loss_std_usd: 450000,
      loss_ci95_usd: 124735,
      rescue_rate_mean: 0.58,
      rescue_rate_ci95: 0.04,
      capacity_conflicts: 0,
      avg_intervention_time_min: 22.8,
      replanning_stability: 0.868,
    },
    {
      strategy_name: "Baseline: Urgency-First Greedy",
      total_shipments: 600,
      at_risk_shipments: 420,
      rescued_shipments: 110,
      failed_rescues: 12,
      breach_incidents: 366,
      total_operational_loss_usd: 97449775,
      loss_std_usd: 510000,
      loss_ci95_usd: 141366,
      rescue_rate_mean: 0.26,
      rescue_rate_ci95: 0.03,
      capacity_conflicts: 0,
      avg_intervention_time_min: 18.6,
      replanning_stability: 0.943,
    },
  ],
  prediction_validation: {
    sample_count: 240,
    mae_current_temp_c: 0.42,
    mae_horizon_temp_c: 0.78,
    brier_score: 0.092,
    interval_coverage_80pct: 0.81,
    nominal_brier: 0.061,
    disconnected_brier: 0.148,
    disconnected_mae_c: 0.68,
    ambient_strata: [
      {
        stratum: "Warm ambient (30-33 C)",
        sample_count: 100,
        brier_score: 0.09,
        mae_horizon_temp_c: 0.75,
        interval_coverage_80pct: 0.82,
      },
    ],
  },
  regime_breakdown: [],
  ablations: [
    {
      variant_name: "Full DEEPFREEZE",
      description: "Full system",
      rescued_shipments: 75,
      breach_incidents: 72,
      total_operational_loss_usd: 16500000,
      capacity_conflicts: 0,
      replanning_stability: 0.88,
    },
  ],
  failure_cases: [],
  generated_at_iso: "2026-12-19T12:00:00Z",
};

describe("DEEPFREEZE Dashboard", () => {
  beforeEach(() => {
    vi.spyOn(api, "health").mockResolvedValue({
      status: "ok",
      service: "deepfreeze",
      version: "0.1.0",
      storage_backend: "local-file",
      runtime: "uvicorn-local",
      reports_bucket: "local",
      region: "local",
    });
    vi.spyOn(api, "generateScenario").mockResolvedValue(makeBundle());
    vi.spyOn(api, "compareOnScenario").mockResolvedValue(mockComparison);
    vi.spyOn(api, "getLatestBenchmark").mockResolvedValue(mockBenchmark);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders dashboard with signal-gap explainability and lets operator commit a rescue", async () => {
    const committedBundle = makeBundle();
    committedBundle.plan.assignments[0].state = "COMMITTED";
    const commitSpy = vi.spyOn(api, "commitRescue").mockResolvedValue(committedBundle);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Time before spoilage/i)).toBeInTheDocument();
    });

    expect(screen.getAllByText(/Signal gap \(15m\)/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Why This Decision/i)).toBeInTheDocument();

    const commitBtn = screen.getByRole("button", { name: /Dispatch & Commit Rescue/i });
    fireEvent.click(commitBtn);

    await waitFor(() => {
      expect(commitSpy).toHaveBeenCalledWith("SCN-SEED-42", "SHP-001");
      expect(screen.getByRole("button", { name: /Rescue Committed/i })).toBeInTheDocument();
    });
  });

  it("supports interactive map selection, tab navigation, benchmark display, and AWS tab", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Select SHP-002" })).toBeInTheDocument();
    });

    // Click SHP-002 directly on SVG map
    fireEvent.click(screen.getByRole("button", { name: "Select SHP-002" }));
    await waitFor(() => {
      expect(screen.getByText(/Continue to Planned Destination/i)).toBeInTheDocument();
    });

    // Switch to Hub Capacity tab
    fireEvent.click(screen.getByRole("tab", { name: /Hub Capacity/i }));
    expect(screen.getByText(/Incident & Replanning Decision History/i)).toBeInTheDocument();

    // Switch to Compare & Validation tab
    fireEvent.click(screen.getByRole("tab", { name: /Compare & Validation/i }));
    expect(screen.getByText(/Controlled Ablation Study/i)).toBeInTheDocument();
    expect(screen.getByText(/Prediction Calibration & Outage Accuracy/i)).toBeInTheDocument();

    // Switch to AWS Architecture tab
    fireEvent.click(screen.getByRole("tab", { name: /AWS Architecture/i }));
    expect(screen.getByText(/AWS Serverless & Cloud Architecture/i)).toBeInTheDocument();
    expect(screen.getByText(/uvicorn-local/i)).toBeInTheDocument();
  });

  it("renders recoverable error state when initial scenario load fails", async () => {
    vi.spyOn(api, "generateScenario").mockRejectedValueOnce(new Error("API Down"));

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Could not reach DEEPFREEZE backend service/i)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Retry Connection/i })).toBeInTheDocument();
  });

  it("provides new-operator mission presets, briefing dialog, and dismissible entry portal", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/NEW OPERATOR ENTRY/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Sensor Blackout Storm/i }));
    await waitFor(() => {
      expect(api.generateScenario).toHaveBeenCalledWith(104, 12);
    });

    fireEvent.click(screen.getByRole("button", { name: /System Briefing/i }));
    expect(screen.getByText(/Predictive Cold-Chain Rescue Console/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Enter Live Console/i }));
    fireEvent.click(screen.getByRole("button", { name: /Enter Console/i }));
    expect(screen.queryByText(/NEW OPERATOR ENTRY/i)).not.toBeInTheDocument();
  });
});
