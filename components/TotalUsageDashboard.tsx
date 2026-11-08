"use client";

import { useState } from "react";
import RangeStartPicker from "./RangeStartPicker";
import { RunningTotalChart, UsageBarChart, bucketLabel } from "./TotalUsageCharts";
import { TIME_ZONE } from "@/lib/config";
import { formatDateTime, formatUsage } from "@/lib/format";
import { TOTALS_RANGES, type TotalsRangeKey, type TotalsView } from "@/lib/totals";
import type { DataSource } from "@/lib/types";

type Props = {
  views: Record<TotalsRangeKey, TotalsView>;
  source: DataSource;
  /** Oldest and newest reading (ms), for the start-time picker */
  oldest: number | null;
  latest: number | null;
  /** Chosen start time (ms), or null to show the latest readings */
  start: number | null;
  initialRange: TotalsRangeKey;
};

export default function TotalUsageDashboard({ views, source, oldest, latest, start, initialRange }: Props) {
  const [range, setRange] = useState<TotalsRangeKey>(initialRange);
  const view = views[range];
  const perHour = TOTALS_RANGES.find((r) => r.key === range)!.breakdown === "hour";
  const unit = perHour ? "hour" : "day";

  if (latest === null) {
    return (
      <>
        <h1 className="page-title">Total usage</h1>
        <div className="empty"><p>No readings yet.</p></div>
      </>
    );
  }

  const rows = [...view.buckets].reverse(); // newest first
  const meta = view.to === null
    ? "No readings in this period"
    : start !== null && view.from !== null
      ? `From ${formatDateTime(view.from)} to ${formatDateTime(view.to)} (${TIME_ZONE})`
      : `Water used up to ${formatDateTime(view.to)} (${TIME_ZONE})`;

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
          <h1 className="page-title">Total usage</h1>
          <p className="page-head__meta">{meta}</p>
        </div>
        <div className="segmented" role="group" aria-label="Time range">
          {TOTALS_RANGES.map(({ key, label }) => (
            <button key={key} type="button" aria-pressed={range === key} onClick={() => setRange(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <RangeStartPicker path="/total-usage" range={range} start={start} min={oldest} max={latest} />

      {view.to === null ? (
        <p className="empty">No readings in this period. Pick a start time between the oldest and newest reading.</p>
      ) : (
      <>
      <dl className="stats">
        <div>
          <dt>Total use</dt>
          <dd>{formatUsage(view.total)}</dd>
        </div>
        <div>
          <dt>Average per {unit}</dt>
          <dd>{formatUsage(view.averagePerBucket)}</dd>
        </div>
        <div>
          <dt>Highest {unit}</dt>
          <dd>{view.highest ? formatUsage(view.highest.total) : "–"}</dd>
          {view.highest && <dd className="stats__note">{bucketLabel(view.highest, perHour)}</dd>}
        </div>
        <div className={view.unusual > 0 ? "stats__alert" : undefined}>
          <dt>Unusual readings</dt>
          <dd>{view.unusual}</dd>
        </div>
      </dl>

      <section className="panel" aria-labelledby="running-title">
        <div className="panel__head">
          <h2 id="running-title">Running total</h2>
          <span className="panel__unit">L used since the start of this period</span>
        </div>
        <RunningTotalChart points={view.running} />
      </section>

      <section className="panel" aria-labelledby="breakdown-title">
        <div className="panel__head">
          <h2 id="breakdown-title">Use per {unit}</h2>
          <span className="panel__unit">L per {unit}</span>
        </div>
        <UsageBarChart buckets={view.buckets} perHour={perHour} />
        <ul className="legend">
          <li className="legend-item"><span className="swatch-bar" aria-hidden="true" />Water used</li>
          <li className="legend-item legend-item--alert"><span className="dot dot--alert" aria-hidden="true" />Includes an unusual reading</li>
          <li className="legend-item"><span className="swatch-bar swatch-bar--partial" aria-hidden="true" />Only part of the {unit} is in this period</li>
        </ul>
      </section>

      <section className="section" aria-labelledby="table-title">
        <h2 id="table-title">{perHour ? "Hourly" : "Daily"} totals</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{perHour ? "Hour" : "Day"}</th>
                <th scope="col" className="num">Water used</th>
                <th scope="col" className="num">Readings</th>
                <th scope="col" className="num">Unusual</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.t}>
                  <td>
                    {bucketLabel(b, perHour)}
                    {b.partial && <span className="table__muted"> (part)</span>}
                  </td>
                  <td className="num">{formatUsage(b.total)}</td>
                  <td className="num table__muted">{b.readings.toLocaleString("en-GB")}</td>
                  <td className={b.unusual > 0 ? "num table__alert" : "num table__muted"}>{b.unusual}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      </>
      )}
    </>
  );
}
