import { ArrowRight, Snowflake } from "lucide-react";

export const WINTER_PRODUCT_HIGHLIGHTS = [
  {
    id: "paints",
    category: "Water-Based Paints",
    examples: "Latex, acrylic, water-based stains & coatings",
    safeMin: ">= 5°C",
    risk: "Freezing · Emulsion separation",
    severity: "freeze",
  },
  {
    id: "adhesives",
    category: "Adhesives & Sealants",
    examples: "Construction glue, liquid latex, water-based inks",
    safeMin: ">= 5°C",
    risk: "Crystallisation · Viscosity loss",
    severity: "freeze",
  },
  {
    id: "pharma",
    category: "Vaccines & Biologics",
    examples: "Insulin, fertility meds, diagnostic reagents",
    safeMin: ">= 2°C",
    risk: "Accidental freezing · Potency loss",
    severity: "freeze",
  },
  {
    id: "produce",
    category: "Winter Produce",
    examples: "Bananas, tomatoes, mangoes, papayas, potatoes",
    safeMin: ">= 10–13°C",
    risk: "Chilling injury above 0°C",
    severity: "chill",
  },
  {
    id: "flowers",
    category: "Flowers & Horticulture",
    examples: "Roses, orchids, carnations, seedlings, nursery plants",
    safeMin: ">= 4–8°C",
    risk: "Frost injury · Tissue damage",
    severity: "chill",
  },
  {
    id: "cosmetics",
    category: "Cosmetics & Skincare",
    examples: "Creams, lotions, serums, liquid foundations",
    safeMin: ">= 5°C",
    risk: "Freeze–thaw · Separation",
    severity: "chill",
  },
  {
    id: "cleaning",
    category: "Cleaning Liquids",
    examples: "Liquid detergents, water-based household cleaners",
    safeMin: ">= 2°C",
    risk: "Freezing · Packaging damage",
    severity: "freeze",
  },
  {
    id: "beverages",
    category: "Beverages & Dairy",
    examples: "Fruit juices, milk, concentrates, sauces, dressings",
    safeMin: ">= 1–4°C",
    risk: "Freezing · Expansion & separation",
    severity: "freeze",
  },
  {
    id: "electronics",
    category: "Batteries & Electronics",
    examples: "Li-ion battery packs, precision instruments",
    safeMin: ">= 0°C",
    risk: "Cold perf. drop · Condensation",
    severity: "chill",
  },
];

export function WinterProductsStrip({ onOpenWinter }) {
  return (
    <section
      aria-label="Winter-affected products overview"
      style={{
        margin: "12px 16px 0",
        padding: "14px 16px",
        borderRadius: "10px",
        background: "linear-gradient(180deg, #10131A 0%, #0B0D12 100%)",
        border: "1px solid rgba(91, 164, 255, 0.28)",
        color: "#F2F5FA",
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "10px",
          marginBottom: "10px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
          <span
            style={{
              width: "30px",
              height: "30px",
              borderRadius: "8px",
              background: "rgba(91, 164, 255, 0.14)",
              border: "1px solid rgba(91, 164, 255, 0.35)",
              display: "grid",
              placeItems: "center",
              color: "#5BA4FF",
              flexShrink: 0,
            }}
          >
            <Snowflake size={16} />
          </span>
          <div>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" }}>
              <strong style={{ fontSize: "13.5px", letterSpacing: "0.01em", color: "#F5F8FC" }}>
                Winter-Affected Cargo — Cold Damage Protection
              </strong>
              <span
                className="mono"
                style={{
                  fontSize: "10px",
                  padding: "2px 6px",
                  borderRadius: "4px",
                  background: "rgba(247, 181, 208, 0.14)",
                  color: "#F7B5D0",
                  border: "1px solid rgba(247, 181, 208, 0.32)",
                }}
              >
                9 CATEGORIES · COLD-ONLY
              </span>
            </div>
            <div style={{ fontSize: "11.5px", color: "#9AA6B8", marginTop: "1px" }}>
              Predict the cold. Prevent the damage. Illustrative thresholds — verify manufacturer specs.
            </div>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={onOpenWinter}
          style={{
            fontSize: "12px",
            padding: "6px 12px",
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            flexShrink: 0,
          }}
        >
          Open Winter Shield
          <ArrowRight size={14} />
        </button>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(205px, 1fr))",
          gap: "8px",
        }}
      >
        {WINTER_PRODUCT_HIGHLIGHTS.map((item) => {
          const isFreeze = item.severity === "freeze";
          const accent = isFreeze ? "#5BA4FF" : "#F7B5D0";
          const accentBg = isFreeze ? "rgba(91, 164, 255, 0.12)" : "rgba(247, 181, 208, 0.12)";
          return (
            <button
              key={item.id}
              type="button"
              onClick={onOpenWinter}
              style={{
                textAlign: "left",
                padding: "9px 10px",
                borderRadius: "7px",
                background: "#131722",
                border: "1px solid rgba(255, 255, 255, 0.08)",
                color: "inherit",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: "3px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "6px",
                }}
              >
                <span style={{ fontSize: "12px", fontWeight: 600, color: "#F2F5FA" }}>
                  {item.category}
                </span>
                <span
                  className="mono"
                  style={{
                    fontSize: "10px",
                    fontWeight: 600,
                    padding: "1px 5px",
                    borderRadius: "4px",
                    color: accent,
                    background: accentBg,
                    whiteSpace: "nowrap",
                  }}
                >
                  {item.safeMin}
                </span>
              </div>
              <span style={{ fontSize: "11px", color: "#9AA6B8", lineHeight: 1.25 }}>
                {item.examples}
              </span>
              <span style={{ fontSize: "10.5px", color: accent, marginTop: "2px" }}>
                {item.risk}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
