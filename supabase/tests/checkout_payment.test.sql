-- ============================================================================
-- Tests for paying the remaining balance at checkout
--
-- Run with:  supabase test db
--
-- The Checkout dialog now sends the final payment through record_payment()
-- and then only changes booking_status. These tests check the database
-- rules that the dialog now relies on. Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(10);

-- ---- Test data (created as the database owner, so RLS does not apply) ----
insert into auth.users (id, email, raw_user_meta_data) values
  ('33333333-3333-3333-3333-333333333333', 'test-checkout-rec@example.com',
   '{"full_name":"Checkout Receptionist","username":"test_checkout_rec","role":"receptionist"}');

-- Staff profiles are created by the admin-create-user Edge Function (no
-- trigger any more), so the tests add them directly.
insert into public.profiles (id, full_name, username, role, status) values
  ('33333333-3333-3333-3333-333333333333', 'Checkout Receptionist', 'test_checkout_rec', 'receptionist', 'active');

insert into public.guests (id, full_name, phone)
values ('44444444-4444-4444-4444-444444444444', 'Test Guest', '9800000000');

insert into public.rooms (id, room_number, room_type, price)
values ('55555555-5555-5555-5555-555555555555', 'T-901', 'Standard', 2500);

-- A checked-in booking: total 10,000, of which 5,000 is already paid.
insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount, advance_paid,
                             payment_status, booking_status, created_by)
values ('66666666-6666-6666-6666-666666666666', '44444444-4444-4444-4444-444444444444',
        '55555555-5555-5555-5555-555555555555', current_date - 2, current_date,
        10000, 5000, 'partial', 'checked_in', '33333333-3333-3333-3333-333333333333');

-- ---- 1. A visitor who is not logged in cannot record a payment ----------
set local role anon;
select throws_like(
  $$ select public.record_payment('66666666-6666-6666-6666-666666666666', 100, 'cash', null) $$,
  '%Not authorized%',
  'a logged-out visitor cannot record a payment'
);
reset role;

-- ---- Log in as the receptionist ------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';

-- 2. Paying more than the remaining balance is rejected.
select throws_like(
  $$ select public.record_payment('66666666-6666-6666-6666-666666666666', 6000, 'cash', 'Final payment at checkout') $$,
  '%exceeds the remaining balance%',
  'overpaying the remaining balance is rejected'
);

-- 3. A zero payment is rejected.
select throws_like(
  $$ select public.record_payment('66666666-6666-6666-6666-666666666666', 0, 'cash', null) $$,
  '%greater than zero%',
  'a zero payment is rejected'
);

-- 4. An unknown payment method is rejected.
select throws_like(
  $$ select public.record_payment('66666666-6666-6666-6666-666666666666', 100, 'bitcoin', null) $$,
  '%Invalid payment method%',
  'an unknown payment method is rejected'
);

-- 5. The rejected attempts above did not save any transaction.
select is(
  (select count(*)::int from public.transactions where booking_id = '66666666-6666-6666-6666-666666666666'),
  0,
  'rejected payments leave no transaction behind'
);

-- 6. Paying exactly the remaining balance works (what Checkout does).
select lives_ok(
  $$ select public.record_payment('66666666-6666-6666-6666-666666666666', 5000, 'cash', 'Final payment at checkout') $$,
  'paying the exact remaining balance succeeds'
);

-- 7. The booking is now fully paid, and the database calculated it.
select results_eq(
  $$ select advance_paid, remaining_balance, payment_status
     from public.bookings where id = '66666666-6666-6666-6666-666666666666' $$,
  $$ values (10000.00::numeric(12,2), 0.00::numeric(12,2), 'paid'::text) $$,
  'booking shows 10,000 paid, 0 remaining, status paid'
);

-- 8. Exactly one 'final' cash transaction of 5,000 was saved.
select results_eq(
  $$ select amount, payment_method, transaction_type
     from public.transactions where booking_id = '66666666-6666-6666-6666-666666666666' $$,
  $$ values (5000.00::numeric(12,2), 'cash'::text, 'final'::text) $$,
  'one final cash transaction of 5,000 was recorded'
);

-- 9. Paying again on a fully paid booking is rejected (no double payment).
select throws_like(
  $$ select public.record_payment('66666666-6666-6666-6666-666666666666', 1, 'cash', null) $$,
  '%exceeds the remaining balance%',
  'a second payment on a fully paid booking is rejected'
);

-- 10. The receptionist can still mark the booking as checked out.
select isnt_empty(
  $$ update public.bookings set booking_status = 'checked_out'
     where id = '66666666-6666-6666-6666-666666666666' returning id $$,
  'receptionist can change booking status to checked_out'
);

select * from finish();
rollback;
