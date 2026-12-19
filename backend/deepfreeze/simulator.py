"""Ground-truth cold-chain thermal simulator and reproducible scenario generator."""

from __future__ import annotations

import copy
import math
from dataclasses import dataclass

import numpy as np

from deepfreeze.models import (
    CargoType,
    DisruptionEvent,
    Facility,
    GeoPoint,
    RescuePlan,
    Scenario,
    SensorStatus,
    Shipment,
    TelemetryReading,
    ThermalDynamics,
    WhatIfAdjustment,
    haversine_km,
)


@dataclass(frozen=True)
class CargoSpec:
    """Public physical & economic baseline profile for a cargo type."""

    min_temp_c: float
    max_temp_c: float
    target_temp_c: float
    min_value_usd: float
    max_value_usd: float
    default_priority: int
    nominal_insulation_rate: float
    nominal_cooling_power: float


CARGO_SPECS: dict[CargoType, CargoSpec] = {
    CargoType.MRNA_ULTRA_COLD: CargoSpec(
        min_temp_c=-25.0,
        max_temp_c=-15.0,
        target_temp_c=-20.0,
        min_value_usd=340_000.0,
        max_value_usd=650_000.0,
        default_priority=5,
        nominal_insulation_rate=0.0042,
        nominal_cooling_power=0.35,
    ),
    CargoType.BIOLOGICS_CHILLED: CargoSpec(
        min_temp_c=2.0,
        max_temp_c=6.0,
        target_temp_c=4.0,
        min_value_usd=210_000.0,
        max_value_usd=440_000.0,
        default_priority=5,
        nominal_insulation_rate=0.0055,
        nominal_cooling_power=0.28,
    ),
    CargoType.VACCINES_REFRIGERATED: CargoSpec(
        min_temp_c=2.0,
        max_temp_c=8.0,
        target_temp_c=4.5,
        min_value_usd=130_000.0,
        max_value_usd=310_000.0,
        default_priority=4,
        nominal_insulation_rate=0.0062,
        nominal_cooling_power=0.30,
    ),
    CargoType.FROZEN_PLASMA: CargoSpec(
        min_temp_c=-30.0,
        max_temp_c=-18.0,
        target_temp_c=-24.0,
        min_value_usd=160_000.0,
        max_value_usd=360_000.0,
        default_priority=4,
        nominal_insulation_rate=0.0044,
        nominal_cooling_power=0.36,
    ),
    CargoType.FRESH_PERISHABLES: CargoSpec(
        min_temp_c=0.0,
        max_temp_c=4.0,
        target_temp_c=2.0,
        min_value_usd=28_000.0,
        max_value_usd=78_000.0,
        default_priority=2,
        nominal_insulation_rate=0.0080,
        nominal_cooling_power=0.34,
    ),
}


def _thermostat_step_scalar(
    temp_c: float,
    ambient_temp_c: float,
    target_temp_c: float,
    cooling_health: float,
    insulation_loss_rate: float,
    cooling_power_c_per_min: float,
    dt_min: float,
) -> float:
    """Fast pure-Python scalar step matching `thermostat_step` physics."""
    heat_gain_per_min = insulation_loss_rate * (ambient_temp_c - temp_c)
    required_cooling = max(0.0, heat_gain_per_min + 0.12 * (temp_c - target_temp_c))
    available_cooling = cooling_health * cooling_power_c_per_min
    actual_cooling = min(available_cooling, required_cooling)
    return temp_c + (heat_gain_per_min - actual_cooling) * dt_min


def thermostat_step(
    temp_c: np.ndarray | float,
    ambient_temp_c: float,
    target_temp_c: float,
    cooling_health: np.ndarray | float,
    insulation_loss_rate: np.ndarray | float,
    cooling_power_c_per_min: np.ndarray | float,
    dt_min: float,
) -> np.ndarray | float:
    """Advance thermal state over dt_min using thermostat-clamped Newton cooling."""
    heat_gain_per_min = insulation_loss_rate * (ambient_temp_c - temp_c)
    required_cooling = np.maximum(
        0.0, heat_gain_per_min + 0.12 * (temp_c - target_temp_c)
    )
    available_cooling = cooling_health * cooling_power_c_per_min
    actual_cooling = np.minimum(available_cooling, required_cooling)
    return temp_c + (heat_gain_per_min - actual_cooling) * dt_min


def simulate_ground_truth_horizon(
    shipment: Shipment,
    duration_min: float,
    rng: np.random.Generator,
    step_min: float = 1.0,
) -> tuple[bool, float | None, float, float]:
    """Simulate true physical temperature trajectory over duration_min.

    Returns (breached, time_to_breach_min, final_temp_c, max_excursion_c).
    """
    if shipment.ground_truth is None:
        raise ValueError(f"Shipment {shipment.shipment_id} has no ground_truth state")

    gt = shipment.ground_truth
    temp = float(gt.true_temp_c)
    health = float(gt.cooling_health)
    elapsed = 0.0
    breached = temp < shipment.min_temp_c or temp > shipment.max_temp_c
    breach_time: float | None = 0.0 if breached else None
    max_excursion = max(
        0.0,
        shipment.min_temp_c - temp,
        temp - shipment.max_temp_c,
    )

    steps = max(1, int(math.ceil(duration_min / step_min)))
    actual_dt = duration_min / steps
    noise_scale = 0.06 * math.sqrt(actual_dt)
    step_noises = rng.normal(0.0, noise_scale, size=steps).tolist()

    for noise_val in step_noises:
        health = max(0.0, health - gt.degradation_rate_per_min * actual_dt)
        next_temp = _thermostat_step_scalar(
            temp_c=temp,
            ambient_temp_c=gt.ambient_temp_c,
            target_temp_c=shipment.target_temp_c,
            cooling_health=health,
            insulation_loss_rate=gt.insulation_loss_rate,
            cooling_power_c_per_min=gt.cooling_power_c_per_min,
            dt_min=actual_dt,
        )
        next_temp += noise_val
        elapsed += actual_dt
        temp = next_temp

        excursion = max(
            0.0,
            shipment.min_temp_c - temp,
            temp - shipment.max_temp_c,
        )
        if excursion > max_excursion:
            max_excursion = excursion
        if not breached and excursion > 0.0:
            breached = True
            breach_time = elapsed

    return breached, breach_time, temp, max_excursion


def _build_facilities(rng: np.random.Generator) -> list[Facility]:
    """Create regional cold-storage hubs across the Chicagoland cold-chain corridor."""
    blueprints = [
        (
            "FAC-ORD-BIO",
            "O'Hare AeroBio ColdVault",
            GeoPoint(lat=41.9742, lon=-87.9073),
            [
                CargoType.MRNA_ULTRA_COLD,
                CargoType.BIOLOGICS_CHILLED,
                CargoType.VACCINES_REFRIGERATED,
                CargoType.FROZEN_PLASMA,
                CargoType.FRESH_PERISHABLES,
            ],
            -32.0,
            10.0,
            4,
            1_800.0,
            0.99,
        ),
        (
            "FAC-JOL-DEPOT",
            "Joliet I-80 ColdCross Terminal",
            GeoPoint(lat=41.5550, lon=-88.0817),
            [
                CargoType.VACCINES_REFRIGERATED,
                CargoType.BIOLOGICS_CHILLED,
                CargoType.FRESH_PERISHABLES,
            ],
            -2.0,
            10.0,
            3,
            1_100.0,
            0.97,
        ),
        (
            "FAC-WKN-CRYO",
            "Waukegan CryoMed North",
            GeoPoint(lat=42.3436, lon=-87.8648),
            [
                CargoType.MRNA_ULTRA_COLD,
                CargoType.FROZEN_PLASMA,
                CargoType.VACCINES_REFRIGERATED,
                CargoType.BIOLOGICS_CHILLED,
            ],
            -32.0,
            10.0,
            3,
            1_550.0,
            0.98,
        ),
        (
            "FAC-HMD-COLD",
            "Hammond I-90 Relay ColdStore",
            GeoPoint(lat=41.6134, lon=-87.5000),
            [
                CargoType.VACCINES_REFRIGERATED,
                CargoType.BIOLOGICS_CHILLED,
                CargoType.FRESH_PERISHABLES,
            ],
            -2.0,
            10.0,
            3,
            950.0,
            0.96,
        ),
        (
            "FAC-AUR-VAULT",
            "Aurora FoxValley FreezePort",
            GeoPoint(lat=41.7606, lon=-88.3201),
            [
                CargoType.MRNA_ULTRA_COLD,
                CargoType.FROZEN_PLASMA,
                CargoType.FRESH_PERISHABLES,
            ],
            -32.0,
            8.0,
            3,
            1_300.0,
            0.97,
        ),
    ]

    facilities: list[Facility] = []
    for (
        fid,
        name,
        loc,
        cargo_types,
        min_t,
        max_t,
        base_cap,
        handling_cost,
        reliability,
    ) in blueprints:
        occupied = int(rng.integers(0, max(1, base_cap - 1)))
        facilities.append(
            Facility(
                facility_id=fid,
                name=name,
                location=loc,
                supported_cargo_types=cargo_types,
                min_storage_temp_c=min_t,
                max_storage_temp_c=max_t,
                total_capacity=base_cap,
                occupied_capacity=occupied,
                operational=True,
                handling_cost_usd=handling_cost,
                cooling_reliability=reliability,
            )
        )

    # Guarantee meaningful aggregate rescue contention without zero capacity
    if sum(f.available_capacity for f in facilities) < 6:
        facilities[0].occupied_capacity = max(0, facilities[0].total_capacity - 2)
        facilities[2].occupied_capacity = max(0, facilities[2].total_capacity - 2)

    return facilities


def _simulate_history(
    target_temp_c: float,
    min_temp_c: float,
    max_temp_c: float,
    ambient_temp_c: float,
    end_health: float,
    insulation_loss_rate: float,
    cooling_power: float,
    sensor_status: SensorStatus,
    noise_std: float,
    staleness_min: float,
    fault_onset_min: float,
    rng: np.random.Generator,
) -> tuple[float, list[TelemetryReading]]:
    """Back-simulate 30 minutes of history with healthy start and recent fault onset."""
    timestamps = [-30.0, -25.0, -20.0, -15.0, -10.0, -5.0, 0.0]
    true_temp = target_temp_c + float(rng.normal(0.0, 0.25))
    true_temps_at_ts: list[float] = []

    for idx, ts in enumerate(timestamps):
        if ts < fault_onset_min:
            health_at_t = 0.96
        else:
            progress = (ts - fault_onset_min) / max(5.0, 0.0 - fault_onset_min)
            health_at_t = 0.96 + (end_health - 0.96) * min(1.0, max(0.0, progress))

        if idx > 0:
            true_temp = float(
                thermostat_step(
                    temp_c=true_temp,
                    ambient_temp_c=ambient_temp_c,
                    target_temp_c=target_temp_c,
                    cooling_health=health_at_t,
                    insulation_loss_rate=insulation_loss_rate,
                    cooling_power_c_per_min=cooling_power,
                    dt_min=5.0,
                )
            ) + float(rng.normal(0.0, 0.09))
            # Advance physically without clamping individual points so slope reflects true physics
        true_temps_at_ts.append(true_temp)

    # Shift history + endpoint uniformly if pre-t=0 drift crossed upper/lower triage margin
    # so shipments begin actionable (inside safe band) while preserving physical dy/dt slope.
    band = max_temp_c - min_temp_c
    upper_cap = max_temp_c - 0.22 * band
    lower_cap = min_temp_c + 0.15 * band
    end_temp = true_temps_at_ts[-1]
    if end_temp > upper_cap:
        shift = (end_temp - upper_cap) + float(rng.uniform(0.05, 0.25))
        true_temps_at_ts = [t - shift for t in true_temps_at_ts]
    elif end_temp < lower_cap:
        shift = (lower_cap - end_temp) + float(rng.uniform(0.05, 0.25))
        true_temps_at_ts = [t + shift for t in true_temps_at_ts]

    history: list[TelemetryReading] = []
    for ts, t_val in zip(timestamps, true_temps_at_ts):
        is_stale = sensor_status == SensorStatus.DISCONNECTED and ts > -staleness_min
        is_drop = sensor_status == SensorStatus.NOISY and rng.random() < 0.18
        if is_stale or is_drop:
            obs = None
        else:
            obs = round(t_val + float(rng.normal(0.0, noise_std)), 2)
        history.append(TelemetryReading(timestamp_min=ts, observed_temp_c=obs))

    return true_temps_at_ts[-1], history


def generate_scenario(
    seed: int = 42,
    num_shipments: int = 12,
    scenario_id: str | None = None,
    name: str | None = None,
) -> Scenario:
    """Generate a reproducible cold-chain stress scenario with scarce rescue capacity."""
    rng = np.random.default_rng(seed)
    facilities = _build_facilities(rng)

    corridor_waypoints = [
        GeoPoint(lat=41.88, lon=-88.10),   # Lombard / I-88 & I-355
        GeoPoint(lat=41.72, lon=-87.82),   # Oak Lawn / I-294
        GeoPoint(lat=42.16, lon=-87.92),   # Deerfield / I-94
        GeoPoint(lat=41.64, lon=-87.64),   # Calumet / I-57 & I-94
        GeoPoint(lat=41.92, lon=-88.24),   # St. Charles / West I-88
        GeoPoint(lat=41.58, lon=-87.96),   # Lockport / I-355
        GeoPoint(lat=42.24, lon=-87.95),   # Libertyville / I-94
        GeoPoint(lat=41.70, lon=-87.48),   # East Chicago / I-90
    ]
    destinations = [
        GeoPoint(lat=39.7684, lon=-86.1581),  # Indianapolis
        GeoPoint(lat=42.3314, lon=-83.0458),  # Detroit
        GeoPoint(lat=43.0731, lon=-89.4012),  # Madison
        GeoPoint(lat=38.6270, lon=-90.1994),  # St. Louis
    ]

    cargo_pool = list(CARGO_SPECS.keys())
    shipments: list[Shipment] = []

    for i in range(num_shipments):
        cargo_type = cargo_pool[int(rng.integers(0, len(cargo_pool)))]
        spec = CARGO_SPECS[cargo_type]
        waypoint = corridor_waypoints[i % len(corridor_waypoints)]
        loc = GeoPoint(
            lat=round(waypoint.lat + float(rng.normal(0.0, 0.08)), 4),
            lon=round(waypoint.lon + float(rng.normal(0.0, 0.10)), 4),
        )
        dest = destinations[i % len(destinations)]

        # Create realistic mix of healthy, degrading, and failing reefers
        regime_roll = rng.random()
        if regime_roll < 0.30:
            # Nominal healthy truck
            end_health = float(rng.uniform(0.92, 1.0))
            degradation_rate = 0.0
            fault_onset_min = 0.0
        elif regime_roll < 0.70:
            # Moderate/progressive cooling degradation starting mid-window
            end_health = float(rng.uniform(0.25, 0.55))
            degradation_rate = float(rng.uniform(0.002, 0.006))
            fault_onset_min = float(rng.choice([-15.0, -10.0]))
        else:
            # Recent severe or sudden compressor failure with actionable rescue window
            end_health = float(rng.uniform(0.0, 0.22))
            degradation_rate = float(rng.uniform(0.004, 0.010))
            fault_onset_min = float(rng.choice([-10.0, -5.0]))

        sensor_roll = rng.random()
        if sensor_roll < 0.55:
            sensor_status = SensorStatus.NOMINAL
            noise_std = float(rng.uniform(0.18, 0.32))
            staleness = 0.0
        elif sensor_roll < 0.80:
            sensor_status = SensorStatus.NOISY
            noise_std = float(rng.uniform(0.70, 1.15))
            staleness = 0.0
        else:
            sensor_status = SensorStatus.DISCONNECTED
            noise_std = float(rng.uniform(0.22, 0.40))
            staleness = float(rng.choice([10.0, 15.0, 20.0]))

        ambient_temp = round(float(rng.uniform(27.0, 35.0)), 1)
        insulation_loss = spec.nominal_insulation_rate * float(rng.uniform(0.80, 1.15))
        cooling_power = spec.nominal_cooling_power * float(rng.uniform(0.92, 1.12))

        true_temp, history = _simulate_history(
            target_temp_c=spec.target_temp_c,
            min_temp_c=spec.min_temp_c,
            max_temp_c=spec.max_temp_c,
            ambient_temp_c=ambient_temp,
            end_health=end_health,
            insulation_loss_rate=insulation_loss,
            cooling_power=cooling_power,
            sensor_status=sensor_status,
            noise_std=noise_std,
            staleness_min=staleness,
            fault_onset_min=fault_onset_min,
            rng=rng,
        )

        cargo_value = round(float(rng.uniform(spec.min_value_usd, spec.max_value_usd)), -2)
        eta_dest = round(float(rng.uniform(75.0, 180.0)), 1)
        speed_kmh = round(float(rng.uniform(58.0, 78.0)), 1)

        shipments.append(
            Shipment(
                shipment_id=f"SHP-{i + 1:03d}",
                name=f"{cargo_type.value.replace('_', ' ').title()} #{i + 1}",
                cargo_type=cargo_type,
                location=loc,
                destination=dest,
                eta_destination_min=eta_dest,
                speed_kmh=speed_kmh,
                min_temp_c=spec.min_temp_c,
                max_temp_c=spec.max_temp_c,
                target_temp_c=spec.target_temp_c,
                cargo_value_usd=cargo_value,
                priority=spec.default_priority,
                sensor_status=sensor_status,
                sensor_noise_std_c=round(noise_std, 2),
                sensor_staleness_min=staleness,
                ambient_temp_c=ambient_temp,
                telemetry_history=history,
                ground_truth=ThermalDynamics(
                    true_temp_c=round(true_temp, 2),
                    ambient_temp_c=ambient_temp,
                    cooling_health=round(end_health, 3),
                    insulation_loss_rate=round(insulation_loss, 5),
                    cooling_power_c_per_min=round(cooling_power, 3),
                    degradation_rate_per_min=round(degradation_rate, 5),
                ),
            )
        )

    return Scenario(
        scenario_id=scenario_id or f"SCN-SEED-{seed}",
        seed=seed,
        name=name or f"Midwest Cold-Chain Stress Run (Seed {seed})",
        description=(
            "Multi-corridor cold-chain fleet with heterogeneous cooling faults, "
            "noisy/disconnected sensors, and capacity-constrained rescue hubs."
        ),
        region_center=GeoPoint(lat=41.88, lon=-87.92),
        shipments=shipments,
        facilities=facilities,
    )


def apply_disruption(scenario: Scenario, event: DisruptionEvent) -> Scenario:
    """Return a deep-copied scenario reflecting an operational disruption shock."""
    updated = copy.deepcopy(scenario)

    if event.event_type == "FACILITY_OUTAGE":
        for facility in updated.facilities:
            if facility.facility_id == event.target_id:
                facility.operational = False
                break
    elif event.event_type == "SENSOR_BLACKOUT":
        for shipment in updated.shipments:
            if shipment.shipment_id == event.target_id:
                shipment.sensor_status = SensorStatus.DISCONNECTED
                shipment.sensor_staleness_min = max(shipment.sensor_staleness_min, 20.0)
                for reading in shipment.telemetry_history:
                    if reading.timestamp_min > -20.0:
                        reading.observed_temp_c = None
                break
    elif event.event_type == "COOLING_FAILURE":
        for shipment in updated.shipments:
            if shipment.shipment_id == event.target_id:
                if shipment.ground_truth is not None:
                    shipment.ground_truth.cooling_health = max(
                        0.0, shipment.ground_truth.cooling_health - 0.65 * event.severity
                    )
                    shipment.ground_truth.degradation_rate_per_min += 0.01 * event.severity
                # Reflect recent upward spike in latest observable reading if connected
                if shipment.telemetry_history and shipment.sensor_status != SensorStatus.DISCONNECTED:
                    last = shipment.telemetry_history[-1]
                    if last.observed_temp_c is not None:
                        last.observed_temp_c = round(
                            last.observed_temp_c + 1.8 * event.severity, 2
                        )
                break
    elif event.event_type == "TRAFFIC_DELAY":
        for shipment in updated.shipments:
            if shipment.shipment_id == event.target_id:
                shipment.speed_kmh = max(20.0, shipment.speed_kmh / (1.0 + 0.5 * event.severity))
                shipment.eta_destination_min = round(
                    shipment.eta_destination_min * (1.0 + 0.35 * event.severity), 1
                )
                break

    return updated


def apply_whatif_adjustment(scenario: Scenario, adj: WhatIfAdjustment) -> Scenario:
    """Apply an explicit operator what-if simulation sandbox adjustment cleanly."""
    updated = copy.deepcopy(scenario)

    if adj.adjustment_type == "ADJUST_CAPACITY":
        for facility in updated.facilities:
            if facility.facility_id == adj.target_id:
                facility.total_capacity = max(
                    facility.occupied_capacity, int(round(adj.value))
                )
                break
    elif adj.adjustment_type == "RESTORE_FACILITY":
        for facility in updated.facilities:
            if facility.facility_id == adj.target_id:
                facility.operational = True
                break
    elif adj.adjustment_type == "SET_PRIORITY":
        for shipment in updated.shipments:
            if shipment.shipment_id == adj.target_id:
                shipment.priority = max(1, min(5, int(round(adj.value))))
                break
    elif adj.adjustment_type == "SET_SENSOR_MODE":
        target_mode = adj.sensor_mode or SensorStatus.DISCONNECTED
        for shipment in updated.shipments:
            if shipment.shipment_id == adj.target_id:
                shipment.sensor_status = target_mode
                if target_mode == SensorStatus.DISCONNECTED:
                    shipment.sensor_staleness_min = max(
                        shipment.sensor_staleness_min, max(10.0, adj.value * 10.0)
                    )
                    for r in shipment.telemetry_history:
                        if r.timestamp_min > -shipment.sensor_staleness_min:
                            r.observed_temp_c = None
                elif target_mode == SensorStatus.NOISY:
                    shipment.sensor_staleness_min = 0.0
                    shipment.sensor_noise_std_c = round(max(0.75, adj.value * 0.6), 2)
                else:
                    shipment.sensor_staleness_min = 0.0
                    shipment.sensor_noise_std_c = 0.22
                break
    elif adj.adjustment_type == "APPLY_DELAY":
        factor = max(0.1, adj.value)
        for shipment in updated.shipments:
            if shipment.shipment_id == adj.target_id:
                shipment.speed_kmh = max(20.0, round(shipment.speed_kmh / (1.0 + 0.4 * factor), 1))
                shipment.eta_destination_min = round(
                    shipment.eta_destination_min * (1.0 + 0.35 * factor), 1
                )
                break
    elif adj.adjustment_type == "COOLING_DEGRADATION":
        sev = max(0.1, adj.value)
        for shipment in updated.shipments:
            if shipment.shipment_id == adj.target_id:
                if shipment.ground_truth is not None:
                    shipment.ground_truth.cooling_health = max(
                        0.0, shipment.ground_truth.cooling_health - 0.45 * sev
                    )
                    shipment.ground_truth.degradation_rate_per_min += 0.006 * sev
                if (
                    shipment.telemetry_history
                    and shipment.sensor_status != SensorStatus.DISCONNECTED
                ):
                    last = shipment.telemetry_history[-1]
                    if last.observed_temp_c is not None:
                        last.observed_temp_c = round(
                            last.observed_temp_c + 1.2 * sev, 2
                        )
                break

    return updated


def advance_scenario_step(
    scenario: Scenario,
    plan: RescuePlan,
    dt_min: float = 5.0,
    step_seed: int | None = None,
) -> Scenario:
    """Advance fleet positions, true thermal physics, and live telemetry by dt_min."""
    updated = copy.deepcopy(scenario)
    seed_val = (
        step_seed
        if step_seed is not None
        else scenario.seed * 7919
        + int(sum(abs(r.timestamp_min) for s in scenario.shipments for r in s.telemetry_history))
    )
    rng = np.random.default_rng(seed_val)
    facility_by_id = {f.facility_id: f for f in updated.facilities}
    assignment_by_id = {a.shipment_id: a for a in plan.assignments}

    substeps = max(1, int(math.ceil(dt_min)))
    sub_dt = dt_min / substeps
    noise_scale = 0.06 * math.sqrt(sub_dt)

    for shipment in updated.shipments:
        assignment = assignment_by_id.get(shipment.shipment_id)
        is_rescue = bool(
            assignment
            and assignment.action == "RESCUE"
            and assignment.primary_facility_id in facility_by_id
        )
        target = (
            facility_by_id[assignment.primary_facility_id].location  # type: ignore[index]
            if is_rescue
            else shipment.destination
        )

        # Move truck location along corridor toward assigned rescue hub or destination
        dist_km = haversine_km(shipment.location, target)
        step_km = (shipment.speed_kmh / 60.0) * (dt_min / 1.22)
        arrived_at_hub = False
        if dist_km > 0.2:
            frac = min(1.0, step_km / dist_km)
            shipment.location = GeoPoint(
                lat=round(
                    shipment.location.lat + (target.lat - shipment.location.lat) * frac,
                    4,
                ),
                lon=round(
                    shipment.location.lon + (target.lon - shipment.location.lon) * frac,
                    4,
                ),
            )
            arrived_at_hub = is_rescue and frac >= 1.0
        elif is_rescue:
            arrived_at_hub = True

        # Step ground-truth thermal state
        if shipment.ground_truth is not None:
            gt = shipment.ground_truth
            if arrived_at_hub:
                gt.cooling_health = max(gt.cooling_health, 0.94)
                gt.degradation_rate_per_min = 0.0
            for _ in range(substeps):
                gt.cooling_health = max(
                    0.0, gt.cooling_health - gt.degradation_rate_per_min * sub_dt
                )
                gt.true_temp_c = _thermostat_step_scalar(
                    temp_c=gt.true_temp_c,
                    ambient_temp_c=gt.ambient_temp_c,
                    target_temp_c=shipment.target_temp_c,
                    cooling_health=gt.cooling_health,
                    insulation_loss_rate=gt.insulation_loss_rate,
                    cooling_power_c_per_min=gt.cooling_power_c_per_min,
                    dt_min=sub_dt,
                ) + float(rng.normal(0.0, noise_scale))
            gt.true_temp_c = round(gt.true_temp_c, 2)

        # Shift sensor history backward by dt_min and emit live reading at t=0
        shifted: list[TelemetryReading] = []
        for reading in shipment.telemetry_history:
            new_ts = round(reading.timestamp_min - dt_min, 1)
            if new_ts >= -45.0:
                shifted.append(
                    TelemetryReading(
                        timestamp_min=new_ts,
                        observed_temp_c=reading.observed_temp_c,
                    )
                )

        if shipment.sensor_status == SensorStatus.DISCONNECTED:
            new_obs = None
            shipment.sensor_staleness_min = round(
                shipment.sensor_staleness_min + dt_min, 1
            )
        elif shipment.sensor_status == SensorStatus.NOISY and rng.random() < 0.18:
            new_obs = None
        else:
            true_t = (
                shipment.ground_truth.true_temp_c
                if shipment.ground_truth is not None
                else shipment.target_temp_c
            )
            new_obs = round(
                true_t + float(rng.normal(0.0, shipment.sensor_noise_std_c)), 2
            )

        shifted.append(TelemetryReading(timestamp_min=0.0, observed_temp_c=new_obs))
        shipment.telemetry_history = shifted
        shipment.eta_destination_min = round(
            max(5.0, shipment.eta_destination_min - dt_min), 1
        )

    return updated


def apply_whatif_adjustment(scenario: Scenario, adj: WhatIfAdjustment) -> Scenario:
    """Apply an explicit operator what-if simulation sandbox adjustment cleanly."""
    updated = copy.deepcopy(scenario)

    if adj.adjustment_type == "ADJUST_CAPACITY":
        for facility in updated.facilities:
            if facility.facility_id == adj.target_id:
                facility.total_capacity = max(
                    facility.occupied_capacity, int(round(adj.value))
                )
                break
    elif adj.adjustment_type == "RESTORE_FACILITY":
        for facility in updated.facilities:
            if facility.facility_id == adj.target_id:
                facility.operational = True
                break
    elif adj.adjustment_type == "SET_PRIORITY":
        for shipment in updated.shipments:
            if shipment.shipment_id == adj.target_id:
                shipment.priority = max(1, min(5, int(round(adj.value))))
                break
    elif adj.adjustment_type == "SET_SENSOR_MODE":
        target_mode = adj.sensor_mode or SensorStatus.DISCONNECTED
        for shipment in updated.shipments:
            if shipment.shipment_id == adj.target_id:
                shipment.sensor_status = target_mode
                if target_mode == SensorStatus.DISCONNECTED:
                    shipment.sensor_staleness_min = max(
                        shipment.sensor_staleness_min, max(10.0, adj.value * 10.0)
                    )
                    for r in shipment.telemetry_history:
                        if r.timestamp_min > -shipment.sensor_staleness_min:
                            r.observed_temp_c = None
                elif target_mode == SensorStatus.NOISY:
                    shipment.sensor_staleness_min = 0.0
                    shipment.sensor_noise_std_c = round(max(0.75, adj.value * 0.6), 2)
                else:
                    shipment.sensor_staleness_min = 0.0
                    shipment.sensor_noise_std_c = 0.22
                break
    elif adj.adjustment_type == "APPLY_DELAY":
        factor = max(0.1, adj.value)
        for shipment in updated.shipments:
            if shipment.shipment_id == adj.target_id:
                shipment.speed_kmh = max(20.0, round(shipment.speed_kmh / (1.0 + 0.4 * factor), 1))
                shipment.eta_destination_min = round(
                    shipment.eta_destination_min * (1.0 + 0.35 * factor), 1
                )
                break
    elif adj.adjustment_type == "COOLING_DEGRADATION":
        sev = max(0.1, adj.value)
        for shipment in updated.shipments:
            if shipment.shipment_id == adj.target_id:
                if shipment.ground_truth is not None:
                    shipment.ground_truth.cooling_health = max(
                        0.0, shipment.ground_truth.cooling_health - 0.45 * sev
                    )
                    shipment.ground_truth.degradation_rate_per_min += 0.006 * sev
                if (
                    shipment.telemetry_history
                    and shipment.sensor_status != SensorStatus.DISCONNECTED
                ):
                    last = shipment.telemetry_history[-1]
                    if last.observed_temp_c is not None:
                        last.observed_temp_c = round(
                            last.observed_temp_c + 1.2 * sev, 2
                        )
                break

    return updated
