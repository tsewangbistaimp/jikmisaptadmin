-- ============================================================================
-- Tests for 20261213100000_whatsapp_ai (AI assistant, Step 16)
--
-- Run with:  supabase test db
--
-- Checks the WhatsApp AI switch (starts off, only admin can change it) and
-- that a phone number can only have one open WhatsApp chat. Rolled back at
-- the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(9);

insert into auth.users (id, email) values
  ('d8d8d8d8-0000-0000-0000-000000000001', 'test-wa-admin@example.com'),
  ('d8d8d8d8-0000-0000-0000-000000000002', 'test-wa-rec@example.com');

insert into public.profiles (id, full_name, username, role, status) values
  ('d8d8d8d8-0000-0000-0000-000000000001', 'WA Admin', 'test_wa_admin', 'admin', 'active'),
  ('d8d8d8d8-0000-0000-0000-000000000002', 'WA Receptionist', 'test_wa_rec', 'receptionist', 'active');

-- 1-2. The switch exists and starts off.
select has_column('public', 'ai_settings', 'whatsapp_enabled', 'whatsapp_enabled column exists');
select is((select whatsapp_enabled from public.ai_settings), false, 'the WhatsApp AI starts off');

-- 3. Reception cannot switch it on.
set local role authenticated;
set local request.jwt.claims = '{"sub":"d8d8d8d8-0000-0000-0000-000000000002","role":"authenticated"}';
update public.ai_settings set whatsapp_enabled = true;
reset role;
select is((select whatsapp_enabled from public.ai_settings), false, 'reception cannot switch the WhatsApp AI on');

-- 4. Admin can.
set local role authenticated;
set local request.jwt.claims = '{"sub":"d8d8d8d8-0000-0000-0000-000000000001","role":"authenticated"}';
update public.ai_settings set whatsapp_enabled = true;
reset role;
select is((select whatsapp_enabled from public.ai_settings), true, 'admin can switch the WhatsApp AI on');

-- 5. Visitors still can't read the settings.
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select whatsapp_enabled from public.ai_settings $$, '42501', null, 'visitors cannot read the settings');
reset role;

-- 6-7. One open WhatsApp chat per number.
insert into public.ai_conversations (id, channel, whatsapp_phone) values
  ('d8d8d8d8-0000-0000-0000-0000000000c1', 'whatsapp', '9779800000001');
select throws_ok($$ insert into public.ai_conversations (channel, whatsapp_phone) values ('whatsapp', '9779800000001') $$,
  '23505', null, 'a number cannot have two open WhatsApp chats');
select lives_ok($$ insert into public.ai_conversations (channel, whatsapp_phone) values ('whatsapp', '9779800000002') $$,
  'another number gets its own chat');

-- 8. After a chat is closed, the same number can start a new one.
update public.ai_conversations set mode = 'closed' where id = 'd8d8d8d8-0000-0000-0000-0000000000c1';
select lives_ok($$ insert into public.ai_conversations (channel, whatsapp_phone) values ('whatsapp', '9779800000001') $$,
  'a closed chat does not block a new one');

-- 9. The same WhatsApp message can only be saved once.
insert into public.ai_messages (conversation_id, sender, content, whatsapp_message_id)
values ('d8d8d8d8-0000-0000-0000-0000000000c1', 'guest', 'Hello', 'wamid.TEST1');
select throws_ok($$ insert into public.ai_messages (conversation_id, sender, content, whatsapp_message_id)
  values ('d8d8d8d8-0000-0000-0000-0000000000c1', 'guest', 'Hello', 'wamid.TEST1') $$,
  '23505', null, 'a repeated WhatsApp message is not saved twice');

select * from finish();
rollback;
