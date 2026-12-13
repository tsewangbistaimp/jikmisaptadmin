-- ============================================================================
-- AI Guest Assistant, Step 3a: the AI Knowledge table
--
-- Why: staff need one place to write the facts Jikmis Assistant may use
-- (check-in times, house rules, payment policy, Wi-Fi, directions, FAQs,
-- emergency contacts...). The AI does NOT read this table yet; that is
-- Step 3b. Live data (prices, free rooms, bookings) never goes here, it
-- always comes from the existing booking functions.
--
-- What this adds (nothing existing is changed or deleted):
--   - public.knowledge_items: one row per fact / FAQ, with a category,
--     Public or Guests only, and an on/off switch.
--
-- Security:
--   - Visitors (anon) can't read or write it. The AI will read it on the
--     server with the service-role key, and only Public + switched-on items.
--   - Active staff (admin and reception) can read, add and edit.
--   - Only admin can delete.
--   - "Last edited by" is filled in by the database, so it can't be faked.
--
-- Rollback (only if ever needed):
--   drop table if exists public.knowledge_items;
--   drop function if exists public.set_knowledge_editor();
-- ============================================================================

create table if not exists public.knowledge_items (
  id           uuid primary key default gen_random_uuid(),

  title        text not null check (length(trim(title)) between 1 and 120),
  category     text not null default 'faq' check (category in (
                 'about', 'rooms_facilities', 'check_in_out', 'payment',
                 'wifi', 'house_rules', 'faq', 'location', 'emergency',
                 'services', 'other'
               )),
  content      text not null check (length(trim(content)) between 1 and 4000),

  -- public      = the AI may tell anyone
  -- guests_only = only verified guests with a booking (used from Step 6)
  visibility   text not null default 'public' check (visibility in ('public', 'guests_only')),

  is_active    boolean not null default true,
  sort_order   integer not null default 0,

  updated_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists idx_knowledge_items_category_order
  on public.knowledge_items (category, sort_order);

-- Keep updated_at current (reuses the existing set_updated_at() function).
drop trigger if exists trg_knowledge_items_updated_at on public.knowledge_items;
create trigger trg_knowledge_items_updated_at
  before update on public.knowledge_items
  for each row execute function public.set_updated_at();

-- "Last edited by" always comes from the logged-in user, never the browser.
create or replace function public.set_knowledge_editor()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists trg_knowledge_items_editor on public.knowledge_items;
create trigger trg_knowledge_items_editor
  before insert or update on public.knowledge_items
  for each row execute function public.set_knowledge_editor();

-- ---- Security ---------------------------------------------------------------
alter table public.knowledge_items enable row level security;

revoke all on public.knowledge_items from anon, authenticated;
grant select, insert, update, delete on public.knowledge_items to authenticated;

drop policy if exists "knowledge_items_staff_select" on public.knowledge_items;
create policy "knowledge_items_staff_select" on public.knowledge_items
  for select to authenticated using (public.is_active_staff());

drop policy if exists "knowledge_items_staff_insert" on public.knowledge_items;
create policy "knowledge_items_staff_insert" on public.knowledge_items
  for insert to authenticated with check (public.is_active_staff());

drop policy if exists "knowledge_items_staff_update" on public.knowledge_items;
create policy "knowledge_items_staff_update" on public.knowledge_items
  for update to authenticated using (public.is_active_staff()) with check (public.is_active_staff());

drop policy if exists "knowledge_items_admin_delete" on public.knowledge_items;
create policy "knowledge_items_admin_delete" on public.knowledge_items
  for delete to authenticated using (public.is_admin());
