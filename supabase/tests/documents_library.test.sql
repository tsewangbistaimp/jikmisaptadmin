-- ============================================================================
-- Tests for 20261213070000_documents_library (AI assistant, Step 9)
--
-- Run with:  supabase test db
--
-- Checks the documents table and its rules, the two PDF buckets, that staff
-- can see/add/edit and upload, that only admin can delete, that visitors and
-- logged-in guests get nothing, and that the Guests only bucket is private.
-- File deletes are checked on the storage policy (Supabase blocks direct
-- deletes on storage tables). Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(22);

-- ---- Test data (as the database owner, so RLS does not apply) ---------------
insert into auth.users (id, email) values
  ('d4d4d4d4-0000-0000-0000-000000000001', 'test-doc-admin@example.com'),
  ('d4d4d4d4-0000-0000-0000-000000000002', 'test-doc-rec@example.com'),
  ('d4d4d4d4-0000-0000-0000-000000000003', 'test-doc-guest@example.com');

insert into public.profiles (id, full_name, username, role, status) values
  ('d4d4d4d4-0000-0000-0000-000000000001', 'Doc Admin', 'test_doc_admin', 'admin', 'active'),
  ('d4d4d4d4-0000-0000-0000-000000000002', 'Doc Receptionist', 'test_doc_rec', 'receptionist', 'active');

insert into public.documents (id, title, visibility, storage_bucket, storage_path) values
  ('d4d4d4d4-0000-0000-0000-0000000000e1', 'House rules', 'public', 'documents-public', 'house-rules.pdf'),
  ('d4d4d4d4-0000-0000-0000-0000000000e2', 'Welcome guide', 'guests_only', 'documents-private', 'welcome.pdf');

-- 1-2. Table and security.
select has_table('public', 'documents', 'documents table exists');
select ok((select relrowsecurity from pg_class where oid = 'public.documents'::regclass),
  'row level security is enabled on documents');

-- 3-6. Rules on the values.
select throws_ok(
  $$ insert into public.documents (title, visibility, storage_bucket, storage_path)
     values ('x', 'guests_only', 'documents-public', 'x.pdf') $$,
  '23514', null, 'a Guests only PDF cannot be in the public bucket');
select throws_ok(
  $$ insert into public.documents (title, visibility, storage_bucket, storage_path)
     values ('x', 'public', 'documents-public', 'x.exe') $$,
  '23514', null, 'only .pdf files are accepted');
select throws_ok(
  $$ insert into public.documents (title, visibility, storage_bucket, storage_path)
     values ('  ', 'public', 'documents-public', 'x.pdf') $$,
  '23514', null, 'an empty title is rejected');
select throws_ok(
  $$ insert into public.documents (title, visibility, storage_bucket, storage_path, file_size)
     values ('x', 'public', 'documents-public', 'x.pdf', 20971521) $$,
  '23514', null, 'files over 20 MB are rejected');

-- 7-8. Buckets.
select results_eq(
  $$ select id, public, allowed_mime_types from storage.buckets
     where id in ('documents-public', 'documents-private') order by id $$,
  $$ values ('documents-private'::text, false, array['application/pdf']::text[]),
            ('documents-public'::text, true, array['application/pdf']::text[]) $$,
  'two PDF-only buckets: public and private');
select is((select file_size_limit from storage.buckets where id = 'documents-private'), 20971520::bigint,
  'the private bucket has a 20 MB limit');

-- ---- Visitors (anon) ----------------------------------------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select * from public.documents $$, '42501', null, 'visitors cannot read the documents list');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('documents-public', 'anon.pdf') $$,
  '42501', null, 'visitors cannot upload PDFs');
reset role;

-- ---- Logged-in guest (not staff) -----------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"d4d4d4d4-0000-0000-0000-000000000003","role":"authenticated"}';
select is_empty($$ select id from public.documents $$, 'a logged-in guest sees no documents');
select is_empty($$ select id from storage.objects where bucket_id = 'documents-private' $$,
  'a logged-in guest cannot see private files');
select throws_ok(
  $$ insert into public.documents (title, visibility, storage_bucket, storage_path)
     values ('x', 'public', 'documents-public', 'x.pdf') $$,
  '42501', null, 'a logged-in guest cannot add documents');
reset role;

-- ---- Reception ------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"d4d4d4d4-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.documents where id::text like 'd4d4d4d4%'), 2,
  'reception sees all documents');
select lives_ok(
  $$ insert into public.documents (id, title, visibility, storage_bucket, storage_path)
     values ('d4d4d4d4-0000-0000-0000-0000000000e3', 'Cafe menu', 'public', 'documents-public', 'menu.pdf') $$,
  'reception can add a document');
select is((select created_by from public.documents where id = 'd4d4d4d4-0000-0000-0000-0000000000e3'),
  'd4d4d4d4-0000-0000-0000-000000000002'::uuid, 'added by is the logged-in person');
select lives_ok(
  $$ update public.documents set is_active = false, created_by = null
     where id = 'd4d4d4d4-0000-0000-0000-0000000000e1' $$,
  'reception can edit and switch off a document');
select results_eq(
  $$ select is_active, created_by is null, updated_by from public.documents
     where id = 'd4d4d4d4-0000-0000-0000-0000000000e1' $$,
  $$ values (false, true, 'd4d4d4d4-0000-0000-0000-000000000002'::uuid) $$,
  'the edit was saved and "last edited by" is the receptionist');
select is_empty($$ delete from public.documents where id = 'd4d4d4d4-0000-0000-0000-0000000000e1' returning id $$,
  'reception cannot delete documents');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('documents-private', 'rec.pdf') $$,
  'reception can upload a PDF');
reset role;

-- ---- Admin ------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"d4d4d4d4-0000-0000-0000-000000000001","role":"authenticated"}';
select isnt_empty($$ delete from public.documents where id = 'd4d4d4d4-0000-0000-0000-0000000000e1' returning id $$,
  'admin can delete documents');
reset role;

-- File deletes: only an admin rule exists for these buckets.
select results_eq(
  $$ select policyname, qual like '%is_admin()%' from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and cmd = 'DELETE'
       and qual like '%documents-p%' $$,
  $$ values ('documents_files_admin_delete'::name, true) $$,
  'only admin can delete PDF files');

select * from finish();
rollback;
