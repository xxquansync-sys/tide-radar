create table if not exists public.strategy_symbol_position_guard (
  symbol text primary key check (symbol in ('BTC','ETH','WLD')),
  owner_token uuid,
  expires_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.strategy_symbol_position_guard(symbol)
values ('BTC'),('ETH'),('WLD')
on conflict (symbol) do nothing;
alter table public.strategy_symbol_position_guard enable row level security;
revoke all on public.strategy_symbol_position_guard from anon, authenticated;
grant all on public.strategy_symbol_position_guard to service_role;

create or replace function public.acquire_strategy_symbol_position_guard(
  p_symbol text, p_owner_token uuid, p_ttl_seconds integer default 60
) returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if p_symbol not in ('BTC','ETH','WLD') or p_owner_token is null or p_ttl_seconds < 10 or p_ttl_seconds > 300 then
    raise exception 'invalid symbol position guard arguments';
  end if;
  update public.strategy_symbol_position_guard
     set owner_token=p_owner_token, expires_at=now()+make_interval(secs=>p_ttl_seconds), updated_at=now()
   where symbol=p_symbol and (owner_token is null or expires_at is null or expires_at<=now());
  return found;
end;
$$;

create or replace function public.release_strategy_symbol_position_guard(
  p_symbol text, p_owner_token uuid
) returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  update public.strategy_symbol_position_guard
     set owner_token=null, expires_at=null, updated_at=now()
   where symbol=p_symbol and owner_token=p_owner_token;
  return found;
end;
$$;
revoke all on function public.acquire_strategy_symbol_position_guard(text,uuid,integer) from public,anon,authenticated;
revoke all on function public.release_strategy_symbol_position_guard(text,uuid) from public,anon,authenticated;
grant execute on function public.acquire_strategy_symbol_position_guard(text,uuid,integer) to service_role;
grant execute on function public.release_strategy_symbol_position_guard(text,uuid) to service_role;

create table if not exists public.strategy_symbol_accounts (
  symbol text primary key check (symbol in ('BTC','ETH','WLD')),
  initial_capital_usd numeric not null default 10000,
  realized_pnl_usd numeric not null default 0,
  equity_usd numeric not null default 10000,
  reserved_margin_usd numeric not null default 0,
  available_balance_usd numeric not null default 10000,
  updated_at timestamptz not null default now()
);
insert into public.strategy_symbol_accounts(symbol,initial_capital_usd)
values ('BTC',10000),('ETH',10000),('WLD',10000)
on conflict (symbol) do nothing;
alter table public.strategy_symbol_accounts enable row level security;
revoke all on public.strategy_symbol_accounts from anon,authenticated;
grant all on public.strategy_symbol_accounts to service_role;

create or replace function public.refresh_strategy_symbol_account()
returns trigger language plpgsql security definer set search_path=public
as $$
declare
  v_symbol text;
  v_realized numeric;
  v_reserved numeric;
  v_initial numeric;
begin
  if tg_op='DELETE' then v_symbol:=old.symbol; else v_symbol:=new.symbol; end if;
  insert into public.strategy_symbol_accounts(symbol,initial_capital_usd)
  values(v_symbol,10000) on conflict(symbol) do nothing;
  select initial_capital_usd into v_initial from public.strategy_symbol_accounts where symbol=v_symbol;
  select coalesce(sum(coalesce(realized_pnl_usd,0)),0) into v_realized
    from public.strategy_trades where symbol=v_symbol;
  select coalesce(sum(case when status='open' and quantity>0
    then coalesce(margin_usd,0)*greatest(0,least(1,coalesce(remaining_quantity,quantity)/quantity))
    else 0 end),0) into v_reserved
    from public.strategy_trades where symbol=v_symbol;
  update public.strategy_symbol_accounts
     set realized_pnl_usd=v_realized,equity_usd=v_initial+v_realized,
         reserved_margin_usd=v_reserved,available_balance_usd=v_initial+v_realized-v_reserved,
         updated_at=now()
   where symbol=v_symbol;
  if tg_op='DELETE' then return old; else return new; end if;
end;
$$;
drop trigger if exists strategy_trades_refresh_symbol_account on public.strategy_trades;
create trigger strategy_trades_refresh_symbol_account
after insert or update or delete on public.strategy_trades
for each row execute function public.refresh_strategy_symbol_account();

create or replace view public.strategy_symbol_account_balances as
select symbol,initial_capital_usd,realized_pnl_usd,equity_usd,reserved_margin_usd,available_balance_usd,updated_at
from public.strategy_symbol_accounts;

update public.strategy_symbol_accounts a
set realized_pnl_usd=coalesce((select sum(coalesce(t.realized_pnl_usd,0)) from public.strategy_trades t where t.symbol=a.symbol),0),
    equity_usd=a.initial_capital_usd+coalesce((select sum(coalesce(t.realized_pnl_usd,0)) from public.strategy_trades t where t.symbol=a.symbol),0),
    reserved_margin_usd=coalesce((select sum(case when t.status='open' and t.quantity>0 then coalesce(t.margin_usd,0)*greatest(0,least(1,coalesce(t.remaining_quantity,t.quantity)/t.quantity)) else 0 end) from public.strategy_trades t where t.symbol=a.symbol),0),
    available_balance_usd=a.initial_capital_usd+coalesce((select sum(coalesce(t.realized_pnl_usd,0)) from public.strategy_trades t where t.symbol=a.symbol),0)-coalesce((select sum(case when t.status='open' and t.quantity>0 then coalesce(t.margin_usd,0)*greatest(0,least(1,coalesce(t.remaining_quantity,t.quantity)/t.quantity)) else 0 end) from public.strategy_trades t where t.symbol=a.symbol),0),
    updated_at=now();
