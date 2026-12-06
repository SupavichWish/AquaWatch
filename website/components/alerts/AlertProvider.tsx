"use client";

import { createClient } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ALERT_POLL_SECONDS, SITE_NAME } from "@/lib/config";
import { describeAlert } from "@/lib/alertGuide";
import type { Alert, AlertsResponse } from "@/lib/alerts";

export { describeAlert };

type NotifyState = "unsupported" | "default" | "granted" | "denied";
/** Server push to this device: on, off, not possible in this browser, or failed to set up. */
type PushState = "unsupported" | "off" | "on" | "error";

type AlertContext = {
  alerts: Alert[];
  open: Alert[];
  latestReading: string | null;
  setupNeeded?: string;
  error?: string;
  notify: NotifyState;
  push: PushState;
  pushError?: string;
  /** True while the page gets alert changes straight from Supabase Realtime */
  live: boolean;
  /** True when this device has opted in to notifications, sound and vibration (from the Demo page) */
  deviceOn: boolean;
  enableNotifications: () => Promise<void>;
  disableNotifications: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Replace one alert after an operator action, without waiting for the next update */
  update: (alert: Alert) => void;
};

const Ctx = createContext<AlertContext | null>(null);
export const useAlerts = () => {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAlerts must be used inside AlertProvider");
  return ctx;
};

// The server announces alert changes on a Supabase Realtime channel (lib/realtime.ts), so open pages
// don't have to keep asking it. While it is connected, pages only re-check every LIVE_POLL_SECONDS as a safety net;
// without it they check every ALERT_POLL_SECONDS. Hidden tabs never check.
const LIVE_POLL_SECONDS = 120;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const ALERTS_CHANNEL = "aquawatch-alerts"; // as in lib/realtime.ts
const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

const SEEN_KEY = "aquawatch-seen-alerts";
// Notifications, sound and vibration are off unless this device opted in on the Demo page, so
// visitors (e.g. judges with the site open on a phone) see the banner but aren't flooded.
const DEVICE_KEY = "aquawatch-notify-this-device";
const readDeviceOn = () => {
  try {
    return localStorage.getItem(DEVICE_KEY) === "on";
  } catch {
    return false;
  }
};
const writeDeviceOn = (on: boolean) => {
  try {
    if (on) localStorage.setItem(DEVICE_KEY, "on");
    else localStorage.removeItem(DEVICE_KEY);
  } catch {
    /* storage blocked: the choice lasts until the page is reloaded */
  }
};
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

const pushPossible = () =>
  Boolean(VAPID_PUBLIC_KEY) && "serviceWorker" in navigator && "PushManager" in window && typeof Notification !== "undefined";

/** The VAPID public key as bytes, as pushManager.subscribe wants it. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Registers the service worker and this device's push subscription with the server. */
async function subscribePush() {
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY!) }));
  const res = await fetch("/api/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "The server didn't save it");
}

async function unsubscribePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await fetch("/api/push", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  }).catch(() => undefined);
  await sub.unsubscribe();
}

/**
 * Keeps every page's alert list current (banner, header badge, Alerts page) and flashes the tab title
 * while one is open. On a device that opted in (Demo page), the server pushes each new alert as a
 * notification, even when the site is closed; an open page also plays a tone and vibrates.
 */
export default function AlertProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<AlertsResponse>({ alerts: [], latestReading: null });
  const [notify, setNotify] = useState<NotifyState>("unsupported");
  const [push, setPush] = useState<PushState>("unsupported");
  const [pushError, setPushError] = useState<string | undefined>();
  const [live, setLive] = useState(false);
  const [deviceOn, setDeviceOn] = useState(false);
  const deviceOnRef = useRef(false);
  const pushRef = useRef<PushState>("unsupported");
  const audio = useRef<AudioContext | null>(null);
  const first = useRef(true);

  const setPushState = (state: PushState, error?: string) => {
    pushRef.current = state;
    setPush(state);
    setPushError(error);
  };

  useEffect(() => {
    setNotify(typeof Notification === "undefined" ? "unsupported" : (Notification.permission as NotifyState));
    deviceOnRef.current = readDeviceOn();
    setDeviceOn(deviceOnRef.current);
    if (!pushPossible()) return;
    setPushState("off");
    // Already subscribed on an earlier visit? Then the server is pushing here; nothing to send.
    navigator.serviceWorker.getRegistration()
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => {
        if (sub) setPushState("on");
        else if (deviceOnRef.current && Notification.permission === "granted") {
          subscribePush().then(() => setPushState("on"), (e: Error) => setPushState("error", e.message));
        }
      })
      .catch(() => undefined);
  }, []);

  const announce = useCallback((fresh: Alert[]) => {
    if (fresh.length === 0 || !deviceOnRef.current) return;
    beep(audio.current);
    if ("vibrate" in navigator) navigator.vibrate?.([200, 100, 200]);
    // With server push on, the service worker shows the notification; otherwise show one from the page.
    if (pushRef.current === "on" || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const a = fresh[0];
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
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  // The server says the alerts changed: re-read the list.
  useEffect(() => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return;
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = supabase
      .channel(ALERTS_CHANNEL)
      .on("broadcast", { event: "changed" }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => refreshRef.current(), 300); // one re-read for a burst of changes
      })
      .subscribe((status) => setLive(status === "SUBSCRIBED"));
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, []);

  // Safety-net checks, only while the tab is visible, and straight away when it comes back into view.
  useEffect(() => {
    refresh();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, (live ? LIVE_POLL_SECONDS : ALERT_POLL_SECONDS) * 1000);
    const onShow = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [refresh, live]);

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
    deviceOnRef.current = true;
    setDeviceOn(true);
    writeDeviceOn(true);
    // Browsers only allow sound after the user has clicked something: unlock it here.
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      beep(audio.current);
    } catch {
      /* no audio */
    }
    if (typeof Notification === "undefined") return;
    const permission = (await Notification.requestPermission()) as NotifyState;
    setNotify(permission);
    if (permission !== "granted" || !pushPossible()) return;
    try {
      await subscribePush();
      setPushState("on");
    } catch (e) {
      setPushState("error", (e as Error).message);
    }
  }, []);

  const disableNotifications = useCallback(async () => {
    deviceOnRef.current = false;
    setDeviceOn(false);
    writeDeviceOn(false);
    if (pushRef.current !== "on" && pushRef.current !== "error") return;
    try {
      await unsubscribePush();
    } finally {
      setPushState("off");
    }
  }, []);

  const update = useCallback((alert: Alert) => {
    setData((d) => ({ ...d, alerts: d.alerts.map((a) => (a.id === alert.id ? alert : a)) }));
  }, []);

  return (
    <Ctx.Provider value={{
      ...data, open, notify, push, pushError, live, deviceOn, enableNotifications, disableNotifications, refresh, update,
    }}>
      {children}
    </Ctx.Provider>
  );
}
