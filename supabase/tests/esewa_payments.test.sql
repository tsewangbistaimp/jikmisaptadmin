-- ============================================================================
-- Tests for the eSewa payment attempts table (esewa_payments)
--
-- Run with:  supabase test db
--
-- Checks the duplicate-payment rules, the amount and status rules, and that
-- only staff can read the table while nobody can write to it from a browser.
-- Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(18);

-- ---- Test data (created as the database owner, so RLS does not apply) ----
insert into auth.users (id, email) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'test-esewa-staff@example.com'),
  ('eeeeeeee-0000-0000-0000-000000000003', 'test-esewa-guest@example.com');

insert into public.profiles (id, full_name, username, role, status) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'eSewa Receptionist', 'test_esewa_rec', 'receptionist', 'active');

-- A guest who signed in with Google (has a login, but no staff profile).
insert into public.guests (id, full_name, phone, email, auth_user_id)
values ('eeeeeeee-0000-0000-0000-000000000002', 'eSewa Guest', '9811111111',
        'test-esewa-guest@example.com', 'eeeeeeee-0000-0000-0000-000000000003');

insert into public.rooms (id, room_number, room_type, price)
values ('eeeeeeee-0000-0000-0000-0000000000a1', 'T-E01', 'Standard', 2500);

insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount,
                             payment_status, booking_status, booking_source)
values ('eeeeeeee-0000-0000-0000-0000000000b1', 'eeeeeeee-0000-0000-0000-000000000002',
        'eeeeeeee-0000-0000-0000-0000000000a1', current_date + 5, current_date + 9, 10000,
        'unpaid', 'pending_approval', 'website');

-- 1. The table exists.
select has_table('public', 'esewa_payments', 'esewa_payments table exists');

-- 2. Row level security is switched on.
select ok(
  (select relrowsecurity from pg_class where oid = 'public.esewa_payments'::regclass),
  'row level security is enabled on esewa_payments'
);

-- 3. Server code can save a new attempt, and booking_number is filled in.
insert into public.esewa_payments (id, booking_id, guest_id, transaction_uuid, product_code, amount)
values ('eeeeeeee-0000-0000-0000-0000000000c1', 'eeeeeeee-0000-0000-0000-0000000000b1',
        'eeeeeeee-0000-0000-0000-000000000002', 'test-uuid-001', 'EPAYTEST', 5000);

select results_eq(
  $$ select status, amount, booking_number = (select booking_number from public.bookings
                                              where id = 'eeeeeeee-0000-0000-0000-0000000000b1')
     from public.esewa_payments where id = 'eeeeeeee-0000-0000-0000-0000000000c1' $$,
  $$ values ('initiated'::text, 5000.00::numeric(12,2), true) $$,
  'a new attempt starts as initiated, with the booking number copied'
);

-- 4. The same transaction_uuid cannot be used twice.
select throws_ok(
  $$ insert into public.esewa_payments (booking_id, transaction_uuid, product_code, amount)
     values ('eeeeeeee-0000-0000-0000-0000000000b1', 'test-uuid-001', 'EPAYTEST', 5000) $$,
  '23505', null,
  'a duplicate transaction_uuid is rejected'
);

-- 5. A zero amount is rejected.
select throws_ok(
  $$ insert into public.esewa_payments (transaction_uuid, product_code, amount)
     values ('test-uuid-zero', 'EPAYTEST', 0) $$,
  '23514', null,
  'a zero amount is rejected'
);

-- 6. A negative amount is rejected.
select throws_ok(
  $$ insert into public.esewa_payments (transaction_uuid, product_code, amount)
     values ('test-uuid-neg', 'EPAYTEST', -100) $$,
  '23514', null,
  'a negative amount is rejected'
);

-- 7. An unknown status is rejected.
select throws_ok(
  $$ insert into public.esewa_payments (transaction_uuid, product_code, amount, status)
     values ('test-uuid-bad-status', 'EPAYTEST', 100, 'paid') $$,
  '23514', null,
  'an unknown status is rejected'
);

-- 8. A transaction_uuid with characters eSewa does not allow is rejected.
select throws_ok(
  $$ insert into public.esewa_payments (transaction_uuid, product_code, amount)
     values ('bad uuid!', 'EPAYTEST', 100) $$,
  '23514', null,
  'a transaction_uuid with spaces or symbols is rejected'
);

-- 9. "complete" without eSewa's reference is rejected.
select throws_ok(
  $$ update public.esewa_payments set status = 'complete', verified_at = now()
     where id = 'eeeeeeee-0000-0000-0000-0000000000c1' $$,
  '23514', null,
  'a payment cannot be complete without an eSewa transaction code'
);

-- 10. "complete" with eSewa's reference and a verified time works.
select lives_ok(
  $$ update public.esewa_payments
     set status = 'complete', esewa_transaction_code = '000AE01', verified_at = now()
     where id = 'eeeeeeee-0000-0000-0000-0000000000c1' $$,
  'a payment can be complete with an eSewa transaction code and verified time'
);

-- 11. The same eSewa transaction code cannot be recorded on a second attempt.
insert into public.esewa_payments (id, booking_id, transaction_uuid, product_code, amount)
values ('eeeeeeee-0000-0000-0000-0000000000c2', 'eeeeeeee-0000-0000-0000-0000000000b1',
        'test-uuid-002', 'EPAYTEST', 5000);

select throws_ok(
  $$ update public.esewa_payments
     set status = 'complete', esewa_transaction_code = '000AE01', verified_at = now()
     where id = 'eeeeeeee-0000-0000-0000-0000000000c2' $$,
  '23505', null,
  'the same eSewa transaction code cannot be used twice'
);

-- 12. One recorded transaction can be linked to only one eSewa payment.
insert into public.transactions (id, booking_id, guest_id, amount, payment_method, transaction_type)
values ('eeeeeeee-0000-0000-0000-0000000000d1', 'eeeeeeee-0000-0000-0000-0000000000b1',
        'eeeeeeee-0000-0000-0000-000000000002', 5000, 'esewa', 'advance');
update public.esewa_payments set transaction_id = 'eeeeeeee-0000-0000-0000-0000000000d1'
where id = 'eeeeeeee-0000-0000-0000-0000000000c1';

select throws_ok(
  $$ update public.esewa_payments set transaction_id = 'eeeeeeee-0000-0000-0000-0000000000d1'
     where id = 'eeeeeeee-0000-0000-0000-0000000000c2' $$,
  '23505', null,
  'one transaction cannot be linked to two eSewa payments'
);

-- ---- 13-14. A logged-out visitor cannot read or write -------------------
set local role anon;
select throws_ok(
  $$ select * from public.esewa_payments $$,
  '42501', null,
  'a logged-out visitor cannot read eSewa payments'
);
select throws_ok(
  $$ insert into public.esewa_payments (transaction_uuid, product_code, amount)
     values ('test-uuid-anon', 'EPAYTEST', 100) $$,
  '42501', null,
  'a logged-out visitor cannot create an eSewa payment'
);
reset role;

-- ---- 15-16. A signed-in Google guest sees nothing and cannot write -------
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
select is(
  (select count(*) from public.esewa_payments),
  0::bigint,
  'a signed-in guest (not staff) sees no eSewa payments'
);
select throws_ok(
  $$ update public.esewa_payments set amount = 1 $$,
  '42501', null,
  'a signed-in guest cannot change eSewa payments'
);
reset role;

-- ---- 17-18. Staff can read, but cannot write from the browser ----------
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  (select count(*) from public.esewa_payments
   where booking_id = 'eeeeeeee-0000-0000-0000-0000000000b1'),
  2::bigint,
  'staff can read eSewa payments'
);
select throws_ok(
  $$ update public.esewa_payments set status = 'complete'
     where id = 'eeeeeeee-0000-0000-0000-0000000000c2' $$,
  '42501', null,
  'staff cannot change eSewa payments from the browser'
);
reset role;

select * from finish();
rollback;
