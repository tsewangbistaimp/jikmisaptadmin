-- ============================================================================
-- Phone alerts, Step 2: remember which phones want alerts
--
-- Adds one table, public.push_subscriptions. Each row is one phone or
-- computer where a staff member pressed "Turn on alerts": the address Apple,
-- Google, Mozilla or Microsoft gave that browser, and the two keys that lock
-- the alert so only that browser can read it. No guest details.
--
-- And two functions for the staff website:
--   save_push_subscription(address, key, secret)  remembers this browser
--   delete_push_subscription(address)             forgets it (turn off, log out)
--
-- The browser can't read or change the table itself. Only the server
-- (service role) reads it, to send alerts in Step 3.
--
-- Additive only: no existing data, column, function or policy changes. Safe
-- to run more than once.
--
-- Rollback (only if ever needed):
--   drop function if exists public.save_push_subscription(text, text, text);
--   drop function if exists public.delete_push_subscription(text);
--   drop table if exists public.push_subscriptions;
-- ============================================================================

create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  staff_id    uuid not null references public.profiles (id) on delete cascade,

  -- Where the server sends the alert. Only the known alert services are
  -- allowed, so nobody can make our server call another address.
  endpoint    text not null unique
    check (
      length(endpoint) <= 1000
      and endpoint ~ '^https://([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)/'
    ),
  p256dh      text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth        text not null check (auth ~ '^[A-Za-z0-9_-]{16,40}$'),

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_staff
  on public.push_subscriptions (staff_id);

-- No policy on purpose: with RLS on, that means nobody but the server.
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

create or replace function public.save_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_active_staff() then
    raise exception 'Only staff can turn on alerts' using errcode = '42501';
  end if;
  -- On a shared phone, the alerts belong to whoever is logged in now.
  insert into public.push_subscriptions (staff_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set staff_id = excluded.staff_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        updated_at = now();
end;
$$;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.push_subscriptions
   where endpoint = p_endpoint and staff_id = auth.uid();
$$;

revoke all on function public.save_push_subscription(text, text, text) from public, anon;
revoke all on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;
