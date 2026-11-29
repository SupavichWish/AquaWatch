-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Adds the two columns the anomaly model fills in. The website reads them automatically.
alter table public."WaterUsage"
  add column if not exists is_anomaly boolean,
  add column if not exists anomaly_score double precision;
