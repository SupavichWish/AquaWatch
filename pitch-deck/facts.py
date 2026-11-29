"""
Every number the Round 3 deck uses, worked out from the real readings in Supabase, so each figure
on a slide can be traced back and re-checked. Read-only: it changes nothing in Supabase.

  ..\\anomaly-model\\.venv\\Scripts\\python facts.py          (from pitch-deck/)

Writes facts.json next to this file and prints a summary.
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "anomaly-model"))
from data import LOCAL_TZ, Supabase, load_env, usage_per_reading  # noqa: E402
from model import WaterAnomalyModel, summarize_events  # noqa: E402

WEBSITE_DATA_END = pd.Timestamp("2026-11-14 13:05", tz=LOCAL_TZ)  # the website stops its data here


def local(t):
    return t.tz_convert(LOCAL_TZ)


def fmt(t):
    return local(t).strftime("%a %d %b %H:%M")


def main():
    raw = Supabase(load_env()).fetch()
    df = usage_per_reading(raw)
    t = df["time_stamp"].dt.tz_convert(LOCAL_TZ)
    df["local"] = t
    df["flow"] = df["usage"] * 60 / df["seconds"]  # L/min
    facts = {}

    # ---- the data itself ----
    gaps = df["seconds"].iloc[1:]
    facts["data"] = {
        "readings": int(len(df)),
        "first": fmt(df["time_stamp"].iloc[0]), "last": fmt(df["time_stamp"].iloc[-1]),
        "days_covered": round((df["time_stamp"].iloc[-1] - df["time_stamp"].iloc[0]).total_seconds() / 86400, 2),
        "median_interval_s": float(gaps.median()),
        "gaps_over_2_min": int((gaps > 120).sum()),
        "longest_gap_min": round(float(gaps.max()) / 60, 1),
        "meter_first_l": float(df["water"].iloc[0]), "meter_last_l": float(df["water"].iloc[-1]),
        "meter_went_backwards": int((df["water"].diff() < 0).sum()),
        "readings_after_website_cutoff": int((t > WEBSITE_DATA_END).sum()),
    }

    # ---- how much water ----
    total = float(df["usage"].sum())
    days = df.groupby(t.dt.date)["usage"].sum()
    full_days = days.iloc[1:-1] if len(days) > 2 else days  # first/last day may be partial
    day_kind = pd.Series({d: ("weekend" if pd.Timestamp(d).dayofweek >= 5 else "weekday") for d in full_days.index})
    hour = t.dt.hour
    weekday = t.dt.dayofweek < 5
    facts["usage"] = {
        "total_l": round(total), "total_m3": round(total / 1000, 2),
        "per_day_l": {str(d): round(v) for d, v in days.items()},
        "avg_full_weekday_l": round(float(full_days[day_kind == "weekday"].mean())) if (day_kind == "weekday").any() else None,
        "avg_full_weekend_day_l": round(float(full_days[day_kind == "weekend"].mean())) if (day_kind == "weekend").any() else None,
        "typical_weekday_daytime_flow_lpm": round(float(df.loc[weekday & hour.between(8, 17), "flow"].median()), 1),
        "typical_night_flow_lpm": round(float(df.loc[hour.isin([1, 2, 3, 4]), "flow"].median()), 2),
        "share_of_night_readings_with_flow": round(float((df.loc[hour.isin([1, 2, 3, 4]), "usage"] > 0).mean()), 2),
        "max_single_reading_l": round(float(df["usage"].max()), 1),
        "hourly_avg_l_per_hour_weekday": {int(h): round(float(v), 1) for h, v in
                                          (df[weekday].groupby(hour[weekday])["usage"].sum() /
                                           df[weekday].groupby(hour[weekday])["local"].apply(lambda s: s.dt.date.nunique())).items()},
    }

    # ---- what Isolation Forest found (same settings as the anomaly model) ----
    scored = WaterAnomalyModel().fit_score(df.drop(columns=["local", "flow"]))
    ev = summarize_events(scored)
    events = []
    for r in ev.itertuples():
        mins = (r.end - r.start).total_seconds() / 60
        events.append({"start": fmt(r.start), "end": fmt(r.end), "minutes": round(mins, 1), "readings": int(r.readings),
                       "litres": round(float(r.litres)), "peak_lpm": round(float(r.peak_flow)), "kind": r.kind,
                       "after_website_cutoff": bool(r.start > WEBSITE_DATA_END)})
    flagged = scored["is_anomaly"]
    facts["anomalies"] = {
        "flagged_readings": int(flagged.sum()), "events": len(events),
        "spikes": sum(e["kind"] == "spike" for e in events),
        "long_runs": sum(e["kind"] != "spike" for e in events),
        "spike_litres_range": [min(e["litres"] for e in events if e["kind"] == "spike"),
                               max(e["litres"] for e in events if e["kind"] == "spike")],
        "litres_in_events": round(sum(e["litres"] for e in events)),
        "events_after_website_cutoff": sum(e["after_website_cutoff"] for e in events),
        "list": events,
    }

    # ---- could one fixed threshold do the same? ----
    # Spikes: a threshold on a single reading.
    in_event = flagged.copy()
    s = scored.set_index("time_stamp")
    run = max(events, key=lambda e: e["minutes"])
    run_mask = (df["local"] >= pd.Timestamp(f"2026 {run['start']}", tz=LOCAL_TZ) if False else None)
    spike_min = min(e["litres"] for e in events if e["kind"] == "spike")
    # Per-reading threshold just low enough to catch every spike reading:
    spike_readings = scored.loc[flagged & (scored["usage"] >= 60), "usage"]
    thr_spike = float(spike_readings.min()) if len(spike_readings) else None
    other_above = int(((scored["usage"] >= thr_spike) & ~flagged).sum()) if thr_spike else None
    # The long run: a threshold on the 10-minute average flow, low enough to catch it.
    flow10 = s["flow"].rolling("10min").mean().to_numpy()
    scored["flow10"] = flow10
    long_ev = [e for e in ev.itertuples() if (e.end - e.start).total_seconds() > 600]
    res_run = {}
    if long_ev:
        e = long_ev[0]
        m = (scored["time_stamp"] >= e.start) & (scored["time_stamp"] <= e.end)
        # the 10-min average needed to raise at least one alert during the run, and to cover half of it
        peak10 = float(scored.loc[m, "flow10"].max())
        med10 = float(scored.loc[m, "flow10"].median())
        for name, thr in (("catch_it_at_all", peak10), ("cover_half_of_it", med10)):
            above = (scored["flow10"] >= thr) & ~m & ~flagged
            # count separate alerts (groups of readings above the line, split by 10-min gaps)
            ts = scored.loc[above, "time_stamp"]
            alerts = int((ts.diff() > pd.Timedelta("10min")).sum() + (1 if len(ts) else 0))
            busy_days = sorted({str(local(x).date()) for x in ts})
            res_run[name] = {"threshold_10min_avg_lpm": round(thr, 1), "other_alerts_in_week": alerts,
                             "readings_above_elsewhere": int(above.sum()), "days_with_extra_alerts": busy_days}
        res_run["normal_weekday_daytime_10min_avg_p99_lpm"] = round(float(
            scored.loc[(scored["time_stamp"].dt.tz_convert(LOCAL_TZ).dt.dayofweek < 5) & ~flagged, "flow10"].quantile(0.99)), 1)
    facts["threshold_check"] = {
        "spikes": {"per_reading_threshold_l": thr_spike, "other_readings_above_it": other_above},
        "long_run": res_run,
    }

    # ---- the 13 Nov heavy run, compared with a normal day at the same time ----
    if long_ev:
        e = long_ev[0]
        m = (scored["time_stamp"] >= e.start) & (scored["time_stamp"] <= e.end)
        lt = scored["time_stamp"].dt.tz_convert(LOCAL_TZ)
        same_time = (lt.dt.dayofweek < 5) & (lt.dt.date != local(e.start).date()) & \
                    (lt.dt.time >= local(e.start).time()) & (lt.dt.time <= local(e.end).time())
        days_n = lt[same_time].dt.date.nunique()
        usual = float(scored.loc[same_time, "usage"].sum() / max(days_n, 1))
        facts["heavy_run"] = {"start": fmt(e.start), "end": fmt(e.end),
                              "minutes": round((e.end - e.start).total_seconds() / 60),
                              "litres": round(float(scored.loc[m, "usage"].sum())),
                              "usual_litres_same_time_other_weekdays": round(usual),
                              "extra_litres": round(float(scored.loc[m, "usage"].sum()) - usual)}

    with open(os.path.join(HERE, "facts.json"), "w", encoding="utf8") as f:
        json.dump(facts, f, indent=2, ensure_ascii=False)
    print(json.dumps({k: v for k, v in facts.items() if k != "anomalies"}, indent=2, ensure_ascii=False))
    print(json.dumps({k: v for k, v in facts["anomalies"].items() if k != "list"}, indent=2))
    for e in events:
        print(e)


if __name__ == "__main__":
    main()
