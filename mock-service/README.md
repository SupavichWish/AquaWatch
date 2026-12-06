# Mock data service

Simulates a live water meter for the demo: inserts **simulated** readings into the Supabase
`WaterUsage` table, so the website's graph moves and its alerts fire as if real data were arriving.

```
..\anomaly-model\.venv\Scripts\python mock_service.py            # run until Ctrl+C
..\anomaly-model\.venv\Scripts\python mock_service.py --once     # one batch, then stop
..\anomaly-model\.venv\Scripts\python mock_service.py --dry-run  # show what it would insert
```

Every `MOCK_INTERVAL_MINUTES` it inserts one batch: a reading for every 30 s since the last one,
so `(MOCK_INTERVAL_MINUTES × 60) / 30` rows, 30 s apart, stamped with the real time (Bangkok).
`water` is litres used in those 30 s. If the table is empty it first fills `MOCK_BACKFILL_DAYS` of
history, so the website knows what usual use looks like.

## Settings (in `website/.env`)

| Setting | Default | What it does |
| --- | --- | --- |
| `MOCK_INTERVAL_MINUTES` | 1 | Minutes between batches. Decimals work (0.5 = every 30 s). |
| `MOCK_ANOMALY_CHANCE` | 0.05 | Chance (0–1) a random unusual event starts in a batch: a burst (1–2 min, 55–90 L per 30 s) or a heavy run (5–20 min, about 28 L per 30 s extra). |
| `MOCK_BACKFILL_DAYS` | 7 | History to fill when the table is empty. |
| `MOCK_TABLE` | `SUPABASE_TABLE` | Table to write to. |
| `ALERTS_CHECK_URL` | (none) | The website's `/api/alerts/check` address, e.g. `https://your-site.vercel.app/api/alerts/check`. Called after each batch, so new alerts are raised and pushed to phones straight away. Several addresses can be given, comma-separated (e.g. the live site and `http://localhost:3000/api/alerts/check`). |
| `ALERTS_CHECK_SECRET` | (none) | Sent as the `x-check-secret` header, if the website has `ALERTS_CHECK_SECRET` set. |

The demo page (`/demo`) can stop and resume random events. The service checks that switch before each batch; it is one fixed row in `water_alerts` dated 1970-01-01, so there is nothing extra to set up.

Use follows the same model as `simulated-data/generate_week.py`: the hour-of-day pattern for
weekdays and weekends, plus CIP cleaning water following `website/data/cip-states.csv` (the same
schedule the website draws as bands, Mon–Fri 09:00 and 15:00).

## Demo: unusual readings on demand

The website's **/demo** page sends a run of unusual readings ending now (30 s to 10 min, high or
extreme). The service skips any 30 s slot that already has a reading, so nothing is counted twice.
The website detects it within about 10 s: the red banner shows on every page, a notification and
a tone go off (after **Turn on alerts**), and the alert appears on **/alerts** for an operator to
acknowledge and resolve.

## Notes

- Writes use `SUPABASE_SERVICE_ROLE_KEY` if set, otherwise the publishable key, which only works
  while Row Level Security is off for the table (as it is now). Anyone with the publishable key,
  which the website exposes to browsers, can then write to or delete from the table: fine for a
  demo, not for real use.
- The service refuses to start if the table holds future-dated readings, since the website would
  show those as the newest.
- The 5–12 Dec simulated week that was in the table is backed up in
  `simulated-data/backup-WaterUsage-2026-11-29.csv`.
