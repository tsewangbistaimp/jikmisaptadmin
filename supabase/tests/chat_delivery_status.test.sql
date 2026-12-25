-- ============================================================================
-- Tests for 20261226000000_chat_delivery_status (chat upgrade, Phase 3)
--
-- Run with:  supabase test db
--
-- Checks who can send a WhatsApp reply, and that the same reply is never
-- saved twice. Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(12);

insert into auth.users (id, email) values
  ('d9d9d9d9-0000-0000-0000-000000000001', 'test-ds-rec@example.com'),
  ('d9d9d9d9-0000-0000-0000-000000000002', 'test-ds-guest@example.com');
insert into public.profiles (id, full_name, username, role, status) values
  ('d9d9d9d9-0000-0000-0000-000000000001', 'DS Receptionist', 'test_ds_rec', 'receptionist', 'active');
insert into public.ai_conversations (id, channel, whatsapp_phone, mode, needs_human) values
  ('d9d9d9d9-1111-0000-0000-000000000001', 'whatsapp', '9779811111101', 'human', true),
  ('d9d9d9d9-1111-0000-0000-000000000002', 'whatsapp', '9779811111102', 'ai', false),
  ('d9d9d9d9-1111-0000-0000-000000000003', 'whatsapp', '9779811111103', 'human', false);

select col_is_null('public', 'ai_messages', 'delivery_status', 'old messages need no status');
select throws_ok(
  $$insert into public.ai_messages (conversation_id, sender, content, delivery_status)
    values ('d9d9d9d9-1111-0000-0000-000000000001', 'staff', 'x', 'lost')$$,
  '23514', null, 'an unknown status is refused');

set local role authenticated;
set local request.jwt.claims = '{"sub":"d9d9d9d9-0000-0000-0000-000000000001","role":"authenticated"}';

select is(
  (select is_new::text || ' ' || delivery_status from public.staff_send_whatsapp_message(
    'd9d9d9d9-1111-0000-0000-000000000001', ' Hello ', 'd9d9d9d9-2222-0000-0000-000000000001')),
  'true sending', 'staff can reply');
select is(
  (select is_new from public.staff_send_whatsapp_message(
    'd9d9d9d9-1111-0000-0000-000000000001', 'Hello', 'd9d9d9d9-2222-0000-0000-000000000001')),
  false, 'the same key again is not a new reply');
select is(
  (select count(*)::int from public.ai_messages where client_id = 'd9d9d9d9-2222-0000-0000-000000000001'),
  1, 'the reply is saved once');
select is(
  (select content || ' ' || (staff_id = auth.uid())::text from public.ai_messages
    where client_id = 'd9d9d9d9-2222-0000-0000-000000000001'),
  'Hello true', 'it is saved with the staff member');
select is((select needs_human from public.ai_conversations where id = 'd9d9d9d9-1111-0000-0000-000000000001'),
  false, 'the chat no longer needs reception');
select throws_ok(
  $$select * from public.staff_send_whatsapp_message(
    'd9d9d9d9-1111-0000-0000-000000000002', 'Hi', 'd9d9d9d9-2222-0000-0000-000000000002')$$,
  'P0002', null, 'the chat must be taken over first');
select throws_ok(
  $$select * from public.staff_send_whatsapp_message(
    'd9d9d9d9-1111-0000-0000-000000000003', 'Hi', 'd9d9d9d9-2222-0000-0000-000000000001')$$,
  '22023', null, 'a key from another chat is refused');
select throws_ok(
  $$update public.ai_messages set delivery_status = 'read'$$,
  '42501', null, 'the browser cannot change a status');

set local request.jwt.claims = '{"sub":"d9d9d9d9-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select * from public.staff_send_whatsapp_message(
    'd9d9d9d9-1111-0000-0000-000000000001', 'Hi', 'd9d9d9d9-2222-0000-0000-000000000003')$$,
  '42501', null, 'a logged-in guest cannot reply');
reset role;
select ok(
  not has_function_privilege('anon', 'public.staff_send_whatsapp_message(uuid, text, uuid)', 'execute'),
  'visitors cannot run it');

select * from finish();
rollback;
