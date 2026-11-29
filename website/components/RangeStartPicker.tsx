import Link from "next/link";
import { TIME_ZONE } from "@/lib/config";
import { toInputValue } from "@/lib/rangeStart";

type Props = {
  /** Page the form submits to, e.g. "/monitoring" */
  path: string;
  /** The selected time range, kept in the URL so it survives the reload */
  range: string;
  /** Chosen start time (ms), or null when showing the latest readings */
  start: number | null;
  /** Oldest and newest reading (ms), to limit the picker */
  min: number | null;
  max: number | null;
};

/**
 * Picks when the time range starts, e.g. 1 hour from 13 Nov 09:00. Submits as ?from=…&range=…
 * so the server works out the figures and the link can be shared.
 */
export default function RangeStartPicker({ path, range, start, min, max }: Props) {
  return (
    <form className="range-start" action={path} method="get">
      <input type="hidden" name="range" value={range} />
      <label className="range-start__label" htmlFor="range-from">Start from ({TIME_ZONE})</label>
      <input
        id="range-from"
        className="range-start__input"
        type="datetime-local"
        name="from"
        step={60}
        required
        defaultValue={start !== null ? toInputValue(start) : ""}
        min={min !== null ? toInputValue(min) : undefined}
        max={max !== null ? toInputValue(max) : undefined}
      />
      <button type="submit" className="button button--small button--primary">Show</button>
      {start !== null && (
        <Link href={`${path}?range=${range}`} className="button button--small">Latest</Link>
      )}
    </form>
  );
}
