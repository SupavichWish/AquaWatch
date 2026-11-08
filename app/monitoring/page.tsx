import type { Metadata } from "next";
import MonitoringDashboard from "@/components/MonitoringDashboard";
import { getWaterData } from "@/lib/data";
import { parseRangeStart } from "@/lib/rangeStart";
import { RANGES, buildViews, usualByHour } from "@/lib/stats";
import type { RangeKey } from "@/lib/types";

export const metadata: Metadata = { title: "Monitoring" };
export const revalidate = 30;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function MonitoringPage({ searchParams }: { searchParams: SearchParams }) {
  const { readings, source } = await getWaterData();
  const params = await searchParams;
  // ?from=2026-11-13T09:00 starts every range at that time; ?range=24h picks the range shown.
  const start = parseRangeStart(params.from);
  const range: RangeKey = RANGES.find((r) => r.key === params.range)?.key ?? "1h";

  return (
    <div className="container page">
      <MonitoringDashboard
        key={`${start}-${range}`}
        views={buildViews(readings, start)}
        usual={usualByHour(readings)}
        latest={readings.length ? readings[readings.length - 1].timestamp : null}
        oldest={readings.length ? readings[0].timestamp : null}
        source={source}
        start={start}
        initialRange={range}
      />
    </div>
  );
}
