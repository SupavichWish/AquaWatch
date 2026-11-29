"""
Isolation Forest anomaly detection for water readings.

Each reading (water used in one ~30 s interval) is described by a few features, so the model
can spot different kinds of abnormal use:

  flow            litres per minute in this reading            -> sudden spikes, bursts
  vs_usual        flow / usual flow for this hour and day type  -> "high for this time of day"
  flow_10min      average flow over the last 10 minutes         -> heavy use that goes on
  flow_60min      average flow over the last hour               -> long runs, cleaning, filling
  min_flow_60min  lowest flow in the last hour                  -> water that never stops
  hour_sin/cos    time of day, as a circle (23:59 is next to 00:00)
  weekend         Saturday/Sunday (this site uses far less water then)

scikit-learn's IsolationForest builds many random trees that split the readings apart; unusual
readings get separated in fewer splits. Its decision_function is the score: below 0 means
anomalous, and the lower, the more unusual. `contamination` is the share of readings it expects
to be unusual (0.003 = 0.3%, about 1 in 330).

What it catches well (checked on the real readings): single-reading spikes and bursts, and long
runs of heavy use. What it can't yet catch reliably: a slow leak (a steady extra 1-3 L/min for
hours). On this site the water already runs nonstop for about an hour on most nights, so with
only a week of data a leak looks too much like a normal night. With several weeks of readings,
re-check with test_model.py.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest

from data import LOCAL_TZ

FEATURES = ["flow", "vs_usual", "flow_10min", "flow_60min", "min_flow_60min", "hour_sin", "hour_cos", "weekend"]


def build_features(df: pd.DataFrame, usual: pd.Series | None = None) -> tuple[pd.DataFrame, pd.Series]:
    """
    df needs time_stamp, usage (litres in the interval) and seconds (interval length).
    `usual` is the typical flow per (weekend, hour); worked out from df when not given.
    """
    out = df.copy()
    local = out["time_stamp"].dt.tz_convert(LOCAL_TZ)
    hour = local.dt.hour + local.dt.minute / 60.0
    out["flow"] = out["usage"] * 60.0 / out["seconds"]
    out["weekend"] = (local.dt.dayofweek >= 5).astype(int)
    out["hour_sin"] = np.sin(2 * np.pi * hour / 24)
    out["hour_cos"] = np.cos(2 * np.pi * hour / 24)

    # Rolling windows over real time, so a gap in readings doesn't stretch them.
    s = out.set_index("time_stamp")["flow"]
    out["flow_10min"] = s.rolling("10min").mean().to_numpy()
    out["flow_60min"] = s.rolling("60min").mean().to_numpy()
    out["min_flow_60min"] = s.rolling("60min").min().to_numpy()

    key = list(zip(out["weekend"], local.dt.hour))
    if usual is None:
        # Typical flow for each hour of the day, separately for weekdays and weekends. A 75th
        # percentile (not the average) so a few anomalies don't raise their own baseline.
        usual = out.groupby([out["weekend"], local.dt.hour])["flow"].quantile(0.75)
    base = np.array([usual.get(k, np.nan) for k in key], dtype=float)
    base = np.where(np.isnan(base), np.nanmedian(usual.to_numpy()), base)
    out["vs_usual"] = (out["flow"] + 1.0) / (base + 1.0)  # +1: avoids dividing by ~0 at night
    return out, usual


class WaterAnomalyModel:
    def __init__(self, contamination: float = 0.003, n_estimators: int = 300, random_state: int = 42):
        self.contamination = contamination
        self.forest = IsolationForest(n_estimators=n_estimators, contamination=contamination,
                                      max_samples=2048, random_state=random_state, n_jobs=-1)
        self.usual = None

    def fit(self, df: pd.DataFrame) -> "WaterAnomalyModel":
        feats, self.usual = build_features(df)
        self.forest.fit(feats[FEATURES].to_numpy())
        return self

    def score(self, df: pd.DataFrame) -> pd.DataFrame:
        """Adds anomaly_score (lower = more unusual, below 0 = anomaly) and is_anomaly."""
        feats, _ = build_features(df, self.usual)
        X = feats[FEATURES].to_numpy()
        feats["anomaly_score"] = self.forest.decision_function(X)
        feats["is_anomaly"] = feats["anomaly_score"] < 0
        return feats

    def fit_score(self, df: pd.DataFrame) -> pd.DataFrame:
        return self.fit(df).score(df)


def summarize_events(scored: pd.DataFrame, gap: str = "5min") -> pd.DataFrame:
    """Groups flagged readings that are close together into events (a spike or a long run)."""
    flagged = scored[scored["is_anomaly"]].copy()
    if flagged.empty:
        return pd.DataFrame(columns=["start", "end", "readings", "litres", "peak_flow", "lowest_score", "kind"])
    flagged["event"] = (flagged["time_stamp"].diff() > pd.Timedelta(gap)).cumsum()
    rows = []
    for _, g in flagged.groupby("event"):
        start, end = g["time_stamp"].min(), g["time_stamp"].max()
        minutes = (end - start).total_seconds() / 60
        night = g["time_stamp"].dt.tz_convert(LOCAL_TZ).dt.hour.isin([0, 1, 2, 3, 4, 5]).mean() > 0.5
        if minutes < 3:
            kind = "spike"
        elif night and g["min_flow_60min"].mean() > 0:
            kind = "water not stopping at night"
        else:
            kind = "long run of heavy use"
        rows.append({"start": start, "end": end, "readings": len(g), "litres": g["usage"].sum(),
                     "peak_flow": g["flow"].max(), "lowest_score": g["anomaly_score"].min(), "kind": kind})
    return pd.DataFrame(rows)
