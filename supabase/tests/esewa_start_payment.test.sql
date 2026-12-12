-- ============================================================================
-- Tests for starting an eSewa payment (esewa_start_payment)
--
-- Run with:  supabase test db
--
-- Checks that only server code can call it, that only the Google-signed-in
-- owner of a waiting website booking can start a payment, and that the amount
-- is always worked out by the database (50% or full). Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(18);

-- ---- Test data (created as the database owner, so RLS does not apply) ----
insert into auth.users (id, email) values
  ('f0000000-0000-0000-0000-000000000001', 'test-pay-owner@example.com'),
  ('f0000000-0000-0000-0000-000000000002', 'test-pay-other@example.com');

-- ...d1: Google guest who owns the bookings. ...d2: a guest with no login.
insert into public.guests (id, full_name, phone, email, auth_user_id) values
  ('f0000000-0000-0000-0000-0000000000d1', 'Owner Guest', '9811111111',
   'test-pay-owner@example.com', 'f0000000-0000-0000-0000-000000000001'),
  ('f0000000-0000-0000-0000-0000000000d2', 'Email-code Guest', '9822222222',
   'test-pay-nologin@example.com', null);

insert into public.rooms (id, room_number, room_type, price) values
  ('f0000000-0000-0000-0000-0000000000a1', 'T-P01', 'Standard', 2500),
  ('f0000000-0000-0000-0000-0000000000a2', 'T-P02', 'Standard', 2500),
  ('f0000000-0000-0000-0000-0000000000a3', 'T-P03', 'Standard', 2500),
  ('f0000000-0000-0000-0000-0000000000a4', 'T-P04', 'Standard', 2500),
  ('f0000000-0000-0000-0000-0000000000a5', 'T-P05', 'Standard', 2500),
  ('f0000000-0000-0000-0000-0000000000a6', 'T-P06', 'Standard', 2500);

-- b1: waiting request, total 10,000          (owner)
-- b2: waiting request, odd total 2,501       (owner)
-- b3: already confirmed                      (owner)
-- b4: waiting, but 1,000 already paid        (owner)
-- b5: waiting, but check-in date has passed  (owner)
-- b6: waiting request of the no-login guest
insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount, advance_paid,
                             payment_status, booking_status, booking_source) values
  ('f0000000-0000-0000-0000-0000000000b1', 'f0000000-0000-0000-0000-0000000000d1',
   'f0000000-0000-0000-0000-0000000000a1', current_date + 5, current_date + 9, 10000, 0,
   'unpaid', 'pending_approval', 'website'),
  ('f0000000-0000-0000-0000-0000000000b2', 'f0000000-0000-0000-0000-0000000000d1',
   'f0000000-0000-0000-0000-0000000000a2', current_date + 5, current_date + 6, 2501, 0,
   'unpaid', 'payment_under_review', 'website'),
  ('f0000000-0000-0000-0000-0000000000b3', 'f0000000-0000-0000-0000-0000000000d1',
   'f0000000-0000-0000-0000-0000000000a3', current_date + 5, current_date + 9, 10000, 0,
   'unpaid', 'confirmed', 'website'),
  ('f0000000-0000-0000-0000-0000000000b4', 'f0000000-0000-0000-0000-0000000000d1',
   'f0000000-0000-0000-0000-0000000000a4', current_date + 5, current_date + 9, 10000, 1000,
   'partial', 'pending_approval', 'website'),
  ('f0000000-0000-0000-0000-0000000000b5', 'f0000000-0000-0000-0000-0000000000d1',
   'f0000000-0000-0000-0000-0000000000a5', current_date - 2, current_date + 3, 10000, 0,
   'unpaid', 'pending_approval', 'website'),
  ('f0000000-0000-0000-0000-0000000000b6', 'f0000000-0000-0000-0000-0000000000d2',
   'f0000000-0000-0000-0000-0000000000a6', current_date + 5, current_date + 9, 10000, 0,
   'unpaid', 'pending_approval', 'website');

-- ---- 1-2. Browsers cannot call the function directly --------------------
set local role anon;
select throws_ok(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b1', 'half', 'EPAYTEST') $$,
  '42501', null,
  'a logged-out visitor cannot call esewa_start_payment'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"f0000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b1', 'half', 'EPAYTEST') $$,
  '42501', null,
  'a signed-in guest cannot call esewa_start_payment directly'
);
reset role;

-- ---- From here on we act as the Edge Function (service_role) -----------
set local role service_role;

-- 3. Someone else's login cannot start a payment for this booking.
select throws_like(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000002',
       'f0000000-0000-0000-0000-0000000000b1', 'half', 'EPAYTEST') $$,
  '%Booking not found%',
  'a different guest cannot pay for this booking'
);

-- 4. A booking of a guest who has no Google login cannot be paid here.
select throws_like(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b6', 'half', 'EPAYTEST') $$,
  '%Booking not found%',
  'a booking without a linked Google login cannot be paid'
);

-- 5. No login id at all is rejected.
select throws_like(
  $$ select * from public.esewa_start_payment(null,
       'f0000000-0000-0000-0000-0000000000b1', 'half', 'EPAYTEST') $$,
  '%sign in with Google%',
  'a missing login is rejected'
);

-- 6. Only "half" or "full" are accepted.
select throws_like(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b1', '25%', 'EPAYTEST') $$,
  '%half or full%',
  'an option other than half or full is rejected'
);

-- 7. A booking id that does not exist is rejected.
select throws_like(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000ff', 'half', 'EPAYTEST') $$,
  '%Booking not found%',
  'an unknown booking is rejected'
);

-- 8. "half" of 10,000 is exactly 5,000.00, decided by the database.
select results_eq(
  $$ select amount from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b1', 'half', 'EPAYTEST') $$,
  $$ values ('5000.00'::text) $$,
  'half of a 10,000 booking is 5000.00'
);

-- 9. The attempt was saved as initiated, with product code and booking number.
select results_eq(
  $$ select status, amount, product_code, booking_number is not null
     from public.esewa_payments where booking_id = 'f0000000-0000-0000-0000-0000000000b1' $$,
  $$ values ('initiated'::text, 5000.00::numeric(12,2), 'EPAYTEST'::text, true) $$,
  'the attempt is saved as initiated with the right amount'
);

-- 10. "full" is the whole total.
select results_eq(
  $$ select amount from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b1', 'full', 'EPAYTEST') $$,
  $$ values ('10000.00'::text) $$,
  'full payment of a 10,000 booking is 10000.00'
);

-- 11. Each attempt gets its own transaction_uuid.
select is(
  (select count(distinct transaction_uuid) from public.esewa_payments
   where booking_id = 'f0000000-0000-0000-0000-0000000000b1'),
  2::bigint,
  'two attempts get two different transaction_uuids'
);

-- 12. Half of an odd total is rounded to 2 decimals (2,501 -> 1,250.50).
select results_eq(
  $$ select amount from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b2', 'half', 'EPAYTEST') $$,
  $$ values ('1250.50'::text) $$,
  'half of 2,501 is 1250.50'
);

-- 13. A confirmed booking is not waiting for an advance.
select throws_like(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b3', 'half', 'EPAYTEST') $$,
  '%not waiting for an advance payment%',
  'a confirmed booking cannot start an advance payment'
);

-- 14. A booking with money already received cannot start another payment.
select throws_like(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b4', 'half', 'EPAYTEST') $$,
  '%already been received%',
  'a booking with a payment already recorded is rejected'
);

-- 15. A completed eSewa payment also blocks a new one.
update public.esewa_payments
set status = 'complete', esewa_transaction_code = 'TEST01', verified_at = now()
where booking_id = 'f0000000-0000-0000-0000-0000000000b2';
select throws_like(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b2', 'full', 'EPAYTEST') $$,
  '%already been received%',
  'a booking with a completed eSewa payment is rejected'
);

-- 16. A booking whose check-in date has passed is rejected.
select throws_like(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b5', 'half', 'EPAYTEST') $$,
  '%check-in date has already passed%',
  'a booking past its check-in date is rejected'
);

-- 17. A missing product code is rejected.
select throws_like(
  $$ select * from public.esewa_start_payment('f0000000-0000-0000-0000-000000000001',
       'f0000000-0000-0000-0000-0000000000b1', 'half', '  ') $$,
  '%product code%',
  'a missing eSewa product code is rejected'
);

-- 18. None of the rejected calls changed any booking.
select is(
  (select count(*) from public.bookings
   where id::text like 'f0000000-%' and (advance_paid <> case when id = 'f0000000-0000-0000-0000-0000000000b4' then 1000 else 0 end
                                         or booking_status not in ('pending_approval', 'payment_under_review', 'confirmed'))),
  0::bigint,
  'starting payments never changes the bookings themselves'
);

reset role;

select * from finish();
rollback;
