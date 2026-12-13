-- ============================================================================
-- AI assistant, Step 7: link media to rooms + reception can manage media
--
-- 1. media_items gets an optional room_id, so a photo or video can belong to
--    a room (101, 102, ...). Existing items keep working with no room. If a
--    room is ever removed, its media simply loses the link (nothing deleted).
-- 2. Reception (any active staff member) can now see all media items (also
--    disabled ones), upload new ones and edit them. ONLY ADMIN can delete,
--    both the row and the stored file. Visitors still only see enabled items
--    and can't change anything.
--
-- Additive only: no data is changed or deleted.
--
-- Rollback (only if ever needed):
--   drop index if exists public.idx_media_items_room;
--   alter table public.media_items drop column if exists room_id;
--   then re-run the policy part of 20260810000000_media_items.sql.
-- ============================================================================

-- ---- 1. Optional room link ---------------------------------------------------
alter table public.media_items
  add column if not exists room_id uuid references public.rooms (id) on delete set null;

create index if not exists idx_media_items_room on public.media_items (room_id) where room_id is not null;

-- ---- 2. media_items policies: staff view/add/edit, admin delete ------------
drop policy if exists "media_items_public_select" on public.media_items;
create policy "media_items_public_select" on public.media_items
  for select using (is_active = true or public.is_active_staff());

drop policy if exists "media_items_admin_insert" on public.media_items;
drop policy if exists "media_items_staff_insert" on public.media_items;
create policy "media_items_staff_insert" on public.media_items
  for insert to authenticated with check (public.is_active_staff());

drop policy if exists "media_items_admin_update" on public.media_items;
drop policy if exists "media_items_staff_update" on public.media_items;
create policy "media_items_staff_update" on public.media_items
  for update to authenticated using (public.is_active_staff()) with check (public.is_active_staff());

-- "media_items_admin_delete" (admin only) is unchanged.

-- ---- 3. Storage (site-media bucket): staff can upload, admin deletes --------
drop policy if exists "site_media_admin_insert" on storage.objects;
drop policy if exists "site_media_staff_insert" on storage.objects;
create policy "site_media_staff_insert" on storage.objects
  for insert to authenticated with check (bucket_id = 'site-media' and public.is_active_staff());

-- "site_media_admin_update" and "site_media_admin_delete" (admin only) are unchanged.
