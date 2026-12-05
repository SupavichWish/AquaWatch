import type { Metadata } from "next";
import DemoPanel from "@/components/DemoPanel";
import DeviceNotifications from "@/components/DeviceNotifications";
import RandomAnomalies from "@/components/RandomAnomalies";

export const metadata: Metadata = { title: "Demo controls" };

export default function DemoPage() {
  return (
    <div className="container page">
      <h1 className="page-title">Demo controls</h1>
      <p className="page-lead">
        Sends a run of unusual (simulated) readings into the live data, ending now, so the detection and the operator
        alert can be shown on stage. Normal readings keep arriving from the mock data service.
      </p>
      <DeviceNotifications />
      <DemoPanel />
      <RandomAnomalies />
    </div>
  );
}
