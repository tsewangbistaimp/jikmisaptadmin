-- ============================================================================
-- Tests for approving an online booking's payment (approve_payment)
--
-- Run with:  supabase test db
--
-- Checks that staff approval records the amount actually received, adds it
-- to anything already paid, and rejects bad amounts without changing the
-- booking. Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(12);

-- ---- Test data (created as the database owner, so RLS does not apply) ----
insert into auth.users (id, email, raw_user_meta_data) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'test-approve-rec@example.com',
   '{"full_name":"Approve Receptionist","username":"test_approve_rec","role":"receptionist"}');

-- Staff profiles are created by the admin-create-user Edge Function (no
-- trigger any more), so the tests add them directly.
insert into public.profiles (id, full_name, username, role, status) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'Approve Receptionist', 'test_approve_rec', 'receptionist', 'active');

insert into public.guests (id, full_name, phone, email)
values ('bbbbbbbb-0000-0000-0000-000000000002', 'Online Guest', '9822222222', 'guest@example.com');

insert into public.rooms (id, room_number, room_type, price) values
  ('bbbbbbbb-0000-0000-0000-0000000000a1', 'T-961', 'Standard', 2500),
  ('bbbbbbbb-0000-0000-0000-0000000000a2', 'T-962', 'Standard', 2500),
  ('bbbbbbbb-0000-0000-0000-0000000000a3', 'T-963', 'Standard', 2500);

-- Three online bookings waiting for payment review, each total 10,000.
--   b1: nothing paid yet
--   b2: 2,000 already recorded earlier
--   b3: nothing paid yet (used for the "no amount sent" fallback)
insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount, advance_paid,
                             payment_status, booking_status, booking_source) values
  ('bbbbbbbb-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000002',
   'bbbbbbbb-0000-0000-0000-0000000000a1', current_date + 5, current_date + 9, 10000, 0,
   'unpaid', 'payment_under_review', 'website'),
  ('bbbbbbbb-0000-0000-0000-0000000000b2', 'bbbbbbbb-0000-0000-0000-000000000002',
   'bbbbbbbb-0000-0000-0000-0000000000a2', current_date + 5, current_date + 9, 10000, 2000,
   'partial', 'payment_under_review', 'website'),
  ('bbbbbbbb-0000-0000-0000-0000000000b3', 'bbbbbbbb-0000-0000-0000-000000000002',
   'bbbbbbbb-0000-0000-0000-0000000000a3', current_date + 5, current_date + 9, 10000, 0,
   'unpaid', 'payment_under_review', 'website');

-- ---- 1. A logged-out visitor cannot approve payments ---------------------
set local role anon;
select throws_like(
  $$ select public.approve_payment('bbbbbbbb-0000-0000-0000-0000000000b1', null, 'esewa', null, null, 3000) $$,
  '%Not authorized%',
  'a logged-out visitor cannot approve a payment'
);
reset role;

-- ---- Log in as the receptionist ------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-0000-0000-000000000001","role":"authenticated"}';

-- 2. An amount above the total is rejected...
select throws_like(
  $$ select public.approve_payment('bbbbbbbb-0000-0000-0000-0000000000b1', null, 'esewa', null, null, 15000) $$,
  '%exceeds the remaining balance%',
  'approving more than the booking total is rejected'
);

-- 3. ...and a zero amount is rejected...
select throws_like(
  $$ select public.approve_payment('bbbbbbbb-0000-0000-0000-0000000000b1', null, 'esewa', null, null, 0) $$,
  '%greater than zero%',
  'approving a zero amount is rejected'
);

-- 4. ...and neither attempt changed the booking.
select results_eq(
  $$ select booking_status, advance_paid from public.bookings where id = 'bbbbbbbb-0000-0000-0000-0000000000b1' $$,
  $$ values ('payment_under_review'::text, 0.00::numeric(12,2)) $$,
  'rejected approvals leave the booking unchanged'
);

-- 5. Approving the real amount (3,000, not 50%) works.
select lives_ok(
  $$ select public.approve_payment('bbbbbbbb-0000-0000-0000-0000000000b1', null, 'esewa', null, null, 3000) $$,
  'approving a 3,000 payment succeeds'
);

-- 6. The booking is confirmed with exactly 3,000 paid.
select results_eq(
  $$ select booking_status, advance_paid, remaining_balance, payment_status
     from public.bookings where id = 'bbbbbbbb-0000-0000-0000-0000000000b1' $$,
  $$ values ('confirmed'::text, 3000.00::numeric(12,2), 7000.00::numeric(12,2), 'partial'::text) $$,
  'booking is confirmed with 3,000 paid and 7,000 remaining'
);

-- 7. One eSewa transaction of 3,000 was saved.
select results_eq(
  $$ select amount, payment_method from public.transactions
     where booking_id = 'bbbbbbbb-0000-0000-0000-0000000000b1' $$,
  $$ values (3000.00::numeric(12,2), 'esewa'::text) $$,
  'one 3,000 eSewa transaction was recorded'
);

-- 8. The guest email mentions the real amount, not "50%".
select ok(
  exists (select 1 from public.notification_log
          where booking_id = 'bbbbbbbb-0000-0000-0000-0000000000b1' and channel = 'email'
            and message like '%advance payment of NPR 3000%' and message not like '%50%%'),
  'guest email states the real amount received'
);

-- 9. Approving the same booking twice is rejected (already confirmed).
select throws_like(
  $$ select public.approve_payment('bbbbbbbb-0000-0000-0000-0000000000b1', null, 'esewa', null, null, 1000) $$,
  '%awaiting payment review%',
  'a booking cannot be approved twice'
);

-- 10. A booking with 2,000 already paid: approving 3,000 ADDS to it (5,000),
--     instead of overwriting it as the old version did.
select public.approve_payment('bbbbbbbb-0000-0000-0000-0000000000b2', null, 'cash', null, null, 3000);
select is(
  (select advance_paid from public.bookings where id = 'bbbbbbbb-0000-0000-0000-0000000000b2'),
  5000.00::numeric(12,2),
  'approval adds to an earlier payment instead of overwriting it'
);

-- 11. Old app versions that send no amount still work (50% fallback).
select lives_ok(
  $$ select public.approve_payment('bbbbbbbb-0000-0000-0000-0000000000b3', null, 'bank_transfer', null, null) $$,
  'calling without an amount (older app version) still works'
);
select is(
  (select advance_paid from public.bookings where id = 'bbbbbbbb-0000-0000-0000-0000000000b3'),
  5000.00::numeric(12,2),
  'without an amount it records 50% of the total, as before'
);

select * from finish();
rollback;
