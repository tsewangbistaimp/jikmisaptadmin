-- ============================================================================
-- Tests: extra service items update the booking total on the server
--
-- Run with:  supabase test db
-- Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(12);

-- ---- Test data -----------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('dddddddd-0000-0000-0000-000000000001', 'test-items-admin@example.com',
   '{"full_name":"Items Admin","username":"test_items_admin","role":"admin"}'),
  ('dddddddd-0000-0000-0000-000000000002', 'test-items-rec@example.com',
   '{"full_name":"Items Receptionist","username":"test_items_rec","role":"receptionist"}');

-- Staff profiles are created by the admin-create-user Edge Function (no
-- trigger any more), so the tests add them directly.
insert into public.profiles (id, full_name, username, role, status) values
  ('dddddddd-0000-0000-0000-000000000001', 'Items Admin', 'test_items_admin', 'admin', 'active'),
  ('dddddddd-0000-0000-0000-000000000002', 'Items Receptionist', 'test_items_rec', 'receptionist', 'active');

insert into public.guests (id, full_name, phone)
values ('dddddddd-0000-0000-0000-000000000003', 'Items Guest', '9844444444');

insert into public.rooms (id, room_number, room_type, price)
values ('dddddddd-0000-0000-0000-000000000004', 'T-981', 'Standard', 2500);

insert into public.services (id, name, price, status) values
  ('dddddddd-0000-0000-0000-0000000000e1', 'Test Breakfast', 250, 'active'),
  ('dddddddd-0000-0000-0000-0000000000e2', 'Test Old Service', 999, 'inactive');

-- Booking: total 5,000, fully paid.
insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount, advance_paid,
                             payment_status, booking_status)
values ('dddddddd-0000-0000-0000-000000000005', 'dddddddd-0000-0000-0000-000000000003',
        'dddddddd-0000-0000-0000-000000000004', current_date + 40, current_date + 42, 5000, 5000,
        'paid', 'confirmed');

-- ---- As the receptionist ---------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000002","role":"authenticated"}';

-- 1. A catalog item uses the price list (250), whatever the browser sends.
select is(
  (public.add_booking_service_item('dddddddd-0000-0000-0000-000000000005',
     'dddddddd-0000-0000-0000-0000000000e1', 'Fake', 1, 1) ->> 'total_amount')::numeric,
  5250::numeric,
  'catalog item adds the price-list price (250), not a browser price'
);

-- 2. The saved item has the price-list name and price.
select results_eq(
  $$ select name, unit_price from public.booking_services
     where booking_id = 'dddddddd-0000-0000-0000-000000000005' $$,
  $$ values ('Test Breakfast'::text, 250.00::numeric(12,2)) $$,
  'saved item uses the price-list name and price'
);

-- 3. The booking total and payment status were updated by the server.
select results_eq(
  $$ select total_amount, remaining_balance, payment_status
     from public.bookings where id = 'dddddddd-0000-0000-0000-000000000005' $$,
  $$ values (5250.00::numeric(12,2), 250.00::numeric(12,2), 'partial'::text) $$,
  'total is 5,250, 250 is owed, and a paid booking becomes partial'
);

-- 4. A custom item (2 x 300) adds 600.
select is(
  (public.add_booking_service_item('dddddddd-0000-0000-0000-000000000005',
     null, 'Extra towels', 300, 2) ->> 'total_amount')::numeric,
  5850::numeric,
  'custom item 2 x 300 adds 600 to the total'
);

-- 5. An inactive service cannot be added.
select throws_like(
  $$ select public.add_booking_service_item('dddddddd-0000-0000-0000-000000000005',
       'dddddddd-0000-0000-0000-0000000000e2') $$,
  '%not available%',
  'an inactive service cannot be added'
);

-- 6. A negative custom price is rejected.
select throws_like(
  $$ select public.add_booking_service_item('dddddddd-0000-0000-0000-000000000005', null, 'Bad', -50, 1) $$,
  '%valid price%',
  'a negative price is rejected'
);

-- 7. A receptionist cannot remove items (admin-only, same as before).
select throws_like(
  $$ select public.remove_booking_service_item(
       (select id from public.booking_services where name = 'Extra towels')) $$,
  '%Only an admin%',
  'a receptionist cannot remove an item'
);

-- ---- As the admin ----------------------------------------------------------
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';

-- 8. Removing the towels (600) brings the total back to 5,250.
select is(
  (public.remove_booking_service_item(
     (select id from public.booking_services where name = 'Extra towels')) ->> 'total_amount')::numeric,
  5250::numeric,
  'admin removes a 600 item and the total goes back to 5,250'
);

-- 9. The removed item is gone.
select is_empty(
  $$ select 1 from public.booking_services where name = 'Extra towels' $$,
  'the removed item is deleted'
);

-- 10. Removing breakfast brings it back to 5,000, fully paid again.
select public.remove_booking_service_item(
  (select id from public.booking_services where name = 'Test Breakfast'));
select results_eq(
  $$ select total_amount, payment_status from public.bookings
     where id = 'dddddddd-0000-0000-0000-000000000005' $$,
  $$ values (5000.00::numeric(12,2), 'paid'::text) $$,
  'after removing all items the booking is 5,000 and paid again'
);

-- 11. An item can't be removed if the total would drop below what was paid.
reset role;
update public.bookings set total_amount = 5300 where id = 'dddddddd-0000-0000-0000-000000000005';
insert into public.booking_services (booking_id, name, unit_price, quantity)
values ('dddddddd-0000-0000-0000-000000000005', 'Paid Item', 400, 1);
set local role authenticated;
select throws_like(
  $$ select public.remove_booking_service_item(
       (select id from public.booking_services where name = 'Paid Item')) $$,
  '%below the amount already paid%',
  'removing an item cannot drop the total below the amount paid'
);

-- 12. A logged-out visitor cannot add items.
reset role;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_like(
  $$ select public.add_booking_service_item('dddddddd-0000-0000-0000-000000000005', null, 'X', 1, 1) $$,
  '%Not authorized%',
  'a logged-out visitor cannot add items'
);

select * from finish();
rollback;
