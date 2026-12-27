-- ============================================================================
-- Maintenance & Service Contacts ("Service Contacts" page)
--
-- A list of plumbers, electricians, suppliers and other outside workers, shared
-- by the staff website and the Flutter admin app.
--
-- Three new tables:
--   contact_categories    the kinds of contact (14 to start with)
--   service_contacts      one row per person or business
--   service_contact_work  optional history of the work they did
-- One new PRIVATE storage bucket:
--   contact-photos        a photo or logo per contact (JPG, PNG, WebP, max 5 MB)
--
-- Who can do what:
--   - Active staff (admin + reception): see everything, add a work record.
--   - Only admin: add, edit and delete contacts, edit and delete work records,
--     manage categories, upload and delete photos.
--   - Visitors, logged-in guests and disabled staff: nothing.
--
-- The database fills in who added or changed a row (can't be faked).
-- amount_paid is only a note. It is not part of expenses or transactions.
--
-- Additive only: no existing table, rule or data is changed.
--
-- Rollback (only if ever needed; this deletes all saved contacts, and the
-- photos must be deleted first in the dashboard):
--   drop table if exists public.service_contact_work, public.service_contacts, public.contact_categories;
--   drop function if exists public.set_contact_editor(), public.set_contact_work_recorder(),
--     public.set_contact_category_creator(), public.phone_key(text);
--   drop policy if exists "contact_photos_staff_select" on storage.objects;
--   drop policy if exists "contact_photos_admin_insert" on storage.objects;
--   drop policy if exists "contact_photos_admin_delete" on storage.objects;
--   delete from storage.buckets where id = 'contact-photos';
-- ============================================================================

-- The same number written in different ways gives the same key:
-- "+977 980-1234567", "00977 9801234567" and "9801234567" are one number, and
-- so are "+977 1 4412345" and "01-4412345".
create or replace function public.phone_key(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'),
    '^(00977|977(?=[0-9]{8}))?0*', '');
$$;

-- ---- Categories ---------------------------------------------------------------
create table if not exists public.contact_categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 1 and 60),
  -- Which picture the website and the app show. It stays when the name changes.
  icon        text not null default 'other' check (icon ~ '^[a-z_]{1,30}$'),
  -- "Other Services" comes last; the rest is alphabetical.
  sort_order  integer not null default 0,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);

create unique index if not exists contact_categories_name_key
  on public.contact_categories (lower(trim(name)));

-- Only when the table is empty, so running this file again never brings back a
-- category that an admin deleted.
insert into public.contact_categories (name, icon, sort_order)
select v.name, v.icon, v.sort_order
from (values
  ('Plumber', 'plumber', 0),
  ('Electrician', 'electrician', 0),
  ('Carpenter', 'carpenter', 0),
  ('AC / Refrigerator Technician', 'cooling', 0),
  ('Internet / Network Technician', 'internet', 0),
  ('General Maintenance', 'maintenance', 0),
  ('Building Maintenance', 'building', 0),
  ('Painter', 'painter', 0),
  ('Cleaning Service', 'cleaning', 0),
  ('Hardware / Construction Supplier', 'hardware', 0),
  ('Furniture Supplier', 'furniture', 0),
  ('Appliance Supplier', 'appliance', 0),
  ('Trader / Vendor', 'trader', 0),
  ('Other Services', 'other', 100)
) as v (name, icon, sort_order)
where not exists (select 1 from public.contact_categories);

-- ---- Contacts -------------------------------------------------------------------
create table if not exists public.service_contacts (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(trim(name)) between 2 and 120),
  -- A category that still has contacts can't be deleted.
  category_id   uuid not null references public.contact_categories (id) on delete restrict,
  phone         text not null
                check (phone ~ '^[0-9+() -]{7,30}$' and length(regexp_replace(phone, '[^0-9]', '', 'g')) >= 7),
  whatsapp      text
                check (whatsapp ~ '^[0-9+() -]{7,30}$' and length(regexp_replace(whatsapp, '[^0-9]', '', 'g')) >= 7),
  alt_phone     text
                check (alt_phone ~ '^[0-9+() -]{7,30}$' and length(regexp_replace(alt_phone, '[^0-9]', '', 'g')) >= 7),
  company       text check (length(company) <= 120),
  address       text check (length(address) <= 300),
  description   text check (length(description) <= 1000),
  availability  text check (length(availability) <= 200),
  notes         text check (length(notes) <= 2000),
  photo_path    text check (photo_path ~ '^[A-Za-z0-9_-]+\.(jpg|png|webp)$'),
  is_active     boolean not null default true,
  created_by    uuid references public.profiles (id) on delete set null,
  updated_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_service_contacts_category on public.service_contacts (category_id);

-- The same name with the same number can't be saved twice, even when two people
-- save at the same moment. One number with two names is allowed (a shop).
create unique index if not exists service_contacts_name_phone_key
  on public.service_contacts (public.phone_key(phone), lower(trim(name)));

-- ---- Work history -----------------------------------------------------------------
create table if not exists public.service_contact_work (
  id           uuid primary key default gen_random_uuid(),
  contact_id   uuid not null references public.service_contacts (id) on delete cascade,
  work_date    date not null default (now() at time zone 'Asia/Kathmandu')::date,
  work_type    text not null check (length(trim(work_type)) between 1 and 200),
  notes        text check (length(notes) <= 2000),
  amount_paid  numeric(12, 2) check (amount_paid >= 0),
  recorded_by  uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now()
);

create index if not exists idx_service_contact_work_contact
  on public.service_contact_work (contact_id, work_date desc);

-- ---- Who did it: always the logged-in person ----------------------------------------
create or replace function public.set_contact_category_creator()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    -- Empty is allowed: that is what deleting a staff account does.
    if new.created_by is not null then new.created_by := old.created_by; end if;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

create or replace function public.set_contact_editor()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    new.updated_at := now();
    return new;
  end if;
  new.created_at := old.created_at;
  if new.created_by is not null then new.created_by := old.created_by; end if;
  -- Deleting a staff account only empties these columns. That is not an edit.
  if (to_jsonb(new) - 'created_by' - 'updated_by' - 'updated_at')
     is distinct from (to_jsonb(old) - 'created_by' - 'updated_by' - 'updated_at') then
    new.updated_by := auth.uid();
    new.updated_at := now();
  else
    if new.updated_by is not null then new.updated_by := old.updated_by; end if;
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

create or replace function public.set_contact_work_recorder()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.recorded_by := auth.uid();
  else
    if new.recorded_by is not null then new.recorded_by := old.recorded_by; end if;
    new.contact_id := old.contact_id;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_contact_categories_creator on public.contact_categories;
create trigger trg_contact_categories_creator
  before insert or update on public.contact_categories
  for each row execute function public.set_contact_category_creator();

drop trigger if exists trg_service_contacts_editor on public.service_contacts;
create trigger trg_service_contacts_editor
  before insert or update on public.service_contacts
  for each row execute function public.set_contact_editor();

drop trigger if exists trg_service_contact_work_recorder on public.service_contact_work;
create trigger trg_service_contact_work_recorder
  before insert or update on public.service_contact_work
  for each row execute function public.set_contact_work_recorder();

-- ---- Security: the tables --------------------------------------------------------------
alter table public.contact_categories enable row level security;
alter table public.service_contacts enable row level security;
alter table public.service_contact_work enable row level security;

revoke all on public.contact_categories, public.service_contacts, public.service_contact_work
  from anon, authenticated;
grant select, insert, update, delete
  on public.contact_categories, public.service_contacts, public.service_contact_work
  to authenticated;

drop policy if exists "contact_categories_staff_select" on public.contact_categories;
create policy "contact_categories_staff_select" on public.contact_categories
  for select to authenticated using (public.is_active_staff());
drop policy if exists "contact_categories_admin_insert" on public.contact_categories;
create policy "contact_categories_admin_insert" on public.contact_categories
  for insert to authenticated with check (public.is_admin());
drop policy if exists "contact_categories_admin_update" on public.contact_categories;
create policy "contact_categories_admin_update" on public.contact_categories
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "contact_categories_admin_delete" on public.contact_categories;
create policy "contact_categories_admin_delete" on public.contact_categories
  for delete to authenticated using (public.is_admin());

drop policy if exists "service_contacts_staff_select" on public.service_contacts;
create policy "service_contacts_staff_select" on public.service_contacts
  for select to authenticated using (public.is_active_staff());
drop policy if exists "service_contacts_admin_insert" on public.service_contacts;
create policy "service_contacts_admin_insert" on public.service_contacts
  for insert to authenticated with check (public.is_admin());
drop policy if exists "service_contacts_admin_update" on public.service_contacts;
create policy "service_contacts_admin_update" on public.service_contacts
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "service_contacts_admin_delete" on public.service_contacts;
create policy "service_contacts_admin_delete" on public.service_contacts
  for delete to authenticated using (public.is_admin());

drop policy if exists "service_contact_work_staff_select" on public.service_contact_work;
create policy "service_contact_work_staff_select" on public.service_contact_work
  for select to authenticated using (public.is_active_staff());
drop policy if exists "service_contact_work_staff_insert" on public.service_contact_work;
create policy "service_contact_work_staff_insert" on public.service_contact_work
  for insert to authenticated with check (public.is_active_staff());
drop policy if exists "service_contact_work_admin_update" on public.service_contact_work;
create policy "service_contact_work_admin_update" on public.service_contact_work
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "service_contact_work_admin_delete" on public.service_contact_work;
create policy "service_contact_work_admin_delete" on public.service_contact_work
  for delete to authenticated using (public.is_admin());

-- ---- Photos: a private bucket ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contact-photos', 'contact-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "contact_photos_staff_select" on storage.objects;
create policy "contact_photos_staff_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'contact-photos' and public.is_active_staff());
drop policy if exists "contact_photos_admin_insert" on storage.objects;
create policy "contact_photos_admin_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'contact-photos' and public.is_admin());
drop policy if exists "contact_photos_admin_delete" on storage.objects;
create policy "contact_photos_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'contact-photos' and public.is_admin());

-- ---- Live updates: every open website and app hears about a change ------------------------
do $$
declare
  t text;
begin
  foreach t in array array['contact_categories', 'service_contacts', 'service_contact_work'] loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
