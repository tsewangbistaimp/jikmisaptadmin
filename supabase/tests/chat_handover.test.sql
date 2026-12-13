-- ============================================================================
-- Tests for 20261213090000_chat_handover (AI assistant, Step 13)
--
-- Run with:  supabase test db
--
-- Checks the new columns, that only staff can take over / hand back / reply,
-- that replies only work after taking over, and that the browser still
-- cannot write to the chat tables directly. Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(19);

-- ---- Test data (as the database owner, so RLS does not apply) ---------------
insert into auth.users (id, email) values
  ('c7c7c7c7-0000-0000-0000-000000000001', 'test-ho-rec@example.com'),
  ('c7c7c7c7-0000-0000-0000-000000000002', 'test-ho-guest@example.com');

insert into public.profiles (id, full_name, username, role, status) values
  ('c7c7c7c7-0000-0000-0000-000000000001', 'HO Receptionist', 'test_ho_rec', 'receptionist', 'active');

insert into public.ai_conversations (id, channel, website_token_hash, needs_human, needs_human_at) values
  ('c7c7c7c7-0000-0000-0000-0000000000c1', 'website', 'test-handover-hash-1', true, now());

-- 1-2. New columns.
select has_column('public', 'ai_conversations', 'needs_human', 'needs_human column exists');
select has_column('public', 'ai_conversations', 'needs_human_at', 'needs_human_at column exists');

-- ---- Visitors (anon) ----------------------------------------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select public.staff_take_over_chat('c7c7c7c7-0000-0000-0000-0000000000c1') $$,
  '42501', null, 'visitors cannot take over a chat');
select throws_ok($$ select public.staff_send_chat_message('c7c7c7c7-0000-0000-0000-0000000000c1', 'hi') $$,
  '42501', null, 'visitors cannot reply');
reset role;

-- ---- Logged-in guest (not staff) -----------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c7c7c7c7-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.staff_take_over_chat('c7c7c7c7-0000-0000-0000-0000000000c1') $$,
  '42501', null, 'a logged-in guest cannot take over a chat');
select throws_ok($$ select public.staff_send_chat_message('c7c7c7c7-0000-0000-0000-0000000000c1', 'hi') $$,
  '42501', null, 'a logged-in guest cannot reply');
reset role;

-- ---- Reception ------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c7c7c7c7-0000-0000-0000-000000000001","role":"authenticated"}';

select throws_ok($$ select public.staff_send_chat_message('c7c7c7c7-0000-0000-0000-0000000000c1', 'hi') $$,
  'P0002', null, 'reception cannot reply before taking over');
select throws_ok($$ insert into public.ai_messages (conversation_id, sender, content)
                    values ('c7c7c7c7-0000-0000-0000-0000000000c1', 'staff', 'direct') $$,
  '42501', null, 'the browser still cannot write messages directly');
select throws_ok($$ update public.ai_conversations set mode = 'human' where id = 'c7c7c7c7-0000-0000-0000-0000000000c1' $$,
  '42501', null, 'the browser still cannot change a chat directly');

select lives_ok($$ select public.staff_take_over_chat('c7c7c7c7-0000-0000-0000-0000000000c1') $$,
  'reception can take over');
select results_eq(
  $$ select mode, handled_by from public.ai_conversations where id = 'c7c7c7c7-0000-0000-0000-0000000000c1' $$,
  $$ values ('human'::text, 'c7c7c7c7-0000-0000-0000-000000000001'::uuid) $$,
  'the chat is now handled by that receptionist');

select throws_ok($$ select public.staff_send_chat_message('c7c7c7c7-0000-0000-0000-0000000000c1', '   ') $$,
  '22023', null, 'an empty reply is rejected');
select throws_ok($$ select public.staff_send_chat_message('c7c7c7c7-0000-0000-0000-0000000000c1', repeat('x', 2001)) $$,
  '22023', null, 'a reply over 2000 characters is rejected');
select lives_ok($$ select public.staff_send_chat_message('c7c7c7c7-0000-0000-0000-0000000000c1', '  Hello, this is reception  ') $$,
  'reception can reply after taking over');
select results_eq(
  $$ select sender, content, staff_id from public.ai_messages
     where conversation_id = 'c7c7c7c7-0000-0000-0000-0000000000c1' and sender = 'staff' $$,
  $$ values ('staff'::text, 'Hello, this is reception'::text, 'c7c7c7c7-0000-0000-0000-000000000001'::uuid) $$,
  'the reply is saved as staff, trimmed, with who wrote it');
select ok((select not needs_human and needs_human_at is null from public.ai_conversations
           where id = 'c7c7c7c7-0000-0000-0000-0000000000c1'),
  'replying clears "needs reception"');

select lives_ok($$ select public.staff_hand_back_chat('c7c7c7c7-0000-0000-0000-0000000000c1') $$,
  'reception can hand the chat back to the AI');
select results_eq(
  $$ select mode, handled_by is null from public.ai_conversations where id = 'c7c7c7c7-0000-0000-0000-0000000000c1' $$,
  $$ values ('ai'::text, true) $$,
  'the AI has the chat again');
select is(
  (select count(*)::int from public.ai_messages
    where conversation_id = 'c7c7c7c7-0000-0000-0000-0000000000c1' and sender = 'system'),
  2, 'take over and hand back are noted in the chat');
reset role;

select * from finish();
rollback;
