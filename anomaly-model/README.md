# AquaWatch anomaly detection

Finds abnormal water use with scikit-learn's **Isolation Forest** and saves the result for each
reading to Supabase. The website then shows those readings in red, labelled "Unusual reading
(Isolation Forest)", with their anomaly score in the Unusual readings table.

## What it finds

On the real readings (7–15 Nov, 23,041 readings) it flags 70 readings in 16 events, with no false
alarms on normal days:

- **15 spikes**: 81–158 L in a single 30-second reading (a burst, or a very large draw).
- **1 long run of heavy use**: Fri 13 Nov, 11:02–11:50, 1,288 L when about 6 L per reading is usual.

It doesn't yet catch a **slow leak** (a steady extra 1–3 L/min for hours). On this site the water
already runs nonstop for about an hour on most nights, so with one week of data a leak looks too
much like a normal night. `test_model.py` reports this; re-check once there are several weeks of
readings.

## How it works

1. Reads every reading from the Supabase table in `../website/.env` and turns the meter's running total
   into water used per reading (the difference from the reading before).
2. Describes each reading with features:

   | Feature | Meaning | Helps spot |
   | --- | --- | --- |
   | `flow` | litres per minute in this reading | spikes, bursts |
   | `vs_usual` | flow ÷ usual flow for this hour (weekdays and weekends separately) | high for the time of day |
   | `flow_10min`, `flow_60min` | average flow over the last 10 and 60 minutes | heavy use that goes on |
   | `min_flow_60min` | lowest flow in the last hour | water that never stops |
   | `hour_sin`, `hour_cos` | time of day, as a circle | daily pattern |
   | `weekend` | Saturday or Sunday | this site uses far less water then |

3. Trains an Isolation Forest (300 trees) on the last 30 days. It needs no examples of real
   problems: unusual readings are the ones its random trees separate from the rest in few splits.
4. Gives each reading `anomaly_score` (below 0 = unusual; lower = more unusual) and `is_anomaly`.
   `--contamination 0.003` means it expects about 0.3% of readings to be unusual.

## Set up

```bash
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
```

To save results (needed once):

1. In Supabase, open **SQL Editor**, paste [add_anomaly_columns.sql](add_anomaly_columns.sql) and run it.
2. Copy the **service_role** key (Project Settings → API keys) into `../website/.env`:

   ```
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
   ```

   This key can change anything in the database, so keep it on this computer only: never put it in
   the website's code or commit it (`.env` is already ignored by git).

## Use it

Preview (reads only, changes nothing):

```bash
.venv\Scripts\python detect_anomalies.py
```

Save the results to Supabase, so the website shows them:

```bash
.venv\Scripts\python detect_anomalies.py --write
```

Keep it up to date, re-running every 10 minutes:

```bash
.venv\Scripts\python detect_anomalies.py --write --watch 10
```

Other options: `--days 30` (history to learn from), `--contamination 0.003` (higher flags more),
`--csv found.csv` (save the flagged readings).

## Test

```bash
.venv\Scripts\python test_model.py
```

Checks, on the real readings: every real spike and the heavy run on 13 Nov are flagged, normal
weekday daytime isn't, and an added burst and an added 40-minute heavy run are both caught. It
also reports the slow-leak limit described above.
