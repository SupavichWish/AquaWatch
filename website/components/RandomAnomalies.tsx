"use client";

import { useEffect, useState } from "react";

/** Stop or resume the mock data service's random unusual events. */
export default function RandomAnomalies() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/demo/random", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { on?: boolean; error?: string }) => (d.error ? setMessage(`Couldn't check: ${d.error}`) : setOn(Boolean(d.on))))
      .catch((e: Error) => setMessage(`Couldn't check: ${e.message}`));
  }, []);

  const change = async (next: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/demo/random", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: next }),
      });
      const d = (await res.json()) as { on?: boolean; error?: string };
      if (d.error) setMessage(`Couldn't change it: ${d.error}`);
      else {
        setOn(Boolean(d.on));
        setMessage(d.on
          ? "Random anomalies resumed: the mock service may add them again from its next batch."
          : "Random anomalies stopped: from its next batch the mock service sends only normal readings, and any random event running now ends.");
      }
    } catch (e) {
      setMessage(`Couldn't change it: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-labelledby="random-title">
      <h2 id="random-title">Random anomalies</h2>
      <div className="demo-switch">
        <div>
          <p className="demo-clear__text">
            {on === null ? "Checking…"
              : on ? "On: the mock data service sometimes adds a random burst or a long run of high use."
              : "Stopped: the mock data service sends only normal readings. The demo buttons above still work."}
          </p>
        </div>
        {on !== null && (
          <>
            <span className={`demo-switch__state ${on ? "demo-switch__state--on" : ""}`}>{on ? "On" : "Stopped"}</span>
            {on
              ? <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => change(false)}>Stop random anomalies</button>
              : <button type="button" className="btn" disabled={busy} onClick={() => change(true)}>Resume random anomalies</button>}
          </>
        )}
      </div>
      {message && <p className="demo-result" role="status">{message}</p>}
    </section>
  );
}
