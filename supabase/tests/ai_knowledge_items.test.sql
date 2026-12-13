-- ============================================================================
-- Tests for the AI Knowledge table (20261213050000_ai_knowledge_items)
--
-- Run with:  supabase test db
--
-- Checks the table and its rules, that visitors and logged-in guests see
-- nothing, that reception can add and edit but not delete, that admin can
-- delete, and that "last edited by" can't be faked. Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(16);

-- ---- Test data (created as the database owner, so RLS does not apply) ----
insert into auth.users (id, email) values
  ('b2b2b2b2-0000-0000-0000-000000000001', 'test-kb-admin@example.com'),
  ('b2b2b2b2-0000-0000-0000-000000000002', 'test-kb-rec@example.com'),
  ('b2b2b2b2-0000-0000-0000-000000000003', 'test-kb-guest@example.com');

insert into public.profiles (id, full_name, username, role, status) values
  ('b2b2b2b2-0000-0000-0000-000000000001', 'KB Admin', 'test_kb_admin', 'admin', 'active'),
  ('b2b2b2b2-0000-0000-0000-000000000002', 'KB Receptionist', 'test_kb_rec', 'receptionist', 'active');

insert into public.knowledge_items (id, title, category, content) values
  ('b2b2b2b2-0000-0000-0000-0000000000c1', 'Check-in time', 'check_in_out', 'Check-in is from 2 PM.');

-- 1. The table exists.
select has_table('public', 'knowledge_items', 'knowledge_items table exists');

-- 2. Row level security is on.
select ok((select relrowsecurity from pg_class where oid = 'public.knowledge_items'::regclass),
  'row level security is enabled on knowledge_items');

-- 3. New items default to Public, switched on, category faq.
insert into public.knowledge_items (id, title, content)
values ('b2b2b2b2-0000-0000-0000-0000000000c2', 'Parking', 'Free parking in front of the building.');
select results_eq(
  $$ select visibility, is_active, category from public.knowledge_items
     where id = 'b2b2b2b2-0000-0000-0000-0000000000c2' $$,
  $$ values ('public'::text, true, 'faq'::text) $$,
  'new items are Public, switched on, category faq by default');

-- 4-7. Rules on the values.
select throws_ok($$ insert into public.knowledge_items (title, content) values ('  ', 'x') $$,
  '23514', null, 'an empty title is rejected');
select throws_ok($$ insert into public.knowledge_items (title, content) values ('x', repeat('a', 4001)) $$,
  '23514', null, 'text over 4000 characters is rejected');
select throws_ok($$ insert into public.knowledge_items (title, content, visibility) values ('x', 'y', 'secret') $$,
  '23514', null, 'an unknown visibility is rejected');
select throws_ok($$ insert into public.knowledge_items (title, content, category) values ('x', 'y', 'prices') $$,
  '23514', null, 'an unknown category is rejected');

-- ---- Visitors (anon): nothing ------------------------------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select * from public.knowledge_items $$, '42501', null,
  'visitors cannot read the knowledge items');
select throws_ok($$ insert into public.knowledge_items (title, content) values ('x', 'y') $$, '42501', null,
  'visitors cannot add knowledge items');
reset role;

-- ---- A logged-in guest (no staff profile): nothing ---------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"b2b2b2b2-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.knowledge_items), 0,
  'a logged-in guest cannot read the knowledge items');
select throws_ok($$ insert into public.knowledge_items (title, content) values ('x', 'y') $$, '42501', null,
  'a logged-in guest cannot add knowledge items');
reset role;

-- ---- Receptionist: read, add, edit; no delete -----------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"b2b2b2b2-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.knowledge_items), 2, 'reception can read the knowledge items');

insert into public.knowledge_items (id, title, content, updated_by)
values ('b2b2b2b2-0000-0000-0000-0000000000c3', 'Wi-Fi', 'Ask reception.', 'b2b2b2b2-0000-0000-0000-000000000001');
update public.knowledge_items set content = 'Check-in is from 1 PM.' where id = 'b2b2b2b2-0000-0000-0000-0000000000c1';
delete from public.knowledge_items where id = 'b2b2b2b2-0000-0000-0000-0000000000c1';
reset role;

select is((select content from public.knowledge_items where id = 'b2b2b2b2-0000-0000-0000-0000000000c1'),
  'Check-in is from 1 PM.', 'reception can edit an item');
select is((select updated_by from public.knowledge_items where id = 'b2b2b2b2-0000-0000-0000-0000000000c3'),
  'b2b2b2b2-0000-0000-0000-000000000002'::uuid,
  'reception can add an item, and "last edited by" is the real user even if the browser says otherwise');
select is((select count(*)::int from public.knowledge_items where id = 'b2b2b2b2-0000-0000-0000-0000000000c1'), 1,
  'reception cannot delete an item');

-- ---- Admin: delete --------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"b2b2b2b2-0000-0000-0000-000000000001","role":"authenticated"}';
delete from public.knowledge_items where id = 'b2b2b2b2-0000-0000-0000-0000000000c1';
reset role;
select is((select count(*)::int from public.knowledge_items where id = 'b2b2b2b2-0000-0000-0000-0000000000c1'), 0,
  'admin can delete an item');

select * from finish();
rollback;
