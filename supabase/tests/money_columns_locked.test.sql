-- ============================================================================
-- Tests: money columns are locked against direct browser writes
--
-- Run with:  supabase test db
-- Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(14);

-- ---- Test data -----------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'test-lock-admin@example.com', '{}'),
  ('eeeeeeee-0000-0000-0000-000000000002', 'test-lock-rec@example.com', '{}');

insert into public.profiles (id, full_name, username, role, status) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'Lock Admin', 'test_lock_admin', 'admin', 'active'),
  ('eeeeeeee-0000-0000-0000-000000000002', 'Lock Receptionist', 'test_lock_rec', 'receptionist', 'active');

insert into public.guests (id, full_name, phone)
values ('eeeeeeee-0000-0000-0000-000000000003', 'Lock Guest', '9855555555');

insert into public.rooms (id, room_number, room_type, price) values
  ('eeeeeeee-0000-0000-0000-000000000004', 'T-991', 'Standard', 2500),
  ('eeeeeeee-0000-0000-0000-000000000006', 'T-992', 'Standard', 2500);

-- Booking created by the receptionist: total 10,000, 4,000 paid.
insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount, advance_paid,
                             payment_status, booking_status, created_by)
values ('eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000003',
        'eeeeeeee-0000-0000-0000-000000000004', current_date + 50, current_date + 54, 10000, 4000,
        'partial', 'confirmed', 'eeeeeeee-0000-0000-0000-000000000002');

-- ---- As the receptionist (a normal browser request) ------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';

-- 1. Cannot set the paid amount directly.
select throws_like(
  $$ update public.bookings set advance_paid = 10000 where id = 'eeeeeeee-0000-0000-0000-000000000005' $$,
  '%can only be changed by recording a payment%',
  'browser cannot change advance_paid directly'
);

-- 2. Cannot set the payment status directly.
select throws_like(
  $$ update public.bookings set payment_status = 'paid' where id = 'eeeeeeee-0000-0000-0000-000000000005' $$,
  '%set automatically%',
  'browser cannot change payment_status directly'
);

-- 3. Cannot lower the total below what was paid.
select throws_like(
  $$ update public.bookings set total_amount = 3000 where id = 'eeeeeeee-0000-0000-0000-000000000005' $$,
  '%less than the amount already paid%',
  'browser cannot set the total below the amount paid'
);

-- 4. Can still edit the total (Edit Booking)...
select lives_ok(
  $$ update public.bookings set total_amount = 4000, notes = 'discount given'
     where id = 'eeeeeeee-0000-0000-0000-000000000005' $$,
  'browser can still edit the total (Edit Booking)'
);

-- 5. ...and payment_status is recalculated by the database (4,000 of 4,000 = paid).
select is(
  (select payment_status from public.bookings where id = 'eeeeeeee-0000-0000-0000-000000000005'),
  'paid',
  'payment_status is recalculated when the total changes'
);

-- 6. Other fields (like checking out) still work.
select lives_ok(
  $$ update public.bookings set booking_status = 'checked_in' where id = 'eeeeeeee-0000-0000-0000-000000000005' $$,
  'browser can still change booking status'
);

-- 7. A new booking that claims to be paid is refused.
select throws_like(
  $$ insert into public.bookings (guest_id, room_id, check_in, check_out, total_amount, advance_paid, payment_status, created_by)
     values ('eeeeeeee-0000-0000-0000-000000000003', 'eeeeeeee-0000-0000-0000-000000000006',
             current_date + 60, current_date + 62, 5000, 5000, 'paid', 'eeeeeeee-0000-0000-0000-000000000002') $$,
  '%must start unpaid%',
  'browser cannot create a booking that is already paid'
);

-- 8. A normal unpaid new booking is fine (what New Booking does).
select lives_ok(
  $$ insert into public.bookings (guest_id, room_id, check_in, check_out, total_amount, advance_paid, payment_status, created_by)
     values ('eeeeeeee-0000-0000-0000-000000000003', 'eeeeeeee-0000-0000-0000-000000000006',
             current_date + 60, current_date + 62, 5000, 0, 'unpaid', 'eeeeeeee-0000-0000-0000-000000000002') $$,
  'browser can create an unpaid booking'
);

-- 9. Cannot add a fake payment directly.
select throws_like(
  $$ insert into public.transactions (booking_id, amount, payment_method, transaction_type)
     values ('eeeeeeee-0000-0000-0000-000000000005', 99999, 'cash', 'final') $$,
  '%row-level security%',
  'browser cannot insert a payment directly'
);

-- ---- Server functions still work ---------------------------------------------
-- 10. A refund through record_refund() still updates the paid amount.
select lives_ok(
  $$ select public.record_refund('eeeeeeee-0000-0000-0000-000000000005', 1000, 'cash', 'test refund') $$,
  'record_refund still works'
);

-- 11. A payment through record_payment() still works.
select lives_ok(
  $$ select public.record_payment('eeeeeeee-0000-0000-0000-000000000005', 1000, 'esewa', 'test payment') $$,
  'record_payment still works'
);

select results_eq(
  $$ select advance_paid, payment_status from public.bookings where id = 'eeeeeeee-0000-0000-0000-000000000005' $$,
  $$ values (4000.00::numeric(12,2), 'paid'::text) $$,
  'after refund 1,000 and payment 1,000 the booking is 4,000 paid'
);

-- ---- As the admin ----------------------------------------------------------
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';

-- 13. Even an admin cannot edit a payment row directly (no rows change).
select is_empty(
  $$ update public.transactions set amount = 1 where booking_id = 'eeeeeeee-0000-0000-0000-000000000005' returning id $$,
  'admin cannot edit a payment row directly'
);

-- 14. ...or delete one.
select is_empty(
  $$ delete from public.transactions where booking_id = 'eeeeeeee-0000-0000-0000-000000000005' returning id $$,
  'admin cannot delete a payment row directly'
);

select * from finish();
rollback;
