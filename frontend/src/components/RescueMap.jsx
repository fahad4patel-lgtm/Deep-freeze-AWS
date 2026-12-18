import { useMemo } from "react";

function buildCurve(x1, y1, x2, y2, arcSign = 1) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const nx = -dy * 0.16 * arcSign;
  const ny = dx * 0.16 * arcSign;
  const c1x = x1 + dx * 0.25 + nx;
  const c1y = y1 + dy * 0.25 + ny;
  const c2x = x1 + dx * 0.72 + nx * 0.6;
  const c2y = y1 + dy * 0.72 + ny * 0.6;
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(
    1
  )} ${c2y.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

function shortHubCode(facilityId) {
  return facilityId ? facilityId.replace(/^FAC-/, "") : "";
}

export function RescueMap({
  scenario,
  assessmentsById,
  assignmentsById,
  selectedShipmentId,
  onSelectShipment,
}) {
  const projected = useMemo(() => {
    if (!scenario) return { shipPts: {}, hubPts: {} };
    const allPts = [
      ...scenario.shipments.map((s) => s.location),
      ...scenario.facilities.map((f) => f.location),
    ];
    const lats = allPts.map((p) => p.lat);
    const lons = allPts.map((p) => p.lon);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const latSpan = Math.max(0.18, maxLat - minLat);
    const lonSpan = Math.max(0.24, maxLon - minLon);

    // Spacious full-card projection (viewBox 840 x 560)
    const xMin = 90;
    const xMax = 750;
    const yMin = 75;
    const yMax = 475;

    const project = (loc) => {
      const nx = (loc.lon - minLon) / lonSpan;
      const ny = 1 - (loc.lat - minLat) / latSpan;
      return {
        x: xMin + nx * (xMax - xMin),
        y: yMin + ny * (yMax - yMin),
      };
    };

    const shipPts = {};
    for (const s of scenario.shipments) {
      shipPts[s.shipment_id] = project(s.location);
    }
    const hubPts = {};
    for (const f of scenario.facilities) {
      hubPts[f.facility_id] = project(f.location);
    }
    return { shipPts, hubPts };
  }, [scenario]);

  if (!scenario) return null;

  const selectedShipment = scenario.shipments.find(
    (s) => s.shipment_id === selectedShipmentId
  );
  const selectedAssignment = selectedShipment
    ? assignmentsById[selectedShipment.shipment_id]
    : null;
  const selectedAssessment = selectedShipment
    ? assessmentsById[selectedShipment.shipment_id]
    : null;

  const selShipPt = selectedShipment
    ? projected.shipPts[selectedShipment.shipment_id]
    : null;
  const targetFacId =
    selectedAssignment?.action === "RESCUE"
      ? selectedAssignment.primary_facility_id
      : null;
  const backupFacId = selectedAssignment?.backup_facility_id || null;
  const targetHubPt = targetFacId ? projected.hubPts[targetFacId] : null;
  const backupHubPt = backupFacId ? projected.hubPts[backupFacId] : null;

  const primaryCurve =
    selShipPt && targetHubPt
      ? buildCurve(selShipPt.x, selShipPt.y, targetHubPt.x, targetHubPt.y, 1)
      : null;
  const backupCurve =
    selShipPt && backupHubPt
      ? buildCurve(selShipPt.x, selShipPt.y, backupHubPt.x, backupHubPt.y, -1)
      : null;

  return (
    <div className="map-stage-wrap">
      <svg
        className="map-svg"
        viewBox="0 0 840 560"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`Corridor map showing shipments, cold-storage hubs, and rescue route for ${selectedShipmentId || ""}`}
      >
        <defs>
          <pattern id="map-grid" width="48" height="48" patternUnits="userSpaceOnUse">
            <path
              d="M48 0H0V48"
              fill="none"
              stroke="rgba(255,255,255,0.035)"
              strokeWidth="1"
            />
          </pattern>
          <radialGradient id="glowRed" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FF5C5C" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#FF5C5C" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="glowCyan" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#5EC8FF" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#5EC8FF" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="routeGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#FF8A8A" />
            <stop offset="100%" stopColor="#5EC8FF" />
          </linearGradient>
        </defs>

        <rect width="840" height="560" fill="url(#map-grid)" />
        <circle
          cx="420"
          cy="280"
          r="240"
          fill="none"
          stroke="rgba(255,255,255,0.04)"
          strokeDasharray="2 8"
        />
        <circle
          cx="420"
          cy="280"
          r="145"
          fill="none"
          stroke="rgba(255,255,255,0.04)"
          strokeDasharray="2 8"
        />

        {/* Selected Shipment & Target Hub Ambient Glow */}
        {selShipPt && (
          <circle cx={selShipPt.x} cy={selShipPt.y} r="75" fill="url(#glowRed)" />
        )}
        {targetHubPt && (
          <circle cx={targetHubPt.x} cy={targetHubPt.y} r="85" fill="url(#glowCyan)" />
        )}

        {/* Secondary Fleet Routes (subtle) */}
        {scenario.shipments.map((s) => {
          if (s.shipment_id === selectedShipmentId) return null;
          const a = assignmentsById[s.shipment_id];
          if (!a || a.action !== "RESCUE" || !a.primary_facility_id) return null;
          const sp = projected.shipPts[s.shipment_id];
          const hp = projected.hubPts[a.primary_facility_id];
          if (!sp || !hp) return null;
          return (
            <path
              key={`vec-${s.shipment_id}`}
              d={buildCurve(sp.x, sp.y, hp.x, hp.y, 1)}
              fill="none"
              stroke="rgba(94,200,255,0.16)"
              strokeWidth="1.2"
            />
          );
        })}

        {/* Backup Route */}
        {backupCurve && (
          <path
            d={backupCurve}
            fill="none"
            stroke="rgba(94,200,255,0.45)"
            strokeWidth="1.5"
            strokeDasharray="3 8"
            strokeLinecap="round"
            className="flow-slow"
          />
        )}

        {/* Active Selected Primary Rescue Route */}
        {primaryCurve && (
          <>
            <path
              d={primaryCurve}
              fill="none"
              stroke="#5EC8FF"
              strokeOpacity="0.14"
              strokeWidth="9"
              strokeLinecap="round"
            />
            <path
              d={primaryCurve}
              fill="none"
              stroke="url(#routeGrad)"
              strokeWidth="2.5"
              strokeDasharray="8 6"
              strokeLinecap="round"
              className="flow"
            />
          </>
        )}

        {/* Cold-Storage Hubs */}
        {scenario.facilities.map((fac) => {
          const pt = projected.hubPts[fac.facility_id];
          if (!pt) return null;
          const isTarget = fac.facility_id === targetFacId;
          const isBackup = fac.facility_id === backupFacId;
          const available = fac.operational
            ? Math.max(0, fac.total_capacity - fac.occupied_capacity)
            : 0;
          const short = shortHubCode(fac.facility_id);

          if (isTarget) {
            return (
              <g key={fac.facility_id}>
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r="28"
                  fill="none"
                  stroke="#5EC8FF"
                  strokeOpacity="0.5"
                  strokeDasharray="3 7"
                  className="sweep"
                />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r="18"
                  fill="#0C1A26"
                  stroke="#5EC8FF"
                  strokeWidth="1.5"
                />
                <path
                  d={`M${pt.x} ${pt.y - 8} V${pt.y + 8} M${pt.x - 7} ${pt.y - 4} L${
                    pt.x + 7
                  } ${pt.y + 4} M${pt.x + 7} ${pt.y - 4} L${pt.x - 7} ${pt.y + 4}`}
                  stroke="#5EC8FF"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  fill="none"
                />
                <rect
                  x={pt.x - 46}
                  y={pt.y + 28}
                  width="92"
                  height="22"
                  rx="11"
                  fill="rgba(12,26,38,0.94)"
                  stroke="rgba(94,200,255,0.55)"
                />
                <text
                  x={pt.x}
                  y={pt.y + 43}
                  textAnchor="middle"
                  fontFamily="JetBrains Mono, monospace"
                  fontSize="11"
                  fontWeight="600"
                  fill="#9FDCFF"
                >
                  {short}
                </text>
              </g>
            );
          }

          const labelText = !fac.operational
            ? `${short} (OFF)`
            : isBackup
            ? `${short} · backup`
            : `${short} ${available}/${fac.total_capacity}`;
          const labelW = Math.max(82, labelText.length * 7 + 16);

          return (
            <g key={fac.facility_id}>
              <circle
                cx={pt.x}
                cy={pt.y}
                r="13"
                fill={!fac.operational ? "#271014" : "#0E141D"}
                stroke={!fac.operational ? "rgba(255,92,92,0.55)" : "rgba(255,255,255,0.28)"}
                strokeWidth="1.5"
              />
              <circle
                cx={pt.x}
                cy={pt.y}
                r="3.5"
                fill={!fac.operational ? "#FF5C5C" : "rgba(255,255,255,0.55)"}
              />
              <rect
                x={pt.x - labelW / 2}
                y={pt.y + 20}
                width={labelW}
                height="20"
                rx="10"
                fill="rgba(13,18,27,0.9)"
                stroke={!fac.operational ? "rgba(255,92,92,0.4)" : "rgba(255,255,255,0.14)"}
              />
              <text
                x={pt.x}
                y={pt.y + 34}
                textAnchor="middle"
                fontFamily="JetBrains Mono, monospace"
                fontSize="10.5"
                fontWeight="500"
                fill={!fac.operational ? "#FF8F8F" : "#A7B1C2"}
              >
                {labelText}
              </text>
            </g>
          );
        })}

        {/* Non-Selected Shipments */}
        {scenario.shipments.map((s) => {
          if (s.shipment_id === selectedShipmentId) return null;
          const pt = projected.shipPts[s.shipment_id];
          const a = assessmentsById[s.shipment_id];
          if (!pt || !a) return null;
          const isCrit = a.risk_tier === "CRITICAL";
          const isWarn = a.risk_tier === "HIGH" || a.risk_tier === "MODERATE";
          const color = isCrit ? "#FF5C5C" : isWarn ? "#F2B544" : "#3DDC97";

          return (
            <g
              key={s.shipment_id}
              className="map-node"
              tabIndex={0}
              role="button"
              aria-label={`Select ${s.shipment_id}`}
              onClick={() => onSelectShipment(s.shipment_id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectShipment(s.shipment_id);
                }
              }}
            >
              <circle cx={pt.x} cy={pt.y} r={isCrit ? 6.5 : 5} fill={color} />
              {isCrit && (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r="6.5"
                  fill="none"
                  stroke="#FF5C5C"
                  strokeWidth="1.5"
                  className="pulse pulse2"
                />
              )}
            </g>
          );
        })}

        {/* Selected Shipment Pin */}
        {selectedShipment && selShipPt && (
          <g className="map-node">
            <circle
              cx={selShipPt.x}
              cy={selShipPt.y}
              r="9"
              fill={
                selectedAssessment?.risk_tier === "LOW"
                  ? "#3DDC97"
                  : selectedAssessment?.risk_tier === "MODERATE"
                  ? "#F2B544"
                  : "#FF5C5C"
              }
            />
            <circle
              cx={selShipPt.x}
              cy={selShipPt.y}
              r="9"
              fill="none"
              stroke="#FF5C5C"
              strokeWidth="2"
              className="pulse"
            />
            <circle cx={selShipPt.x} cy={selShipPt.y} r="3" fill="#fff" />
            <rect
              x={selShipPt.x - 42}
              y={selShipPt.y - 36}
              width="84"
              height="22"
              rx="11"
              fill="rgba(16, 22, 32, 0.94)"
              stroke="rgba(255,255,255,0.28)"
            />
            <text
              x={selShipPt.x}
              y={selShipPt.y - 21}
              textAnchor="middle"
              fontFamily="JetBrains Mono, monospace"
              fontSize="11"
              fontWeight="600"
              fill="#EEF2F7"
            >
              {selectedShipment.shipment_id}
            </text>
          </g>
        )}

        {/* Moving beacon along selected primary rescue route */}
        {primaryCurve && (
          <circle
            cx="0"
            cy="0"
            r="4.5"
            fill="#fff"
            className="travel"
            style={{ offsetPath: `path('${primaryCurve}')` }}
            aria-hidden="true"
          />
        )}
      </svg>
    </div>
  );
}
