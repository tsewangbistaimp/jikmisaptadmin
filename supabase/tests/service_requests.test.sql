-- ============================================================================
-- Tests for 20261213080000_service_requests (AI assistant, Step 11)
--
-- Run with:  supabase test db
--
-- Checks the service_requests table and its rules, the automatic fields
-- (added by, assigned, completed time), that staff can see/add/edit, that
-- only admin can delete, and that visitors and logged-in guests get nothing.
-- Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(20);

-- ---- Test data (as the database owner, so RLS does not apply) ---------------
insert into auth.users (id, email) values
  ('5e5e5e5e-0000-0000-0000-000000000001', 'test-sr-admin@example.com'),
  ('5e5e5e5e-0000-0000-0000-000000000002', 'test-sr-rec@example.com'),
  ('5e5e5e5e-0000-0000-0000-000000000003', 'test-sr-guest@example.com');

insert into public.profiles (id, full_name, username, role, status) values
  ('5e5e5e5e-0000-0000-0000-000000000001', 'SR Admin', 'test_sr_admin', 'admin', 'active'),
  ('5e5e5e5e-0000-0000-0000-000000000002', 'SR Receptionist', 'test_sr_rec', 'receptionist', 'active');

insert into public.rooms (id, room_number, room_type, price)
values ('5e5e5e5e-0000-0000-0000-0000000000a1', 'T-SR1', 'Standard', 2500);

insert into public.service_requests (id, title, category, room_id) values
  ('5e5e5e5e-0000-0000-0000-0000000000e1', 'Extra towels', 'towels_linen', '5e5e5e5e-0000-0000-0000-0000000000a1');

-- 1-2. Table and security.
select has_table('public', 'service_requests', 'service_requests table exists');
select ok((select relrowsecurity from pg_class where oid = 'public.service_requests'::regclass),
  'row level security is enabled on service_requests');

-- 3-6. Rules on the values.
select throws_ok($$ insert into public.service_requests (title) values ('  ') $$,
  '23514', null, 'an empty title is rejected');
select throws_ok($$ insert into public.service_requests (title, status) values ('x', 'done') $$,
  '23514', null, 'an unknown status is rejected');
select throws_ok($$ insert into public.service_requests (title, priority) values ('x', 'asap') $$,
  '23514', null, 'an unknown priority is rejected');
select throws_ok($$ insert into public.service_requests (title, category) values ('x', 'spa') $$,
  '23514', null, 'an unknown category is rejected');

-- 7. Defaults.
select results_eq(
  $$ select status, priority, source, request_no > 0 from public.service_requests
     where id = '5e5e5e5e-0000-0000-0000-0000000000e1' $$,
  $$ values ('new'::text, 'normal'::text, 'staff'::text, true) $$,
  'a new request starts as new, normal priority, added by staff, with a number');

-- ---- Visitors (anon) ----------------------------------------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select * from public.service_requests $$, '42501', null, 'visitors cannot read requests');
select throws_ok($$ insert into public.service_requests (title) values ('x') $$,
  '42501', null, 'visitors cannot add requests');
reset role;

-- ---- Logged-in guest (not staff) -----------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"5e5e5e5e-0000-0000-0000-000000000003","role":"authenticated"}';
select is_empty($$ select id from public.service_requests $$, 'a logged-in guest sees no requests');
select throws_ok($$ insert into public.service_requests (title) values ('x') $$,
  '42501', null, 'a logged-in guest cannot add requests');
reset role;

-- ---- Reception ------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"5e5e5e5e-0000-0000-0000-000000000002","role":"authenticated"}';
select isnt_empty($$ select id from public.service_requests where id = '5e5e5e5e-0000-0000-0000-0000000000e1' $$,
  'reception sees requests');
select lives_ok(
  $$ insert into public.service_requests (id, title, category, assigned_to)
     values ('5e5e5e5e-0000-0000-0000-0000000000e2', 'Taxi to airport 6am', 'taxi',
             '5e5e5e5e-0000-0000-0000-000000000001') $$,
  'reception can add a request');
select results_eq(
  $$ select created_by, status from public.service_requests where id = '5e5e5e5e-0000-0000-0000-0000000000e2' $$,
  $$ values ('5e5e5e5e-0000-0000-0000-000000000002'::uuid, 'assigned'::text) $$,
  'added by is the logged-in person, and a request with a staff member becomes assigned');
select lives_ok(
  $$ update public.service_requests set status = 'completed', created_by = null, source = 'ai'
     where id = '5e5e5e5e-0000-0000-0000-0000000000e1' $$,
  'reception can change the status');
select results_eq(
  $$ select completed_at is not null, created_by is null, source, updated_by from public.service_requests
     where id = '5e5e5e5e-0000-0000-0000-0000000000e1' $$,
  $$ values (true, true, 'staff'::text, '5e5e5e5e-0000-0000-0000-000000000002'::uuid) $$,
  'completed time is set; added by and source cannot be changed; last edited by is the receptionist');
select lives_ok(
  $$ update public.service_requests set status = 'in_progress' where id = '5e5e5e5e-0000-0000-0000-0000000000e1' $$,
  'a completed request can be reopened');
select ok((select completed_at is null from public.service_requests where id = '5e5e5e5e-0000-0000-0000-0000000000e1'),
  'reopening clears the completed time');
select is_empty($$ delete from public.service_requests where id = '5e5e5e5e-0000-0000-0000-0000000000e1' returning id $$,
  'reception cannot delete requests');
reset role;

-- ---- Admin ------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"5e5e5e5e-0000-0000-0000-000000000001","role":"authenticated"}';
select isnt_empty($$ delete from public.service_requests where id = '5e5e5e5e-0000-0000-0000-0000000000e1' returning id $$,
  'admin can delete requests');
reset role;

select * from finish();
rollback;
