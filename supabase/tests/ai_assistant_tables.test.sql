-- ============================================================================
-- Tests for the AI assistant chat tables (20261213040000_ai_assistant_tables)
--
-- Run with:  supabase test db
--
-- Checks that the 4 tables exist with security switched on, that the AI
-- starts OFF with the agreed settings, that visitors can't see anything,
-- that reception can read chats but can't change settings or see costs,
-- that admin can change settings, and that a WhatsApp message can't be
-- saved twice. Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(25);

-- ---- Test data (created as the database owner, so RLS does not apply) ----
insert into auth.users (id, email) values
  ('a1a1a1a1-0000-0000-0000-000000000001', 'test-ai-admin@example.com'),
  ('a1a1a1a1-0000-0000-0000-000000000002', 'test-ai-rec@example.com'),
  ('a1a1a1a1-0000-0000-0000-000000000003', 'test-ai-guest@example.com');

insert into public.profiles (id, full_name, username, role, status) values
  ('a1a1a1a1-0000-0000-0000-000000000001', 'AI Admin', 'test_ai_admin', 'admin', 'active'),
  ('a1a1a1a1-0000-0000-0000-000000000002', 'AI Receptionist', 'test_ai_rec', 'receptionist', 'active');

insert into public.ai_conversations (id, channel, whatsapp_phone)
values ('a1a1a1a1-0000-0000-0000-0000000000c1', 'whatsapp', '9779812345678');

insert into public.ai_messages (conversation_id, sender, content, whatsapp_message_id)
values ('a1a1a1a1-0000-0000-0000-0000000000c1', 'guest', 'Namaste, room available cha?', 'wamid.TEST1');

insert into public.ai_usage (conversation_id, model, input_tokens, output_tokens, cost_usd)
values ('a1a1a1a1-0000-0000-0000-0000000000c1', 'claude-haiku-5-5', 4000, 200, 0.0005);

-- 1-4. The tables exist.
select has_table('public', 'ai_settings', 'ai_settings table exists');
select has_table('public', 'ai_conversations', 'ai_conversations table exists');
select has_table('public', 'ai_messages', 'ai_messages table exists');
select has_table('public', 'ai_usage', 'ai_usage table exists');

-- 5. Row level security is on for all 4.
select is(
  (select count(*)::int from pg_class
   where oid in ('public.ai_settings'::regclass, 'public.ai_conversations'::regclass,
                 'public.ai_messages'::regclass, 'public.ai_usage'::regclass)
     and relrowsecurity),
  4,
  'row level security is enabled on all 4 AI tables'
);

-- 6. There is exactly one settings row, and the AI starts OFF with the agreed values.
select results_eq(
  $$ select enabled, model, monthly_budget_usd, alert_at_usd,
            reception_opens, reception_closes, timezone
     from public.ai_settings $$,
  $$ values (false, 'claude-haiku-5-5'::text, 10.00::numeric(10,2), 8.00::numeric(10,2),
             '08:00'::time, '22:00'::time, 'Asia/Kathmandu'::text) $$,
  'one settings row: AI OFF, Haiku 5.5, $10 budget, $8 alert, 8 AM-10 PM Nepal time'
);

-- 7. A second settings row is impossible.
select throws_ok(
  $$ insert into public.ai_settings (id) values (false) $$,
  '23514', null,
  'a second settings row cannot be added'
);

-- 8. The alert can't be higher than the budget.
select throws_ok(
  $$ update public.ai_settings set alert_at_usd = 12 $$,
  '23514', null,
  'the alert amount cannot be higher than the budget'
);

-- 9. The same WhatsApp message can't be saved twice (duplicate webhook).
select throws_ok(
  $$ insert into public.ai_messages (conversation_id, sender, content, whatsapp_message_id)
     values ('a1a1a1a1-0000-0000-0000-0000000000c1', 'guest', 'again', 'wamid.TEST1') $$,
  '23505', null,
  'a duplicate WhatsApp message ID is rejected'
);

-- 10. A WhatsApp chat must have a phone number.
select throws_ok(
  $$ insert into public.ai_conversations (channel) values ('whatsapp') $$,
  '23514', null,
  'a WhatsApp chat needs a phone number'
);

-- 11. A website chat must have a token hash.
select throws_ok(
  $$ insert into public.ai_conversations (channel) values ('website') $$,
  '23514', null,
  'a website chat needs a token hash'
);

-- 12. Only the known senders are allowed.
select throws_ok(
  $$ insert into public.ai_messages (conversation_id, sender, content)
     values ('a1a1a1a1-0000-0000-0000-0000000000c1', 'hacker', 'hi') $$,
  '23514', null,
  'an unknown sender is rejected'
);

-- 13. Empty messages are rejected.
select throws_ok(
  $$ insert into public.ai_messages (conversation_id, sender, content)
     values ('a1a1a1a1-0000-0000-0000-0000000000c1', 'guest', '') $$,
  '23514', null,
  'an empty message is rejected'
);

-- ---- Visitors (anon): no access at all ------------------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';

select throws_ok($$ select * from public.ai_settings $$, '42501', null,
  'visitors cannot read settings');
select throws_ok($$ select * from public.ai_conversations $$, '42501', null,
  'visitors cannot read chats');
select throws_ok($$ select * from public.ai_messages $$, '42501', null,
  'visitors cannot read messages');
select throws_ok(
  $$ insert into public.ai_messages (conversation_id, sender, content)
     values ('a1a1a1a1-0000-0000-0000-0000000000c1', 'guest', 'hi') $$,
  '42501', null,
  'visitors cannot write messages');

reset role;

-- ---- Receptionist: can read chats, can't change settings or see costs ------
set local role authenticated;
set local request.jwt.claims = '{"sub":"a1a1a1a1-0000-0000-0000-000000000002","role":"authenticated"}';

select is((select count(*)::int from public.ai_messages), 1,
  'reception can read chat messages');
select is((select count(*)::int from public.ai_usage), 0,
  'reception cannot see AI costs');
select throws_ok(
  $$ insert into public.ai_messages (conversation_id, sender, content)
     values ('a1a1a1a1-0000-0000-0000-0000000000c1', 'staff', 'hi') $$,
  '42501', null,
  'reception cannot write messages directly from the browser');

update public.ai_settings set enabled = true;
reset role;
select is((select enabled from public.ai_settings), false,
  'reception cannot switch the AI on');

-- ---- A logged-in guest (no staff profile): sees nothing --------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"a1a1a1a1-0000-0000-0000-000000000003","role":"authenticated"}';

select is((select count(*)::int from public.ai_messages), 0,
  'a logged-in guest cannot read chats');
reset role;

-- ---- Admin: can change settings and see costs -------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"a1a1a1a1-0000-0000-0000-000000000001","role":"authenticated"}';

select is((select count(*)::int from public.ai_usage), 1,
  'admin can see AI costs');
update public.ai_settings set enabled = true;
reset role;
select is((select enabled from public.ai_settings), true,
  'admin can switch the AI on');

-- 25. Deleting a chat keeps its cost record (for the monthly report).
delete from public.ai_conversations where id = 'a1a1a1a1-0000-0000-0000-0000000000c1';
select is((select count(*)::int from public.ai_usage where model = 'claude-haiku-5-5'
           and input_tokens = 4000), 1,
  'cost records stay after the chat is deleted');

select * from finish();
rollback;
