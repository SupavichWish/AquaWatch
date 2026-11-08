// One water meter reading after the Isolation Forest has scored it.
export type Reading = {
  /** ISO 8601 time of the reading, e.g. "2026-10-31T16:00:00.000Z" */
  timestamp: string;
  /** Water used during the reading interval, in USAGE_UNIT */
  usage: number;
  /** True when the Isolation Forest marked this reading as an anomaly */
  isAnomaly: boolean;
  /** Isolation Forest decision_function score (lower = more unusual), if provided */
  score: number | null;
};

export type RangeKey = "1h" | "24h" | "7d" | "30d";

/** A point on the chart: one reading, or the average of `count` readings on longer ranges. */
export type ChartPoint = { t: number; usage: number; isAnomaly: boolean; score: number | null; count: number };

/** Everything the Monitoring page shows for one time range, worked out on the server. */
export type RangeView = {
  points: ChartPoint[];
  total: number;
  average: number;
  peak: Reading | null;
  /** The newest unusual readings, newest last (capped; see anomalyCount for the full number) */
  anomalies: Reading[];
  anomalyCount: number;
  /** Start and end of the period shown (ms); the end is the last reading in it */
  from: number | null;
  to: number | null;
};

/** Where the readings on screen came from. */
export type DataSource = ({ kind: "supabase"; table: string } | { kind: "sample" }) & {
  /** Who marked the unusual readings: the external model's column, or the site's own rule */
  flaggedBy: "model" | "site";
};
