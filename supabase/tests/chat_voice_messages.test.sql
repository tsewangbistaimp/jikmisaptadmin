-- ============================================================================
-- Tests for 20261227000000_chat_voice_messages (chat upgrade, Phase 4)
--
-- Run with:  supabase test db
--
-- Checks that only active staff can open guests' recordings, and that the
-- browser can't add or remove them. Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(9);

insert into auth.users (id, email) values
  ('e4e4e4e4-0000-0000-0000-000000000001', 'test-vm-rec@example.com'),
  ('e4e4e4e4-0000-0000-0000-000000000002', 'test-vm-guest@example.com');
insert into public.profiles (id, full_name, username, role, status) values
  ('e4e4e4e4-0000-0000-0000-000000000001', 'VM Receptionist', 'test_vm_rec', 'receptionist', 'active');
insert into storage.objects (bucket_id, name) values ('chat-audio', 'test-vm/voice.ogg');

select is((select public from storage.buckets where id = 'chat-audio'), false, 'the folder is private');
select is((select file_size_limit from storage.buckets where id = 'chat-audio'), 5242880::bigint, 'max 5 MB');
select col_is_null('public', 'ai_messages', 'audio_status', 'other messages need no audio');
select throws_ok(
  $$insert into public.ai_messages (conversation_id, sender, content, audio_status)
    values (gen_random_uuid(), 'guest', 'x', 'lost')$$,
  '23514', null, 'an unknown status is refused');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e4e4e4e4-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*)::int from storage.objects where bucket_id = 'chat-audio' and name = 'test-vm/voice.ogg'),
  1, 'staff can open a recording');
select throws_ok(
  $$insert into storage.objects (bucket_id, name) values ('chat-audio', 'test-vm/fake.ogg')$$,
  '42501', null, 'the browser cannot add one');
with changed as (
  update storage.objects set name = 'test-vm/moved.ogg' where bucket_id = 'chat-audio' returning 1
)
select is((select count(*)::int from changed), 0, 'the browser cannot change one');

set local request.jwt.claims = '{"sub":"e4e4e4e4-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from storage.objects where bucket_id = 'chat-audio'),
  0, 'a logged-in guest cannot');
reset role;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is((select count(*)::int from storage.objects where bucket_id = 'chat-audio'), 0, 'a visitor cannot');
reset role;

select * from finish();
rollback;
