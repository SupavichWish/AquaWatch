"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ALERT_POLL_SECONDS, SITE_NAME } from "@/lib/config";
import { formatTime, formatUsage } from "@/lib/format";
import type { Alert, AlertsResponse } from "@/lib/alerts";

type NotifyState = "unsupported" | "default" | "granted" | "denied";

type AlertContext = {
  alerts: Alert[];
  open: Alert[];
  latestReading: string | null;
  setupNeeded?: string;
  error?: string;
  notify: NotifyState;
  enableNotifications: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Replace one alert after an operator action, without waiting for the next check */
  update: (alert: Alert) => void;
};

const Ctx = createContext<AlertContext | null>(null);
export const useAlerts = () => {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAlerts must be used inside AlertProvider");
  return ctx;
};

const SEEN_KEY = "aquawatch-seen-alerts";
const readSeen = (): Set<number> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
};
const writeSeen = (seen: Set<number>) => {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200)));
  } catch {
    /* storage blocked: alerts still show, they may just notify again */
  }
};

/** Two short tones, so an operator who isn't looking at the screen hears the alert. */
function beep(ctx: AudioContext | null) {
  if (!ctx) return;
  [0, 0.3].forEach((delay) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + delay + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + 0.22);
    osc.connect(gain).connect(ctx.destination);
    osc.start(ctx.currentTime + delay);
    osc.stop(ctx.currentTime + delay + 0.25);
  });
}

export const describeAlert = (a: Alert) =>
  `${a.kind === "spike" ? "Sudden spike" : "High use for a while"} from ${formatTime(a.started_at)}: ` +
  `${formatUsage(a.total_litres)} in ${a.readings} readings (peak ${formatUsage(a.peak_litres)} in 30 s` +
  `${a.usual_litres !== null ? `, usual ${formatUsage(a.usual_litres)}` : ""}).`;

/**
 * Checks for alerts every ALERT_POLL_SECONDS on every page. A new open alert shows a browser
 * notification (once the operator allows it), plays a tone and flashes the tab title.
 */
export default function AlertProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<AlertsResponse>({ alerts: [], latestReading: null });
  const [notify, setNotify] = useState<NotifyState>("unsupported");
  const audio = useRef<AudioContext | null>(null);
  const first = useRef(true);

  useEffect(() => {
    setNotify(typeof Notification === "undefined" ? "unsupported" : (Notification.permission as NotifyState));
  }, []);

  const announce = useCallback((fresh: Alert[]) => {
    if (fresh.length === 0) return;
    beep(audio.current);
    const a = fresh[0];
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        const n = new Notification(`${SITE_NAME}: unusual water use`, {
          body: describeAlert(a) + " Please check and acknowledge.",
          tag: `alert-${a.id}`,
          requireInteraction: true,
        });
        n.onclick = () => {
          window.focus();
          window.location.href = `/alerts#alert-${a.id}`;
        };
      } catch {
        /* some mobile browsers only allow notifications from a service worker */
      }
    }
    if ("vibrate" in navigator) navigator.vibrate?.([200, 100, 200]);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/alerts", { cache: "no-store" });
      const next = (await res.json()) as AlertsResponse;
      setData(next);
      const seen = readSeen();
      const fresh = next.alerts.filter((a) => a.status === "open" && !seen.has(a.id));
      next.alerts.forEach((a) => seen.add(a.id));
      writeSeen(seen);
      // Don't ring for alerts that were already open before this page loaded.
      if (!first.current) announce(fresh);
      first.current = false;
    } catch {
      /* offline for a moment: keep the last list and try again next time */
    }
  }, [announce]);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, ALERT_POLL_SECONDS * 1000);
    return () => clearInterval(id);
  }, [refresh]);

  // Flash the tab title while there are open alerts.
  const open = data.alerts.filter((a) => a.status === "open");
  useEffect(() => {
    if (open.length === 0) return;
    const base = document.title;
    let on = false;
    const id = setInterval(() => {
      on = !on;
      document.title = on ? `(${open.length}) Unusual water use!` : base;
    }, 1000);
    return () => {
      clearInterval(id);
      document.title = base;
    };
  }, [open.length]);

  const enableNotifications = useCallback(async () => {
    // Browsers only allow sound after the user has clicked something: unlock it here.
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      beep(audio.current);
    } catch {
      /* no audio */
    }
    if (typeof Notification === "undefined") return;
    setNotify((await Notification.requestPermission()) as NotifyState);
  }, []);

  const update = useCallback((alert: Alert) => {
    setData((d) => ({ ...d, alerts: d.alerts.map((a) => (a.id === alert.id ? alert : a)) }));
  }, []);

  return (
    <Ctx.Provider value={{ ...data, open, notify, enableNotifications, refresh, update }}>
      {children}
    </Ctx.Provider>
  );
}
