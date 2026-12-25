-- HScan-style strategy tracker. Additive only; no exchange execution.
create table if not exists public.strategy_signals (
  id uuid primary key default gen_random_uuid(),
  signal_key text not null unique,
  symbol text not null check (symbol in ('BTC','ETH','WLD')),
  direction text not null check (direction in ('long','short')),
  signal_class text not null,
  signal_state text not null default 'candidate' check (signal_state in ('candidate','confirmed','rejected','expired','opened')),
  signal_at timestamptz not null,
  reference_price numeric(30,12) not null check (reference_price > 0),
  score numeric(7,3),
  wave_no integer,
  oi_change_pct numeric(12,6),
  volume_change_pct numeric(12,6),
  funding_rate numeric(18,12),
  long_short_ratio numeric(18,8),
  spot_flow_usd numeric(24,4),
  perp_flow_usd numeric(24,4),
  features jsonb not null default '{}'::jsonb,
  rule_version text not null,
  source_quality text not null default 'partial' check (source_quality in ('complete','partial','estimated')),
  created_at timestamptz not null default now()
);
create index if not exists strategy_signals_symbol_time_idx on public.strategy_signals(symbol,signal_at desc);
create index if not exists strategy_signals_state_time_idx on public.strategy_signals(signal_state,signal_at desc);

create table if not exists public.strategy_trades (
  id uuid primary key default gen_random_uuid(),
  trade_key text not null unique,
  signal_id uuid references public.strategy_signals(id) on delete set null,
  symbol text not null check (symbol in ('BTC','ETH','WLD')),
  contract text not null,
  direction text not null check (direction in ('long','short')),
  status text not null default 'open' check (status in ('open','closed','cancelled')),
  leverage numeric(8,2) not null default 100 check (leverage = 100),
  margin_usd numeric(24,8) not null default 100 check (margin_usd > 0),
  notional_usd numeric(24,8) not null,
  quantity numeric(38,18) not null,
  entry_price numeric(30,12) not null check (entry_price > 0),
  mark_price numeric(30,12),
  exit_price numeric(30,12),
  opened_at timestamptz not null,
  closed_at timestamptz,
  gross_pnl_usd numeric(24,8),
  fees_usd numeric(24,8) not null default 0,
  funding_usd numeric(24,8) not null default 0,
  net_pnl_usd numeric(24,8),
  roi_on_margin_pct numeric(18,8),
  max_favorable_pct numeric(18,8) not null default 0,
  max_adverse_pct numeric(18,8) not null default 0,
  exit_reason text,
  strategy_version text not null,
  entry_snapshot jsonb not null default '{}'::jsonb,
  exit_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status='open' and closed_at is null and exit_price is null) or (status<>'open' and closed_at is not null))
);
create index if not exists strategy_trades_status_opened_idx on public.strategy_trades(status,opened_at desc);
create index if not exists strategy_trades_symbol_opened_idx on public.strategy_trades(symbol,opened_at desc);

create table if not exists public.strategy_alerts (
  id uuid primary key default gen_random_uuid(),
  alert_key text not null unique,
  trade_id uuid references public.strategy_trades(id) on delete set null,
  signal_id uuid references public.strategy_signals(id) on delete set null,
  symbol text not null check (symbol in ('BTC','ETH','WLD')),
  direction text check (direction in ('long','short')),
  alert_type text not null check (alert_type in ('open','take_profit','stop_loss','close','system')),
  title text not null,
  detail text not null default '',
  price numeric(30,12),
  occurred_at timestamptz not null,
  acknowledged_at timestamptz,
  delivery_state text not null default 'pending' check (delivery_state in ('pending','shown','acknowledged','failed')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists strategy_alerts_time_idx on public.strategy_alerts(occurred_at desc);
create index if not exists strategy_alerts_pending_idx on public.strategy_alerts(delivery_state,occurred_at desc);

create table if not exists public.strategy_engine_state (
  engine_key text primary key,
  enabled boolean not null default false,
  mode text not null default 'shadow' check (mode in ('shadow','paper','paused')),
  rule_version text not null,
  last_scan_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.strategy_signals enable row level security;
alter table public.strategy_trades enable row level security;
alter table public.strategy_alerts enable row level security;
alter table public.strategy_engine_state enable row level security;
revoke all on public.strategy_signals, public.strategy_trades, public.strategy_alerts, public.strategy_engine_state from anon, authenticated;
grant all on public.strategy_signals, public.strategy_trades, public.strategy_alerts, public.strategy_engine_state to service_role;
