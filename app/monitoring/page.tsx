import type { Metadata } from "next";
import MonitoringDashboard from "@/components/MonitoringDashboard";
import { getWaterData } from "@/lib/data";
import { buildViews, usualByHour } from "@/lib/stats";

export const metadata: Metadata = { title: "Monitoring" };
export const revalidate = 30;

export default async function MonitoringPage() {
  const { readings, source } = await getWaterData();

  return (
    <div className="container page">
      <MonitoringDashboard
        views={buildViews(readings)}
        usual={usualByHour(readings)}
        latest={readings.length ? readings[readings.length - 1].timestamp : null}
        source={source}
      />
    </div>
  );
}
