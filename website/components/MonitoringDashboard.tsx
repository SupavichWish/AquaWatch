"use client";

import { useState } from "react";
import AnomalyTable from "./AnomalyTable";
import RangeStartPicker from "./RangeStartPicker";
import UsageChart from "./UsageChart";
import { CIP_STAGES, DATA_END, TIME_ZONE, USAGE_UNIT } from "@/lib/config";
import { formatDateTime, formatUsage } from "@/lib/format";
import { RANGES } from "@/lib/stats";
import type { DataSource, RangeKey, RangeView } from "@/lib/types";

const bucketLabel = (seconds: number) =>
  seconds < 3600 ? `${seconds / 60} ${seconds === 60 ? "minute" : "minutes"}` : `${seconds / 3600} h`;

type Props = {
  views: Record<RangeKey, RangeView>;
  usual: Record<string, number>;
  /** Time of the newest reading, or null when there are none */
  latest: string | null;
  source: DataSource;
  /** Time of the oldest reading, for the start-time picker */
  oldest: string | null;
  /** Chosen start time (ms), or null to show the latest readings */
  start: number | null;
  initialRange: RangeKey;
};

export default function MonitoringDashboard({ views, usual, latest, source, oldest, start, initialRange }: Props) {
  const [range, setRange] = useState<RangeKey>(initialRange);
  const stats = views[range];
  const bucketSeconds = RANGES.find((r) => r.key === range)!.bucketSeconds;

  if (latest === null) {
    return (
      <>
        <h1 className="page-title">Monitoring</h1>
        <div className="empty">
          {source.kind === "supabase" ? (
            <>
              <p>No readings came back from the Supabase table <code>{source.table}</code>.</p>
              <p>
                If the table has rows, check <code>DATA_END</code> in <code>lib/config.ts</code>: readings
                after it are hidden{DATA_END ? <> (it is set to <code>{DATA_END}</code>)</> : null}. Otherwise
                Row Level Security may be blocking reads: add a read policy for the table (the README has
                the SQL).
              </p>
            </>
          ) : (
            <p>No readings yet. Add your Supabase URL and key to <code>.env</code>.</p>
          )}
        </div>
      </>
    );
  }

  const count = stats.anomalyCount;

  return (
    <>
      {source.kind === "sample" && (
        <p className="notice" role="status">
          <strong>Showing sample data.</strong> Add your Supabase URL and key to <code>.env</code> to
          see your own readings.
        </p>
      )}

      <div className="page-head">
        <div>
          <h1 className="page-title">Monitoring</h1>
          <p className="page-head__meta">
            {start !== null && stats.from !== null && stats.to !== null
              ? <>From {formatDateTime(stats.from)} to {formatDateTime(stats.to)} ({TIME_ZONE})</>
              : <>Readings every 30 seconds, up to {formatDateTime(latest)} ({TIME_ZONE})</>}
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Time range">
          {RANGES.map(({ key, label }) => (
            <button key={key} type="button" aria-pressed={range === key} onClick={() => setRange(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <RangeStartPicker
        path="/monitoring"
        range={range}
        start={start}
        min={oldest ? Date.parse(oldest) : null}
        max={Date.parse(latest)}
      />

      <dl className="stats">
        <div>
          <dt>Total use</dt>
          <dd>{formatUsage(stats.total)}</dd>
        </div>
        <div>
          <dt>Average reading</dt>
          <dd>{formatUsage(stats.average)}</dd>
        </div>
        <div>
          <dt>Peak reading</dt>
          <dd>{stats.peak ? formatUsage(stats.peak.usage) : "–"}</dd>
          {stats.peak && <dd className="stats__note">{formatDateTime(stats.peak.timestamp)}</dd>}
        </div>
        <div className={count > 0 ? "stats__alert" : undefined}>
          <dt>Unusual readings</dt>
          <dd>{count}</dd>
        </div>
      </dl>

      <section className="panel" aria-labelledby="chart-title">
        <div className="panel__head">
          <h2 id="chart-title">Water use</h2>
          <span className="panel__unit">
            {USAGE_UNIT} per reading{bucketSeconds > 30 && `, averaged over ${bucketLabel(bucketSeconds)}`}
          </span>
        </div>
        {stats.points.length > 0
          ? <UsageChart points={stats.points} cip={stats.cip} />
          : <p className="empty">No readings in this period. Pick a start time between the oldest and newest reading.</p>}
        <ul className="legend">
          <li className="legend-item"><span className="swatch-line" aria-hidden="true" />Water use</li>
          <li className="legend-item legend-item--alert"><span className="dot dot--alert" aria-hidden="true" />
            {source.flaggedBy === "model" ? "Unusual reading (Isolation Forest)" : "Unusual reading (well above usual for the hour)"}
          </li>
          <li className="legend-item"><span className="swatch-baseline" aria-hidden="true" />Baseline: usual use, higher during CIP cleaning</li>        </ul>
        <ul className="legend legend--cip" aria-label="CIP cleaning stages">
          <li className="legend-item legend__title">
            CIP cleaning{stats.cip.length === 0 && " (none in this period)"}
          </li>
          {CIP_STAGES.map(({ stage, label, color }) => (
            <li key={stage} className="legend-item">
              <span className="swatch-block" style={{ background: color }} aria-hidden="true" />
              {label}
            </li>
          ))}
        </ul>
      </section>

      <section className="section" aria-labelledby="anomalies-title">
        <h2 id="anomalies-title">Unusual readings</h2>
        <AnomalyTable anomalies={stats.anomalies} total={count} usual={usual} />
      </section>
    </>
  );
}
