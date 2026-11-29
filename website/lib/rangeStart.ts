import { LOCAL_OFFSET_MS } from "./format";
import { parseTime } from "./normalize";

/**
 * The start time picked on a page, from the `?from=` query (e.g. "2026-11-13T09:00"), in ms.
 * Times without a zone are read as local time (NAIVE_TIME_OFFSET). Null when absent or invalid.
 */
export function parseRangeStart(value: string | string[] | undefined): number | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text ? parseTime(text) : null;
}

/** A time (ms) as a local "YYYY-MM-DDTHH:mm" value for a datetime-local input. */
export function toInputValue(ms: number): string {
  return new Date(ms + LOCAL_OFFSET_MS).toISOString().slice(0, 16);
}
