-- Additive schema for the HScan-style full-market shadow radar.
-- The live database migration is hscan_full_market_radar_shadow.
create table if not exists public.hscan_radar_instruments (
  inst_id text primary key, asset text not null, state text not null default 'live',
  quote_turnover_usd numeric(30,8) not null default 0, last_price numeric(30,12),
  change_24h_pct numeric(18,8), oi_usd numeric(30,8), oi_change_pct numeric(18,8),
  funding_rate numeric(18,12), long_short_ratio numeric(18,8), spot_flow_usd numeric(30,8),
  perp_flow_usd numeric(30,8), last_seen_at timestamptz, last_scanned_at timestamptz,
  metadata jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now()
);
create index if not exists hscan_radar_instruments_turnover_idx on public.hscan_radar_instruments(quote_turnover_usd desc);
create table if not exists public.hscan_radar_snapshots (
  id uuid primary key default gen_random_uuid(), snapshot_key text not null unique,
  inst_id text not null, asset text not null, observed_at timestamptz not null,
  last_price numeric(30,12) not null, change_24h_pct numeric(18,8), quote_turnover_usd numeric(30,8),
  return_15m_pct numeric(18,8), return_1h_pct numeric(18,8), return_4h_pct numeric(18,8),
  volume_ratio numeric(18,8), oi_usd numeric(30,8), oi_change_pct numeric(18,8),
  funding_rate numeric(18,12), long_short_ratio numeric(18,8), spot_flow_usd numeric(30,8),
  perp_flow_usd numeric(30,8), long_score numeric(8,3) not null default 0,
  short_score numeric(8,3) not null default 0, activity_score numeric(8,3) not null default 0,
  heat_score numeric(8,3) not null default 0,
  data_quality text not null default 'partial' check(data_quality in ('complete','partial','estimated')),
  features jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create index if not exists hscan_radar_snapshots_asset_time_idx on public.hscan_radar_snapshots(asset,observed_at desc);
create index if not exists hscan_radar_snapshots_heat_idx on public.hscan_radar_snapshots(observed_at desc,heat_score desc);
create index if not exists hscan_radar_snapshots_inst_time_idx on public.hscan_radar_snapshots(inst_id,observed_at desc);
create table if not exists public.hscan_radar_waves (
  id uuid primary key default gen_random_uuid(), wave_key text not null unique,
  inst_id text not null, asset text not null, direction text not null check(direction in ('long','short')),
  wave_no integer not null check(wave_no>0),
  state text not null check(state in ('candidate','confirmed','heating','mature','cooling','out_of_radar','dormant','reactivated')),
  first_seen_at timestamptz not null, last_seen_at timestamptz not null, out_of_radar_at timestamptz,
  start_price numeric(30,12) not null, current_price numeric(30,12) not null,
  peak_heat numeric(8,3) not null default 0, current_heat numeric(8,3) not null default 0,
  consecutive_hits integer not null default 1, consecutive_misses integer not null default 0,
  last_event_at timestamptz, metrics jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(inst_id,direction,wave_no)
);
create index if not exists hscan_radar_waves_state_idx on public.hscan_radar_waves(state,last_seen_at desc);
create index if not exists hscan_radar_waves_asset_idx on public.hscan_radar_waves(asset,direction,wave_no desc);
create table if not exists public.hscan_radar_wave_events (
  id uuid primary key default gen_random_uuid(), event_key text not null unique,
  wave_id uuid not null references public.hscan_radar_waves(id) on delete cascade,
  inst_id text not null, asset text not null, direction text not null check(direction in ('long','short')),
  wave_no integer not null, event_type text not null, state text not null,
  occurred_at timestamptz not null, price numeric(30,12) not null, heat_score numeric(8,3),
  details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create index if not exists hscan_radar_wave_events_wave_id_idx on public.hscan_radar_wave_events(wave_id);
create index if not exists hscan_radar_wave_events_time_idx on public.hscan_radar_wave_events(occurred_at desc);
create index if not exists hscan_radar_wave_events_asset_idx on public.hscan_radar_wave_events(asset,occurred_at desc);
create table if not exists public.hscan_radar_scan_runs (
  id uuid primary key default gen_random_uuid(), run_key text not null unique,
  started_at timestamptz not null, completed_at timestamptz, universe_count integer not null default 0,
  liquid_count integer not null default 0, scanned_count integer not null default 0,
  candidate_count integer not null default 0, confirmed_count integer not null default 0,
  errors jsonb not null default '{}'::jsonb, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists hscan_radar_scan_runs_time_idx on public.hscan_radar_scan_runs(started_at desc);
alter table public.hscan_radar_instruments enable row level security;
alter table public.hscan_radar_snapshots enable row level security;
alter table public.hscan_radar_waves enable row level security;
alter table public.hscan_radar_wave_events enable row level security;
alter table public.hscan_radar_scan_runs enable row level security;
revoke all on public.hscan_radar_instruments,public.hscan_radar_snapshots,public.hscan_radar_waves,public.hscan_radar_wave_events,public.hscan_radar_scan_runs from anon,authenticated;
grant all on public.hscan_radar_instruments,public.hscan_radar_snapshots,public.hscan_radar_waves,public.hscan_radar_wave_events,public.hscan_radar_scan_runs to service_role;
