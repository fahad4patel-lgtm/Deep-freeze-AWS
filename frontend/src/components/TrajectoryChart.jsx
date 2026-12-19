import { DEFAULT_THEME_ID, THEMES } from "../themes";

export function TrajectoryChart({
  shipment,
  assessment,
  palette = THEMES[DEFAULT_THEME_ID],
}) {
  if (!shipment || !assessment || !assessment.trajectory?.length) {
    return null;
  }

  const width = 340;
  const height = 148;
  const padTop = 18;
  const padBottom = 24;
  const nowX = 88;
  const endX = 326;

  const history = shipment.telemetry_history || [];
  const forecast = assessment.trajectory.filter((pt) => pt.minute <= 60);
  const validObs = history.filter(
    (r) => r.observed_temp_c !== null && r.timestamp_min >= -30.0
  );

  const allTemps = [
    shipment.min_temp_c,
    shipment.max_temp_c + 1.5,
    ...forecast.flatMap((pt) => [pt.p10_temp_c, pt.p90_temp_c]),
    ...validObs.map((r) => r.observed_temp_c),
  ];
  const minY = Math.min(...allTemps);
  const maxY = Math.max(...allTemps);
  const spanY = Math.max(2.0, maxY - minY);

  const sxHist = (minute) => 8 + ((minute + 30) / 30) * (nowX - 8);
  const sxFut = (minute) => nowX + (minute / 60) * (endX - nowX);
  const sy = (temp) =>
    padTop + ((maxY - temp) / spanY) * (height - padTop - padBottom);

  const limitY = Math.min(
    height - padBottom - 8,
    Math.max(padTop + 14, sy(shipment.max_temp_c))
  );

  const obsPoints = validObs
    .map((pt) => `${sxHist(pt.timestamp_min).toFixed(1)},${sy(pt.observed_temp_c).toFixed(1)}`)
    .join(" ");

  const upperPts = forecast.map(
    (pt) => `${sxFut(pt.minute).toFixed(1)},${sy(pt.p90_temp_c).toFixed(1)}`
  );
  const lowerPts = [...forecast]
    .reverse()
    .map((pt) => `${sxFut(pt.minute).toFixed(1)},${sy(pt.p10_temp_c).toFixed(1)}`);
  const bandD =
    upperPts.length > 1 ? `M${upperPts.join(" L")} L${lowerPts.join(" L")} Z` : "";

  const medianD = forecast
    .map(
      (pt, idx) =>
        `${idx === 0 ? "M" : "L"}${sxFut(pt.minute).toFixed(1)} ${sy(
          pt.p50_temp_c
        ).toFixed(1)}`
    )
    .join(" ");

  const nowPointY = sy(forecast[0].p50_temp_c);
  const lastObs = validObs.length ? validObs[validObs.length - 1] : null;
  const lastObsX = lastObs ? sxHist(lastObs.timestamp_min) : 8;
  const lastObsY = lastObs ? sy(lastObs.observed_temp_c) : nowPointY;
  const hasSignalGap =
    shipment.sensor_status === "DISCONNECTED" && nowX - lastObsX > 4;
  const breachStep = forecast.find((pt) => pt.p50_temp_c >= shipment.max_temp_c);
  const animKey = `${shipment.shipment_id}-${assessment.breach_probability}-${shipment.sensor_staleness_min}-${palette.id}`;

  return (
    <svg
      key={animKey}
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      style={{
        display: "block",
        borderRadius: "10px",
        background: "var(--chart-bg)",
        border: "1px solid var(--border)",
      }}
      role="img"
      aria-label={`Temperature forecast relative to the ${shipment.max_temp_c} degree max limit`}
    >
      <defs>
        <linearGradient id="band" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={palette.accent} stopOpacity="0.2" />
          <stop offset="100%" stopColor={palette.red} stopOpacity="0.28" />
        </linearGradient>
        <linearGradient id="line" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={palette.accentBright} />
          <stop offset="100%" stopColor={palette.redSoft} />
        </linearGradient>
      </defs>

      <rect
        x="0"
        y={limitY}
        width={width}
        height={Math.max(8, height - limitY)}
        fill="var(--green-soft)"
        fillOpacity="0.45"
      />
      <line
        x1="0"
        y1={limitY}
        x2={width}
        y2={limitY}
        stroke="var(--red)"
        strokeOpacity="0.72"
        strokeDasharray="4 4"
      />
      <text
        x="8"
        y={Math.max(12, limitY - 6)}
        fontFamily="JetBrains Mono, monospace"
        fontSize="10.5"
        fill="var(--red-fg)"
      >
        Max safe limit: {shipment.max_temp_c}°C
      </text>

      {hasSignalGap && (
        <>
          <rect
            x={lastObsX}
            y={padTop - 2}
            width={Math.max(4, nowX - lastObsX)}
            height={height - padTop - padBottom + 2}
            fill="var(--amber-soft)"
            fillOpacity="0.45"
          />
          <line
            x1={lastObsX}
            y1={lastObsY}
            x2={nowX}
            y2={nowPointY}
            stroke="var(--amber-fg)"
            strokeWidth="1.5"
            strokeDasharray="3 3"
          />
        </>
      )}

      {bandD && <path d={bandD} fill="url(#band)" />}

      {validObs.length >= 2 && (
        <polyline
          points={obsPoints}
          fill="none"
          stroke="var(--chart-hist)"
          strokeWidth="1.75"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      )}

      {medianD && (
        <path
          className="draw"
          d={medianD}
          fill="none"
          stroke="url(#line)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      )}

      <line
        x1={nowX}
        y1="14"
        x2={nowX}
        y2={height - 24}
        stroke="var(--border-strong)"
        strokeDasharray="3 4"
      />
      <text
        x={nowX + 6}
        y="22"
        fontFamily="JetBrains Mono, monospace"
        fontSize="10.5"
        fill="var(--text-sub)"
      >
        Now
      </text>

      <circle
        cx={nowX}
        cy={nowPointY}
        r="4"
        fill="var(--text-main)"
        stroke="var(--chart-bg)"
        strokeWidth="1.5"
      />

      {breachStep && (
        <>
          <circle cx={sxFut(breachStep.minute)} cy={limitY} r="4.5" fill="var(--red)" />
          <circle
            cx={sxFut(breachStep.minute)}
            cy={limitY}
            r="4.5"
            fill="none"
            stroke="var(--red)"
            className="pulse"
          />
        </>
      )}

      <text
        x="8"
        y={height - 7}
        fontFamily="JetBrains Mono, monospace"
        fontSize="10"
        fill="var(--text-dim)"
      >
        Past 30m
      </text>
      <text
        x={nowX}
        y={height - 7}
        textAnchor="middle"
        fontFamily="JetBrains Mono, monospace"
        fontSize="10"
        fill="var(--text-dim)"
      >
        Now
      </text>
      <text
        x={endX}
        y={height - 7}
        textAnchor="end"
        fontFamily="JetBrains Mono, monospace"
        fontSize="10"
        fill="var(--text-dim)"
      >
        +60m forecast
      </text>
    </svg>
  );
}
