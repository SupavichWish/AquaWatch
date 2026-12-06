"""
AquaWatch mock data service: simulates a live water meter by inserting readings into the
Supabase readings table (WaterUsage), so the website, its alerts and the demo behave as if real
data were arriving. The data is SIMULATED.

  ..\\anomaly-model\\.venv\\Scripts\\python mock_service.py           (run until Ctrl+C)
  ..\\anomaly-model\\.venv\\Scripts\\python mock_service.py --once    (one batch, then stop)
  ..\\anomaly-model\\.venv\\Scripts\\python mock_service.py --dry-run (print, insert nothing)

Every MOCK_INTERVAL_MINUTES it inserts one batch: a reading for every 30 seconds since the last
reading, i.e. (MOCK_INTERVAL_MINUTES x 60) / 30 rows, each 30 s apart, stamped with real times
(Bangkok). Each row is {time_stamp, water}, water = litres used in those 30 s.

Settings, from website/.env (or the environment):
  MOCK_INTERVAL_MINUTES  minutes between batches (default 1; decimals allowed, e.g. 0.5)
  MOCK_ANOMALY_CHANCE    chance (0-1) that a random unusual event starts in a batch (default 0.05)
  MOCK_BACKFILL_DAYS     when the table is empty, first fill this many days up to now (default 7),
                         so the site has history to learn what's usual
  MOCK_TABLE             table to write to (default: SUPABASE_TABLE)
  ALERTS_CHECK_URL       the website's /api/alerts/check address(es), comma-separated: called after
                         each batch so alerts (and their push notifications) come straight away
  ALERTS_CHECK_SECRET    sent as x-check-secret, if the website has ALERTS_CHECK_SECRET set

Usage follows the same model as simulated-data/generate_week.py: the hour-of-day pattern for
weekdays and weekends, plus CIP cleaning water following website/data/cip-states.csv (the same
schedule the website draws as bands). Slots that already have a reading (for example from the
website's demo page) are skipped, so nothing is counted twice.
"""
from __future__ import annotations

import argparse
import bisect
import csv
import datetime as dt
import os
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "simulated-data"))
from generate_week import CIP_LPM, QUIET_ZERO_SHARE, WEEKDAY, WEEKEND  # noqa: E402
from supa import Table, check_alerts, load_env, random_anomalies_on  # noqa: E402

TZ = dt.timezone(dt.timedelta(hours=7), "Asia/Bangkok")
STEP = 30
CIP_FILE = os.path.join(HERE, "..", "website", "data", "cip-states.csv")


class CipSchedule:
    """CIP state at any time, from the website's cip-states.csv (a state lasts until the next row)."""

    def __init__(self, path: str):
        self.times, self.states = [], []
        if os.path.exists(path):
            with open(path, newline="") as f:
                for row in csv.DictReader(f):
                    t = dt.datetime.strptime(row["timestamp"].strip(), "%Y-%m-%d %H:%M").replace(tzinfo=TZ)
                    self.times.append(t.timestamp())
                    self.states.append(row["state"].strip())

    def state_at(self, t: float) -> str:
        i = bisect.bisect_right(self.times, t) - 1
        return self.states[i] if i >= 0 else "Idle"


class Anomaly:
    """A random unusual event that may run across several batches."""

    def __init__(self, rng, start: float):
        self.kind = rng.choice(["burst", "heavy run"], p=[0.6, 0.4])
        if self.kind == "burst":  # a hose or valve wide open for a minute or two
            n, self.extra = int(rng.integers(2, 5)), lambda: float(rng.uniform(55, 90))
        else:  # something left running: 5-20 minutes well above normal
            n, self.extra = int(rng.integers(10, 41)), lambda: float(rng.normal(28, 3))
        self.start, self.end = start, start + (n - 1) * STEP
        self.litres = 0.0

    def applies(self, t: float) -> bool:
        return self.start <= t <= self.end


def usage_at(t: float, cip: CipSchedule, rng) -> float:
    """Simulated litres in the 30 s ending at time t (Unix seconds)."""
    local = dt.datetime.fromtimestamp(t, TZ)
    mean = (WEEKDAY if local.weekday() < 5 else WEEKEND)[local.hour]
    use = float(rng.gamma(6.0, mean / 6.0))
    if mean < 1.6 and rng.random() < QUIET_ZERO_SHARE:
        use = 0.0
    use += CIP_LPM.get(cip.state_at(t), 0.0) * STEP / 60 * float(np.clip(rng.normal(1.0, 0.08), 0.75, None))
    return use


def to_iso(t: float) -> str:
    return dt.datetime.fromtimestamp(t, TZ).isoformat()


def parse_iso(s: str) -> float:
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def main():
    ap = argparse.ArgumentParser(description="Insert simulated live meter readings into Supabase.")
    ap.add_argument("--once", action="store_true", help="insert one batch and stop")
    ap.add_argument("--dry-run", action="store_true", help="work out the batch but insert nothing")
    ap.add_argument("--seed", type=int, default=None, help="random seed (default: different every run)")
    args = ap.parse_args()

    env = load_env()
    interval = float(env.get("MOCK_INTERVAL_MINUTES", "1"))
    chance = float(env.get("MOCK_ANOMALY_CHANCE", "0.05"))
    backfill_days = float(env.get("MOCK_BACKFILL_DAYS", "7"))
    if interval <= 0:
        raise SystemExit("MOCK_INTERVAL_MINUTES must be above 0")
    table = Table(env)
    cip = CipSchedule(CIP_FILE)
    rng = np.random.default_rng(args.seed)
    print(f"mock service -> table {table.name}: a batch every {interval:g} min "
          f"({interval * 60 / STEP:g} readings, 30 s apart); random event chance {chance:g} per batch"
          f"{'; DRY RUN' if args.dry_run else ''}")
    if not cip.times:
        print("  warning: no CIP schedule found at website/data/cip-states.csv; no cleaning water simulated")

    now_slot = lambda: (time.time() // STEP) * STEP  # noqa: E731
    latest = table.latest_time()
    if latest is None or parse_iso(latest) < now_slot() - backfill_days * 86400:
        cursor = now_slot() - backfill_days * 86400
        print(f"  table {'empty' if latest is None else 'out of date'}: filling {backfill_days:g} days of history first")
    else:
        cursor = parse_iso(latest)
        if cursor > now_slot():
            raise SystemExit(f"  the table has readings in the future (latest {latest}); remove them first, "
                             f"or the website will show those as the newest readings")
    anomaly: Anomaly | None = None
    enabled = True  # the demo page's switch; kept as it was if Supabase can't be reached

    try:
        while True:
            started = time.time()
            end = now_slot()
            slots = np.arange(cursor + STEP, end + 1, STEP)
            switch = random_anomalies_on(env)
            if switch is not None and switch != enabled:
                enabled = switch
                print(f"{dt.datetime.now(TZ):%Y-%m-%d %H:%M:%S}  random events {'resumed' if enabled else 'stopped'} from the demo page")
            if not enabled and anomaly is not None:
                print(f"  event stopped early: {anomaly.kind}, about {anomaly.litres:.0f} L extra")
                anomaly = None
            try:
                if len(slots):
                    have = {parse_iso(s) for s in table.times_between(to_iso(slots[0]), to_iso(slots[-1]))}
                    # A random event can start in this batch (live batches only, not the history fill).
                    live = len(slots) <= interval * 60 / STEP * 2
                    if live and enabled and anomaly is None and rng.random() < chance:
                        anomaly = Anomaly(rng, float(rng.choice(slots)))
                        print(f"  random unusual event: {anomaly.kind} from {to_iso(anomaly.start)} to {to_iso(anomaly.end)}")
                    rows = []
                    for t in slots:
                        if t in have:
                            continue  # already there (e.g. inserted from the demo page)
                        use = usage_at(t, cip, rng)
                        if anomaly and anomaly.applies(t):
                            extra = anomaly.extra()
                            anomaly.litres += extra
                            use += extra
                        rows.append({"time_stamp": to_iso(t), "water": int(round(use))})
                    if anomaly and anomaly.end <= end:
                        print(f"  event ended: {anomaly.kind}, about {anomaly.litres:.0f} L extra")
                        anomaly = None
                    if rows and not args.dry_run:
                        table.insert(rows)
                    skipped = len(slots) - len(rows)
                    print(f"{dt.datetime.now(TZ):%Y-%m-%d %H:%M:%S}  {'would insert' if args.dry_run else 'inserted'} "
                          f"{len(rows)} readings, {rows[0]['time_stamp'] if rows else '-'} to "
                          f"{rows[-1]['time_stamp'] if rows else '-'}, {sum(r['water'] for r in rows)} L"
                          f"{f' ({skipped} already there)' if skipped else ''}")
                    cursor = float(slots[-1])
                    if rows and not args.dry_run:
                        # New readings: have the website check them for alerts (it pushes any new one).
                        checked = check_alerts(env)
                        if checked:
                            print(f"  {checked}")
            except (OSError, RuntimeError) as e:
                # Network blip or Supabase hiccup: the cursor didn't move, so the next batch fills the gap.
                if args.once:
                    raise
                print(f"{dt.datetime.now(TZ):%Y-%m-%d %H:%M:%S}  couldn't reach Supabase ({e}); trying again next batch",
                      file=sys.stderr)
            if args.once:
                break
            time.sleep(max(1.0, interval * 60 - (time.time() - started)))
    except KeyboardInterrupt:
        print("stopped")


if __name__ == "__main__":
    main()
