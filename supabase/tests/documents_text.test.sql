-- ============================================================================
-- Tests for 20261214010000_documents_text (AI assistant, Step 17)
--
-- Run with:  supabase test db
--
-- Checks the new PDF text columns, the size limit, that reception can save
-- the text, and that visitors still can't read it. Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(7);

insert into auth.users (id, email) values
  ('e9e9e9e9-0000-0000-0000-000000000001', 'test-dt-rec@example.com');
insert into public.profiles (id, full_name, username, role, status) values
  ('e9e9e9e9-0000-0000-0000-000000000001', 'DT Receptionist', 'test_dt_rec', 'receptionist', 'active');
insert into public.documents (id, title, visibility, storage_bucket, storage_path) values
  ('e9e9e9e9-0000-0000-0000-0000000000d1', 'Menu', 'public', 'documents-public', 'menu.pdf');

-- 1-3. Columns, and a new PDF starts "not read yet".
select has_column('public', 'documents', 'content_text', 'content_text column exists');
select has_column('public', 'documents', 'content_read_at', 'content_read_at column exists');
select is((select content_text from public.documents where id = 'e9e9e9e9-0000-0000-0000-0000000000d1'), null,
  'a new PDF has no text yet');

-- 4. Too much text is refused.
select throws_ok($$ update public.documents set content_text = repeat('a', 100001)
  where id = 'e9e9e9e9-0000-0000-0000-0000000000d1' $$, '23514', null, 'more than 100,000 characters is refused');

-- 5. Reception can save the text.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e9e9e9e9-0000-0000-0000-000000000001","role":"authenticated"}';
update public.documents set content_text = 'Breakfast 7 to 10 AM', content_read_at = now()
  where id = 'e9e9e9e9-0000-0000-0000-0000000000d1';
reset role;
select is((select content_text from public.documents where id = 'e9e9e9e9-0000-0000-0000-0000000000d1'),
  'Breakfast 7 to 10 AM', 'reception can save the PDF text');

-- 6. An empty text (scanned PDF) is allowed.
select lives_ok($$ update public.documents set content_text = '' where id = 'e9e9e9e9-0000-0000-0000-0000000000d1' $$,
  'an empty text is allowed (no text in the PDF)');

-- 7. Visitors still can't read documents.
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select content_text from public.documents $$, '42501', null, 'visitors cannot read the PDF text');
reset role;

select * from finish();
rollback;
