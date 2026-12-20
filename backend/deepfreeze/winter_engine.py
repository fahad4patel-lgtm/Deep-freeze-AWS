"""Cold-only Winter Exposure Risk Engine, 15 Winter Scenarios, and Rescue Allocation.

NO overheating alerts, NO heatwave scenarios, NO upper-temperature excursions.
"""

from __future__ import annotations

import math
from typing import Literal

import numpy as np
from pydantic import BaseModel, Field
from scipy.optimize import linear_sum_assignment

from deepfreeze.models import GeoPoint, haversine_km
from deepfreeze.winter_catalog import (
    CommodityProfile,
    DamageMechanism,
    WinterCategory,
)

DamageStage = Literal[
    "COLD_EXPOSURE_DETECTED",
    "SAFE_LIMIT_EXCEEDED",
    "POTENTIAL_DAMAGE",
    "MODEL_ESTIMATED_DAMAGE",
    "CONFIRMED_DAMAGE",
]

WinterRiskLevel = Literal[
    "NORMAL",
    "COLD_EXPOSURE_WARNING",
    "ELEVATED_RISK",
    "CRITICAL",
    "RESCUE_REQUIRED",
    "RESOLVED",
]


class WinterFacility(BaseModel):
    facility_id: str
    name: str
    city: str
    location: GeoPoint
    min_operating_temp_c: float
    has_heating: bool = True
    is_insulated: bool = True
    supported_categories: list[WinterCategory]
    total_capacity: int = Field(..., ge=1)
    occupied_capacity: int = Field(0, ge=0)
    operational: bool = True

    @property
    def available_capacity(self) -> int:
        return max(0, self.total_capacity - self.occupied_capacity) if self.operational else 0

    def is_compatible(self, commodity: CommodityProfile) -> bool:
        if not self.operational:
            return False
        if commodity.category not in self.supported_categories:
            return False
        return self.min_operating_temp_c >= commodity.min_safe_temp_c - 2.0 or self.has_heating


class WinterShipment(BaseModel):
    shipment_id: str
    product_id: str
    name: str
    origin_city: str
    destination_city: str
    location: GeoPoint
    cargo_temp_c: float | None = None  # None preserves missing sensor reading!
    ambient_temp_c: float
    heater_health: float = Field(0.65, ge=0.0, le=1.0)
    insulation_quality: float = Field(0.75, ge=0.1, le=1.0)
    transport_duration_min: float = Field(120.0, gt=0.0)
    sensor_offline: bool = False
    sensor_staleness_min: float = Field(0.0, ge=0.0)
    freeze_thaw_cycles: int = Field(0, ge=0)
    cold_to_warm_transition: bool = False
    cargo_value_usd: float = Field(..., ge=0.0)
    confirmed_damage: bool = False


class WinterTrajectoryPoint(BaseModel):
    minute: float
    p10_temp_c: float
    p50_temp_c: float
    p90_temp_c: float
    cold_violation_prob: float


class WinterRiskResult(BaseModel):
    shipment_id: str
    product_id: str
    product_name: str
    category: WinterCategory
    risk_level: WinterRiskLevel
    damage_stage: DamageStage
    cold_limit_violation_prob: float
    freezing_probability: float
    chilling_probability: float
    freeze_thaw_risk: float
    condensation_risk: float
    remaining_safe_exposure_p10_min: float | None
    remaining_safe_exposure_p50_min: float | None
    remaining_safe_exposure_p90_min: float | None
    cumulative_cold_degree_min: float
    expected_damage_value_usd: float
    confidence: float
    damage_mechanisms: list[DamageMechanism]
    reversible_damage: bool
    recommended_action: str
    assigned_facility_id: str | None = None
    assigned_facility_name: str | None = None
    travel_time_min: float | None = None
    allocation_reason: str = ""
    trajectory: list[WinterTrajectoryPoint] = Field(default_factory=list)


class WinterScenarioPreset(BaseModel):
    preset_id: str
    title: str
    description: str
    region_label: str
    ambient_temp_c: float
    simulated_weather_label: str = "SIMULATED WINTER CONDITION (Not live weather feed)"


class WinterBenchmarkRow(BaseModel):
    strategy_name: str
    rescued_count: int
    unresolved_count: int
    expected_cargo_loss_usd: float
    avg_travel_min: float
    capacity_conflicts: int


class WinterScenarioResponse(BaseModel):
    preset: WinterScenarioPreset
    facilities: list[WinterFacility]
    results: list[WinterRiskResult]
    total_value_at_risk_usd: float
    freezing_alerts: int
    chilling_alerts: int
    freeze_thaw_alerts: int
    simulated_notice: str = "Simulated winter conditions — verify manufacturer handling specs before real dispatch."


WINTER_SCENARIO_PRESETS: list[WinterScenarioPreset] = [
    WinterScenarioPreset(
        preset_id="W01-SUBZERO-TRANSIT",
        title="Sub-Zero Transit Exposure",
        description="High-altitude highway leg exposing water-based paints, adhesives, and biologics to sub-zero air.",
        region_label="Leh–Manali Corridor (Simulated)",
        ambient_temp_c=-6.0,
    ),
    WinterScenarioPreset(
        preset_id="W02-COLD-WAVE-NORTH",
        title="North India Cold-Wave Transport",
        description="Dense overnight fog and 3°C ambient cold wave threatening bananas, tomatoes, and vaccines.",
        region_label="Delhi–Chandigarh–Amritsar (Simulated)",
        ambient_temp_c=3.0,
    ),
    WinterScenarioPreset(
        preset_id="W03-OVERNIGHT-STORAGE",
        title="Overnight Cold Storage Drop",
        description="Unattended overnight dock staging exposing cosmetics, flowers, and juices to falling temps.",
        region_label="Jaipur–Agra Corridor (Simulated)",
        ambient_temp_c=2.5,
    ),
    WinterScenarioPreset(
        preset_id="W04-UNHEATED-WAREHOUSE",
        title="Unheated Warehouse Holding",
        description="Extended hold in an unheated depot risking paint coagulation and adhesive crystallisation.",
        region_label="Ludhiana Industrial Belt (Simulated)",
        ambient_temp_c=1.0,
    ),
    WinterScenarioPreset(
        preset_id="W05-HEATER-FAILURE",
        title="Vehicle Heating Failure",
        description="Cab/cargo heater failure on overnight highway transit triggering rapid cooling toward freezing.",
        region_label="Srinagar–Jammu NH-44 (Simulated)",
        ambient_temp_c=-3.5,
    ),
    WinterScenarioPreset(
        preset_id="W06-ACCIDENTAL-FREEZE",
        title="Refrigerated Cargo Accidental Freeze",
        description="2–8°C vaccines and insulin accidentally drifting below 2°C toward irreversible freezing.",
        region_label="Delhi–Lucknow Corridor (Simulated)",
        ambient_temp_c=-1.0,
    ),
    WinterScenarioPreset(
        preset_id="W07-FREEZE-THAW",
        title="Freeze–Thaw Cycle Stress",
        description="Repeated night freeze / daytime thaw cycles damaging latex paints, coatings, and serums.",
        region_label="Shimla–Kalka Route (Simulated)",
        ambient_temp_c=-2.0,
    ),
    WinterScenarioPreset(
        preset_id="W08-CHILLING-PRODUCE",
        title="Chilling Injury in Tropical Produce",
        description="Above-zero cold (6–8°C) causing chilling injury to bananas, tomatoes, and orchids.",
        region_label="Indore–Delhi Produce Run (Simulated)",
        ambient_temp_c=6.5,
    ),
    WinterScenarioPreset(
        preset_id="W09-COLD-MEDICINES",
        title="Cold-Sensitive Medicine Transport",
        description="Winter transit safeguarding vaccines and insulin from accidental sub-2°C exposure.",
        region_label="Bengaluru–Delhi Air/Road (Simulated)",
        ambient_temp_c=0.5,
    ),
    WinterScenarioPreset(
        preset_id="W10-PAINT-FREEZING",
        title="Water-Based Paint Freezing",
        description="Bulk latex paint and acrylic coating pallets exposed to sub-zero night drafts.",
        region_label="Bhiwadi–Jaipur Paint Hub (Simulated)",
        ambient_temp_c=-1.5,
    ),
    WinterScenarioPreset(
        preset_id="W11-ADHESIVE-CRYSTAL",
        title="Adhesive Crystallisation Risk",
        description="Latex adhesives and water-based printing inks cooling below 5°C viscosity floor.",
        region_label="Noida–Kanpur Industrial (Simulated)",
        ambient_temp_c=1.5,
    ),
    WinterScenarioPreset(
        preset_id="W12-FROST-FLOWERS",
        title="Frost Exposure for Flowers & Plants",
        description="Cut orchids, roses, and nursery seedlings facing overnight frost and tissue dehydration.",
        region_label="Nashik–Delhi Floral Export (Simulated)",
        ambient_temp_c=2.0,
    ),
    WinterScenarioPreset(
        preset_id="W13-WINTER-EXPORT",
        title="Long-Distance Winter Export",
        description="Cold-to-warm transition port transfer risking condensation on lithium-ion batteries and instruments.",
        region_label="Delhi ICD–Mundra Port (Simulated)",
        ambient_temp_c=2.0,
    ),
    WinterScenarioPreset(
        preset_id="W14-DELAYED-COLD-ROUTE",
        title="Delayed Shipment in Cold Weather",
        description="Fog-induced highway halt extending cumulative cold exposure beyond safe limits.",
        region_label="Agra–Gwalior Expressway (Simulated)",
        ambient_temp_c=1.8,
    ),
    WinterScenarioPreset(
        preset_id="W15-MULTI-DISRUPTION",
        title="Multiple Simultaneous Disruptions",
        description="Sensor blackouts, heater drops, and scarce heated depot bays across all 9 commodity categories.",
        region_label="North India Multi-Hub (Simulated)",
        ambient_temp_c=-2.5,
    ),
]


def _default_winter_facilities() -> list[WinterFacility]:
    all_cats = list(WinterCategory)
    return [
        WinterFacility(
            facility_id="WFAC-DEL-HEAT",
            name="Delhi Heated ColdGuard Hub",
            city="New Delhi",
            location=GeoPoint(lat=28.6139, lon=77.2090),
            min_operating_temp_c=10.0,
            has_heating=True,
            is_insulated=True,
            supported_categories=all_cats,
            total_capacity=4,
            occupied_capacity=1,
        ),
        WinterFacility(
            facility_id="WFAC-CHD-INS",
            name="Chandigarh Thermal Bay North",
            city="Chandigarh",
            location=GeoPoint(lat=30.7333, lon=76.7794),
            min_operating_temp_c=8.0,
            has_heating=True,
            is_insulated=True,
            supported_categories=[
                WinterCategory.PHARMACEUTICALS,
                WinterCategory.WATER_BASED_PAINTS,
                WinterCategory.ADHESIVES_FORMULATIONS,
                WinterCategory.BEVERAGES_LIQUID_FOODS,
                WinterCategory.CLEANING_LIQUIDS,
            ],
            total_capacity=3,
            occupied_capacity=1,
        ),
        WinterFacility(
            facility_id="WFAC-JAI-AGRI",
            name="Jaipur Agri & Floral WarmStore",
            city="Jaipur",
            location=GeoPoint(lat=26.9124, lon=75.7873),
            min_operating_temp_c=12.0,
            has_heating=True,
            is_insulated=True,
            supported_categories=[
                WinterCategory.WINTER_PRODUCE,
                WinterCategory.FLOWERS_HORTICULTURE,
                WinterCategory.COSMETICS_PERSONAL_CARE,
                WinterCategory.BATTERIES_ELECTRONICS,
            ],
            total_capacity=3,
            occupied_capacity=0,
        ),
    ]


def build_winter_shipments(preset: WinterScenarioPreset) -> list[WinterShipment]:
    """Generate realistic multi-category shipments tailored to the winter preset."""
    amb = preset.ambient_temp_c
    return [
        WinterShipment(
            shipment_id="WSHP-01",
            product_id="PNT-LATEX-01",
            name="Latex Paint Batch (Bhiwadi)",
            origin_city="Bhiwadi",
            destination_city="Chandigarh",
            location=GeoPoint(lat=28.20, lon=76.86),
            cargo_temp_c=max(amb + 4.5, 4.2),
            ambient_temp_c=amb,
            heater_health=0.20,
            insulation_quality=0.60,
            freeze_thaw_cycles=2 if "FREEZE-THAW" in preset.preset_id else 1 if amb < 0 else 0,
            cargo_value_usd=38_000.0,
        ),
        WinterShipment(
            shipment_id="WSHP-02",
            product_id="ADH-LATEX-01",
            name="Latex Adhesive Drums",
            origin_city="Noida",
            destination_city="Jaipur",
            location=GeoPoint(lat=28.53, lon=77.39),
            cargo_temp_c=max(amb + 5.0, 5.1),
            ambient_temp_c=amb,
            heater_health=0.30,
            insulation_quality=0.62,
            cargo_value_usd=48_000.0,
        ),
        WinterShipment(
            shipment_id="WSHP-03",
            product_id="PHR-VAX-01",
            name="Freeze-Sensitive Vaccines",
            origin_city="Delhi",
            destination_city="Amritsar",
            location=GeoPoint(lat=29.38, lon=76.96),
            cargo_temp_c=None if "MULTI" in preset.preset_id else max(amb + 3.2, 2.3),
            ambient_temp_c=amb,
            heater_health=0.18,
            insulation_quality=0.72,
            sensor_offline="MULTI" in preset.preset_id,
            sensor_staleness_min=20.0 if "MULTI" in preset.preset_id else 0.0,
            cargo_value_usd=260_000.0,
        ),
        WinterShipment(
            shipment_id="WSHP-04",
            product_id="AGR-BANANA-01",
            name="Fresh Bananas Crate",
            origin_city="Indore",
            destination_city="Delhi",
            location=GeoPoint(lat=27.18, lon=76.35),
            cargo_temp_c=11.8,
            ambient_temp_c=amb,
            heater_health=0.35,
            insulation_quality=0.50,
            cargo_value_usd=26_000.0,
        ),
        WinterShipment(
            shipment_id="WSHP-05",
            product_id="FLR-ORCHID-01",
            name="Export Cut Orchids",
            origin_city="Nashik",
            destination_city="New Delhi",
            location=GeoPoint(lat=27.80, lon=76.50),
            cargo_temp_c=9.4,
            ambient_temp_c=amb,
            heater_health=0.25,
            insulation_quality=0.55,
            cargo_value_usd=34_000.0,
        ),
        WinterShipment(
            shipment_id="WSHP-06",
            product_id="COS-CREAM-01",
            name="Skincare Serum Emulsions",
            origin_city="Gurugram",
            destination_city="Ludhiana",
            location=GeoPoint(lat=29.10, lon=76.72),
            cargo_temp_c=4.8,
            ambient_temp_c=amb,
            heater_health=0.45,
            insulation_quality=0.68,
            freeze_thaw_cycles=1 if amb <= 1.0 else 0,
            cargo_value_usd=52_000.0,
        ),
        WinterShipment(
            shipment_id="WSHP-07",
            product_id="BEV-JUICE-01",
            name="Fruit Juice & Dairy Tote",
            origin_city="Karnal",
            destination_city="Chandigarh",
            location=GeoPoint(lat=29.69, lon=76.99),
            cargo_temp_c=2.4,
            ambient_temp_c=amb,
            heater_health=0.30,
            insulation_quality=0.65,
            cargo_value_usd=31_000.0,
        ),
        WinterShipment(
            shipment_id="WSHP-08",
            product_id="BAT-LION-01",
            name="EV Lithium-Ion Battery Pack",
            origin_city="Manesar",
            destination_city="Mundra Port",
            location=GeoPoint(lat=28.35, lon=76.93),
            cargo_temp_c=3.2,
            ambient_temp_c=amb,
            heater_health=0.40,
            insulation_quality=0.75,
            cold_to_warm_transition=("EXPORT" in preset.preset_id or "MULTI" in preset.preset_id),
            cargo_value_usd=140_000.0,
        ),
    ]


def assess_winter_cold_risk(
    shipment: WinterShipment,
    commodity: CommodityProfile,
    num_simulations: int = 300,
    horizon_min: float = 120.0,
    step_min: float = 5.0,
    seed: int = 42,
) -> WinterRiskResult:
    """Monte Carlo COLD-ONLY exposure assessment (ignores overheating completely)."""
    rng = np.random.default_rng(seed)
    steps = int(horizon_min / step_min)

    if shipment.cargo_temp_c is None or shipment.sensor_offline:
        t0_mean = commodity.min_safe_temp_c + 1.0
        t0_std = 1.4 + 0.04 * shipment.sensor_staleness_min
        confidence = max(0.32, 0.72 - 0.01 * shipment.sensor_staleness_min)
    else:
        t0_mean = shipment.cargo_temp_c
        t0_std = 0.35
        confidence = 0.88

    # Sample trajectories: T(t+dt) = T + (k * (amb - T) + heater_power) * dt + cold_gust_noise
    temps = rng.normal(t0_mean, t0_std, size=num_simulations)
    k_vals = np.clip(
        rng.normal(commodity.nominal_cooling_loss_rate / shipment.insulation_quality, 0.002, size=num_simulations),
        0.002,
        0.035,
    )
    heater_vals = np.clip(rng.normal(shipment.heater_health, 0.16, size=num_simulations), 0.0, 1.0)
    heat_cap = 0.11  # C/min when healthy heater fights cold ambient

    first_cold_viol = np.full(num_simulations, np.inf)
    ever_freeze = np.zeros(num_simulations, dtype=bool)
    ever_chill = np.zeros(num_simulations, dtype=bool)
    cumulative_deg = np.zeros(num_simulations)
    trajectory: list[WinterTrajectoryPoint] = []

    freeze_thr = commodity.critical_freezing_threshold_c
    chill_thr = commodity.chilling_threshold_c

    for s_idx in range(steps + 1):
        minute = s_idx * step_min
        viol_mask = temps < commodity.min_safe_temp_c
        newly_viol = viol_mask & np.isinf(first_cold_viol)
        first_cold_viol[newly_viol] = minute

        if freeze_thr is not None:
            ever_freeze |= temps <= freeze_thr
        if chill_thr is not None:
            ever_chill |= (temps < chill_thr) & (temps > (freeze_thr if freeze_thr is not None else -999.0))

        cumulative_deg += np.maximum(0.0, commodity.min_safe_temp_c - temps) * step_min

        trajectory.append(
            WinterTrajectoryPoint(
                minute=minute,
                p10_temp_c=round(float(np.percentile(temps, 10)), 2),
                p50_temp_c=round(float(np.percentile(temps, 50)), 2),
                p90_temp_c=round(float(np.percentile(temps, 90)), 2),
                cold_violation_prob=round(float(np.mean(viol_mask)), 3),
            )
        )

        # Advance cold-only Newton cooling (only drops when ambient < cargo!)
        if s_idx < steps:
            cold_pull = k_vals * np.minimum(0.0, shipment.ambient_temp_c - temps)
            heater_support = heater_vals * heat_cap * np.maximum(0.0, (commodity.min_safe_temp_c + 2.0 - temps) / 4.0)
            wiener = rng.normal(0.0, 0.08 * math.sqrt(step_min), size=num_simulations)
            temps = temps + (cold_pull + np.minimum(heater_support, np.abs(cold_pull) * 0.95)) * step_min + wiener

    viol_prob = float(np.mean(np.isfinite(first_cold_viol)))
    freeze_prob = float(np.mean(ever_freeze))
    chill_prob = float(np.mean(ever_chill))
    ft_risk = min(1.0, 0.40 * shipment.freeze_thaw_cycles) if commodity.freeze_thaw_sensitive else 0.0
    cond_risk = 0.65 if (commodity.condensation_sensitive and shipment.cold_to_warm_transition) else (0.15 if commodity.condensation_sensitive else 0.0)

    finite_times = first_cold_viol[np.isfinite(first_cold_viol)]
    if len(finite_times) > 0:
        p10 = round(float(np.percentile(finite_times, 10)), 1)
        p50 = round(float(np.percentile(finite_times, 50)), 1)
        p90 = round(float(np.percentile(finite_times, 90)), 1)
    else:
        p10 = p50 = p90 = None

    cum_deg_mean = round(float(np.mean(cumulative_deg)), 1)
    damage_factor = max(
        freeze_prob * (0.95 if not commodity.reversible_damage else 0.45),
        chill_prob * (0.60 if not commodity.reversible_damage else 0.25),
        ft_risk * 0.70,
        cond_risk * 0.35,
    )
    expected_damage_usd = round(shipment.cargo_value_usd * min(1.0, damage_factor), 2)

    if shipment.confirmed_damage:
        stage: DamageStage = "CONFIRMED_DAMAGE"
    elif freeze_prob >= 0.45 or ft_risk >= 0.6:
        stage = "MODEL_ESTIMATED_DAMAGE"
    elif viol_prob >= 0.50:
        stage = "POTENTIAL_DAMAGE"
    elif viol_prob >= 0.20:
        stage = "SAFE_LIMIT_EXCEEDED"
    else:
        stage = "COLD_EXPOSURE_DETECTED"

    if viol_prob >= 0.70 or freeze_prob >= 0.40:
        level: WinterRiskLevel = "RESCUE_REQUIRED"
        action = "Divert immediately to compatible heated/insulated hub"
    elif viol_prob >= 0.45 or chill_prob >= 0.45 or ft_risk >= 0.40:
        level = "CRITICAL"
        action = "Prioritize heated staging bay before cold threshold breach"
    elif viol_prob >= 0.25 or cond_risk >= 0.50:
        level = "ELEVATED_RISK"
        action = "Pre-alert compatible hub & inspect cargo insulation/moisture seal"
    elif viol_prob >= 0.10 or shipment.sensor_offline:
        level = "COLD_EXPOSURE_WARNING"
        action = "Monitor cold telemetry closely (do not assume silent sensor is safe)"
    else:
        level = "NORMAL"
        action = "Continue route under standard winter insulation"

    return WinterRiskResult(
        shipment_id=shipment.shipment_id,
        product_id=commodity.product_id,
        product_name=commodity.product_name,
        category=commodity.category,
        risk_level=level,
        damage_stage=stage,
        cold_limit_violation_prob=round(viol_prob, 3),
        freezing_probability=round(freeze_prob, 3),
        chilling_probability=round(chill_prob, 3),
        freeze_thaw_risk=round(ft_risk, 3),
        condensation_risk=round(cond_risk, 3),
        remaining_safe_exposure_p10_min=p10,
        remaining_safe_exposure_p50_min=p50,
        remaining_safe_exposure_p90_min=p90,
        cumulative_cold_degree_min=cum_deg_mean,
        expected_damage_value_usd=expected_damage_usd,
        confidence=round(confidence, 3),
        damage_mechanisms=commodity.damage_mechanisms,
        reversible_damage=commodity.reversible_damage,
        recommended_action=action,
        trajectory=trajectory,
    )


def allocate_winter_rescues(
    shipments: list[WinterShipment],
    facilities: list[WinterFacility],
    results: list[WinterRiskResult],
    catalog: dict[str, CommodityProfile],
) -> list[WinterRiskResult]:
    """Global Hungarian min-cost allocation across heated, commodity-compatible hubs."""
    slots: list[WinterFacility] = []
    for fac in facilities:
        for _ in range(fac.available_capacity):
            slots.append(fac)

    if not slots or not shipments:
        return results

    n_s = len(shipments)
    n_slots = len(slots)
    big_m = 1e9
    # Include dummy columns representing "continue route without hub rescue"
    cost = np.full((n_s, n_slots + n_s), big_m, dtype=float)

    for i, (shp, res) in enumerate(zip(shipments, results)):
        cost[i, n_slots + i] = res.expected_damage_value_usd
        comm = catalog[shp.product_id]
        for j, fac in enumerate(slots):
            if not fac.is_compatible(comm):
                continue
            dist_km = haversine_km(shp.location, fac.location) * 1.22
            travel_min = (dist_km / 58.0) * 60.0
            ttb = res.remaining_safe_exposure_p50_min if res.remaining_safe_exposure_p50_min is not None else 120.0
            arrival_risk = 0.08 if travel_min < ttb else min(0.85, 0.25 + (travel_min - ttb) / 60.0)
            divert_cost = 950.0 + 16.0 * travel_min
            cost[i, j] = divert_cost + arrival_risk * res.expected_damage_value_usd

    row_ind, col_ind = linear_sum_assignment(cost)
    updated: list[WinterRiskResult] = []
    for i, (shp, res) in enumerate(zip(shipments, results)):
        chosen_col = col_ind[i]
        if chosen_col < n_slots and cost[i, chosen_col] < cost[i, n_slots + i] - 400.0:
            fac = slots[chosen_col]
            dist_km = haversine_km(shp.location, fac.location) * 1.22
            travel_min = round((dist_km / 58.0) * 60.0, 1)
            updated.append(
                res.model_copy(
                    update={
                        "assigned_facility_id": fac.facility_id,
                        "assigned_facility_name": fac.name,
                        "travel_time_min": travel_min,
                        "allocation_reason": (
                            f"Compatible heated bay at {fac.name} ({travel_min}m) minimizes cold-damage cost."
                        ),
                    }
                )
            )
        else:
            updated.append(
                res.model_copy(
                    update={
                        "allocation_reason": "No capacity-feasible compatible heated hub improves net expected loss."
                    }
                )
            )
    return updated


def run_winter_scenario(
    preset_id: str,
    catalog: dict[str, CommodityProfile],
    seed: int = 42,
) -> WinterScenarioResponse:
    preset = next((p for p in WINTER_SCENARIO_PRESETS if p.preset_id == preset_id), WINTER_SCENARIO_PRESETS[0])
    facilities = _default_winter_facilities()
    shipments = build_winter_shipments(preset)
    raw_results = [
        assess_winter_cold_risk(shp, catalog[shp.product_id], seed=seed + idx)
        for idx, shp in enumerate(shipments)
    ]
    allocated = allocate_winter_rescues(shipments, facilities, raw_results, catalog)
    return WinterScenarioResponse(
        preset=preset,
        facilities=facilities,
        results=allocated,
        total_value_at_risk_usd=round(sum(r.expected_damage_value_usd for r in allocated), 2),
        freezing_alerts=sum(1 for r in allocated if r.freezing_probability >= 0.25),
        chilling_alerts=sum(1 for r in allocated if r.chilling_probability >= 0.25),
        freeze_thaw_alerts=sum(1 for r in allocated if r.freeze_thaw_risk >= 0.25),
    )


def run_winter_benchmark(catalog: dict[str, CommodityProfile]) -> list[WinterBenchmarkRow]:
    """Compare DEEPFREEZE Winter Min-Cost vs Nearest Available vs Urgency-First Greedy."""
    agg = {
        "DEEPFREEZE Winter Min-Cost": {"rescued": 0, "unresolved": 0, "loss": 0.0, "times": [], "conflicts": 0},
        "Baseline: Urgency-First Greedy": {"rescued": 0, "unresolved": 0, "loss": 0.0, "times": [], "conflicts": 0},
        "Baseline: Nearest Available": {"rescued": 0, "unresolved": 0, "loss": 0.0, "times": [], "conflicts": 0},
    }

    for idx, preset in enumerate(WINTER_SCENARIO_PRESETS):
        facilities = _default_winter_facilities()
        shipments = build_winter_shipments(preset)
        raw_res = [assess_winter_cold_risk(s, catalog[s.product_id], seed=100 + idx * 17 + i) for i, s in enumerate(shipments)]
        df_res = allocate_winter_rescues(shipments, facilities, raw_res, catalog)

        # DEEPFREEZE Winter
        b_df = agg["DEEPFREEZE Winter Min-Cost"]
        for r in df_res:
            if r.assigned_facility_id:
                b_df["rescued"] += 1
                b_df["times"].append(r.travel_time_min or 0.0)
                b_df["loss"] += 950.0 + 16.0 * (r.travel_time_min or 0.0)
            else:
                b_df["unresolved"] += 1
                b_df["loss"] += r.expected_damage_value_usd

        # Urgency-First Greedy
        b_g = agg["Baseline: Urgency-First Greedy"]
        cap_left = {f.facility_id: f.available_capacity for f in facilities}
        for s, r in sorted(zip(shipments, raw_res), key=lambda sr: sr[1].remaining_safe_exposure_p50_min or 999.0):
            compat = [f for f in facilities if f.is_compatible(catalog[s.product_id]) and cap_left[f.facility_id] > 0]
            if compat and r.cold_limit_violation_prob >= 0.2:
                chosen = min(compat, key=lambda f: haversine_km(s.location, f.location))
                cap_left[chosen.facility_id] -= 1
                t_min = (haversine_km(s.location, chosen.location) * 1.22 / 58.0) * 60.0
                b_g["rescued"] += 1
                b_g["times"].append(t_min)
                b_g["loss"] += 950.0 + 16.0 * t_min + 0.12 * r.expected_damage_value_usd
            else:
                b_g["unresolved"] += 1
                b_g["loss"] += r.expected_damage_value_usd

        # Nearest Available (ignores capacity contention check)
        b_n = agg["Baseline: Nearest Available"]
        used_n: dict[str, int] = {f.facility_id: 0 for f in facilities}
        for s, r in zip(shipments, raw_res):
            compat = [f for f in facilities if f.is_compatible(catalog[s.product_id])]
            if compat and r.cold_limit_violation_prob >= 0.2:
                chosen = min(compat, key=lambda f: haversine_km(s.location, f.location))
                used_n[chosen.facility_id] += 1
                if used_n[chosen.facility_id] > chosen.available_capacity:
                    b_n["conflicts"] += 1
                    b_n["loss"] += 0.65 * r.expected_damage_value_usd
                t_min = (haversine_km(s.location, chosen.location) * 1.22 / 58.0) * 60.0
                b_n["rescued"] += 1
                b_n["times"].append(t_min)
                b_n["loss"] += 950.0 + 16.0 * t_min + 0.15 * r.expected_damage_value_usd
            else:
                b_n["unresolved"] += 1
                b_n["loss"] += r.expected_damage_value_usd

    return [
        WinterBenchmarkRow(
            strategy_name=name,
            rescued_count=int(vals["rescued"]),
            unresolved_count=int(vals["unresolved"]),
            expected_cargo_loss_usd=round(float(vals["loss"]), 2),
            avg_travel_min=round(float(np.mean(vals["times"])) if vals["times"] else 0.0, 1),
            capacity_conflicts=int(vals["conflicts"]),
        )
        for name, vals in agg.items()
    ]
