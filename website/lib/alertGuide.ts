import type { Alert } from "./alerts";
import { formatTime, formatUsage } from "./format";

// Guidance shown to operators on the Alerts page (safe to use in the browser).

export type AlertKind = "spike" | "sustained" | "low";

/**
 * What kind of alert this is. Too little water during cleaning is saved as "sustained" (the
 * water_alerts kind column only allows spike and sustained), and told apart by every reading in
 * it being below the usual use.
 */
export const alertKind = (a: Pick<Alert, "kind" | "peak_litres" | "usual_litres">): AlertKind =>
  a.kind === "sustained" && a.usual_litres !== null && Number(a.peak_litres) < Number(a.usual_litres) ? "low" : a.kind;

export const KIND_TITLE: Record<AlertKind, string> = {
  spike: "Sudden spike in water use",
  sustained: "High water use for a while",
  low: "Too little water during cleaning",
};

export const CAUSES = [
  "Leak or burst pipe (fixed)",
  "Hose, tap or valve left open (closed)",
  "CIP step overran or valve stuck",
  "CIP water supply too low (valve, pump, tank or blockage)",
  "Planned activity (not a problem)",
  "Meter or camera misread",
  "Other",
] as const;

/** What the operator should check, depending on the kind of alert and what was running. */
export function checksFor(a: Pick<Alert, "kind" | "cip_stage" | "started_at" | "peak_litres" | "usual_litres">): string[] {
  if (alertKind(a) === "low") {
    const step = a.cip_stage ? `the ${a.cip_stage.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()} step` : "the cleaning step";
    return [
      `Check the CIP panel: is ${step} actually running, and is its supply valve open?`,
      "Check the CIP supply pump is on and the supply tank isn't empty.",
      "Look for blocked spray heads or filters, or a kinked or disconnected supply hose.",
      "The line may not be properly cleaned: hold it until the step has been re-run.",
    ];
  }
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", hourCycle: "h23" })
    .format(new Date(a.started_at)));
  const night = hour < 6 || hour >= 22;
  if (a.cip_stage) {
    return [
      `Check the CIP panel: is the ${a.cip_stage.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()} step stuck or repeating?`,
      "Check the CIP supply and drain valves close fully between steps.",
      "Confirm this cleaning was scheduled for this line.",
      "Look for leaks at the CIP spray heads and hose connections.",
    ];
  }
  if (night) {
    return [
      "Use at night should be close to zero: walk the line for running water.",
      "Check toilets, wash stations and the cooling tower float valve.",
      "Look for wet floors or water at pipe joints and under tanks.",
      "If nothing is found, check the meter photo: is the reading correct?",
    ];
  }
  if (a.kind === "spike") {
    return [
      "Look for a burst hose, an open tap or a valve opened wide at the time shown.",
      "Check the area around the meter for running water or a wet floor.",
      "Ask the shift whether a tank was being filled or a line flushed.",
      "If nothing is found, check the meter photo: is the reading correct?",
    ];
  }
  return [
    "Look for equipment or a hose left running (washdown, cooling, tank fill).",
    "If a CIP cycle finished recently, check its final rinse stopped and valves closed.",
    "Walk the line for leaks: wet floors, dripping joints, overflowing tanks.",
    "Ask the shift whether a planned activity needs extra water today.",
  ];
}

/** One line describing an alert, for notifications. */
export const describeAlert = (a: Alert) =>
  alertKind(a) === "low"
    ? `Too little water during cleaning${a.cip_stage ? ` (${a.cip_stage})` : ""} from ${formatTime(a.started_at)}: ` +
      `${formatUsage(a.total_litres)} in ${a.readings} readings (usual ${formatUsage(a.usual_litres ?? 0)} per reading).`
    : `${a.kind === "spike" ? "Sudden spike" : "High use for a while"} from ${formatTime(a.started_at)}: ` +
      `${formatUsage(a.total_litres)} in ${a.readings} readings (peak ${formatUsage(a.peak_litres)} in 30 s` +
      `${a.usual_litres !== null ? `, usual ${formatUsage(a.usual_litres)}` : ""}).`;
