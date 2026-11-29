import type { Reading } from "@/lib/types";
import { formatDateTime, formatUsage } from "@/lib/format";

type Props = { readings: Reading[]; isSample: boolean };

// A full-width "water level" of recent readings, drawn on the server as plain SVG.
export default function HeroWaterline({ readings, isSample }: Props) {
  if (readings.length < 2) return null;

  const max = Math.max(...readings.map((r) => r.usage)) * 1.15 || 1;
  const points = readings.map((r, i) => ({
    reading: r,
    x: (i / (readings.length - 1)) * 100,
    y: 100 - (r.usage / max) * 100,
  }));
  const line = points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
  const anomalies = points.filter((p) => p.reading.isAnomaly);
  const count = anomalies.length;
  const end = readings[readings.length - 1].timestamp;

  return (
    <figure className="waterline">
      <div className="waterline__plot">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={`Water use over the last 6 hours, with ${count} unusual readings marked in red.`}
        >
          <path d={`${line} L100,100 L0,100 Z`} className="waterline__area" />
          <path d={line} className="waterline__line" vectorEffect="non-scaling-stroke" />
        </svg>
        {anomalies.map((p, i) => (
          <span
            key={`${p.reading.timestamp}-${i}`}
            className="waterline__marker"
            style={{ left: `${p.x}%`, top: `${p.y}%` }}
            title={`${formatUsage(p.reading.usage)}, ${formatDateTime(p.reading.timestamp)}`}
            aria-hidden="true"
          />
        ))}
      </div>
      <figcaption className="container waterline__caption">
        <span>
          Last 6 hours, to {formatDateTime(end)}
          {isSample && " (sample data)"}
        </span>
        <span className="legend-item legend-item--alert">
          <span className="dot dot--alert" aria-hidden="true" />
          {count} unusual {count === 1 ? "reading" : "readings"}
        </span>
      </figcaption>
    </figure>
  );
}
