import { useEffect, useRef } from "react";
import L from "leaflet";

const TIER_COLORS = {
  CRITICAL: "#ef4444",
  HIGH: "#f59e0b",
  MODERATE: "#38bdf8",
  LOW: "#10b981",
};

const TIER_SHAPES = {
  CRITICAL: "!",
  HIGH: "▲",
  MODERATE: "◆",
  LOW: "●",
};

export function RescueMap({
  scenario,
  assessmentsById,
  assignmentsById,
  selectedShipmentId,
  onSelectShipment,
  motionPaused,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerGroupRef = useRef(null);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [scenario.region_center.lat, scenario.region_center.lon],
      zoom: 9,
      zoomControl: true,
    });

    L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
      attribution: "&copy; OpenStreetMap contributors &copy; CARTO",
      maxZoom: 18,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Re-render markers and vector lines whenever scenario/plan/selection changes
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group || !scenario) return;

    group.clearLayers();
    const facilityById = Object.fromEntries(
      scenario.facilities.map((f) => [f.facility_id, f])
    );

    // 1. Primary and backup rescue lines
    for (const shipment of scenario.shipments) {
      const assignment = assignmentsById[shipment.shipment_id];
      const isSelected = shipment.shipment_id === selectedShipmentId;
      if (!assignment) continue;

      if (assignment.action === "RESCUE" && assignment.primary_facility_id) {
        const fac = facilityById[assignment.primary_facility_id];
        if (fac) {
          L.polyline(
            [
              [shipment.location.lat, shipment.location.lon],
              [fac.location.lat, fac.location.lon],
            ],
            {
              color: isSelected ? "#38bdf8" : "#0ea5e9",
              weight: isSelected ? 4 : 2.2,
              opacity: isSelected ? 0.95 : 0.6,
            }
          ).addTo(group);
        }

        if (isSelected && assignment.backup_facility_id) {
          const bfac = facilityById[assignment.backup_facility_id];
          if (bfac) {
            L.polyline(
              [
                [shipment.location.lat, shipment.location.lon],
                [bfac.location.lat, bfac.location.lon],
              ],
              {
                color: "#a78bfa",
                weight: 2.5,
                dashArray: "6 6",
                opacity: 0.9,
              }
            ).addTo(group);
          }
        }
      } else if (isSelected) {
        L.polyline(
          [
            [shipment.location.lat, shipment.location.lon],
            [shipment.destination.lat, shipment.destination.lon],
          ],
          {
            color: "#64748b",
            weight: 2,
            dashArray: "4 6",
            opacity: 0.75,
          }
        ).addTo(group);
      }
    }

    // 2. Cold-storage rescue facility markers
    for (const fac of scenario.facilities) {
      const available = fac.operational
        ? Math.max(0, fac.total_capacity - fac.occupied_capacity)
        : 0;
      const shortCode = fac.facility_id.replace("FAC-", "");
      const icon = L.divIcon({
        className: "",
        html: `<div class="df-fac-marker ${fac.operational ? "" : "offline"}">${shortCode} (${available}/${fac.total_capacity})</div>`,
        iconSize: [110, 24],
        iconAnchor: [55, 12],
      });

      const marker = L.marker([fac.location.lat, fac.location.lon], { icon });
      marker.bindTooltip(
        `<strong>${fac.name}</strong><br/>Status: ${
          fac.operational ? "OPERATIONAL" : "OFFLINE"
        }<br/>Spare Bays: ${available} / ${fac.total_capacity}<br/>Temp: ${fac.min_storage_temp_c}°C to ${fac.max_storage_temp_c}°C`,
        { direction: "top" }
      );
      marker.addTo(group);
    }

    // 3. Shipment markers
    for (const shipment of scenario.shipments) {
      const assessment = assessmentsById[shipment.shipment_id];
      const assignment = assignmentsById[shipment.shipment_id];
      const tier = assessment?.risk_tier || "LOW";
      const color = TIER_COLORS[tier] || "#38bdf8";
      const shape = TIER_SHAPES[tier] || "●";
      const isSelected = shipment.shipment_id === selectedShipmentId;
      const shouldPulse = tier === "CRITICAL" && !motionPaused;
      const size = isSelected ? 30 : 24;

      const icon = L.divIcon({
        className: "",
        html: `<div class="df-ship-marker ${shouldPulse ? "df-ship-pulse" : ""}" style="width:${size}px;height:${size}px;background:${color};outline:${isSelected ? "3px solid #ffffff" : "none"};">${shape}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      const marker = L.marker([shipment.location.lat, shipment.location.lon], {
        icon,
      });
      marker.on("click", () => onSelectShipment(shipment.shipment_id));
      marker.bindTooltip(
        `<strong>${shipment.shipment_id}</strong> (${shipment.cargo_type})<br/>` +
          `Risk: ${tier} (${Math.round((assessment?.breach_probability || 0) * 100)}%)<br/>` +
          `Sensor: ${shipment.sensor_status}<br/>` +
          `Plan: ${assignment?.action || "PENDING"}${
            assignment?.primary_facility_id ? " → " + assignment.primary_facility_id : ""
          }`,
        { direction: "top" }
      );
      marker.addTo(group);
    }
  }, [scenario, assessmentsById, assignmentsById, selectedShipmentId, motionPaused, onSelectShipment]);

  return (
    <div>
      <div
        ref={containerRef}
        className="map-container"
        role="region"
        aria-label="Interactive cold-chain fleet and cold-storage hub map"
      />
      <div className="map-legend" aria-label="Map symbol key">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: TIER_COLORS.CRITICAL }} />
          Critical Risk (!)
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: TIER_COLORS.HIGH }} />
          High Risk (▲)
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: TIER_COLORS.MODERATE }} />
          Moderate (◆)
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: TIER_COLORS.LOW }} />
          Low Risk (●)
        </span>
        <span className="legend-item">
          <span
            style={{
              inlineSize: "1.1rem",
              borderBlockEnd: "3px solid #38bdf8",
              display: "inline-block",
            }}
          />
          Primary Rescue Route
        </span>
        <span className="legend-item">
          <span
            style={{
              inlineSize: "1.1rem",
              borderBlockEnd: "2px dashed #a78bfa",
              display: "inline-block",
            }}
          />
          Backup Contingency
        </span>
      </div>
    </div>
  );
}
