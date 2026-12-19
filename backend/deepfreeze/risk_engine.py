"""Uncertainty-aware Monte Carlo Risk Engine for cold-chain shipments.

This module intentionally ignores `shipment.ground_truth` and operates purely on
noisy/incomplete telemetry observations and public cargo specifications.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from deepfreeze.models import (
    PredictionValidationReport,
    RiskAssessment,
    RiskTrajectoryPoint,
    SensorStatus,
    Shipment,
    StratumPredictionMetrics,
)
from deepfreeze.simulator import (
    CARGO_SPECS,
    generate_scenario,
    simulate_ground_truth_horizon,
    thermostat_step,
)


@dataclass
class MonteCarloRollout:
    """Risk assessment bundled with raw first-passage breach times for downstream rescue eval."""

    assessment: RiskAssessment
    breach_times_min: np.ndarray


class RiskEngine:
    """Predictive Monte Carlo temperature and breach-probability estimator."""

    def __init__(
        self,
        horizon_min: float = 120.0,
        step_min: float = 5.0,
        num_simulations: int = 600,
        uncertainty_aware: bool = True,
    ) -> None:
        self.horizon_min = horizon_min
        self.step_min = step_min
        self.num_simulations = num_simulations
        self.uncertainty_aware = uncertainty_aware

    def _infer_thermal_belief(
        self, shipment: Shipment
    ) -> tuple[float, float, float, float, float]:
        """Infer (est_temp, temp_std, est_slope, inferred_health, health_std) from telemetry."""
        spec = CARGO_SPECS[shipment.cargo_type]
        valid = sorted(
            [
                (r.timestamp_min, r.observed_temp_c)
                for r in shipment.telemetry_history
                if r.observed_temp_c is not None
            ],
            key=lambda item: item[0],
        )

        noise_std = max(0.15, shipment.sensor_noise_std_c)
        if not valid:
            staleness = max(shipment.sensor_staleness_min, 30.0)
            est_temp = shipment.target_temp_c + 1.2
            temp_std = float(np.sqrt(noise_std**2 + (0.06 * staleness) ** 2 + 0.6**2))
            return est_temp, temp_std, 0.08, 0.55, 0.30

        times = np.array([pt[0] for pt in valid], dtype=float)
        temps = np.array([pt[1] for pt in valid], dtype=float)
        last_t = float(times[-1])
        last_y = float(temps[-1])
        staleness = max(shipment.sensor_staleness_min, max(0.0, -last_t))

        # Exponentially recency-weighted regression emphasizing recent fault onsets
        if len(valid) >= 2 and (times[-1] - times[0]) >= 4.0:
            decay_tau = 16.0 if shipment.sensor_status == SensorStatus.NOISY else 7.5
            weights = np.exp((times - last_t) / decay_tau)
            t_mean = float(np.average(times, weights=weights))
            y_mean = float(np.average(temps, weights=weights))
            denom = float(np.sum(weights * (times - t_mean) ** 2))
            raw_slope = (
                float(np.sum(weights * (times - t_mean) * (temps - y_mean)) / denom)
                if denom > 1e-6
                else 0.0
            )
            span = max(5.0, float(times[-1] - times[0]))
            shrinkage = 1.0 / (1.0 + (2.0 * noise_std**2) / (span * 0.55))
            est_slope = float(np.clip(raw_slope * shrinkage, -0.35, 1.1))
            smoothed_last = float(y_mean + est_slope * (last_t - t_mean))
            # Kalman-inspired trust weight: high sensor noise leans on smoothed trend
            alpha = 0.70 / (1.0 + 1.8 * (noise_std**2))
            anchor_temp = alpha * last_y + (1.0 - alpha) * smoothed_last
        else:
            est_slope = 0.0
            anchor_temp = last_y

        # Passive heating rate used as a physical anchor when sensor goes dark
        passive_rate = spec.nominal_insulation_rate * max(
            0.0, shipment.ambient_temp_c - anchor_temp
        )
        # Deterministic ablation disables blind-drift & uncertainty inflation on sensor outages
        if self.uncertainty_aware:
            blind_drift_bias = 0.10 * passive_rate * staleness if staleness > 0 else 0.0
            est_current_temp = anchor_temp + est_slope * staleness + blind_drift_bias
            obs_precision_var = (noise_std**2) / max(1.0, min(len(valid), 4) * 0.65)
            staleness_var = (0.048 * staleness) ** 2
            model_var = 0.18**2
            temp_std = float(np.sqrt(obs_precision_var + staleness_var + model_var))
        else:
            est_current_temp = anchor_temp
            temp_std = 0.15

        # Infer latent cooling health from observed warming rate and offset above target
        excess_above_target = max(0.0, est_current_temp - shipment.target_temp_c)
        implied_cooling = max(0.0, passive_rate - est_slope)
        if est_slope <= 0.008 and excess_above_target < 0.45:
            inferred_health = 0.86
            base_health_std = 0.22
        else:
            health_from_rate = implied_cooling / max(0.12, spec.nominal_cooling_power)
            temp_penalty = min(0.45, excess_above_target * 0.14)
            inferred_health = float(np.clip(health_from_rate - temp_penalty, 0.05, 0.84))
            base_health_std = 0.28

        health_std = base_health_std
        if self.uncertainty_aware:
            if shipment.sensor_status == SensorStatus.NOISY:
                health_std = max(base_health_std, 0.22 if inferred_health > 0.82 else 0.28)
            elif shipment.sensor_status == SensorStatus.DISCONNECTED:
                health_std = float(np.clip(base_health_std + 0.10 + 0.006 * staleness, 0.24, 0.40))
        else:
            health_std = 0.03
            est_slope = est_slope if shipment.sensor_status != SensorStatus.DISCONNECTED else 0.0

        return est_current_temp, temp_std, est_slope, inferred_health, health_std

    def assess_with_rollout(
        self,
        shipment: Shipment,
        seed: int | None = None,
    ) -> MonteCarloRollout:
        """Run Monte Carlo temperature rollout and return risk metrics + breach times."""
        rng = np.random.default_rng(
            seed if seed is not None else abs(hash(shipment.shipment_id)) % (2**31)
        )
        spec = CARGO_SPECS[shipment.cargo_type]
        est_temp, temp_std, est_slope, inferred_health, health_std = (
            self._infer_thermal_belief(shipment)
        )

        n = self.num_simulations
        num_steps = int(np.ceil(self.horizon_min / self.step_min))
        minutes = np.arange(0, num_steps + 1, dtype=float) * self.step_min

        # Sample initial states and uncertain physical parameters across MC ensemble
        temps = np.zeros((n, num_steps + 1), dtype=float)
        temps[:, 0] = rng.normal(est_temp, temp_std, size=n)

        k_samples = np.clip(
            rng.normal(spec.nominal_insulation_rate, 0.0018, size=n),
            0.002,
            0.025,
        )
        cool_power_samples = np.clip(
            rng.normal(spec.nominal_cooling_power, 0.04, size=n),
            0.15,
            0.80,
        )
        health = np.clip(rng.normal(inferred_health, health_std, size=n), 0.0, 1.0)
        # Model continuous latent mechanical degradation across fleet uncertainty prior
        cont_degrade_rate = np.where(
            health < 0.78,
            rng.uniform(0.001, 0.008, size=n),
            rng.uniform(0.0, 0.0025, size=n),
        )
        degrade_prob = np.where(health < 0.75, 0.08, 0.015)

        breach_times = np.full(n, np.inf, dtype=float)
        already_breached = (temps[:, 0] < shipment.min_temp_c) | (
            temps[:, 0] > shipment.max_temp_c
        )
        breach_times[already_breached] = 0.0

        worsening_mask = rng.random(size=(n, num_steps)) < degrade_prob[:, None]
        health_drops = rng.uniform(0.04, 0.14, size=(n, num_steps))
        step_noise = rng.normal(
            0.0, 0.065 * np.sqrt(self.step_min), size=(n, num_steps)
        )

        for step_idx in range(1, num_steps + 1):
            col_idx = step_idx - 1
            health = np.where(
                worsening_mask[:, col_idx],
                np.maximum(0.0, health - health_drops[:, col_idx]),
                np.maximum(0.0, health - cont_degrade_rate * self.step_min),
            )
            next_t = thermostat_step(
                temp_c=temps[:, col_idx],
                ambient_temp_c=shipment.ambient_temp_c,
                target_temp_c=shipment.target_temp_c,
                cooling_health=health,
                insulation_loss_rate=k_samples,
                cooling_power_c_per_min=cool_power_samples,
                dt_min=self.step_min,
            )
            next_t = next_t + step_noise[:, col_idx]
            temps[:, step_idx] = next_t

            newly_breached = np.isinf(breach_times) & (
                (next_t < shipment.min_temp_c) | (next_t > shipment.max_temp_c)
            )
            breach_times[newly_breached] = minutes[step_idx]

        # Build trajectory summary for visualization and downstream auditing in vectorized passes
        p10_all, p50_all, p90_all = np.percentile(temps, [10, 50, 90], axis=0)
        breach_probs_all = np.mean(breach_times[:, None] <= minutes[None, :], axis=0)
        trajectory: list[RiskTrajectoryPoint] = [
            RiskTrajectoryPoint(
                minute=float(minute),
                p10_temp_c=round(float(p10_all[idx]), 2),
                p50_temp_c=round(float(p50_all[idx]), 2),
                p90_temp_c=round(float(p90_all[idx]), 2),
                breach_prob_by_minute=round(float(breach_probs_all[idx]), 4),
            )
            for idx, minute in enumerate(minutes)
        ]

        eval_window = min(self.horizon_min, shipment.eta_destination_min)
        breach_prob = float(np.mean(breach_times <= eval_window))

        breaching_mask = np.isfinite(breach_times) & (breach_times <= self.horizon_min)
        if np.any(breaching_mask):
            b_vals = breach_times[breaching_mask]
            ttb_p10 = round(float(np.percentile(b_vals, 10)), 1)
            ttb_p50 = round(float(np.percentile(b_vals, 50)), 1)
            ttb_p90 = round(float(np.percentile(b_vals, 90)), 1)
        else:
            ttb_p10 = ttb_p50 = ttb_p90 = None

        # Confidence reflects sensor freshness, low observation noise, and tight MC spread
        band_width = max(1.0, shipment.max_temp_c - shipment.min_temp_c)
        spread_at_30 = float(
            np.percentile(temps[:, min(6, num_steps)], 90)
            - np.percentile(temps[:, min(6, num_steps)], 10)
        )
        freshness_factor = np.exp(-shipment.sensor_staleness_min / 28.0)
        noise_factor = 1.0 / (1.0 + 0.45 * shipment.sensor_noise_std_c)
        spread_factor = 1.0 / (1.0 + (spread_at_30 / (band_width * 0.9)))
        confidence = float(
            np.clip(
                0.40 * freshness_factor + 0.30 * noise_factor + 0.30 * spread_factor,
                0.15,
                0.98,
            )
        )

        if breach_prob >= 0.70 or (ttb_p50 is not None and ttb_p50 <= 20.0 and breach_prob >= 0.45):
            tier = "CRITICAL"
        elif breach_prob >= 0.40:
            tier = "HIGH"
        elif breach_prob >= 0.15:
            tier = "MODERATE"
        else:
            tier = "LOW"

        # Expected loss scales with breach probability and priority-weighted spoilage severity
        severity_factor = 0.85 + 0.03 * shipment.priority
        expected_loss = float(breach_prob * shipment.cargo_value_usd * min(1.0, severity_factor))

        ttb_note = (
            f"TTB range {ttb_p10:.0f}-{ttb_p90:.0f}m (median {ttb_p50:.0f}m)"
            if ttb_p50 is not None
            else "No breach expected within horizon"
        )
        sensor_note = (
            f"sensor {shipment.sensor_status.value.lower()}"
            + (
                f" (stale {shipment.sensor_staleness_min:.0f}m)"
                if shipment.sensor_staleness_min > 0
                else ""
            )
        )
        reasoning = (
            f"Est {est_temp:.1f}C (+/-{temp_std:.1f}C), slope {est_slope:+.2f}C/m, "
            f"{sensor_note}; {breach_prob * 100:.0f}% breach risk before ETA; {ttb_note}."
        )

        assessment = RiskAssessment(
            shipment_id=shipment.shipment_id,
            estimated_current_temp_c=round(est_temp, 2),
            current_temp_uncertainty_std_c=round(temp_std, 2),
            estimated_warming_rate_c_per_min=round(est_slope, 4),
            breach_probability=round(breach_prob, 4),
            time_to_breach_p10_min=ttb_p10,
            time_to_breach_p50_min=ttb_p50,
            time_to_breach_p90_min=ttb_p90,
            confidence_score=round(confidence, 3),
            risk_tier=tier,
            expected_unrescued_loss_usd=round(expected_loss, 2),
            trajectory=trajectory,
            reasoning=reasoning,
        )
        return MonteCarloRollout(assessment=assessment, breach_times_min=breach_times)

    def assess_shipment(
        self, shipment: Shipment, seed: int | None = None
    ) -> RiskAssessment:
        """Assess a single shipment and return its probabilistic RiskAssessment."""
        return self.assess_with_rollout(shipment, seed=seed).assessment

    def evaluate_rescue_breach_probability(
        self,
        rollout: MonteCarloRollout,
        travel_time_min: float,
        facility_reliability: float = 0.98,
        seed: int = 101,
    ) -> float:
        """Compute probability of thermal breach prior to arriving & stabilizing at facility."""
        rng = np.random.default_rng(seed)
        travel_jitter = max(1.5, 0.12 * travel_time_min)
        arrival_samples = np.maximum(
            1.5,
            rng.normal(travel_time_min, travel_jitter, size=len(rollout.breach_times_min)),
        )
        en_route_breach = float(np.mean(rollout.breach_times_min <= arrival_samples))
        post_dock_residual = (1.0 - facility_reliability) * 0.12
        combined = 1.0 - (1.0 - en_route_breach) * (1.0 - post_dock_residual)
        return float(np.clip(combined, 0.0, 1.0))


def validate_prediction_calibration(
    seeds: list[int] | None = None,
    num_shipments: int = 12,
    num_simulations: int = 300,
) -> PredictionValidationReport:
    """Measure empirical MAE, Brier score, and P10-P90 coverage against hidden ground truth."""
    eval_seeds = seeds or list(range(42, 67))
    engine = RiskEngine(num_simulations=num_simulations)

    abs_curr_errs: list[float] = []
    abs_horizon_errs: list[float] = []
    briers: list[float] = []
    covered: list[float] = []
    nominal_briers: list[float] = []
    disc_briers: list[float] = []
    disc_errs: list[float] = []

    strata_buckets: dict[str, dict[str, list[float]]] = {
        "Mild ambient (<=30 C)": {"brier": [], "mae": [], "cov": []},
        "Warm ambient (30-33 C)": {"brier": [], "mae": [], "cov": []},
        "Hot ambient (>33 C)": {"brier": [], "mae": [], "cov": []},
    }

    for seed in eval_seeds:
        scenario = generate_scenario(seed=seed, num_shipments=num_shipments)
        gt_rng = np.random.default_rng(seed * 997 + 13)
        for idx, shipment in enumerate(scenario.shipments):
            if shipment.ground_truth is None:
                continue
            assessment = engine.assess_shipment(shipment, seed=seed * 100 + idx)

            # Compare estimated current temp vs true temp
            curr_err = abs(assessment.estimated_current_temp_c - shipment.ground_truth.true_temp_c)
            abs_curr_errs.append(curr_err)

            # Compare horizon forecast (t=30m) and destination breach calibration vs true physics
            horizon_check_min = 30.0
            _, _, true_30_temp, _ = simulate_ground_truth_horizon(
                shipment, horizon_check_min, gt_rng
            )
            pt_30 = next(
                (pt for pt in assessment.trajectory if abs(pt.minute - horizon_check_min) < 1e-6),
                assessment.trajectory[min(6, len(assessment.trajectory) - 1)],
            )
            h_err = abs(pt_30.p50_temp_c - true_30_temp)
            is_cov = 1.0 if (pt_30.p10_temp_c <= true_30_temp <= pt_30.p90_temp_c) else 0.0
            abs_horizon_errs.append(h_err)
            covered.append(is_cov)

            # Compare breach probability vs ground-truth outcome over ETA window
            actual_breached, _, _, _ = simulate_ground_truth_horizon(
                shipment, min(engine.horizon_min, shipment.eta_destination_min), gt_rng
            )
            brier = (assessment.breach_probability - (1.0 if actual_breached else 0.0)) ** 2
            briers.append(brier)

            if shipment.sensor_status == SensorStatus.NOMINAL:
                nominal_briers.append(brier)
            elif shipment.sensor_status == SensorStatus.DISCONNECTED:
                disc_briers.append(brier)
                disc_errs.append(curr_err)

            if shipment.ambient_temp_c <= 30.0:
                key = "Mild ambient (<=30 C)"
            elif shipment.ambient_temp_c <= 33.0:
                key = "Warm ambient (30-33 C)"
            else:
                key = "Hot ambient (>33 C)"
            strata_buckets[key]["brier"].append(brier)
            strata_buckets[key]["mae"].append(h_err)
            strata_buckets[key]["cov"].append(is_cov)

    ambient_strata = [
        StratumPredictionMetrics(
            stratum=label,
            sample_count=len(vals["brier"]),
            brier_score=round(float(np.mean(vals["brier"])), 4) if vals["brier"] else 0.0,
            mae_horizon_temp_c=round(float(np.mean(vals["mae"])), 3) if vals["mae"] else 0.0,
            interval_coverage_80pct=round(float(np.mean(vals["cov"])), 3) if vals["cov"] else 0.0,
        )
        for label, vals in strata_buckets.items()
    ]

    return PredictionValidationReport(
        sample_count=len(briers),
        mae_current_temp_c=round(float(np.mean(abs_curr_errs)) if abs_curr_errs else 0.0, 3),
        mae_horizon_temp_c=round(float(np.mean(abs_horizon_errs)) if abs_horizon_errs else 0.0, 3),
        brier_score=round(float(np.mean(briers)) if briers else 0.0, 4),
        interval_coverage_80pct=round(float(np.mean(covered)) if covered else 0.0, 3),
        nominal_brier=round(float(np.mean(nominal_briers)) if nominal_briers else 0.0, 4),
        disconnected_brier=round(float(np.mean(disc_briers)) if disc_briers else 0.0, 4),
        disconnected_mae_c=round(float(np.mean(disc_errs)) if disc_errs else 0.0, 3),
        ambient_strata=ambient_strata,
    )
