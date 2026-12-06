"use client";

import { useState } from "react";
import { DEMO_DURATIONS, DEMO_LEVELS } from "@/lib/config";
import { formatTime, formatUsage } from "@/lib/format";
import { useAlerts } from "./alerts/AlertProvider";

const durationLabel = (s: number) => (s < 60 ? `${s} seconds` : `${s / 60} minute${s === 60 ? "" : "s"}`);

const PRESETS = [
  { label: "Pipe burst", detail: "Extreme use for 30 seconds", seconds: 30, level: "extreme" },
  { label: "Hose left wide open", detail: "Extreme use for 2 minutes", seconds: 120, level: "extreme" },
  { label: "Valve stuck open", detail: "High use for 5 minutes", seconds: 300, level: "high" },
  { label: "Cleaning water cut off", detail: "No water for 2 minutes during a CIP step", seconds: 120, level: "low" },
] as const;

type Result = { from: string; to: string; readings: number; litres: number; level: string } | { error: string };

export default function DemoPanel() {
  const { refresh, alerts } = useAlerts();
  const active = alerts.filter((a) => a.status !== "resolved").length;
  const [seconds, setSeconds] = useState<number>(120);
  const [level, setLevel] = useState<string>("extreme");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [cleared, setCleared] = useState<string | null>(null);

  const clear = async () => {
    setBusy(true);
    setResult(null);
    setCleared(null);
    try {
      const res = await fetch("/api/demo/clear", { method: "POST" });
      const out = (await res.json()) as { alerts?: number; readings?: number; error?: string };
      setCleared(out.error ? `Couldn't clear: ${out.error}`
        : out.alerts === 0 ? "No anomalies to clear."
        : `Cleared ${out.alerts} alert${out.alerts === 1 ? "" : "s"}: ${out.readings} reading${out.readings === 1 ? "" : "s"} set back to normal.`);
      await refresh();
    } catch (e) {
      setCleared(`Couldn't clear: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const inject = async (s: number, l: string) => {
    setBusy(true);
    setResult(null);
    setCleared(null);
    try {
      const res = await fetch("/api/demo/inject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds: s, level: l }),
      });
      setResult(await res.json());
      await refresh(); // check for the new alert straight away
    } catch (e) {
      setResult({ error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="panel" aria-labelledby="presets-title">
        <h2 id="presets-title">One click</h2>
        <div className="demo-presets">
          {PRESETS.map((p) => (
            <button key={p.label} type="button" className="demo-preset" disabled={busy} onClick={() => inject(p.seconds, p.level)}>
              <strong>{p.label}</strong>
              <span>{p.detail}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="panel" aria-labelledby="custom-title">
        <h2 id="custom-title">Choose your own</h2>
        <form className="demo-form" onSubmit={(e) => { e.preventDefault(); inject(seconds, level); }}>
          <label>
            <span>How long</span>
            <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
              {DEMO_DURATIONS.map((d) => <option key={d} value={d}>{durationLabel(d)} ({d / 30} reading{d === 30 ? "" : "s"})</option>)}
            </select>
          </label>
          <label>
            <span>How much</span>
            <select value={level} onChange={(e) => setLevel(e.target.value)}>
              {DEMO_LEVELS.map((l) => <option key={l.key} value={l.key}>{l.label}: {l.litres} L per 30 s</option>)}
            </select>
          </label>
          <button type="submit" className="btn" disabled={busy}>{busy ? "Sending…" : "Send unusual readings"}</button>
        </form>
      </section>

      <section className="panel" aria-labelledby="clear-title">
        <h2 id="clear-title">Turn off anomalies</h2>
        <p className="demo-clear__text">
          Sets the unusual readings back to normal and closes {active === 1 ? "the open alert" : "every open alert"},
          so the banner and notifications stop. Use it to reset between demos.
        </p>
        <button type="button" className="btn btn--secondary" disabled={busy || active === 0} onClick={clear}>
          {busy ? "Working…" : active === 0 ? "No anomalies right now" : `Turn off anomalies (${active})`}
        </button>
        {cleared && <p className="demo-result" role="status">{cleared}</p>}
      </section>

      {result && (
        <p className={"error" in result ? "alert-card__error" : "demo-result"} role="status">
          {"error" in result ? `Couldn't send: ${result.error}` :
            `Sent ${result.readings} unusual reading${result.readings === 1 ? "" : "s"} (${formatTime(result.from)}–${formatTime(result.to)}, ${formatUsage(result.litres)}). The alert should appear within a few seconds.`}
        </p>
      )}
    </>
  );
}
