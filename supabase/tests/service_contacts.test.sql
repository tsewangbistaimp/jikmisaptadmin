-- ============================================================================
-- Tests for 20261229000000_service_contacts
--
-- Run with:  supabase test db
--
-- Checks the tables, the starting categories, the duplicate rule, and what an
-- admin, a receptionist, a disabled staff member, a guest and a visitor can do.
-- Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select no_plan();

-- ---- Test data (as the database owner, so RLS does not apply) ---------------
insert into auth.users (id, email) values
  ('c5c5c5c5-0000-0000-0000-000000000001', 'test-con-admin@example.com'),
  ('c5c5c5c5-0000-0000-0000-000000000002', 'test-con-rec@example.com'),
  ('c5c5c5c5-0000-0000-0000-000000000003', 'test-con-guest@example.com'),
  ('c5c5c5c5-0000-0000-0000-000000000004', 'test-con-off@example.com');
insert into public.profiles (id, full_name, username, role, status) values
  ('c5c5c5c5-0000-0000-0000-000000000001', 'Con Admin', 'test_con_admin', 'admin', 'active'),
  ('c5c5c5c5-0000-0000-0000-000000000002', 'Con Reception', 'test_con_rec', 'receptionist', 'active'),
  ('c5c5c5c5-0000-0000-0000-000000000004', 'Con Disabled', 'test_con_off', 'admin', 'disabled');
insert into public.contact_categories (id, name) values
  ('c5c5c5c5-0000-0000-0000-0000000000c1', 'Test category');
insert into public.service_contacts (id, name, category_id, phone) values
  ('c5c5c5c5-0000-0000-0000-0000000000e1', 'Test Ram', 'c5c5c5c5-0000-0000-0000-0000000000c1', '9801234567');

-- ---- Structure and values ---------------------------------------------------
select ok((select bool_and(relrowsecurity) and count(*) = 3 from pg_class
  where oid in ('public.contact_categories'::regclass, 'public.service_contacts'::regclass, 'public.service_contact_work'::regclass)),
  'row level security is on for all three tables');
select is((select count(*)::int from pg_publication_tables where pubname = 'supabase_realtime'
  and tablename in ('contact_categories', 'service_contacts', 'service_contact_work')), 3, 'all three tables send live updates');
select results_eq($$ select public, file_size_limit from storage.buckets where id = 'contact-photos' $$,
  $$ values (false, 5242880::bigint) $$, 'the photo folder is private with a 5 MB limit');

select is(public.phone_key('+977 980-1234567'), '9801234567', 'country code and signs are ignored');
select is(public.phone_key('00977 9801234567'), '9801234567', '00977 is ignored');
select is(public.phone_key('+977 1 4412345'), public.phone_key('01-4412345'), 'a landline matches with and without 977');
select isnt(public.phone_key('9771234567'), public.phone_key('1234567'), 'a mobile number starting with 977 is kept whole');

-- ---- Visitor ------------------------------------------------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select * from public.service_contacts $$, '42501', null, 'visitors cannot read contacts');
select throws_ok($$ select * from public.contact_categories $$, '42501', null, 'visitors cannot read categories');
select throws_ok($$ select * from public.service_contact_work $$, '42501', null, 'visitors cannot read work records');
reset role;

-- ---- Logged-in guest, and disabled staff ----------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c5c5c5c5-0000-0000-0000-000000000003","role":"authenticated"}';
select is_empty($$ select id from public.service_contacts $$, 'a guest sees no contacts');
select throws_ok($$ insert into public.service_contact_work (contact_id, work_type)
  values ('c5c5c5c5-0000-0000-0000-0000000000e1', 'x') $$, '42501', null, 'a guest cannot add a work record');
set local request.jwt.claims = '{"sub":"c5c5c5c5-0000-0000-0000-000000000004","role":"authenticated"}';
select is_empty($$ select id from public.service_contacts $$, 'disabled staff see no contacts');
select throws_ok($$ insert into public.service_contacts (name, category_id, phone)
  values ('No', 'c5c5c5c5-0000-0000-0000-0000000000c1', '9800000001') $$, '42501', null, 'a disabled admin cannot add contacts');

-- ---- Reception --------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"c5c5c5c5-0000-0000-0000-000000000002","role":"authenticated"}';
select isnt_empty($$ select id from public.service_contacts where id = 'c5c5c5c5-0000-0000-0000-0000000000e1' $$, 'reception sees contacts');
select isnt_empty($$ select id from public.contact_categories $$, 'reception sees categories');
select throws_ok($$ insert into public.service_contacts (name, category_id, phone)
  values ('Rec', 'c5c5c5c5-0000-0000-0000-0000000000c1', '9800000002') $$, '42501', null, 'reception cannot add contacts');
select is_empty($$ update public.service_contacts set phone = '9800000003' where id = 'c5c5c5c5-0000-0000-0000-0000000000e1' returning id $$, 'reception cannot edit contacts');
select is_empty($$ delete from public.service_contacts where id = 'c5c5c5c5-0000-0000-0000-0000000000e1' returning id $$, 'reception cannot delete contacts');
select throws_ok($$ insert into public.contact_categories (name) values ('Rec cat') $$, '42501', null, 'reception cannot add categories');
select is_empty($$ delete from public.contact_categories returning id $$, 'reception cannot delete categories');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('contact-photos', 'rec.jpg') $$, '42501', null, 'reception cannot upload photos');
select lives_ok($$ insert into public.service_contact_work (id, contact_id, work_type, amount_paid, recorded_by)
  values ('c5c5c5c5-0000-0000-0000-0000000000f1', 'c5c5c5c5-0000-0000-0000-0000000000e1', 'Fixed tap', 1500.50, 'c5c5c5c5-0000-0000-0000-000000000001') $$,
  'reception can add a work record');
select is((select recorded_by from public.service_contact_work where id = 'c5c5c5c5-0000-0000-0000-0000000000f1'),
  'c5c5c5c5-0000-0000-0000-000000000002'::uuid, 'recorded by is the logged-in person, not the one sent');
select is_empty($$ update public.service_contact_work set amount_paid = 1 returning id $$, 'reception cannot edit work records');
select is_empty($$ delete from public.service_contact_work returning id $$, 'reception cannot delete work records');

-- ---- Admin --------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"c5c5c5c5-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$ insert into public.service_contacts (id, name, category_id, phone, photo_path)
  values ('c5c5c5c5-0000-0000-0000-0000000000e2', 'Test Shop', 'c5c5c5c5-0000-0000-0000-0000000000c1', '9801234567', '1-a.jpg') $$,
  'admin can add a contact, also with a number that another name has');
select throws_ok($$ insert into public.service_contacts (name, category_id, phone)
  values (' test RAM', 'c5c5c5c5-0000-0000-0000-0000000000c1', '+977 980-1234567') $$, '23505', null, 'the same name and number is refused');
select throws_ok($$ insert into public.service_contacts (name, category_id, phone)
  values ('Bad', 'c5c5c5c5-0000-0000-0000-0000000000c1', 'call me now') $$, '23514', null, 'text is not a phone number');
select throws_ok($$ insert into public.service_contacts (name, category_id, phone)
  values ('Bad', 'c5c5c5c5-0000-0000-0000-0000000000c1', '--------') $$, '23514', null, 'a number needs 7 digits');
select throws_ok($$ insert into public.service_contacts (name, category_id, phone, whatsapp)
  values ('Bad', 'c5c5c5c5-0000-0000-0000-0000000000c1', '9800000009', 'abc') $$, '23514', null, 'WhatsApp is checked too');
select throws_ok($$ insert into public.contact_categories (name) values (' test CATEGORY ') $$, '23505', null, 'the same category twice is refused');
select lives_ok($$ insert into public.contact_categories (name) values ('Test gardener') $$, 'admin can add a category');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('contact-photos', 'admin.jpg') $$, 'admin can upload a photo');
select lives_ok($$ update public.service_contacts set is_active = false, created_by = 'c5c5c5c5-0000-0000-0000-000000000002'
  where id = 'c5c5c5c5-0000-0000-0000-0000000000e2' $$, 'admin can make a contact inactive');
select results_eq($$ select is_active, created_by, updated_by from public.service_contacts where id = 'c5c5c5c5-0000-0000-0000-0000000000e2' $$,
  $$ values (false, 'c5c5c5c5-0000-0000-0000-000000000001'::uuid, 'c5c5c5c5-0000-0000-0000-000000000001'::uuid) $$, 'who added it cannot be changed');
select throws_ok($$ delete from public.contact_categories where id = 'c5c5c5c5-0000-0000-0000-0000000000c1' $$, '23503', null, 'a category in use cannot be deleted');
select throws_ok($$ insert into public.service_contact_work (contact_id, work_type, amount_paid)
  values ('c5c5c5c5-0000-0000-0000-0000000000e1', 'x', -1) $$, '23514', null, 'a negative amount is refused');
select isnt_empty($$ update public.service_contact_work set amount_paid = 2000 where id = 'c5c5c5c5-0000-0000-0000-0000000000f1' returning id $$, 'admin can correct a work record');
reset role;

-- ---- Deleting a staff account keeps the contacts ----------------------------------------
select lives_ok($$ delete from public.profiles where id = 'c5c5c5c5-0000-0000-0000-000000000001' $$, 'a staff account with contacts can be deleted');
select results_eq($$ select created_by is null, updated_by is null from public.service_contacts where id = 'c5c5c5c5-0000-0000-0000-0000000000e2' $$,
  $$ values (true, true) $$, 'its contacts stay');
select lives_ok($$ delete from public.service_contacts where id = 'c5c5c5c5-0000-0000-0000-0000000000e1' $$, 'a contact with work records can be deleted');
select is_empty($$ select id from public.service_contact_work where contact_id = 'c5c5c5c5-0000-0000-0000-0000000000e1' $$, 'and its work records go too');

select * from finish();
rollback;
