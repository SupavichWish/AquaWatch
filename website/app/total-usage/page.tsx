import type { Metadata } from "next";
import TotalUsageDashboard from "@/components/TotalUsageDashboard";
import { getWaterData } from "@/lib/data";
import { parseRangeStart } from "@/lib/rangeStart";
import { TOTALS_RANGES, buildTotalsViews, type TotalsRangeKey } from "@/lib/totals";

export const metadata: Metadata = { title: "Total usage" };
export const dynamic = "force-dynamic"; // readings come from the in-memory copy in lib/supabase.ts

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function TotalUsagePage({ searchParams }: { searchParams: SearchParams }) {
  const { readings, source } = await getWaterData();
  const params = await searchParams;
  // ?from=2026-11-13T09:00 starts every range at that time; ?range=24h picks the range shown.
  const start = parseRangeStart(params.from);
  const range: TotalsRangeKey = TOTALS_RANGES.find((r) => r.key === params.range)?.key ?? "7d";
  const at = (i: number) => (readings.length ? Date.parse(readings.at(i)!.timestamp) : null);

  return (
    <div className="container page">
      <TotalUsageDashboard
        key={`${start}-${range}`}
        views={buildTotalsViews(readings, start)}
        source={source}
        oldest={at(0)}
        latest={at(-1)}
        start={start}
        initialRange={range}
      />
    </div>
  );
}
