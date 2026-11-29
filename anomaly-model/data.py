"""
Loading and saving water readings in Supabase, plus turning the meter's running total into
water used per reading. Settings come from ../website/.env (the same file the website uses).
"""
from __future__ import annotations

import json
import math
import os
import urllib.error
import urllib.parse
import urllib.request

import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
LOCAL_TZ = "Asia/Bangkok"
PAGE = 1000  # Supabase returns at most 1,000 rows per request by default


def load_env() -> dict:
    env = {}
    for p in (os.path.join(HERE, "..", "website", ".env"), os.path.join(HERE, "..", "website", ".env.local"),
              os.path.join(HERE, "..", ".env"), os.path.join(HERE, ".env")):
        if os.path.exists(p):
            with open(p, encoding="utf8") as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        k, v = line.split("=", 1)
                        env.setdefault(k.strip(), v.strip().strip("'\""))
    env.update({k: v for k, v in os.environ.items() if k.startswith("SUPABASE") or k.startswith("NEXT_PUBLIC_SUPABASE")})
    return env


class Supabase:
    def __init__(self, env: dict):
        self.url = (env.get("SUPABASE_URL") or env.get("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")
        self.read_key = (env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") or env.get("NEXT_PUBLIC_SUPABASE_ANON_KEY")
                         or env.get("SUPABASE_KEY") or env.get("SUPABASE_SERVICE_ROLE_KEY"))
        # Writing usually needs the service_role key (it bypasses Row Level Security). Keep it out
        # of the website's code; this script runs on your own computer.
        self.write_key = env.get("SUPABASE_SERVICE_ROLE_KEY") or env.get("SUPABASE_WRITE_KEY")
        self.table = env.get("SUPABASE_TABLE") or "water_usage"
        if not self.url or not self.read_key:
            raise SystemExit("Supabase URL or key missing from ../website/.env")

    def _request(self, path: str, key: str, method="GET", body=None, headers=None):
        h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
        h.update(headers or {})
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(f"{self.url}/rest/v1/{path}", data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                txt = r.read().decode()
                return json.loads(txt) if txt else None
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"Supabase said {e.code}: {e.read().decode(errors='replace')[:400]}") from None

    def columns(self) -> list[str]:
        rows = self._request(f"{urllib.parse.quote(self.table)}?select=*&limit=1", self.read_key)
        return list(rows[0].keys()) if rows else []

    def fetch(self, since: pd.Timestamp | None = None) -> pd.DataFrame:
        """All readings (oldest first) with id, time_stamp and water, optionally since a time."""
        rows, start = [], 0
        flt = f"&time_stamp=gte.{urllib.parse.quote(since.isoformat())}" if since is not None else ""
        while True:
            page = self._request(f"{urllib.parse.quote(self.table)}?select=id,time_stamp,water{flt}"
                                 f"&order=time_stamp.asc&offset={start}&limit={PAGE}", self.read_key)
            rows += page
            if len(page) < PAGE:
                break
            start += PAGE
        df = pd.DataFrame(rows, columns=["id", "time_stamp", "water"])
        df["time_stamp"] = pd.to_datetime(df["time_stamp"], utc=True, format="ISO8601")
        df["water"] = pd.to_numeric(df["water"], errors="coerce")
        return df.dropna(subset=["water"]).sort_values("time_stamp").reset_index(drop=True)

    def save_scores(self, df: pd.DataFrame, batch: int = 500, progress=None) -> int:
        """Writes is_anomaly and anomaly_score for each reading (matched by id)."""
        if not self.write_key:
            raise RuntimeError("no write key: add SUPABASE_SERVICE_ROLE_KEY to ../website/.env (see README)")
        # Upsert on the primary key; the other columns are sent unchanged so NOT NULL rules hold.
        # Whole numbers go back as whole numbers, so an integer column accepts them.
        num = lambda v: int(v) if float(v).is_integer() else float(v)
        records = [{"id": int(r.id), "time_stamp": r.time_stamp.isoformat(), "water": num(r.water),
                    "is_anomaly": bool(r.is_anomaly), "anomaly_score": round(float(r.anomaly_score), 5)}
                   for r in df.itertuples()]
        for i in range(0, len(records), batch):
            self._request(f"{urllib.parse.quote(self.table)}?on_conflict=id", self.write_key, method="POST",
                          body=records[i:i + batch],
                          headers={"Prefer": "resolution=merge-duplicates,return=minimal"})
            if progress:
                progress(min(i + batch, len(records)), len(records))
        return len(records)


def usage_per_reading(df: pd.DataFrame) -> pd.DataFrame:
    """
    The meter column is a running total (it only goes up). Water used in each reading is the
    difference from the reading before. If the total drops (meter reset or replaced), the new
    total is taken as the use since the reset. The first reading has nothing before it: 0.
    """
    out = df.copy()
    diff = out["water"].diff()
    out["usage"] = np.where(diff < 0, out["water"], diff)
    out.loc[out.index[0], "usage"] = 0.0
    out["seconds"] = out["time_stamp"].diff().dt.total_seconds().fillna(30.0).clip(lower=1.0)
    return out
