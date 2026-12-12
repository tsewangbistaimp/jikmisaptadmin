-- ============================================================================
-- Security test: a brand-new login account is NOT staff
--
-- Run with:  supabase test db
--
-- Simulates someone signing up on their own (or, later, a guest using
-- "Continue with Google"), even one who sends role = "admin" in their
-- sign-up data. They must get no staff profile and no staff access.
-- Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(5);

-- 1. The auto-profile trigger is gone.
select ok(
  not exists (
    select 1 from pg_trigger
    where tgname = 'trg_on_auth_user_created' and tgrelid = 'auth.users'::regclass
  ),
  'trg_on_auth_user_created trigger does not exist'
);

-- A self-made account that tries to claim the admin role.
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('dddddddd-0000-0000-0000-000000000001', 'sneaky-guest@example.com',
   '{"full_name":"Sneaky Guest","username":"sneaky","role":"admin"}',
   '{"provider":"google","providers":["google"]}');

-- 2. No profile was created for it.
select is(
  (select count(*)::int from public.profiles where id = 'dddddddd-0000-0000-0000-000000000001'),
  0,
  'a new login account gets no staff profile'
);

-- Some data a guest must not see.
insert into public.guests (id, full_name, phone, email)
values ('dddddddd-0000-0000-0000-000000000002', 'Private Guest', '9833333333', 'private@example.com');

-- ---- Act as the new account -------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';

-- 3 and 4. It is neither staff nor admin.
select ok(not public.is_active_staff(), 'new login account is not active staff');
select ok(not public.is_admin(), 'new login account is not admin');

-- 5. It cannot read the guest list.
select is(
  (select count(*)::int from public.guests where id = 'dddddddd-0000-0000-0000-000000000002'),
  0,
  'new login account cannot read guest records'
);

reset role;

select * from finish();
rollback;
