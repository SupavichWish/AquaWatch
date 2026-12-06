import { formatDateTime, formatScore, formatUsage } from "@/lib/format";
import { usualFor } from "@/lib/stats";
import type { Reading } from "@/lib/types";

type Props = { anomalies: Reading[]; total: number; usual: Record<string, number> };

export default function AnomalyTable({ anomalies, total, usual }: Props) {
  if (anomalies.length === 0) {
    return <p className="empty">No unusual readings in this period.</p>;
  }

  const rows = [...anomalies].reverse(); // newest first
  const hasScore = rows.some((r) => r.score !== null);

  return (
    <>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col" className="num">Usage</th>
              <th scope="col" className="num">Usual at this time</th>
              {hasScore && <th scope="col" className="num">Anomaly score</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const typical = usualFor(usual, r);
              return (
                <tr key={`${r.timestamp}-${i}`}>
                  <td>
                    <span className="dot dot--alert" aria-hidden="true" />
                    {formatDateTime(r.timestamp)}
                  </td>
                  <td className="num table__alert">{formatUsage(r.usage)}{r.low && " (too low)"}</td>
                  <td className="num table__muted">{typical !== null ? formatUsage(typical) : "–"}</td>
                  {hasScore && <td className="num">{r.score !== null ? formatScore(r.score) : "–"}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="note">
        {total > rows.length && `Showing the newest ${rows.length} of ${total} unusual readings. `}
        Usual at this time is the median of normal readings at the same hour of day, or during CIP
        cleaning, the median for that cleaning stage (cleaning uses more water). During cleaning,
        readings far below the stage&apos;s usual use are unusual too (too low): the cleaning may not be
        getting its water.
        {hasScore && " Anomaly scores come from the Isolation Forest; the lower the score, the more unusual the reading."}
      </p>
    </>
  );
}
