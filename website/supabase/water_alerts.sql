-- AquaWatch operator alerts. Run once in Supabase: SQL Editor > New query > paste > Run.
--
-- One row per unusual-water event the website detects. Operators acknowledge it ("I'm checking"),
-- then resolve it with what they found.

create table if not exists public.water_alerts (
  id               bigint generated always as identity primary key,
  started_at       timestamptz not null unique,          -- first unusual reading
  ended_at         timestamptz not null,                 -- latest unusual reading so far
  kind             text not null check (kind in ('spike', 'sustained')),
  peak_litres      numeric not null,                     -- highest single 30 s reading
  total_litres     numeric not null,                     -- water in the unusual readings
  usual_litres     numeric,                              -- usual per reading at that time (baseline)
  readings         integer not null,
  cip_stage        text,                                 -- CIP stage running when it started, if any
  status           text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  acknowledged_by  text,
  acknowledged_at  timestamptz,
  resolved_by      text,
  resolved_at      timestamptz,
  cause            text,                                 -- what the operator found
  note             text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists water_alerts_status_idx on public.water_alerts (status, started_at desc);

-- Like WaterUsage, this table is used with Row Level Security off, so the website (server side)
-- can write to it with the project's publishable key. That also means anyone holding the
-- publishable key could change it: fine for the demo; before real use, turn RLS on and give the
-- website SUPABASE_SERVICE_ROLE_KEY (server only, never NEXT_PUBLIC_).
alter table public.water_alerts disable row level security;
