"use client";

import { useEffect, useState } from "react";
import { CIP_STAGES } from "@/lib/config";
import { formatDateTime, formatTime, formatUsage } from "@/lib/format";
import { CAUSES, KIND_TITLE, alertKind, checksFor } from "@/lib/alertGuide";
import type { Alert } from "@/lib/alerts";
import { useAlerts } from "./AlertProvider";

const NAME_KEY = "aquawatch-operator";
const STATUS_LABEL = { open: "Needs checking", acknowledged: "Being checked", resolved: "Resolved" } as const;

const stageLabel = (stage: string | null) => CIP_STAGES.find((s) => s.stage === stage)?.label ?? null;

function AlertCard({ alert, operator }: { alert: Alert; operator: string }) {
  const { update } = useAlerts();
  const [cause, setCause] = useState<string>("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minutes = Math.max(0.5, (Date.parse(alert.ended_at) - Date.parse(alert.started_at)) / 60_000 + 0.5);
  const stage = stageLabel(alert.cip_stage);

  const act = async (action: "acknowledge" | "resolve" | "reopen") => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/alerts/${alert.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, operator, cause, note }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't save");
      update(body.alert);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article id={`alert-${alert.id}`} className={`alert-card alert-card--${alert.status}`}>
      <header className="alert-card__head">
        <span className={`status status--${alert.status}`}>{STATUS_LABEL[alert.status]}</span>
        <h3 className="alert-card__title">
          {KIND_TITLE[alertKind(alert)]}
        </h3>
        <span className="alert-card__time">{formatDateTime(alert.started_at)}</span>
      </header>

      <dl className="alert-facts">
        <div><dt>When</dt><dd>{formatTime(alert.started_at)}–{formatTime(alert.ended_at)} ({minutes < 1 ? "30 s" : `${Math.round(minutes)} min`})</dd></div>
        <div><dt>Water</dt><dd>{formatUsage(alert.total_litres)} in {alert.readings} readings</dd></div>
        <div><dt>{alertKind(alert) === "low" ? "Most in one reading" : "Peak"}</dt><dd>{formatUsage(alert.peak_litres)} in 30 s</dd></div>
        <div><dt>Usual at this time</dt><dd>{alert.usual_litres !== null ? `${formatUsage(alert.usual_litres)} per 30 s` : "–"}</dd></div>
        <div><dt>CIP cleaning</dt><dd>{stage ? `${stage} was running` : "Not running"}</dd></div>
      </dl>

      {alert.status !== "resolved" && (
        <div className="alert-checks">
          <h4>Please check</h4>
          <ul>{checksFor(alert).map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      )}

      {alert.acknowledged_by && (
        <p className="alert-card__log">Acknowledged by <strong>{alert.acknowledged_by}</strong> at {formatDateTime(alert.acknowledged_at!)}.</p>
      )}
      {alert.status === "resolved" && (
        <p className="alert-card__log">
          Resolved by <strong>{alert.resolved_by}</strong> at {formatDateTime(alert.resolved_at!)}: {alert.cause}
          {alert.note ? ` (${alert.note})` : ""}
        </p>
      )}

      <div className="alert-actions">
        {alert.status === "open" && (
          <button type="button" className="btn" disabled={busy || !operator} onClick={() => act("acknowledge")}>
            I&apos;m checking this
          </button>
        )}
        {alert.status !== "resolved" && (
          <form className="resolve-form" onSubmit={(e) => { e.preventDefault(); act("resolve"); }}>
            <label>
              <span>What did you find?</span>
              <select value={cause} onChange={(e) => setCause(e.target.value)} required>
                <option value="" disabled>Choose…</option>
                {CAUSES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label>
              <span>Note (optional)</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. closed valve V3 on line 2" maxLength={1000} />
            </label>
            <button type="submit" className="btn btn--secondary" disabled={busy || !operator || !cause}>Resolve</button>
          </form>
        )}
        {alert.status === "resolved" && (
          <button type="button" className="btn btn--secondary btn--small" disabled={busy} onClick={() => act("reopen")}>Reopen</button>
        )}
      </div>
      {!operator && alert.status !== "resolved" && <p className="alert-card__hint">Enter your name above to acknowledge or resolve.</p>}
      {error && <p className="alert-card__error" role="alert">{error}</p>}
    </article>
  );
}

export default function AlertsBoard() {
  const { alerts, setupNeeded, error, notify, deviceOn, latestReading, live, push } = useAlerts();
  const [operator, setOperator] = useState("");

  useEffect(() => {
    try { setOperator(localStorage.getItem(NAME_KEY) ?? ""); } catch { /* no storage */ }
  }, []);
  const saveName = (v: string) => {
    setOperator(v);
    try { localStorage.setItem(NAME_KEY, v); } catch { /* no storage */ }
  };

  const active = alerts.filter((a) => a.status !== "resolved");
  const done = alerts.filter((a) => a.status === "resolved");

  return (
    <>
      <div className="alerts-toolbar">
        <label className="operator">
          <span>Operator</span>
          <input value={operator} onChange={(e) => saveName(e.target.value)} placeholder="Your name" maxLength={60} />
        </label>
        <p className="alerts-toolbar__status">
          {deviceOn
            ? notify === "denied" ? "Notifications are blocked in this browser's settings; alerts sound on the page."
              : push === "on" ? "Notifications are pushed to this device, even when the site is closed."
              : "Notifications and sound are on for this device while the page is open."
            : "Pop-up notifications are off on this device (turn them on from the Demo page)."}
          {latestReading && <> Latest reading {formatDateTime(latestReading)}.</>}
          {live ? " Live: changes show as they happen." : " Checking for changes every 30 seconds."}
        </p>
      </div>

      {setupNeeded && <p className="empty">{setupNeeded}</p>}
      {error && <p className="empty">Couldn&apos;t load alerts: {error}</p>}

      <section className="section section--tight" aria-labelledby="active-title">
        <h2 id="active-title">Needs attention ({active.length})</h2>
        {active.length === 0 ? <p className="empty">No open alerts. Water use looks normal.</p>
          : active.map((a) => <AlertCard key={a.id} alert={a} operator={operator} />)}
      </section>

      {done.length > 0 && (
        <section className="section" aria-labelledby="done-title">
          <h2 id="done-title">Resolved</h2>
          {done.map((a) => <AlertCard key={a.id} alert={a} operator={operator} />)}
        </section>
      )}
    </>
  );
}
