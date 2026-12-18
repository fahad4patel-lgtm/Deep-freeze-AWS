import { useState } from "react";

export function TrajectoryChart({ shipment, assessment }) {
  const [hoverIdx, setHoverIdx] = useState(null);

  if (!shipment || !assessment || !assessment.trajectory?.length) {
    return null;
  }

  const width = 640;
  const height = 270;
  const pad = { top: 22, right: 24, bottom: 34, left: 48 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const history = shipment.telemetry_history || [];
  const forecast = assessment.trajectory;

  const minX = -30;
  const maxX = forecast[forecast.length - 1].minute;

  const allTemps = [
    shipment.min_temp_c - 1.5,
    shipment.max_temp_c + 2.5,
    ...forecast.flatMap((pt) => [pt.p10_temp_c, pt.p90_temp_c]),
    ...history
      .filter((r) => r.observed_temp_c !== null)
      .map((r) => r.observed_temp_c),
  ];
  const minY = Math.min(...allTemps);
  const maxY = Math.max(...allTemps);
  const spanY = Math.max(2.0, maxY - minY);

  const sx = (minute) => pad.left + ((minute - minX) / (maxX - minX)) * plotW;
  const sy = (temp) => pad.top + ((maxY - temp) / spanY) * plotH;

  // Safe thermal band rectangle
  const safeTop = sy(shipment.max_temp_c);
  const safeBottom = sy(shipment.min_temp_c);

  // Monte Carlo p10..p90 envelope polygon
  const upperPoints = forecast.map((pt) => `${sx(pt.minute)},${sy(pt.p90_temp_c)}`);
  const lowerPoints = [...forecast]
    .reverse()
    .map((pt) => `${sx(pt.minute)},${sy(pt.p10_temp_c)}`);
  const envelopePolygon = [...upperPoints, ...lowerPoints].join(" ");

  const medianPath = forecast
    .map((pt, i) => `${i === 0 ? "M" : "L"}${sx(pt.minute).toFixed(1)},${sy(pt.p50_temp_c).toFixed(1)}`)
    .join(" ");

  const validObs = history.filter((r) => r.observed_temp_c !== null);
  const obsPath = validObs
    .map(
      (pt, i) =>
        `${i === 0 ? "M" : "L"}${sx(pt.timestamp_min).toFixed(1)},${sy(pt.observed_temp_c).toFixed(1)}`
    )
    .join(" ");

  const activePoint =
    hoverIdx !== null && forecast[hoverIdx] ? forecast[hoverIdx] : null;

  return (
    <figure className="chart-figure">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        role="img"
        aria-label={`Monte Carlo temperature trajectory forecast for ${shipment.shipment_id}`}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Safe operating zone */}
        <rect
          x={pad.left}
          y={safeTop}
          width={plotW}
          height={Math.max(2, safeBottom - safeTop)}
          fill="rgba(16, 185, 129, 0.12)"
        />
        <line
          x1={pad.left}
          x2={width - pad.right}
          y1={safeTop}
          y2={safeTop}
          stroke="#ef4444"
          strokeDasharray="5 4"
          strokeWidth="1.4"
        />
        <line
          x1={pad.left}
          x2={width - pad.right}
          y1={safeBottom}
          y2={safeBottom}
          stroke="#38bdf8"
          strokeDasharray="5 4"
          strokeWidth="1.2"
        />

        {/* Now marker at t=0 */}
        <line
          x1={sx(0)}
          x2={sx(0)}
          y1={pad.top}
          y2={height - pad.bottom}
          stroke="#94a3b8"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <text x={sx(0) + 4} y={pad.top + 12} fill="#94a3b8" fontSize="10">
          NOW (t=0)
        </text>

        {/* Threshold labels */}
        <text x={pad.left + 4} y={Math.max(pad.top + 10, safeTop - 4)} fill="#fca5a5" fontSize="10">
          Max {shipment.max_temp_c}°C
        </text>
        <text x={pad.left + 4} y={Math.min(height - pad.bottom - 4, safeBottom + 11)} fill="#7dd3fc" fontSize="10">
          Min {shipment.min_temp_c}°C
        </text>

        {/* Uncertainty envelope p10-p90 */}
        <polygon points={envelopePolygon} fill="rgba(56, 189, 248, 0.22)" />

        {/* Observed history */}
        {validObs.length >= 2 && (
          <path d={obsPath} fill="none" stroke="#e2e8f0" strokeWidth="1.8" />
        )}
        {validObs.map((pt) => (
          <circle
            key={pt.timestamp_min}
            cx={sx(pt.timestamp_min)}
            cy={sy(pt.observed_temp_c)}
            r="3.2"
            fill="#f8fafc"
            stroke="#0f172a"
            strokeWidth="1"
          />
        ))}

        {/* Median p50 forecast */}
        <path d={medianPath} fill="none" stroke="#38bdf8" strokeWidth="2.4" />

        {/* Interactive hover columns */}
        {forecast.map((pt, idx) => {
          const xPos = sx(pt.minute);
          const bandWidth = plotW / Math.max(1, forecast.length);
          return (
            <rect
              key={pt.minute}
              x={xPos - bandWidth / 2}
              y={pad.top}
              width={bandWidth}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(idx)}
            />
          );
        })}

        {activePoint && (
          <g>
            <line
              x1={sx(activePoint.minute)}
              x2={sx(activePoint.minute)}
              y1={pad.top}
              y2={height - pad.bottom}
              stroke="#38bdf8"
              strokeWidth="1.2"
            />
            <circle
              cx={sx(activePoint.minute)}
              cy={sy(activePoint.p50_temp_c)}
              r="4.5"
              fill="#38bdf8"
              stroke="#03111f"
              strokeWidth="1.5"
            />
          </g>
        )}

        {/* X axis ticks */}
        {[-30, 0, 30, 60, 90, 120].map((m) => (
          <text
            key={m}
            x={sx(m)}
            y={height - 10}
            fill="#94a3b8"
            fontSize="10"
            textAnchor="middle"
          >
            {m >= 0 ? `+${m}m` : `${m}m`}
          </text>
        ))}

        {/* Y axis bounds */}
        <text x={pad.left - 6} y={pad.top + 8} fill="#94a3b8" fontSize="10" textAnchor="end">
          {maxY.toFixed(1)}°
        </text>
        <text
          x={pad.left - 6}
          y={height - pad.bottom}
          fill="#94a3b8"
          fontSize="10"
          textAnchor="end"
        >
          {minY.toFixed(1)}°
        </text>
      </svg>

      <figcaption className="chart-caption">
        {activePoint ? (
          <span>
            <strong>+{activePoint.minute} min:</strong> p10 {activePoint.p10_temp_c}°C •
            median <strong>{activePoint.p50_temp_c}°C</strong> • p90{" "}
            {activePoint.p90_temp_c}°C • cumulative breach prob{" "}
            <strong>{Math.round(activePoint.breach_prob_by_minute * 100)}%</strong>
          </span>
        ) : (
          <span>
            Shaded blue fan shows Monte Carlo p10–p90 uncertainty across 500 trajectories;
            white dots are sensor observations (gaps indicate dropped/stale readings). Hover
            the curve to inspect any horizon minute.
          </span>
        )}
      </figcaption>
    </figure>
  );
}
