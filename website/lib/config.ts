// Site-wide settings. Change these to match your deployment.
export const SITE_NAME = "AquaWatch";

// Unit shown next to every usage value.
export const USAGE_UNIT = "L";

// Times are always shown in this time zone, so the server and browser agree.
export const TIME_ZONE = "Asia/Bangkok";
export const LOCALE = "en-GB";

// Timestamps stored without a time zone (a Postgres `timestamp` column rather than
// `timestamptz`, or text like "2026-10-31 03:00") are read as local time at this offset.
// Bangkok has no daylight saving, so a fixed offset is exact.
export const NAIVE_TIME_OFFSET = "+07:00";

// True when the Supabase water column holds the meter's running total (it only ever goes up),
// rather than the water used since the previous reading. The site then charts the difference
// between readings. False when it holds litres used in each reading (as the 5-12 Dec simulated
// week does: simulated-data/water-usage-2026-12-05_to_2026-12-12.csv).
export const SUPABASE_WATER_IS_METER_TOTAL = false;

// Readings after this time are ignored, so the site stops here. Use null to show everything.
// Times without a zone would be ambiguous, so keep the "+07:00" (Bangkok) on the end.
// (It was "2026-11-14T13:05:00+07:00" for the November week.)
export const DATA_END: string | null = null;

// When the table has no anomaly column, the site flags readings itself: a reading is unusual
// when it is more than ANOMALY_FACTOR times the 99th percentile of readings at the same hour of
// day, and at least ANOMALY_MIN_USAGE.
export const ANOMALY_FACTOR = 3;
export const ANOMALY_MIN_USAGE = 10;

// ...and it flags sustained high use: when the average of the last SUSTAINED_WINDOW readings is at
// least SUSTAINED_FACTOR times the usual (median) use for that time, and at least
// SUSTAINED_MIN_USAGE per reading. 4 readings = 2 minutes.
export const SUSTAINED_WINDOW = 4;
export const SUSTAINED_FACTOR = 2;
export const SUSTAINED_MIN_USAGE = 10;

// ...and, during CIP cleaning only, too little water: LOW_WINDOW readings in a row in the same
// cleaning stage, each below LOW_FACTOR times that stage's usual (median) use, mean the cleaning
// may not be getting its water. Stages whose usual use is under LOW_MIN_USUAL are not checked.
// Outside cleaning, low use is normal and never flagged. 4 readings = 2 minutes.
export const LOW_WINDOW = 4;
export const LOW_FACTOR = 0.5;
export const LOW_MIN_USUAL = 4;

// Operator alerts: unusual readings less than ALERT_GAP_MINUTES apart are one alert; only events
// in the last ALERT_LOOKBACK_HOURS (before the newest reading) raise alerts. Alerts are detected when
// new readings arrive (POST /api/alerts/check); open pages hear about them from Supabase Realtime, or
// re-read the list every ALERT_POLL_SECONDS when Realtime isn't available.
export const ALERT_GAP_MINUTES = 3;
export const ALERT_LOOKBACK_HOURS = 6;
export const ALERT_POLL_SECONDS = 30; // only while the tab is visible, and only without Supabase Realtime

// Demo page: how much water an injected unusual reading uses, litres per 30 s reading.
export const DEMO_LEVELS = [
  { key: "high", label: "High (about 80 L/min)", litres: 40 },
  { key: "extreme", label: "Extreme (about 180 L/min)", litres: 90 },
  { key: "low", label: "Too low, during CIP cleaning only (no water)", litres: 0 },
] as const;
export const DEMO_DURATIONS = [30, 60, 120, 300, 600] as const; // seconds

// How often the meters send a reading, in seconds.
export const READING_INTERVAL_SECONDS = 30;

// The longest time range the site shows, in days. Supabase is read back this far.
export const MAX_RANGE_DAYS = 30;

// Each server instance tops up its in-memory copy of the readings at most this often, in seconds.
export const REVALIDATE_SECONDS = 15;

// Chart colours (SVG attributes need real values, not CSS variables).
export const COLORS = {
  deep: "#0b3c7a",
  flow: "#1e6bd6",
  mist: "#edf3fb",
  rule: "#d6e2f1",
  muted: "#56698a",
  alert: "#d62839",
} as const;

// CIP cleaning stages: the name shown on the site and the colour of its band on the chart,
// in the order a cycle runs. The schedule itself is in data/cip-states.csv.
export const CIP_STAGES = [
  { stage: "PreRinse", label: "Pre-rinse", color: "#eb6834" },
  { stage: "IntermediateRinse", label: "Intermediate rinse", color: "#1baf7a" },
  { stage: "AcidWash", label: "Acid wash", color: "#eda100" },
  { stage: "Disinfection", label: "Disinfection", color: "#e87ba4" },
  { stage: "FinalRinse", label: "Final rinse", color: "#008300" },
] as const;
