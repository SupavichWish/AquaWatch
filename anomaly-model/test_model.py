"""
Checks the model on the real readings, and with known problems added to them:
  - all real spikes (80 L+ in one reading) are flagged
  - the real long run of heavy use on Fri 13 Nov, 11:00-11:50, is flagged
  - an added burst (120 L in one reading at a quiet time) is flagged
  - an added long heavy run (an extra 25 L every 30 s for 40 minutes) is flagged
  - normal weekday daytime isn't flagged
It also reports, without failing, how much of an added slow night leak gets flagged: a known
limit with only a week of data (see model.py).

  python test_model.py
"""
from __future__ import annotations

import sys

import pandas as pd

from data import LOCAL_TZ, Supabase, load_env, usage_per_reading
from model import WaterAnomalyModel


def window(df, day, start, end):
    t = df["time_stamp"].dt.tz_convert(LOCAL_TZ)
    return (t >= pd.Timestamp(f"{day} {start}", tz=LOCAL_TZ)) & (t < pd.Timestamp(f"{day} {end}", tz=LOCAL_TZ))


def main() -> int:
    df = usage_per_reading(Supabase(load_env()).fetch())
    real = WaterAnomalyModel().fit_score(df)

    test = df.copy()
    burst = window(test, "2026-11-09", "02:30:00", "02:30:30")
    run = window(test, "2026-11-11", "14:00", "14:40")
    test.loc[burst, "usage"] = 120.0
    test.loc[run, "usage"] += 25.0
    added = WaterAnomalyModel().fit_score(test)

    leak_df = df.copy()
    leak = window(leak_df, "2026-11-12", "01:00", "05:00")
    leak_df.loc[leak, "usage"] += 1.5  # an extra 3 L/min, nonstop, for 4 hours
    leaked = WaterAnomalyModel().fit_score(leak_df)

    normal_day = window(real, "2026-11-09", "08:00", "20:00") & (real["usage"] < 60)
    checks = {
        "all real spikes flagged": bool(real.loc[real["usage"] >= 80, "is_anomaly"].all()),
        "real heavy run on Fri 13 Nov flagged": real.loc[window(real, "2026-11-13", "11:05", "11:45"), "is_anomaly"].mean() > 0.5,
        "added burst flagged": bool(added.loc[burst, "is_anomaly"].all()),
        "added long heavy run flagged": added.loc[run, "is_anomaly"].mean() > 0.3,
        "normal weekday daytime not flagged": real.loc[normal_day, "is_anomaly"].mean() < 0.005,
    }
    for name, ok in checks.items():
        print(f"{'OK  ' if ok else 'FAIL'}  {name}")
    print(f"info  added slow night leak (3 L/min for 4 h): {leaked.loc[leak, 'is_anomaly'].mean():.0%} of its readings "
          f"flagged (known limit with a week of data)")
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
