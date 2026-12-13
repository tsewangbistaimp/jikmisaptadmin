-- ============================================================================
-- Tests for 20261213060000_media_room_link_and_reception (AI assistant, Step 7)
--
-- Run with:  supabase test db
--
-- Checks the new optional room link, that reception can see, add and edit
-- media (and upload files) but not delete, that admin can delete (file
-- deletes are checked on the storage policy, since Supabase blocks direct
-- deletes on storage tables), and that
-- visitors still only see enabled items and can't change anything.
-- Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(17);

-- ---- Test data (as the database owner, so RLS does not apply) ---------------
insert into auth.users (id, email) values
  ('c3c3c3c3-0000-0000-0000-000000000001', 'test-media-admin@example.com'),
  ('c3c3c3c3-0000-0000-0000-000000000002', 'test-media-rec@example.com'),
  ('c3c3c3c3-0000-0000-0000-000000000003', 'test-media-guest@example.com');

insert into public.profiles (id, full_name, username, role, status) values
  ('c3c3c3c3-0000-0000-0000-000000000001', 'Media Admin', 'test_media_admin', 'admin', 'active'),
  ('c3c3c3c3-0000-0000-0000-000000000002', 'Media Receptionist', 'test_media_rec', 'receptionist', 'active');

insert into public.rooms (id, room_number, room_type, price) values
  ('c3c3c3c3-0000-0000-0000-0000000000a1', 'T-901', 'Double Studio', 2500);

insert into public.media_items (id, title, category, media_type, file_url, storage_path, is_active) values
  ('c3c3c3c3-0000-0000-0000-0000000000d1', 'Old gallery photo', 'gallery', 'image', 'https://x/1.jpg', 'gallery/1.jpg', true),
  ('c3c3c3c3-0000-0000-0000-0000000000d2', 'Hidden video', 'rooms', 'video', 'https://x/2.mp4', 'rooms/2.mp4', false);

-- 1-3. The new column.
select has_column('public', 'media_items', 'room_id', 'media_items has a room_id column');
select is((select room_id from public.media_items where id = 'c3c3c3c3-0000-0000-0000-0000000000d1'), null,
  'existing media keeps working with no room');
select throws_ok(
  $$ update public.media_items set room_id = 'c3c3c3c3-0000-0000-0000-0000000000ff'
     where id = 'c3c3c3c3-0000-0000-0000-0000000000d1' $$,
  '23503', null, 'room_id must be a real room');

-- ---- Visitors (anon) ----------------------------------------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is((select count(*)::int from public.media_items where id::text like 'c3c3c3c3%'), 1,
  'visitors see only the enabled item');
select is_empty($$ update public.media_items set title = 'hacked' where id = 'c3c3c3c3-0000-0000-0000-0000000000d1' returning id $$,
  'visitors cannot edit media');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('site-media', 'gallery/anon.jpg') $$,
  '42501', null, 'visitors cannot upload files');
reset role;

-- ---- Reception ------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c3c3c3c3-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.media_items where id::text like 'c3c3c3c3%'), 2,
  'reception sees enabled and disabled items');
select lives_ok(
  $$ insert into public.media_items (id, title, category, media_type, file_url, storage_path, room_id)
     values ('c3c3c3c3-0000-0000-0000-0000000000d3', 'Room T-901 tour', 'rooms', 'video', 'https://x/3.mp4',
             'rooms/3.mp4', 'c3c3c3c3-0000-0000-0000-0000000000a1') $$,
  'reception can add media linked to a room');
select lives_ok(
  $$ update public.media_items set room_id = 'c3c3c3c3-0000-0000-0000-0000000000a1', is_active = true
     where id = 'c3c3c3c3-0000-0000-0000-0000000000d2' $$,
  'reception can edit media');
select is((select room_id from public.media_items where id = 'c3c3c3c3-0000-0000-0000-0000000000d2'),
  'c3c3c3c3-0000-0000-0000-0000000000a1'::uuid, 'the edit was saved');
select is_empty($$ delete from public.media_items where id = 'c3c3c3c3-0000-0000-0000-0000000000d1' returning id $$,
  'reception cannot delete media');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('site-media', 'rooms/rec.mp4') $$,
  'reception can upload a file');
-- (Supabase blocks direct deletes on storage tables for everyone, so the
--  file-delete rule is checked on the policy itself further down.)
select is(
  (select count(*)::int from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and cmd = 'DELETE'
     and qual like '%site-media%' and qual like '%is_active_staff%'),
  0, 'no rule lets reception delete files');
reset role;

-- ---- Logged-in guest (not staff) -----------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c3c3c3c3-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ insert into public.media_items (title, category, media_type, file_url, storage_path)
     values ('x', 'gallery', 'image', 'https://x/x.jpg', 'gallery/x.jpg') $$,
  '42501', null, 'a logged-in guest cannot add media');
reset role;

-- ---- Admin ------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c3c3c3c3-0000-0000-0000-000000000001","role":"authenticated"}';
select isnt_empty($$ delete from public.media_items where id = 'c3c3c3c3-0000-0000-0000-0000000000d1' returning id $$,
  'admin can delete media');
select ok(
  (select qual like '%is_admin()%' from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and policyname = 'site_media_admin_delete'),
  'deleting files is still admin only');
reset role;

-- If a room is removed, its media stays and just loses the link.
delete from public.rooms where id = 'c3c3c3c3-0000-0000-0000-0000000000a1';
select is((select room_id from public.media_items where id = 'c3c3c3c3-0000-0000-0000-0000000000d3'), null,
  'removing a room keeps its media (link cleared)');

select * from finish();
rollback;
