import type { Metadata } from "next";
import AlertsBoard from "@/components/alerts/AlertsBoard";

export const metadata: Metadata = { title: "Alerts" };

export default function AlertsPage() {
  return (
    <div className="container page">
      <h1 className="page-title">Alerts</h1>
      <p className="page-lead">
        When water use jumps above what is usual for that time (allowing for CIP cleaning), an alert opens here
        and every open page gets a notification. Acknowledge it while you check, then resolve it with what you found.
      </p>
      <AlertsBoard />
    </div>
  );
}
