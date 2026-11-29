"""
Generates a SIMULATED week of water-meter readings (one every 30 s), guided by the CIP
(clean-in-place) schedule in cip-states.csv.

  ..\\anomaly-model\\.venv\\Scripts\\python generate_week.py            (5-12 Dec 2026)
  ..\\anomaly-model\\.venv\\Scripts\\python generate_week.py --start 2026-12-05 --end 2026-12-12 --no-anomalies

Output:
  water-usage-<start>_to_<end>.csv     time_stamp,usage_litres   (whole litres used in the 30 s
                                       ending at that time). With --total: time_stamp,water, the
                                       meter's running total, like water-usage-2026-11-07_to_15.csv.
  planted-events-<start>_to_<end>.csv  the unusual events that were added on purpose, so the
                                       anomaly model's results can be checked against them

How the water use is built, per 30-second reading:
  1. Background use (production, washing, staff): the average for that hour of the day, taken from
     the 7-15 Nov week, separately for weekdays and weekends, with realistic noise.
  2. CIP cleaning on top, following cip-states.csv: two cycles every weekday, 09:00 and 15:00.
     The CIP file ends on 30 Nov, so later weeks repeat its weekday pattern.
  3. A few planted unusual events (unless --no-anomalies), listed in the planted-events file.

The meter total carries on from the end of the Nov week (105,106 L on 15 Nov 00:00): the days in
between are simulated the same way, so the numbers join up.
"""
from __future__ import annotations

import argparse
import os

import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
TZ = "+07:00"
STEP = 30  # seconds per reading

# Fresh water each CIP stage draws, litres per minute, on top of background use. Rinses run fresh
# water to drain; the acid wash recirculates its solution, so it only tops up.
CIP_LPM = {
    "PreRinse": 20.0,
    "IntermediateRinse": 16.0,
    "AcidWash": 5.0,
    "Disinfection": 8.0,
    "FinalRinse": 22.0,
}
CIP_CYCLE = [("PreRinse", 30), ("IntermediateRinse", 20), ("AcidWash", 20), ("Disinfection", 30), ("FinalRinse", 20)]
CIP_STARTS = ["09:00", "15:00"]

# Background use, average litres per 30 s for each hour, measured from the 7-15 Nov week
# (CIP minutes and the top 0.5% of readings left out, so it isn't counted twice).
WEEKDAY = [0.70, 0.80, 0.93, 0.74, 0.77, 1.55, 7.25, 5.90, 5.77, 6.98, 9.11, 8.93,
           6.63, 7.61, 8.44, 7.94, 7.73, 10.39, 9.21, 7.02, 6.26, 6.27, 6.09, 0.96]
WEEKEND = [0.72, 0.93, 0.88, 0.84, 0.90, 0.86, 0.92, 1.12, 3.19, 3.30, 3.11, 3.76,
           2.91, 3.24, 2.59, 3.73, 4.79, 1.85, 1.19, 1.07, 0.74, 0.72, 0.80, 0.88]
QUIET_ZERO_SHARE = 0.15  # share of quiet-hour readings with no flow at all (as in the Nov week)

NOV_END = pd.Timestamp(f"2026-11-15 00:00{TZ}")
NOV_END_TOTAL = 105106


def cip_schedule(path: str, first: pd.Timestamp, last: pd.Timestamp) -> pd.DataFrame:
    """CIP states from the file, extended past its last date with the same weekday pattern."""
    c = pd.read_csv(path, parse_dates=["timestamp"])
    c["timestamp"] = c["timestamp"].dt.tz_localize(TZ)
    rows = []
    day = c["timestamp"].max().normalize() + pd.Timedelta(days=1)
    while day <= last:
        if day.dayofweek < 5:
            for s in CIP_STARTS:
                t = day + pd.Timedelta(s + ":00")
                for state, minutes in CIP_CYCLE:
                    rows.append((t, state))
                    t += pd.Timedelta(minutes=minutes)
                rows.append((t, "Idle"))
        day += pd.Timedelta(days=1)
    ext = pd.DataFrame(rows, columns=["timestamp", "state"])
    return pd.concat([c[["timestamp", "state"]], ext]).sort_values("timestamp").reset_index(drop=True)


def plant_events(times: pd.DatetimeIndex, use: np.ndarray, state: np.ndarray, rng, start: pd.Timestamp) -> list[dict]:
    """Adds a few realistic problems. Returns what was added, for checking the model later."""
    events = []
    idx = {t: i for i, t in enumerate(times)}

    def at(day_offset, hhmm):
        t = (start + pd.Timedelta(days=day_offset)).normalize() + pd.Timedelta(hhmm + ":00")
        return idx.get(t)

    # 1. Final rinse doesn't stop: valve stuck open after the morning CIP, 40 extra minutes (Wed).
    i = at(4, "11:00")
    if i is not None:
        n = 80
        extra = rng.normal(22.0, 1.5, n).clip(15) * STEP / 60
        use[i:i + n] += extra
        events.append({"start": times[i], "end": times[i + n - 1], "kind": "CIP final rinse ran 40 min too long",
                       "extra_litres": round(float(extra.sum()))})
    # 2. Overnight leak: steady extra flow from 01:00 to 05:00 (Thu night into Fri).
    i = at(6, "01:00")
    if i is not None:
        n = 480
        extra = rng.normal(3.0, 0.3, n).clip(2) * STEP / 60
        use[i:i + n] += extra
        events.append({"start": times[i], "end": times[i + n - 1], "kind": "overnight leak, about 3 L/min",
                       "extra_litres": round(float(extra.sum()))})
    # 3. CIP run on a Saturday that shouldn't have one (someone started a cycle by hand).
    i = at(7, "13:00")
    if i is not None:
        j, total = i, 0.0
        for st, minutes in CIP_CYCLE:
            n = minutes * 60 // STEP
            extra = CIP_LPM[st] * rng.normal(1.0, 0.08, n).clip(0.7) * STEP / 60
            use[j:j + n] += extra
            total += extra.sum()
            j += n
        events.append({"start": times[i], "end": times[j - 1], "kind": "unscheduled CIP cycle on a Saturday",
                       "extra_litres": round(float(total))})
    # 4. Short bursts: a hose left running full for a minute or two, at random working hours.
    for _ in range(6):
        d = int(rng.integers(0, 8))
        h = int(rng.integers(7, 19))
        i = at(d, f"{h:02d}:{int(rng.integers(0, 60)):02d}")
        if i is None or state[i] != "Idle":
            continue
        n = int(rng.integers(2, 5))
        extra = rng.uniform(25, 40, n)
        use[i:i + n] += extra
        events.append({"start": times[i], "end": times[i + n - 1], "kind": "burst (hose left running)",
                       "extra_litres": round(float(extra.sum()))})
    return sorted(events, key=lambda e: e["start"])


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--start", default="2026-12-05", help="first day (default 2026-12-05)")
    ap.add_argument("--end", default="2026-12-12", help="last day, included in full (default 2026-12-12)")
    ap.add_argument("--seed", type=int, default=20261205, help="random seed: same seed, same CSV")
    ap.add_argument("--no-anomalies", action="store_true", help="normal operation only")
    ap.add_argument("--total", action="store_true",
                    help="write the meter's running total (time_stamp,water) instead of litres per 30 s")
    args = ap.parse_args()

    start = pd.Timestamp(f"{args.start} 00:00{TZ}")
    stop = pd.Timestamp(f"{args.end} 23:59:30{TZ}")
    rng = np.random.default_rng(args.seed)

    # Simulate from the end of the Nov week, so the meter total joins up; keep only start..stop.
    times = pd.date_range(NOV_END, stop, freq=f"{STEP}s")
    sched = cip_schedule(os.path.join(HERE, "cip-states.csv"), times[0], stop)
    state = pd.merge_asof(pd.DataFrame({"t": times}), sched, left_on="t", right_on="timestamp")["state"] \
        .fillna("Idle").to_numpy()

    weekday = times.dayofweek < 5
    hour = times.hour
    mean = np.where(weekday, np.take(WEEKDAY, hour), np.take(WEEKEND, hour))
    # Gamma noise keeps use positive and right-skewed, like real readings; shape 6 gives the same
    # spread as the Nov week (ordinary readings rarely above twice the hour's average).
    use = rng.gamma(shape=6.0, scale=mean / 6.0)
    quiet = mean < 1.6
    use[quiet & (rng.random(len(times)) < QUIET_ZERO_SHARE)] = 0.0
    # CIP on top, with a gentle +-8% wobble and a 1-minute ramp at the start of each stage.
    cip = np.array([CIP_LPM.get(s, 0.0) for s in state]) * STEP / 60
    stage_start = np.r_[True, state[1:] != state[:-1]]
    ramp = np.ones(len(times))
    ramp[stage_start] = 0.5
    use += cip * ramp * rng.normal(1.0, 0.08, len(times)).clip(0.75)

    keep = times >= start
    events = [] if args.no_anomalies else plant_events(times, use, state, rng, start)

    # The meter shows whole litres: running total, rounded down. Each reading's usage is the change
    # in that total over the 30 s ending at its timestamp, so usage always adds up to the meter.
    total = NOV_END_TOTAL + np.floor(np.cumsum(np.r_[0.0, use[:-1]]))
    ts = times.strftime("%Y-%m-%dT%H:%M:%S") + TZ
    if args.total:
        out = pd.DataFrame({"time_stamp": ts, "water": total.astype(int)})[keep]
    else:
        out = pd.DataFrame({"time_stamp": ts, "usage_litres": np.diff(total, prepend=total[0]).astype(int)})[keep]

    name = f"{args.start}_to_{args.end}"
    path = os.path.join(HERE, f"water-usage-{name}.csv")
    out.to_csv(path, index=False)
    ev = pd.DataFrame(events, columns=["start", "end", "kind", "extra_litres"])
    for col in ("start", "end"):
        ev[col] = pd.to_datetime(ev[col]).dt.strftime("%Y-%m-%dT%H:%M:%S") + TZ if len(ev) else ev[col]
    ev_path = os.path.join(HERE, f"planted-events-{name}.csv")
    ev.to_csv(ev_path, index=False)

    used = out["water"].diff().fillna(0) if args.total else out["usage_litres"]
    days = used.groupby(pd.to_datetime(out["time_stamp"].str[:10])).sum()
    print(f"wrote {path}  ({len(out)} readings, {out['time_stamp'].iloc[0]} to {out['time_stamp'].iloc[-1]})")
    print(f"{'running meter total' if args.total else 'litres used in each 30 s'}; "
          f"{used.sum():,.0f} L in all, most in one reading {used.max():.0f} L")
    for d, v in days.items():
        print(f"  {d:%a %d %b}: {v:,.0f} L")
    print(f"wrote {ev_path}  ({len(ev)} planted events)")
    for e in events:
        print(f"  {e['start']:%a %d %b %H:%M} - {e['end']:%H:%M}  {e['kind']}  (+{e['extra_litres']} L)")


if __name__ == "__main__":
    main()
