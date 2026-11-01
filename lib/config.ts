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

// How often the meters send a reading, in seconds.
export const READING_INTERVAL_SECONDS = 30;

// The longest time range the site shows, in days. Supabase is read back this far.
export const MAX_RANGE_DAYS = 30;

// Pages fetch fresh data at most this often, in seconds.
export const REVALIDATE_SECONDS = 30;

// Chart colours (SVG attributes need real values, not CSS variables).
export const COLORS = {
  deep: "#0b3c7a",
  flow: "#1e6bd6",
  mist: "#edf3fb",
  rule: "#d6e2f1",
  muted: "#56698a",
  alert: "#d62839",
} as const;
