create table if not exists public.strategy_position_guard (
  guard_key text primary key check (guard_key = 'global'),
  owner_token uuid,
  expires_at timestamptz,
  updated_at timestamptz not null default now()
);

insert into public.strategy_position_guard (guard_key)
values ('global')
on conflict (guard_key) do nothing;

alter table public.strategy_position_guard enable row level security;
revoke all on public.strategy_position_guard from anon, authenticated;
grant all on public.strategy_position_guard to service_role;

create or replace function public.acquire_strategy_position_guard(
  p_owner_token uuid,
  p_ttl_seconds integer default 60
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_owner_token is null or p_ttl_seconds < 10 or p_ttl_seconds > 300 then
    raise exception 'invalid strategy position guard arguments';
  end if;
  update public.strategy_position_guard
     set owner_token = p_owner_token,
         expires_at = now() + make_interval(secs => p_ttl_seconds),
         updated_at = now()
   where guard_key = 'global'
     and (owner_token is null or expires_at is null or expires_at <= now());
  return found;
end;
$$;

create or replace function public.release_strategy_position_guard(
  p_owner_token uuid
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.strategy_position_guard
     set owner_token = null, expires_at = null, updated_at = now()
   where guard_key = 'global' and owner_token = p_owner_token;
  return found;
end;
$$;

revoke all on function public.acquire_strategy_position_guard(uuid, integer) from public, anon, authenticated;
revoke all on function public.release_strategy_position_guard(uuid) from public, anon, authenticated;
grant execute on function public.acquire_strategy_position_guard(uuid, integer) to service_role;
grant execute on function public.release_strategy_position_guard(uuid) to service_role;
