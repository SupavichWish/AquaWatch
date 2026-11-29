"""
AquaWatch anomaly detection: scores every water reading with an Isolation Forest and (optionally)
saves the results to Supabase, where the website shows them as unusual readings.

  python detect_anomalies.py                    preview: train, score, list what was found
  python detect_anomalies.py --write            ...and save is_anomaly + anomaly_score to Supabase
  python detect_anomalies.py --write --watch 10 do that every 10 minutes
  python detect_anomalies.py --csv found.csv    also save the flagged readings to a CSV file

Options: --days 30 (how much history to learn from and score), --contamination 0.003 (share of
readings expected to be unusual; higher flags more).
"""
from __future__ import annotations

import argparse
import sys
import time

import pandas as pd

from data import LOCAL_TZ, Supabase, load_env, usage_per_reading
from model import WaterAnomalyModel, summarize_events

ADD_COLUMNS_SQL = """alter table public."{table}"
  add column if not exists is_anomaly boolean,
  add column if not exists anomaly_score double precision;"""


def local(ts: pd.Timestamp, fmt="%a %d %b %H:%M") -> str:
    return ts.tz_convert(LOCAL_TZ).strftime(fmt)


def run_once(sb: Supabase, args) -> None:
    since = pd.Timestamp.now(tz="UTC") - pd.Timedelta(days=args.days)
    raw = sb.fetch(since)
    if len(raw) < 500:
        print(f"only {len(raw)} readings in the last {args.days} days; need at least 500 to learn what's normal")
        return
    df = usage_per_reading(raw) if len(raw) else raw
    # Learn from the readings themselves; Isolation Forest needs no examples of real leaks.
    model = WaterAnomalyModel(contamination=args.contamination)
    scored = model.fit_score(df)
    events = summarize_events(scored)

    first, last = scored["time_stamp"].min(), scored["time_stamp"].max()
    print(f"{len(scored):,} readings, {local(first)} to {local(last)} ({LOCAL_TZ})")
    print(f"unusual: {int(scored['is_anomaly'].sum())} readings in {len(events)} events "
          f"(contamination {args.contamination})")
    for e in events.itertuples():
        span = local(e.start) if e.start == e.end else f"{local(e.start)}-{local(e.end, '%H:%M')}"
        print(f"  {span:24s} {e.kind:34s} {e.litres:7.0f} L  peak {e.peak_flow:5.0f} L/min  score {e.lowest_score:.3f}")

    if args.csv:
        out = scored[scored["is_anomaly"]][["time_stamp", "usage", "flow", "vs_usual", "flow_60min", "anomaly_score"]]
        out.assign(time_stamp=out["time_stamp"].dt.tz_convert(LOCAL_TZ)).to_csv(args.csv, index=False)
        print(f"saved flagged readings to {args.csv}")

    if args.write:
        cols = sb.columns()
        if "is_anomaly" not in cols or "anomaly_score" not in cols:
            print("\nThe table has no is_anomaly / anomaly_score columns yet. Run this once in Supabase's SQL editor:\n")
            print(ADD_COLUMNS_SQL.format(table=sb.table))
            return
        def progress(done, total):
            print(f"\r  saving {done:,}/{total:,}", end="", flush=True)
        n = sb.save_scores(scored, progress=progress)
        print(f"\nsaved scores for {n:,} readings to {sb.table}")
    else:
        print("\npreview only: nothing saved (add --write to save to Supabase)")


def main():
    ap = argparse.ArgumentParser(description="Isolation Forest anomaly detection for AquaWatch.")
    ap.add_argument("--write", action="store_true", help="save is_anomaly and anomaly_score to Supabase")
    ap.add_argument("--days", type=int, default=30, help="days of history to learn from and score (default 30)")
    ap.add_argument("--contamination", type=float, default=0.003,
                    help="share of readings expected to be unusual (default 0.003 = 0.3%%)")
    ap.add_argument("--watch", type=float, metavar="MINUTES", help="repeat every MINUTES")
    ap.add_argument("--csv", help="also save the flagged readings to this CSV file")
    args = ap.parse_args()
    sys.stdout.reconfigure(line_buffering=True)

    sb = Supabase(load_env())
    if args.write and not sb.write_key:
        sys.exit("--write needs SUPABASE_SERVICE_ROLE_KEY in ../website/.env (Supabase > Project Settings > API keys).")
    while True:
        try:
            run_once(sb, args)
        except RuntimeError as e:  # network or Supabase errors: report, keep watching
            print(f"error: {e}")
            if not args.watch:
                sys.exit(1)
        if not args.watch:
            break
        print(f"\nnext run in {args.watch:g} minutes (Ctrl+C to stop)\n")
        try:
            time.sleep(args.watch * 60)
        except KeyboardInterrupt:
            break


if __name__ == "__main__":
    main()
