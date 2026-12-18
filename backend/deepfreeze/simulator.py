"""Ground-truth cold-chain thermal simulator and reproducible scenario generator."""

from __future__ import annotations

import copy
from dataclasses import dataclass

import numpy as np

from deepfreeze.models import (
    CargoType,
    DisruptionEvent,
    Facility,
    GeoPoint,
    Scenario,
    SensorStatus,
    Shipment,
    TelemetryReading,
    ThermalDynamics,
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

    steps = max(1, int(np.ceil(duration_min / step_min)))
    actual_dt = duration_min / steps

    for _ in range(steps):
        health = max(0.0, health - gt.degradation_rate_per_min * actual_dt)
        next_temp = float(
            thermostat_step(
                temp_c=temp,
                ambient_temp_c=gt.ambient_temp_c,
                target_temp_c=shipment.target_temp_c,
                cooling_health=health,
                insulation_loss_rate=gt.insulation_loss_rate,
                cooling_power_c_per_min=gt.cooling_power_c_per_min,
                dt_min=actual_dt,
            )
        )
        next_temp += float(rng.normal(0.0, 0.06 * np.sqrt(actual_dt)))
        elapsed += actual_dt
        temp = next_temp

        excursion = max(
            0.0,
            shipment.min_temp_c - temp,
            temp - shipment.max_temp_c,
        )
        max_excursion = max(max_excursion, excursion)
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
            # Keep active rescue candidates inside safe bounds prior to decision time t=0
            # so scenarios test actionable rescue triage rather than already-spoiled cargo.
            band = max_temp_c - min_temp_c
            upper_cap = max_temp_c - 0.25 * band
            lower_cap = min_temp_c + 0.15 * band
            if true_temp > upper_cap:
                true_temp = upper_cap - float(rng.uniform(0.05, 0.25))
            elif true_temp < lower_cap:
                true_temp = lower_cap + float(rng.uniform(0.05, 0.25))

        true_temps_at_ts.append(true_temp)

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
