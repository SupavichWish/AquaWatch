import type { Metadata } from "next";
import AutoRefresh from "@/components/AutoRefresh";
import MonitoringDashboard from "@/components/MonitoringDashboard";
import { getCipSegments } from "@/lib/cip";
import { getWaterData } from "@/lib/data";
import { parseRangeStart } from "@/lib/rangeStart";
import { RANGES, buildViews, usualByHour } from "@/lib/stats";
import type { RangeKey } from "@/lib/types";

export const metadata: Metadata = { title: "Monitoring" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function MonitoringPage({ searchParams }: { searchParams: SearchParams }) {
  const [{ readings, source }, cip] = await Promise.all([getWaterData(), getCipSegments()]);
  const params = await searchParams;
  // ?from=2026-11-13T09:00 starts every range at that time; ?range=24h picks the range shown.
  const start = parseRangeStart(params.from);
  const range: RangeKey = RANGES.find((r) => r.key === params.range)?.key ?? "1h";
  const usual = usualByHour(readings); // the baseline: per hour of day, and per CIP cleaning stage

  return (
    <div className="container page">
      {/* Showing the latest readings: keep them moving as new ones arrive. */}
      {start === null && <AutoRefresh seconds={30} />}
      <MonitoringDashboard
        key={`${start}-${range}`}
        views={buildViews(readings, start, cip, usual)}
        usual={usual}
        latest={readings.length ? readings[readings.length - 1].timestamp : null}
        oldest={readings.length ? readings[0].timestamp : null}
        source={source}
        start={start}
        initialRange={range}
      />
    </div>
  );
}
