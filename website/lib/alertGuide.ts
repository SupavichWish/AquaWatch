import type { Alert } from "./alerts";

// Guidance shown to operators on the Alerts page (safe to use in the browser).

export const CAUSES = [
  "Leak or burst pipe (fixed)",
  "Hose, tap or valve left open (closed)",
  "CIP step overran or valve stuck",
  "Planned activity (not a problem)",
  "Meter or camera misread",
  "Other",
] as const;

/** What the operator should check, depending on the kind of alert and what was running. */
export function checksFor(a: Pick<Alert, "kind" | "cip_stage" | "started_at">): string[] {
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
