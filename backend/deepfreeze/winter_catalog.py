"""Configurable cold-only commodity intelligence database for DEEPFREEZE Winter."""

from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field


class WinterCategory(str, Enum):
    WATER_BASED_PAINTS = "WATER_BASED_PAINTS"
    ADHESIVES_FORMULATIONS = "ADHESIVES_FORMULATIONS"
    PHARMACEUTICALS = "PHARMACEUTICALS"
    WINTER_PRODUCE = "WINTER_PRODUCE"
    FLOWERS_HORTICULTURE = "FLOWERS_HORTICULTURE"
    COSMETICS_PERSONAL_CARE = "COSMETICS_PERSONAL_CARE"
    CLEANING_LIQUIDS = "CLEANING_LIQUIDS"
    BEVERAGES_LIQUID_FOODS = "BEVERAGES_LIQUID_FOODS"
    BATTERIES_ELECTRONICS = "BATTERIES_ELECTRONICS"


class DamageMechanism(str, Enum):
    FREEZING_INJURY = "FREEZING_INJURY"
    CHILLING_INJURY = "CHILLING_INJURY"
    FROST_DAMAGE = "FROST_DAMAGE"
    FREEZE_THAW_DAMAGE = "FREEZE_THAW_DAMAGE"
    CRYSTALLISATION = "CRYSTALLISATION"
    EMULSION_SEPARATION = "EMULSION_SEPARATION"
    COAGULATION = "COAGULATION"
    VISCOSITY_CHANGE = "VISCOSITY_CHANGE"
    LOSS_OF_USABILITY = "LOSS_OF_USABILITY"
    PERFORMANCE_DEGRADATION = "PERFORMANCE_DEGRADATION"
    CONDENSATION = "CONDENSATION"
    DEHYDRATION_TISSUE_DAMAGE = "DEHYDRATION_TISSUE_DAMAGE"


class CommodityProfile(BaseModel):
    """Configurable cold-sensitivity specification for a single product."""

    product_id: str = Field(..., min_length=2, max_length=64)
    product_name: str = Field(..., min_length=2, max_length=120)
    category: WinterCategory
    min_safe_temp_c: float
    critical_freezing_threshold_c: float | None = None
    chilling_threshold_c: float | None = None
    max_cold_exposure_min: float = Field(60.0, gt=0.0)
    freeze_thaw_sensitive: bool = False
    crystallisation_sensitive: bool = False
    separation_sensitive: bool = False
    condensation_sensitive: bool = False
    humidity_requirement: str = "Standard dry transport"
    packaging_insulation: str = "Insulated liner recommended in winter"
    damage_mechanisms: list[DamageMechanism] = Field(default_factory=list)
    reversible_damage: bool = False
    requires_freezing_for_damage: bool = True
    indian_transport_relevant: bool = True
    reference_note: str = "Illustrative handling guideline; verify manufacturer TDS."
    source_reliability: Literal["HIGH", "MEDIUM", "ILLUSTRATIVE"] = "ILLUSTRATIVE"
    verification_status: Literal["VERIFIED", "ILLUSTRATIVE"] = "ILLUSTRATIVE"
    nominal_cooling_loss_rate: float = Field(0.0085, gt=0.0)
    typical_value_usd: float = Field(45_000.0, ge=0.0)


# Extensible built-in catalog across all 9 required winter-sensitive categories
DEFAULT_COMMODITIES: list[CommodityProfile] = [
    # A. Water-based paints and coatings
    CommodityProfile(
        product_id="PNT-LATEX-01",
        product_name="Water-Based Latex Paint",
        category=WinterCategory.WATER_BASED_PAINTS,
        min_safe_temp_c=5.0,
        critical_freezing_threshold_c=0.0,
        chilling_threshold_c=4.0,
        max_cold_exposure_min=45.0,
        freeze_thaw_sensitive=True,
        separation_sensitive=True,
        damage_mechanisms=[
            DamageMechanism.FREEZING_INJURY,
            DamageMechanism.FREEZE_THAW_DAMAGE,
            DamageMechanism.EMULSION_SEPARATION,
            DamageMechanism.COAGULATION,
            DamageMechanism.LOSS_OF_USABILITY,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=True,
        packaging_insulation="Heated trailer or insulated pallet blanket",
        reference_note="Typical water-based paint TDS recommends storage >=5 C to avoid freeze-thaw coagulation.",
        source_reliability="MEDIUM",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0075,
        typical_value_usd=38_000.0,
    ),
    CommodityProfile(
        product_id="PNT-ACRYLIC-02",
        product_name="Industrial Acrylic Coating",
        category=WinterCategory.WATER_BASED_PAINTS,
        min_safe_temp_c=5.0,
        critical_freezing_threshold_c=0.0,
        max_cold_exposure_min=50.0,
        freeze_thaw_sensitive=True,
        separation_sensitive=True,
        damage_mechanisms=[
            DamageMechanism.FREEZING_INJURY,
            DamageMechanism.VISCOSITY_CHANGE,
            DamageMechanism.COAGULATION,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=True,
        packaging_insulation="Insulated drums in heated enclosure",
        reference_note="General coatings industry winter storage guidance (verify product SDS).",
        source_reliability="MEDIUM",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0072,
        typical_value_usd=62_000.0,
    ),
    # B. Adhesives & industrial formulations
    CommodityProfile(
        product_id="ADH-LATEX-01",
        product_name="Water-Based Latex Adhesive",
        category=WinterCategory.ADHESIVES_FORMULATIONS,
        min_safe_temp_c=5.0,
        critical_freezing_threshold_c=0.0,
        chilling_threshold_c=5.0,
        max_cold_exposure_min=40.0,
        freeze_thaw_sensitive=True,
        crystallisation_sensitive=True,
        separation_sensitive=True,
        damage_mechanisms=[
            DamageMechanism.FREEZING_INJURY,
            DamageMechanism.CRYSTALLISATION,
            DamageMechanism.VISCOSITY_CHANGE,
            DamageMechanism.LOSS_OF_USABILITY,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=True,
        packaging_insulation="Thermal drum wraps + heated staging hub",
        reference_note="Water-based adhesives lose bonding integrity after freezing/separation.",
        source_reliability="MEDIUM",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0080,
        typical_value_usd=48_000.0,
    ),
    CommodityProfile(
        product_id="ADH-INK-02",
        product_name="Water-Based Printing Ink",
        category=WinterCategory.ADHESIVES_FORMULATIONS,
        min_safe_temp_c=7.0,
        critical_freezing_threshold_c=0.0,
        chilling_threshold_c=6.0,
        max_cold_exposure_min=55.0,
        freeze_thaw_sensitive=True,
        crystallisation_sensitive=True,
        damage_mechanisms=[
            DamageMechanism.CRYSTALLISATION,
            DamageMechanism.VISCOSITY_CHANGE,
            DamageMechanism.EMULSION_SEPARATION,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=False,
        packaging_insulation="Insulated totes; avoid unheated overnight docks",
        reference_note="Illustrative printing formulation threshold; verify vendor spec.",
        source_reliability="ILLUSTRATIVE",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0082,
        typical_value_usd=54_000.0,
    ),
    # C. Pharmaceuticals & healthcare
    CommodityProfile(
        product_id="PHR-VAX-01",
        product_name="Freeze-Sensitive Vaccines (2–8 C)",
        category=WinterCategory.PHARMACEUTICALS,
        min_safe_temp_c=2.0,
        critical_freezing_threshold_c=0.0,
        chilling_threshold_c=None,
        max_cold_exposure_min=20.0,
        freeze_thaw_sensitive=True,
        damage_mechanisms=[
            DamageMechanism.FREEZING_INJURY,
            DamageMechanism.LOSS_OF_USABILITY,
            DamageMechanism.PERFORMANCE_DEGRADATION,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=True,
        packaging_insulation="WHO-grade passive insulated shipper + freeze-free phase-change packs",
        reference_note="WHO vaccine handling principle: protect freeze-sensitive vaccines from <2 C / freezing (manufacturer-specific).",
        source_reliability="HIGH",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0065,
        typical_value_usd=260_000.0,
    ),
    CommodityProfile(
        product_id="PHR-INS-02",
        product_name="Unopened Insulin Vials",
        category=WinterCategory.PHARMACEUTICALS,
        min_safe_temp_c=2.0,
        critical_freezing_threshold_c=0.0,
        max_cold_exposure_min=25.0,
        freeze_thaw_sensitive=True,
        damage_mechanisms=[
            DamageMechanism.FREEZING_INJURY,
            DamageMechanism.PERFORMANCE_DEGRADATION,
            DamageMechanism.LOSS_OF_USABILITY,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=True,
        packaging_insulation="Validated thermal container with freeze indicator",
        reference_note="General manufacturer labeling states unopened insulin must not be frozen (verify exact brand label).",
        source_reliability="HIGH",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0062,
        typical_value_usd=190_000.0,
    ),
    # D. Winter agricultural produce (chilling vs freezing!)
    CommodityProfile(
        product_id="AGR-BANANA-01",
        product_name="Fresh Bananas",
        category=WinterCategory.WINTER_PRODUCE,
        min_safe_temp_c=13.0,
        critical_freezing_threshold_c=-0.8,
        chilling_threshold_c=13.0,
        max_cold_exposure_min=60.0,
        humidity_requirement="85–95% RH",
        damage_mechanisms=[
            DamageMechanism.CHILLING_INJURY,
            DamageMechanism.FREEZING_INJURY,
            DamageMechanism.DEHYDRATION_TISSUE_DAMAGE,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=False,
        packaging_insulation="Ventilated thermal tarpaulin / heated reefer in North India winter",
        reference_note="Postharvest literature notes chilling injury in bananas below ~13 C (well above 0 C).",
        source_reliability="HIGH",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0110,
        typical_value_usd=26_000.0,
    ),
    CommodityProfile(
        product_id="AGR-TOMATO-02",
        product_name="Fresh Tomatoes",
        category=WinterCategory.WINTER_PRODUCE,
        min_safe_temp_c=10.0,
        critical_freezing_threshold_c=-0.5,
        chilling_threshold_c=10.0,
        max_cold_exposure_min=70.0,
        humidity_requirement="85–90% RH",
        damage_mechanisms=[
            DamageMechanism.CHILLING_INJURY,
            DamageMechanism.FREEZING_INJURY,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=False,
        packaging_insulation="Insulated crates preventing night-time cold air drafting",
        reference_note="Postharvest chilling sensitivity commonly occurs below ~10 C depending on ripeness.",
        source_reliability="MEDIUM",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0105,
        typical_value_usd=18_000.0,
    ),
    CommodityProfile(
        product_id="AGR-POTATO-03",
        product_name="Potatoes (Seed & Table)",
        category=WinterCategory.WINTER_PRODUCE,
        min_safe_temp_c=4.0,
        critical_freezing_threshold_c=-0.8,
        chilling_threshold_c=4.0,
        max_cold_exposure_min=90.0,
        humidity_requirement="90–95% RH",
        damage_mechanisms=[
            DamageMechanism.CHILLING_INJURY,
            DamageMechanism.FREEZING_INJURY,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=False,
        packaging_insulation="Breathable insulated sacks in frost-free store",
        reference_note="Cold-induced sweetening and frost injury risk below ~4 C / 0 C.",
        source_reliability="MEDIUM",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0090,
        typical_value_usd=16_000.0,
    ),
    # E. Flowers & horticulture
    CommodityProfile(
        product_id="FLR-ORCHID-01",
        product_name="Cut Orchids",
        category=WinterCategory.FLOWERS_HORTICULTURE,
        min_safe_temp_c=10.0,
        critical_freezing_threshold_c=0.0,
        chilling_threshold_c=10.0,
        max_cold_exposure_min=35.0,
        humidity_requirement="85–95% RH",
        damage_mechanisms=[
            DamageMechanism.CHILLING_INJURY,
            DamageMechanism.FROST_DAMAGE,
            DamageMechanism.DEHYDRATION_TISSUE_DAMAGE,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=False,
        packaging_insulation="Thermal fleece sleeves + insulated floral cartons",
        reference_note="Tropical orchids exhibit chilling injury well above freezing (~10 C).",
        source_reliability="MEDIUM",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0125,
        typical_value_usd=34_000.0,
    ),
    CommodityProfile(
        product_id="FLR-ROSE-02",
        product_name="Cut Roses & Nursery Seedlings",
        category=WinterCategory.FLOWERS_HORTICULTURE,
        min_safe_temp_c=1.0,
        critical_freezing_threshold_c=-0.5,
        chilling_threshold_c=1.0,
        max_cold_exposure_min=45.0,
        humidity_requirement="85–95% RH",
        damage_mechanisms=[
            DamageMechanism.FROST_DAMAGE,
            DamageMechanism.FREEZING_INJURY,
            DamageMechanism.DEHYDRATION_TISSUE_DAMAGE,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=True,
        packaging_insulation="Moisture-retaining insulated floral boxes",
        reference_note="Protect cut blooms and seedlings against sub-zero frost pockets on overnight transit.",
        source_reliability="ILLUSTRATIVE",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0115,
        typical_value_usd=28_000.0,
    ),
    # F. Cosmetics & personal care
    CommodityProfile(
        product_id="COS-CREAM-01",
        product_name="Skincare Creams & Emulsion Serums",
        category=WinterCategory.COSMETICS_PERSONAL_CARE,
        min_safe_temp_c=4.0,
        critical_freezing_threshold_c=0.0,
        chilling_threshold_c=4.0,
        max_cold_exposure_min=60.0,
        freeze_thaw_sensitive=True,
        crystallisation_sensitive=True,
        separation_sensitive=True,
        damage_mechanisms=[
            DamageMechanism.EMULSION_SEPARATION,
            DamageMechanism.CRYSTALLISATION,
            DamageMechanism.VISCOSITY_CHANGE,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=False,
        packaging_insulation="Insulated cartons avoiding freeze-thaw swings",
        reference_note="Oil-in-water cosmetic emulsions separate or crystallise under cold/freeze-thaw stress.",
        source_reliability="ILLUSTRATIVE",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0085,
        typical_value_usd=52_000.0,
    ),
    # G. Cleaning products & household liquids
    CommodityProfile(
        product_id="CLN-DET-01",
        product_name="Liquid Detergent & Water-Based Cleaners",
        category=WinterCategory.CLEANING_LIQUIDS,
        min_safe_temp_c=3.0,
        critical_freezing_threshold_c=-2.0,
        chilling_threshold_c=3.0,
        max_cold_exposure_min=75.0,
        separation_sensitive=True,
        damage_mechanisms=[
            DamageMechanism.FREEZING_INJURY,
            DamageMechanism.EMULSION_SEPARATION,
            DamageMechanism.VISCOSITY_CHANGE,
        ],
        reversible_damage=True,
        requires_freezing_for_damage=True,
        packaging_insulation="Insulated outer wrap preventing bottle cracking/separation",
        reference_note="Illustrative household liquid guidance; some phase separation reverses with gentle warming.",
        source_reliability="ILLUSTRATIVE",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0078,
        typical_value_usd=22_000.0,
    ),
    # H. Beverages & liquid food products
    CommodityProfile(
        product_id="BEV-JUICE-01",
        product_name="Fruit Juice & Dairy Liquids",
        category=WinterCategory.BEVERAGES_LIQUID_FOODS,
        min_safe_temp_c=1.0,
        critical_freezing_threshold_c=-1.0,
        chilling_threshold_c=1.0,
        max_cold_exposure_min=55.0,
        freeze_thaw_sensitive=True,
        separation_sensitive=True,
        damage_mechanisms=[
            DamageMechanism.FREEZING_INJURY,
            DamageMechanism.EMULSION_SEPARATION,
            DamageMechanism.LOSS_OF_USABILITY,
        ],
        reversible_damage=False,
        requires_freezing_for_damage=True,
        packaging_insulation="Insulated reefer preventing accidental freezing & pack expansion",
        reference_note="Freezing causes expansion damage, separation, and texture deterioration.",
        source_reliability="MEDIUM",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0092,
        typical_value_usd=31_000.0,
    ),
    # I. Batteries & sensitive electronics
    CommodityProfile(
        product_id="BAT-LION-01",
        product_name="Lithium-Ion Battery Packs",
        category=WinterCategory.BATTERIES_ELECTRONICS,
        min_safe_temp_c=0.0,
        critical_freezing_threshold_c=-10.0,
        chilling_threshold_c=0.0,
        max_cold_exposure_min=80.0,
        condensation_sensitive=True,
        humidity_requirement="Dry (<60% RH); prevent rapid cold-to-warm condensation",
        damage_mechanisms=[
            DamageMechanism.PERFORMANCE_DEGRADATION,
            DamageMechanism.CONDENSATION,
        ],
        reversible_damage=True,
        requires_freezing_for_damage=False,
        packaging_insulation="Moisture-barrier sealed pack + desiccant + gradual acclimation",
        reference_note="Cold lowers discharge performance temporarily; charging sub-zero or rapid condensation risks permanent damage.",
        source_reliability="HIGH",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0070,
        typical_value_usd=140_000.0,
    ),
    CommodityProfile(
        product_id="ELC-INST-02",
        product_name="Precision Electronic Instruments",
        category=WinterCategory.BATTERIES_ELECTRONICS,
        min_safe_temp_c=5.0,
        critical_freezing_threshold_c=None,
        chilling_threshold_c=5.0,
        max_cold_exposure_min=90.0,
        condensation_sensitive=True,
        humidity_requirement="Low RH with sealed anti-condensation barrier",
        damage_mechanisms=[
            DamageMechanism.CONDENSATION,
            DamageMechanism.PERFORMANCE_DEGRADATION,
        ],
        reversible_damage=True,
        requires_freezing_for_damage=False,
        packaging_insulation="Vapor-barrier case with desiccant packs",
        reference_note="Moving cold precision electronics directly into warm humid bays triggers internal condensation.",
        source_reliability="MEDIUM",
        verification_status="ILLUSTRATIVE",
        nominal_cooling_loss_rate=0.0068,
        typical_value_usd=165_000.0,
    ),
]


def get_default_catalog() -> dict[str, CommodityProfile]:
    return {item.product_id: item for item in DEFAULT_COMMODITIES}
