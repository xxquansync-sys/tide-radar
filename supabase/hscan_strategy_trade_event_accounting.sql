-- Position event ledger for HScan-style paper tracking.
alter table public.strategy_trades
  add column if not exists remaining_quantity numeric(38,18),
  add column if not exists realized_pnl_usd numeric(24,8) not null default 0,
  add column if not exists tp_stage integer not null default 0,
  add column if not exists last_event_at timestamptz;
update public.strategy_trades set remaining_quantity=quantity where remaining_quantity is null and status='open';
update public.strategy_trades set remaining_quantity=0 where remaining_quantity is null and status<>'open';
create table if not exists public.strategy_trade_events (
 id uuid primary key default gen_random_uuid(), event_key text not null unique,
 trade_id uuid not null references public.strategy_trades(id) on delete cascade,
 symbol text not null check(symbol in ('BTC','ETH','WLD')),
 event_type text not null check(event_type in ('open','add','partial_close','close','reverse_open','take_profit','stop_loss','time_exit')),
 direction text not null check(direction in ('long','short')), occurred_at timestamptz not null,
 price numeric(30,12) not null check(price>0), quantity numeric(38,18) not null check(quantity>0),
 gross_pnl_usd numeric(24,8) not null default 0, fee_usd numeric(24,8) not null default 0,
 net_pnl_usd numeric(24,8) not null default 0, remaining_quantity numeric(38,18) not null default 0,
 metadata jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create index if not exists strategy_trade_events_trade_time_idx on public.strategy_trade_events(trade_id,occurred_at);
create index if not exists strategy_trade_events_symbol_time_idx on public.strategy_trade_events(symbol,occurred_at desc);
create table if not exists public.strategy_scan_runs (
 id uuid primary key default gen_random_uuid(), run_key text not null unique,
 started_at timestamptz not null, completed_at timestamptz, symbols jsonb not null default '[]'::jsonb,
 results jsonb not null default '{}'::jsonb, errors jsonb not null default '{}'::jsonb,
 rule_version text not null, created_at timestamptz not null default now()
);
create index if not exists strategy_scan_runs_time_idx on public.strategy_scan_runs(started_at desc);
alter table public.strategy_trade_events enable row level security;
alter table public.strategy_scan_runs enable row level security;
revoke all on public.strategy_trade_events,public.strategy_scan_runs from anon,authenticated;
grant all on public.strategy_trade_events,public.strategy_scan_runs to service_role;
