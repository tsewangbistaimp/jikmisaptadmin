-- ============================================================================
-- Security tests for staff profiles (roles and permissions)
--
-- Run with:  supabase test db
--
-- How it works: everything runs inside one transaction that is rolled back at
-- the end, so the test users below never stay in your local database.
-- To "log in" as someone, we switch to the `authenticated` role and set the
-- JWT claims Supabase reads in auth.uid().
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(6);

-- ---- Test users ------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'test-admin@example.com',
   '{"full_name":"Test Admin","username":"test_admin","role":"admin"}'),
  ('22222222-2222-2222-2222-222222222222', 'test-reception@example.com',
   '{"full_name":"Test Receptionist","username":"test_reception","role":"receptionist"}');

-- Staff profiles are created by the admin-create-user Edge Function (no
-- trigger any more), so the tests add them directly.
insert into public.profiles (id, full_name, username, role, status) values
  ('11111111-1111-1111-1111-111111111111', 'Test Admin', 'test_admin', 'admin', 'active'),
  ('22222222-2222-2222-2222-222222222222', 'Test Receptionist', 'test_reception', 'receptionist', 'active');

-- ---- 1. The dangerous policy is gone ---------------------------------------
select ok(
  not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_self_update'
  ),
  'profiles_self_update policy does not exist'
);

-- ---- Act as the receptionist -----------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';

-- 2. Receptionist tries to make themselves admin: no rows may change.
select is_empty(
  $$ update public.profiles set role = 'admin'
     where id = '22222222-2222-2222-2222-222222222222' returning id $$,
  'receptionist cannot change their own role'
);

-- 3. Receptionist tries to change another user (the admin): no rows may change.
select is_empty(
  $$ update public.profiles set role = 'receptionist'
     where id = '11111111-1111-1111-1111-111111111111' returning id $$,
  'receptionist cannot change another user''s role'
);

-- 4. Receptionist can still read the staff list (existing feature keeps working).
select ok(
  (select count(*) from public.profiles
   where id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222')) = 2,
  'receptionist can still read the staff list'
);

-- ---- Act as the admin ------------------------------------------------------
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

-- 5. Admin can still edit a staff member.
select isnt_empty(
  $$ update public.profiles set full_name = 'Edited By Admin'
     where id = '22222222-2222-2222-2222-222222222222' returning id $$,
  'admin can still edit staff profiles'
);

-- ---- Back to the receptionist to double-check the role really stayed ------
reset role;
select is(
  (select role from public.profiles where id = '22222222-2222-2222-2222-222222222222'),
  'receptionist',
  'receptionist role is unchanged after the attempts above'
);

select * from finish();
rollback;
