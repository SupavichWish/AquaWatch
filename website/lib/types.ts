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
  /** The CIP cleaning stage running at this reading, or null when no cleaning is running */
  cip?: CipStage | null;
  /** True when it is unusual because it is too low for the cleaning stage running (see LOW_FACTOR) */
  low?: boolean;
};

export type RangeKey = "1h" | "24h" | "7d" | "30d";

/** A point on the chart: one reading, or the average of `count` readings on longer ranges. */
export type ChartPoint = {
  t: number; usage: number; isAnomaly: boolean; score: number | null; count: number;
  /** Usual use at this time (higher during CIP cleaning), averaged like `usage`; null if unknown */
  baseline: number | null;
};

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
  /** CIP cleaning stages overlapping this period, clipped to it */
  cip: CipSegment[];
};

/** The cleaning stages of a CIP (clean-in-place) cycle, in the order they run. */
export type CipStage = "PreRinse" | "IntermediateRinse" | "AcidWash" | "Disinfection" | "FinalRinse";

/** One CIP stage as a time span, in ms since epoch. */
export type CipSegment = { stage: CipStage; start: number; end: number };

/** Where the readings on screen came from. */
export type DataSource = ({ kind: "supabase"; table: string } | { kind: "sample" }) & {
  /** Who marked the unusual readings: the external model's column, or the site's own rule */
  flaggedBy: "model" | "site";
};
