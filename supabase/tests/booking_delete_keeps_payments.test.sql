-- ============================================================================
-- Tests: deleting a booking keeps its payment history
--
-- Run with:  supabase test db
-- Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(7);

-- ---- Test data -----------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('cccccccc-0000-0000-0000-000000000001', 'test-delete-admin@example.com',
   '{"full_name":"Delete Admin","username":"test_delete_admin","role":"admin"}'),
  ('cccccccc-0000-0000-0000-000000000002', 'test-delete-rec@example.com',
   '{"full_name":"Delete Receptionist","username":"test_delete_rec","role":"receptionist"}');

-- Staff profiles are created by the admin-create-user Edge Function (no
-- trigger any more), so the tests add them directly.
insert into public.profiles (id, full_name, username, role, status) values
  ('cccccccc-0000-0000-0000-000000000001', 'Delete Admin', 'test_delete_admin', 'admin', 'active'),
  ('cccccccc-0000-0000-0000-000000000002', 'Delete Receptionist', 'test_delete_rec', 'receptionist', 'active');

insert into public.guests (id, full_name, phone)
values ('cccccccc-0000-0000-0000-000000000003', 'Delete Test Guest', '9833333333');

insert into public.rooms (id, room_number, room_type, price)
values ('cccccccc-0000-0000-0000-000000000004', 'T-971', 'Standard', 2500);

insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount, advance_paid,
                             payment_status, booking_status)
values ('cccccccc-0000-0000-0000-000000000005', 'cccccccc-0000-0000-0000-000000000003',
        'cccccccc-0000-0000-0000-000000000004', current_date + 30, current_date + 33, 9000, 0,
        'unpaid', 'confirmed');

-- ---- Record a payment as the receptionist ---------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000002","role":"authenticated"}';
select public.record_payment('cccccccc-0000-0000-0000-000000000005', 4000, 'cash', 'Test payment');

-- 1. The new payment automatically remembers its booking number.
select is(
  (select booking_number from public.transactions where booking_id = 'cccccccc-0000-0000-0000-000000000005'),
  (select booking_number from public.bookings where id = 'cccccccc-0000-0000-0000-000000000005'),
  'a new payment stores its booking number'
);

-- 2. A receptionist still cannot delete a booking directly (unchanged rule).
select is_empty(
  $$ delete from public.bookings where id = 'cccccccc-0000-0000-0000-000000000005' returning id $$,
  'receptionist cannot delete a booking directly'
);

-- ---- Delete the booking as the admin --------------------------------------
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000001","role":"authenticated"}';

-- 3. The admin can still delete the booking.
select isnt_empty(
  $$ delete from public.bookings where id = 'cccccccc-0000-0000-0000-000000000005' returning id $$,
  'admin can still delete a booking'
);

reset role;

-- 4. The booking is gone...
select is_empty(
  $$ select 1 from public.bookings where id = 'cccccccc-0000-0000-0000-000000000005' $$,
  'the booking is deleted'
);

-- 5. ...but its 4,000 payment is still there.
select results_eq(
  $$ select amount, payment_method from public.transactions
     where guest_id = 'cccccccc-0000-0000-0000-000000000003' $$,
  $$ values (4000.00::numeric(12,2), 'cash'::text) $$,
  'the payment is kept after the booking is deleted'
);

-- 6. The kept payment has no booking link, but still shows the booking number.
select ok(
  (select booking_id is null and booking_number like 'JK-%'
   from public.transactions where guest_id = 'cccccccc-0000-0000-0000-000000000003'),
  'kept payment has an empty booking link but still shows the booking number'
);

-- 7. The foreign key is now ON DELETE SET NULL (confdeltype ''n'').
select is(
  (select confdeltype::text from pg_constraint
   where conrelid = 'public.transactions'::regclass and conname = 'transactions_booking_id_fkey'),
  'n',
  'transactions.booking_id uses ON DELETE SET NULL'
);

select * from finish();
rollback;
