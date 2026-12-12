-- ============================================================================
-- Tests for the advance payment taken when staff create a New Booking
--
-- Run with:  supabase test db
--
-- The New Booking page now (1) creates the booking as unpaid, then
-- (2) records any advance through record_payment(). These tests repeat those
-- two steps as a logged-in receptionist. Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(8);

-- ---- Test data (created as the database owner, so RLS does not apply) ----
insert into auth.users (id, email, raw_user_meta_data) values
  ('77777777-7777-7777-7777-777777777777', 'test-newbooking-rec@example.com',
   '{"full_name":"New Booking Receptionist","username":"test_newbooking_rec","role":"receptionist"}');

-- Staff profiles are created by the admin-create-user Edge Function (no
-- trigger any more), so the tests add them directly.
insert into public.profiles (id, full_name, username, role, status) values
  ('77777777-7777-7777-7777-777777777777', 'New Booking Receptionist', 'test_newbooking_rec', 'receptionist', 'active');

insert into public.guests (id, full_name, phone)
values ('88888888-8888-8888-8888-888888888888', 'New Booking Guest', '9811111111');

insert into public.rooms (id, room_number, room_type, price) values
  ('99999999-9999-9999-9999-999999999991', 'T-951', 'Standard', 2500),
  ('99999999-9999-9999-9999-999999999992', 'T-952', 'Standard', 2500);

-- ---- Log in as the receptionist ------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}';

-- 1. Step 1 of New Booking: the receptionist can create an unpaid booking.
select lives_ok(
  $$ insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount,
                                  advance_paid, payment_method, payment_status, created_by)
     values ('aaaaaaaa-0000-0000-0000-000000000001', '88888888-8888-8888-8888-888888888888',
             '99999999-9999-9999-9999-999999999991', current_date + 10, current_date + 14,
             10000, 0, 'esewa', 'unpaid', '77777777-7777-7777-7777-777777777777') $$,
  'receptionist can create a booking that starts unpaid'
);

-- 2. Step 2: an advance larger than the total is rejected...
select throws_like(
  $$ select public.record_payment('aaaaaaaa-0000-0000-0000-000000000001', 12000, 'esewa', 'Advance payment at booking') $$,
  '%exceeds the remaining balance%',
  'an advance larger than the booking total is rejected'
);

-- 3. ...and leaves the booking unpaid with no transaction.
select results_eq(
  $$ select b.advance_paid, b.payment_status,
            (select count(*)::int from public.transactions t where t.booking_id = b.id)
     from public.bookings b where b.id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  $$ values (0.00::numeric(12,2), 'unpaid'::text, 0) $$,
  'after a rejected advance the booking is still unpaid with no transaction'
);

-- 4. A normal 3,000 advance is accepted.
select lives_ok(
  $$ select public.record_payment('aaaaaaaa-0000-0000-0000-000000000001', 3000, 'esewa', 'Advance payment at booking') $$,
  'a 3,000 advance on a 10,000 booking is accepted'
);

-- 5. The database set the paid amount, balance and status.
select results_eq(
  $$ select advance_paid, remaining_balance, payment_status
     from public.bookings where id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  $$ values (3000.00::numeric(12,2), 7000.00::numeric(12,2), 'partial'::text) $$,
  'booking shows 3,000 paid, 7,000 remaining, status partial'
);

-- 6. Exactly one matching transaction was saved, linked to the right guest.
select results_eq(
  $$ select amount, payment_method, guest_id::text
     from public.transactions where booking_id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  $$ values (3000.00::numeric(12,2), 'esewa'::text, '88888888-8888-8888-8888-888888888888'::text) $$,
  'one 3,000 eSewa transaction was recorded for the right guest'
);

-- 7. A booking paid in full at creation becomes "paid".
insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount,
                             advance_paid, payment_method, payment_status, created_by)
values ('aaaaaaaa-0000-0000-0000-000000000002', '88888888-8888-8888-8888-888888888888',
        '99999999-9999-9999-9999-999999999992', current_date + 10, current_date + 12,
        5000, 0, 'cash', 'unpaid', '77777777-7777-7777-7777-777777777777');
select public.record_payment('aaaaaaaa-0000-0000-0000-000000000002', 5000, 'cash', 'Advance payment at booking');
select is(
  (select payment_status from public.bookings where id = 'aaaaaaaa-0000-0000-0000-000000000002'),
  'paid',
  'paying the full total at booking marks it paid'
);

-- 8. A logged-out visitor cannot create a booking directly.
reset role;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_like(
  $$ insert into public.bookings (guest_id, room_id, check_in, check_out, total_amount)
     values ('88888888-8888-8888-8888-888888888888', '99999999-9999-9999-9999-999999999991',
             current_date + 20, current_date + 22, 1000) $$,
  '%row-level security%',
  'a logged-out visitor cannot insert a booking directly'
);

select * from finish();
rollback;
