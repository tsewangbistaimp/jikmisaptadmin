-- ============================================================================
-- Tests for saving eSewa's answer and confirming bookings (esewa_record_status)
--
-- Run with:  supabase test db
--
-- Checks: only server code can call it; cancelled/failed payments change
-- nothing but their own status; a wrong amount records nothing; a COMPLETE
-- payment records the money once, confirms the booking and queues the email;
-- checking twice never counts twice; a taken room or an expired booking keeps
-- the money but leaves the booking for staff. Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(26);

-- ---- Test data (created as the database owner, so RLS does not apply) ----
insert into auth.users (id, email) values
  ('c0000000-0000-0000-0000-000000000001', 'test-verify-guest@example.com');

insert into public.guests (id, full_name, phone, email, auth_user_id) values
  ('c0000000-0000-0000-0000-0000000000d1', 'Verify Guest', '9811111111',
   'test-verify-guest@example.com', 'c0000000-0000-0000-0000-000000000001'),
  ('c0000000-0000-0000-0000-0000000000d2', 'Other Guest', '9822222222',
   'test-verify-other@example.com', null);

insert into public.rooms (id, room_number, room_type, price) values
  ('c0000000-0000-0000-0000-0000000000a1', 'T-V01', 'Standard', 2500),
  ('c0000000-0000-0000-0000-0000000000a2', 'T-V02', 'Standard', 2500),
  ('c0000000-0000-0000-0000-0000000000a3', 'T-V03', 'Standard', 2500),
  ('c0000000-0000-0000-0000-0000000000a4', 'T-V04', 'Standard', 2500);

-- b1: waiting request, total 10,000 (the happy path)
-- b2: waiting request whose room is taken by b2x (another guest, confirmed)
-- b3: request that already expired
-- b4: waiting request used for the wrong-amount check
insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount, advance_paid,
                             payment_status, booking_status, booking_source) values
  ('c0000000-0000-0000-0000-0000000000b1', 'c0000000-0000-0000-0000-0000000000d1',
   'c0000000-0000-0000-0000-0000000000a1', current_date + 5, current_date + 9, 10000, 0,
   'unpaid', 'pending_approval', 'website'),
  ('c0000000-0000-0000-0000-0000000000b2', 'c0000000-0000-0000-0000-0000000000d1',
   'c0000000-0000-0000-0000-0000000000a2', current_date + 5, current_date + 9, 10000, 0,
   'unpaid', 'pending_approval', 'website'),
  ('c0000000-0000-0000-0000-0000000000e2', 'c0000000-0000-0000-0000-0000000000d2',
   'c0000000-0000-0000-0000-0000000000a2', current_date + 6, current_date + 8, 5000, 0,
   'unpaid', 'confirmed', 'walk_in'),
  ('c0000000-0000-0000-0000-0000000000b3', 'c0000000-0000-0000-0000-0000000000d1',
   'c0000000-0000-0000-0000-0000000000a3', current_date + 5, current_date + 9, 10000, 0,
   'unpaid', 'expired', 'website'),
  ('c0000000-0000-0000-0000-0000000000b4', 'c0000000-0000-0000-0000-0000000000d1',
   'c0000000-0000-0000-0000-0000000000a4', current_date + 5, current_date + 9, 10000, 0,
   'unpaid', 'pending_approval', 'website');

insert into public.esewa_payments (booking_id, guest_id, transaction_uuid, product_code, amount) values
  ('c0000000-0000-0000-0000-0000000000b1', 'c0000000-0000-0000-0000-0000000000d1', 'tx-v-paid',      'EPAYTEST', 5000),
  ('c0000000-0000-0000-0000-0000000000b1', 'c0000000-0000-0000-0000-0000000000d1', 'tx-v-cancelled', 'EPAYTEST', 5000),
  ('c0000000-0000-0000-0000-0000000000b2', 'c0000000-0000-0000-0000-0000000000d1', 'tx-v-room-taken','EPAYTEST', 5000),
  ('c0000000-0000-0000-0000-0000000000b3', 'c0000000-0000-0000-0000-0000000000d1', 'tx-v-expired',   'EPAYTEST', 5000),
  ('c0000000-0000-0000-0000-0000000000b4', 'c0000000-0000-0000-0000-0000000000d1', 'tx-v-wrong-amt', 'EPAYTEST', 5000);

-- ---- 1-2. Browsers cannot call the function directly --------------------
set local role anon;
select throws_ok(
  $$ select * from public.esewa_record_status('tx-v-paid', 'complete', 'REF1', 5000, null) $$,
  '42501', null,
  'a logged-out visitor cannot record an eSewa result'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select * from public.esewa_record_status('tx-v-paid', 'complete', 'REF1', 5000, null) $$,
  '42501', null,
  'a signed-in guest cannot record an eSewa result directly'
);
reset role;

-- ---- From here on we act as the Edge Function (service_role) -----------
set local role service_role;

-- 3-4. Bad input is rejected.
select throws_like(
  $$ select * from public.esewa_record_status('tx-v-paid', 'PAID', 'REF1', 5000, null) $$,
  '%Invalid eSewa status%',
  'an unknown status is rejected'
);
select throws_like(
  $$ select * from public.esewa_record_status('no-such-uuid', 'complete', 'REF1', 5000, null) $$,
  '%not found%',
  'an unknown transaction_uuid is rejected'
);

-- 5. "complete" without eSewa's reference code is rejected.
select throws_like(
  $$ select * from public.esewa_record_status('tx-v-paid', 'complete', null, 5000, null) $$,
  '%needs its transaction code%',
  'a complete payment without a reference code is rejected'
);

-- 6-7. A cancelled payment only saves its status.
select results_eq(
  $$ select outcome from public.esewa_record_status('tx-v-cancelled', 'canceled', null, null, '{"status":"CANCELED"}') $$,
  $$ values ('canceled'::text) $$,
  'a cancelled payment reports canceled'
);
select results_eq(
  $$ select ep.status, b.booking_status, b.advance_paid
     from public.esewa_payments ep join public.bookings b on b.id = ep.booking_id
     where ep.transaction_uuid = 'tx-v-cancelled' $$,
  $$ values ('canceled'::text, 'pending_approval'::text, 0.00::numeric(12,2)) $$,
  'a cancelled payment leaves the booking unchanged'
);

-- 8-9. A wrong amount records nothing and marks the attempt failed.
select results_eq(
  $$ select outcome from public.esewa_record_status('tx-v-wrong-amt', 'complete', 'REF-WRONG', 10, null) $$,
  $$ values ('amount_mismatch'::text) $$,
  'a payment for a different amount is reported as amount_mismatch'
);
select results_eq(
  $$ select ep.status,
            (select count(*) from public.transactions t where t.booking_id = ep.booking_id),
            (select advance_paid from public.bookings b where b.id = ep.booking_id)
     from public.esewa_payments ep where ep.transaction_uuid = 'tx-v-wrong-amt' $$,
  $$ values ('failed'::text, 0::bigint, 0.00::numeric(12,2)) $$,
  'a wrong amount records no money and marks the attempt failed'
);

-- 10. The happy path: COMPLETE confirms the booking and queues an email.
select results_eq(
  $$ select outcome, notification_id is not null
     from public.esewa_record_status('tx-v-paid', 'complete', 'REF-PAID-1', 5000, '{"status":"COMPLETE"}') $$,
  $$ values ('confirmed'::text, true) $$,
  'a complete payment confirms the booking and queues an email'
);

-- 11. Booking is confirmed with 5,000 paid.
select results_eq(
  $$ select booking_status, advance_paid, remaining_balance, payment_status, payment_verified_by_name
     from public.bookings where id = 'c0000000-0000-0000-0000-0000000000b1' $$,
  $$ values ('confirmed'::text, 5000.00::numeric(12,2), 5000.00::numeric(12,2), 'partial'::text,
             'eSewa (automatic)'::text) $$,
  'the booking is confirmed with 5,000 paid and 5,000 remaining'
);

-- 12. Exactly one eSewa transaction of 5,000 was recorded.
select results_eq(
  $$ select amount, payment_method, transaction_type
     from public.transactions where booking_id = 'c0000000-0000-0000-0000-0000000000b1' $$,
  $$ values (5000.00::numeric(12,2), 'esewa'::text, 'advance'::text) $$,
  'one 5,000 eSewa advance transaction was recorded'
);

-- 13. The attempt is complete, linked to that transaction, with eSewa's code.
select results_eq(
  $$ select ep.status, ep.esewa_transaction_code, ep.verified_at is not null,
            ep.transaction_id = (select id from public.transactions
                                 where booking_id = 'c0000000-0000-0000-0000-0000000000b1')
     from public.esewa_payments ep where ep.transaction_uuid = 'tx-v-paid' $$,
  $$ values ('complete'::text, 'REF-PAID-1'::text, true, true) $$,
  'the attempt is complete and linked to the transaction'
);

-- 14. The guest email is queued with the right address and amount.
select ok(
  exists (select 1 from public.notification_log
          where booking_id = 'c0000000-0000-0000-0000-0000000000b1' and channel = 'email'
            and status = 'pending' and recipient = 'test-verify-guest@example.com'
            and message like '%eSewa payment of NPR 5000.00%' and message like '%REF-PAID-1%'),
  'the confirmation email is queued for the guest with the amount and reference'
);

-- 15-17. Checking the same payment again never counts it twice.
select results_eq(
  $$ select outcome, notification_id is null
     from public.esewa_record_status('tx-v-paid', 'complete', 'REF-PAID-1', 5000, null) $$,
  $$ values ('already_complete'::text, true) $$,
  'checking the same payment again reports already_complete'
);
select is(
  (select count(*) from public.transactions where booking_id = 'c0000000-0000-0000-0000-0000000000b1'),
  1::bigint,
  'a second check does not add a second transaction'
);
select is(
  (select advance_paid from public.bookings where id = 'c0000000-0000-0000-0000-0000000000b1'),
  5000.00::numeric(12,2),
  'a second check does not change the amount paid'
);

-- 18. A late "pending" answer cannot undo a completed payment.
select results_eq(
  $$ select outcome from public.esewa_record_status('tx-v-paid', 'pending', null, null, null) $$,
  $$ values ('already_complete'::text) $$,
  'a later pending answer does not change a completed payment'
);

-- 19-20. The same eSewa reference code cannot be used for another attempt,
--        and nothing from that attempt is kept.
select throws_ok(
  $$ select * from public.esewa_record_status('tx-v-room-taken', 'complete', 'REF-PAID-1', 5000, null) $$,
  '23505', null,
  'the same eSewa reference code cannot complete a second attempt'
);
select is(
  (select count(*) from public.transactions where booking_id = 'c0000000-0000-0000-0000-0000000000b2'),
  0::bigint,
  'the rejected duplicate left no transaction behind'
);

-- 21-23. Room taken meanwhile: money recorded, booking NOT confirmed, staff note.
select results_eq(
  $$ select outcome, notification_id is null
     from public.esewa_record_status('tx-v-room-taken', 'complete', 'REF-ROOM-2', 5000, null) $$,
  $$ values ('paid_room_unavailable'::text, true) $$,
  'a payment for a room taken meanwhile reports paid_room_unavailable and sends no email'
);
select results_eq(
  $$ select booking_status, advance_paid from public.bookings
     where id = 'c0000000-0000-0000-0000-0000000000b2' $$,
  $$ values ('pending_approval'::text, 5000.00::numeric(12,2)) $$,
  'the money is recorded but the booking stays unconfirmed'
);
select ok(
  (select admin_notes like '%refund or move the guest%' from public.bookings
   where id = 'c0000000-0000-0000-0000-0000000000b2'),
  'staff get a note to refund or move the guest'
);

-- 24-25. Expired booking: money recorded, booking stays expired, staff note.
select results_eq(
  $$ select outcome from public.esewa_record_status('tx-v-expired', 'complete', 'REF-EXP-3', 5000, null) $$,
  $$ values ('paid_needs_staff'::text) $$,
  'a payment on an expired booking reports paid_needs_staff'
);
select results_eq(
  $$ select booking_status, advance_paid, admin_notes like '%became expired%'
     from public.bookings where id = 'c0000000-0000-0000-0000-0000000000b3' $$,
  $$ values ('expired'::text, 5000.00::numeric(12,2), true) $$,
  'the expired booking keeps its status, records the money and gets a staff note'
);

-- 26. The other guest's confirmed booking was never touched.
select results_eq(
  $$ select booking_status, advance_paid from public.bookings
     where id = 'c0000000-0000-0000-0000-0000000000e2' $$,
  $$ values ('confirmed'::text, 0.00::numeric(12,2)) $$,
  'the other confirmed booking for that room is unchanged'
);

reset role;

select * from finish();
rollback;
