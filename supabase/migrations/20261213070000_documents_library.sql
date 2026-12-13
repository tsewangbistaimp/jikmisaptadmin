-- ============================================================================
-- AI assistant, Step 9: PDF library ("Documents" page)
--
-- New table public.documents: one row per PDF (house rules, welcome guide,
-- menu, ...). Each PDF is Public or Guests only, and can be switched On/Off.
--
-- Two new storage buckets (PDF only, max 20 MB):
--   documents-public   public files (anyone with the link can open them)
--   documents-private  "Guests only" files: NOT public. Only staff can open
--                      them; guests will get short-lived secure links from
--                      the server in Step 10.
-- The bucket always matches the visibility (checked by the database).
--
-- Who can do what:
--   - Active staff (admin + reception): see all documents, add, edit,
--     switch On/Off, upload files, and open private files.
--   - Only admin: delete documents and delete files.
--   - Visitors and logged-in guests: nothing.
--
-- Additive only: no existing data is changed.
--
-- Rollback (only if ever needed; delete the files first in the dashboard):
--   drop table if exists public.documents;
--   drop function if exists public.set_document_editor();
--   drop policy if exists "documents_files_staff_select" on storage.objects;
--   drop policy if exists "documents_files_staff_insert" on storage.objects;
--   drop policy if exists "documents_files_admin_delete" on storage.objects;
--   delete from storage.buckets where id in ('documents-public', 'documents-private');
-- ============================================================================

create table if not exists public.documents (
  id              uuid primary key default gen_random_uuid(),
  title           text not null check (length(trim(title)) between 1 and 120),
  description     text check (description is null or length(description) <= 1000),
  visibility      text not null default 'public' check (visibility in ('public', 'guests_only')),
  storage_bucket  text not null check (storage_bucket in ('documents-public', 'documents-private')),
  storage_path    text not null check (storage_path ~ '\.pdf$'),
  file_size       bigint check (file_size is null or (file_size > 0 and file_size <= 20971520)),
  is_active       boolean not null default true,
  sort_order      integer not null default 0,
  created_by      uuid references public.profiles (id) on delete set null,
  updated_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- A Guests only PDF must be in the private bucket, a Public one in the public bucket.
  constraint documents_bucket_matches_visibility check (
    (visibility = 'public' and storage_bucket = 'documents-public')
    or (visibility = 'guests_only' and storage_bucket = 'documents-private')
  )
);

create index if not exists idx_documents_active on public.documents (is_active, visibility, sort_order);

-- "Last edited by" is always the logged-in person (it can't be faked).
create or replace function public.set_document_editor()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    new.created_by := old.created_by;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_documents_editor on public.documents;
create trigger trg_documents_editor
  before insert or update on public.documents
  for each row execute function public.set_document_editor();

-- ---- Security: the table ------------------------------------------------------
alter table public.documents enable row level security;

revoke all on public.documents from anon, authenticated;
grant select, insert, update, delete on public.documents to authenticated;

drop policy if exists "documents_staff_select" on public.documents;
create policy "documents_staff_select" on public.documents
  for select to authenticated using (public.is_active_staff());

drop policy if exists "documents_staff_insert" on public.documents;
create policy "documents_staff_insert" on public.documents
  for insert to authenticated with check (public.is_active_staff());

drop policy if exists "documents_staff_update" on public.documents;
create policy "documents_staff_update" on public.documents
  for update to authenticated using (public.is_active_staff()) with check (public.is_active_staff());

drop policy if exists "documents_admin_delete" on public.documents;
create policy "documents_admin_delete" on public.documents
  for delete to authenticated using (public.is_admin());

-- ---- Storage buckets ----------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('documents-public', 'documents-public', true, 20971520, array['application/pdf']),
  ('documents-private', 'documents-private', false, 20971520, array['application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---- Security: the files --------------------------------------------------------
-- Staff can list/open files in both buckets (opening a private file needs a
-- signed link, which needs this). Public files are still downloadable by
-- anyone with the link, because the bucket itself is public.
drop policy if exists "documents_files_staff_select" on storage.objects;
create policy "documents_files_staff_select" on storage.objects
  for select to authenticated
  using (bucket_id in ('documents-public', 'documents-private') and public.is_active_staff());

drop policy if exists "documents_files_staff_insert" on storage.objects;
create policy "documents_files_staff_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id in ('documents-public', 'documents-private') and public.is_active_staff());

drop policy if exists "documents_files_admin_delete" on storage.objects;
create policy "documents_files_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id in ('documents-public', 'documents-private') and public.is_admin());
