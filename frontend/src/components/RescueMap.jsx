import { useMemo } from "react";
import { DEFAULT_THEME_ID, THEMES } from "../themes";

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
  onSelectFacility,
  palette = THEMES[DEFAULT_THEME_ID],
}) {
  const projected = useMemo(() => {
    if (!scenario) return { shipPts: {}, hubPts: {} };
    // Stabilize map projection around fixed facilities so shipments visibly move relative to hubs
    const anchorPts = scenario.facilities.map((f) => f.location);
    const lats = anchorPts.map((p) => p.lat);
    const lons = anchorPts.map((p) => p.lon);
    const minLat = Math.min(...lats) - 0.08;
    const maxLat = Math.max(...lats) + 0.08;
    const minLon = Math.min(...lons) - 0.10;
    const maxLon = Math.max(...lons) + 0.10;
    const latSpan = Math.max(0.24, maxLat - minLat);
    const lonSpan = Math.max(0.30, maxLon - minLon);

    const xMin = 90;
    const xMax = 750;
    const yMin = 75;
    const yMax = 475;

    const project = (loc) => {
      const nx = Math.max(-0.06, Math.min(1.06, (loc.lon - minLon) / lonSpan));
      const ny = Math.max(-0.06, Math.min(1.06, 1 - (loc.lat - minLat) / latSpan));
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

  const isLight = palette.mode === "light";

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
              stroke="var(--map-grid)"
              strokeWidth="1"
            />
          </pattern>
          <radialGradient id="glowRed" cx="50%" cy="50%" r="50%">
            <stop
              offset="0%"
              stopColor={palette.red}
              stopOpacity={isLight ? "0.14" : "0.28"}
            />
            <stop offset="100%" stopColor={palette.red} stopOpacity="0" />
          </radialGradient>
          <radialGradient id="glowAccent" cx="50%" cy="50%" r="50%">
            <stop
              offset="0%"
              stopColor={palette.accent}
              stopOpacity={isLight ? "0.14" : "0.24"}
            />
            <stop offset="100%" stopColor={palette.accent} stopOpacity="0" />
          </radialGradient>
          <linearGradient id="routeGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={palette.redSoft} />
            <stop offset="100%" stopColor={palette.accent} />
          </linearGradient>
        </defs>

        <rect width="840" height="560" fill="url(#map-grid)" />
        <circle
          cx="420"
          cy="280"
          r="240"
          fill="none"
          stroke="var(--map-ring)"
          strokeDasharray="2 8"
        />
        <circle
          cx="420"
          cy="280"
          r="145"
          fill="none"
          stroke="var(--map-ring)"
          strokeDasharray="2 8"
        />

        {/* Selected Shipment & Target Hub Ambient Halo */}
        {selShipPt && (
          <circle cx={selShipPt.x} cy={selShipPt.y} r="72" fill="url(#glowRed)" />
        )}
        {targetHubPt && (
          <circle cx={targetHubPt.x} cy={targetHubPt.y} r="82" fill="url(#glowAccent)" />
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
              stroke="var(--accent)"
              strokeOpacity={isLight ? "0.24" : "0.18"}
              strokeWidth="1.25"
            />
          );
        })}

        {/* Backup Route */}
        {backupCurve && (
          <path
            d={backupCurve}
            fill="none"
            stroke="var(--accent)"
            strokeOpacity="0.48"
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
              stroke="var(--accent)"
              strokeOpacity="0.14"
              strokeWidth="9"
              strokeLinecap="round"
            />
            <path
              d={primaryCurve}
              fill="none"
              stroke="url(#routeGrad)"
              strokeWidth="2.6"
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
          const assignedHere = Object.values(assignmentsById).filter(
            (a) => a.action === "RESCUE" && a.primary_facility_id === fac.facility_id
          ).length;
          const remainingAfterRescues = fac.operational
            ? Math.max(0, fac.total_capacity - fac.occupied_capacity - assignedHere)
            : 0;
          const short = shortHubCode(fac.facility_id);

          if (isTarget) {
            return (
              <g
                key={fac.facility_id}
                className={onSelectFacility ? "map-node" : undefined}
                onClick={onSelectFacility ? () => onSelectFacility(fac.facility_id) : undefined}
              >
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r="28"
                  fill="none"
                  stroke="var(--accent)"
                  strokeOpacity="0.55"
                  strokeDasharray="3 7"
                  className="sweep"
                />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r="18"
                  fill="var(--map-node-bg)"
                  stroke="var(--accent)"
                  strokeWidth="1.75"
                />
                <path
                  d={`M${pt.x} ${pt.y - 8} V${pt.y + 8} M${pt.x - 7} ${pt.y - 4} L${
                    pt.x + 7
                  } ${pt.y + 4} M${pt.x + 7} ${pt.y - 4} L${pt.x - 7} ${pt.y + 4}`}
                  stroke="var(--accent)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  fill="none"
                />
                <rect
                  x={pt.x - 52}
                  y={pt.y + 28}
                  width="104"
                  height="22"
                  rx="11"
                  fill="var(--map-label-bg)"
                  stroke="var(--accent-border)"
                />
                <text
                  x={pt.x}
                  y={pt.y + 43}
                  textAnchor="middle"
                  fontFamily="JetBrains Mono, monospace"
                  fontSize="11"
                  fontWeight="600"
                  fill="var(--accent-fg)"
                >
                  {short} {remainingAfterRescues} free
                </text>
              </g>
            );
          }

          const labelText = !fac.operational
            ? `${short} (OFF)`
            : isBackup
            ? `${short} · backup`
            : `${short} ${remainingAfterRescues} free`;
          const labelW = Math.max(88, labelText.length * 7 + 16);

          return (
            <g
              key={fac.facility_id}
              className={onSelectFacility ? "map-node" : undefined}
              onClick={onSelectFacility ? () => onSelectFacility(fac.facility_id) : undefined}
            >
              <circle
                cx={pt.x}
                cy={pt.y}
                r="13"
                fill={!fac.operational ? "var(--map-offline-bg)" : "var(--map-node-bg)"}
                stroke={!fac.operational ? "var(--red-border)" : "var(--border-strong)"}
                strokeWidth="1.5"
              />
              <circle
                cx={pt.x}
                cy={pt.y}
                r="3.5"
                fill={!fac.operational ? "var(--red)" : "var(--text-dim)"}
              />
              <rect
                x={pt.x - labelW / 2}
                y={pt.y + 20}
                width={labelW}
                height="20"
                rx="10"
                fill="var(--map-label-bg)"
                stroke={!fac.operational ? "var(--red-border)" : "var(--border-strong)"}
              />
              <text
                x={pt.x}
                y={pt.y + 34}
                textAnchor="middle"
                fontFamily="JetBrains Mono, monospace"
                fontSize="10.5"
                fontWeight="500"
                fill={!fac.operational ? "var(--red-fg)" : "var(--text-sub)"}
              >
                {labelText}
              </text>
            </g>
          );
        })}

        {/* Non-Selected Shipments (smoothly animated movement via CSS transform) */}
        {scenario.shipments.map((s) => {
          if (s.shipment_id === selectedShipmentId) return null;
          const pt = projected.shipPts[s.shipment_id];
          const a = assessmentsById[s.shipment_id];
          if (!pt || !a) return null;
          const isCrit = a.risk_tier === "CRITICAL";
          const isWarn = a.risk_tier === "HIGH" || a.risk_tier === "MODERATE";
          const color = isCrit ? "var(--red)" : isWarn ? "var(--amber)" : "var(--green)";
          const offlineSensor = s.sensor_status === "DISCONNECTED";

          return (
            <g
              key={s.shipment_id}
              className="map-node map-marker"
              style={{ transform: `translate(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px)` }}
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
              <circle
                cx="0"
                cy="0"
                r={isCrit ? 6.5 : 5}
                fill={color}
                stroke={offlineSensor ? "var(--text-main)" : "none"}
                strokeDasharray={offlineSensor ? "2 2" : undefined}
                strokeWidth="1.4"
              />
              {isCrit && (
                <circle
                  cx="0"
                  cy="0"
                  r="6.5"
                  fill="none"
                  stroke="var(--red)"
                  strokeWidth="1.5"
                  className="pulse pulse2"
                />
              )}
            </g>
          );
        })}

        {/* Selected Shipment Pin */}
        {selectedShipment && selShipPt && (
          <g
            className="map-node map-marker"
            style={{
              transform: `translate(${selShipPt.x.toFixed(1)}px, ${selShipPt.y.toFixed(
                1
              )}px)`,
            }}
          >
            <circle
              cx="0"
              cy="0"
              r="9"
              fill={
                selectedAssessment?.risk_tier === "LOW"
                  ? "var(--green)"
                  : selectedAssessment?.risk_tier === "MODERATE"
                  ? "var(--amber)"
                  : "var(--red)"
              }
            />
            <circle
              cx="0"
              cy="0"
              r="9"
              fill="none"
              stroke={
                selectedAssessment?.risk_tier === "LOW" ? "var(--green)" : "var(--red)"
              }
              strokeWidth="2"
              className="pulse"
            />
            <circle cx="0" cy="0" r="3" fill="var(--bg-surface)" />
            <rect
              x="-42"
              y="-36"
              width="84"
              height="22"
              rx="11"
              fill="var(--map-label-bg)"
              stroke="var(--border-strong)"
            />
            <text
              x="0"
              y="-21"
              textAnchor="middle"
              fontFamily="JetBrains Mono, monospace"
              fontSize="11"
              fontWeight="600"
              fill="var(--text-main)"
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
            fill={palette.beacon}
            stroke="var(--accent)"
            strokeWidth="1.5"
            className="travel"
            style={{ offsetPath: `path('${primaryCurve}')` }}
            aria-hidden="true"
          />
        )}
      </svg>
    </div>
  );
}
