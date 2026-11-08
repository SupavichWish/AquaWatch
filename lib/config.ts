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
// between readings. The sample data already holds use per reading, so it is left as is.
export const SUPABASE_WATER_IS_METER_TOTAL = true;

// Readings after this time are ignored, so the site stops here. Use null to show everything.
// Times without a zone would be ambiguous, so keep the "+07:00" (Bangkok) on the end.
export const DATA_END: string | null = "2026-11-14T13:05:00+07:00";

// When the table has no anomaly column, the site flags readings itself: a reading is unusual
// when it is more than ANOMALY_FACTOR times the 99th percentile of readings at the same hour of
// day, and at least ANOMALY_MIN_USAGE.
export const ANOMALY_FACTOR = 3;
export const ANOMALY_MIN_USAGE = 10;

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
