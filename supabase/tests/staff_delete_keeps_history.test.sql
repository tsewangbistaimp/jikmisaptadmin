-- ============================================================================
-- Tests: deleting a staff account works, and keeps their history
--
-- Run with:  supabase test db
-- Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(10);

-- 1. No foreign key in public that points at a staff profile or login is
--    left without a delete rule (that is what used to block Delete).
select is_empty(
  $$ select con.conrelid::regclass::text || '.' || con.conname
     from pg_constraint con
     join pg_namespace nsp on nsp.oid = con.connamespace
     where con.contype = 'f'
       and nsp.nspname = 'public'
       and con.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
       and con.confdeltype in ('a', 'r') $$,
  'every foreign key to profiles / auth.users has a delete rule'
);

-- ---- Test data -----------------------------------------------------------
insert into auth.users (id, email) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'test-staffdel-admin@example.com'),
  ('eeeeeeee-0000-0000-0000-000000000002', 'test-staffdel-rec@example.com');

insert into public.profiles (id, full_name, username, role, status) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'Staffdel Admin', 'test_staffdel_admin', 'admin', 'active');
-- The receptionist was created by the admin (profiles.created_by).
insert into public.profiles (id, full_name, username, role, status, created_by) values
  ('eeeeeeee-0000-0000-0000-000000000002', 'Staffdel Receptionist', 'test_staffdel_rec', 'receptionist', 'active',
   'eeeeeeee-0000-0000-0000-000000000001');

insert into public.guests (id, full_name, phone)
values ('eeeeeeee-0000-0000-0000-000000000003', 'Staffdel Guest', '9844444444');

insert into public.rooms (id, room_number, room_type, price)
values ('eeeeeeee-0000-0000-0000-000000000004', 'T-972', 'Standard', 2500);

-- The receptionist logs in (this writes a 'login' row in audit_logs)...
update auth.users set last_sign_in_at = now() where id = 'eeeeeeee-0000-0000-0000-000000000002';

-- ...creates a booking...
insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount, advance_paid,
                             payment_status, booking_status, created_by)
values ('eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000003',
        'eeeeeeee-0000-0000-0000-000000000004', current_date + 40, current_date + 43, 7500, 0,
        'unpaid', 'confirmed', 'eeeeeeee-0000-0000-0000-000000000002');

-- ...records a 3,000 cash payment...
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select public.record_payment('eeeeeeee-0000-0000-0000-000000000005', 3000, 'cash', 'Staffdel payment');
reset role;
-- Back to "nobody logged in", like the Edge Function's service-role call.
set local request.jwt.claims = '{}';

-- ...adds an expense, and an auth code is created for them.
insert into public.expenses (id, title, category_id, amount, created_by)
values ('eeeeeeee-0000-0000-0000-000000000006', 'Staffdel expense',
        (select id from public.expense_categories order by name limit 1), 500,
        'eeeeeeee-0000-0000-0000-000000000002');

insert into public.auth_codes (id, code, created_by, expires_at)
values ('eeeeeeee-0000-0000-0000-000000000007', '123456',
        'eeeeeeee-0000-0000-0000-000000000002', now() + interval '1 hour');

-- 2. Sanity check: the receptionist has history in audit_logs.
select ok(
  exists (select 1 from public.audit_logs where performed_by = 'eeeeeeee-0000-0000-0000-000000000002'),
  'the receptionist has audit log entries before the delete'
);

-- ---- Delete the admin who created the receptionist's account -------------
-- 3. An admin who created other staff accounts can be deleted...
select lives_ok(
  $$ delete from auth.users where id = 'eeeeeeee-0000-0000-0000-000000000001' $$,
  'an admin who created other staff accounts can be deleted'
);

-- 4. ...and the receptionist they created keeps their account.
select results_eq(
  $$ select status, created_by from public.profiles where id = 'eeeeeeee-0000-0000-0000-000000000002' $$,
  $$ values ('active'::text, null::uuid) $$,
  'staff created by a deleted admin keep their account'
);

-- ---- Delete the receptionist's login (what the Delete button does) --------
-- 5. The delete now succeeds instead of failing on a foreign key.
select lives_ok(
  $$ delete from auth.users where id = 'eeeeeeee-0000-0000-0000-000000000002' $$,
  'a staff member who has logged in and done work can be deleted'
);

-- 6. Their profile is gone.
select is_empty(
  $$ select 1 from public.profiles where id = 'eeeeeeee-0000-0000-0000-000000000002' $$,
  'the staff profile is removed'
);

-- 7. The booking is kept, with "created by" now empty.
select results_eq(
  $$ select created_by from public.bookings where id = 'eeeeeeee-0000-0000-0000-000000000005' $$,
  $$ values (null::uuid) $$,
  'the booking is kept and its created_by is cleared'
);

-- 8. The payment is kept.
select results_eq(
  $$ select amount, created_by from public.transactions
     where booking_id = 'eeeeeeee-0000-0000-0000-000000000005' $$,
  $$ values (3000.00::numeric(12,2), null::uuid) $$,
  'the payment is kept and its created_by is cleared'
);

-- 9. The expense and the auth code are kept.
select ok(
  exists (select 1 from public.expenses where id = 'eeeeeeee-0000-0000-0000-000000000006' and created_by is null)
  and exists (select 1 from public.auth_codes where id = 'eeeeeeee-0000-0000-0000-000000000007' and created_by is null),
  'the expense and auth code are kept with created_by cleared'
);

-- 10. The login history is kept (the row stays, only performed_by is empty).
select ok(
  exists (select 1 from public.audit_logs
          where action = 'login' and performed_by is null
            and details->>'email' = 'test-staffdel-rec@example.com'),
  'the login history entry is kept'
);

select * from finish();
rollback;
