-- ============================================================================
-- Tests: the money rules (prices, cancel, refund)
--
-- Run with:  supabase test db
-- Made-up data only. Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(10);

insert into auth.users (id, email, raw_user_meta_data) values
  ('eeeeeeee-0000-0000-0001-000000000001', 'test-money@example.com', '{}');
insert into public.profiles (id, full_name, username, role, status) values
  ('eeeeeeee-0000-0000-0001-000000000001', 'Money Staff', 'test_money', 'receptionist', 'active');
insert into public.guests (id, full_name, phone) values
  ('eeeeeeee-0000-0000-0001-000000000002', 'Money Guest', '9800000000');
insert into public.rooms (id, room_number, room_type, price) values
  ('eeeeeeee-0000-0000-0001-000000000003', 'T-981', 'Single', 3500),
  ('eeeeeeee-0000-0000-0001-000000000004', 'T-982', 'Double', 3500);

update public.pricing_settings set monthly_rate = 35000 where room_type_key = 'single';
update public.pricing_settings set monthly_rate = 45000 where room_type_key = 'double';

-- ---- Prices --------------------------------------------------------------
select is((select total_amount from public.calculate_booking_price('eeeeeeee-0000-0000-0001-000000000003', current_date + 400, current_date + 403)),
  10500::numeric, '3 nights at 3,500');
select is((select total_amount from public.calculate_booking_price('eeeeeeee-0000-0000-0001-000000000003', current_date + 400, current_date + 435)),
  40833.45::numeric, '35 nights, monthly rate 35,000');
select is((select total_amount from public.calculate_booking_price('eeeeeeee-0000-0000-0001-000000000004', current_date + 400, current_date + 445)),
  67500::numeric, '45 nights, monthly rate 45,000');
select is(round(40833.45 * 0.5, 2), 20416.73, 'the advance of 40,833.45');

-- ---- Cancel and refund ---------------------------------------------------
insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount, advance_paid, payment_status, booking_status) values
  ('eeeeeeee-0000-0000-0001-000000000005', 'eeeeeeee-0000-0000-0001-000000000002', 'eeeeeeee-0000-0000-0001-000000000003',
   current_date + 400, current_date + 404, 20000, 10000, 'partial', 'confirmed'),
  ('eeeeeeee-0000-0000-0001-000000000006', 'eeeeeeee-0000-0000-0001-000000000002', 'eeeeeeee-0000-0000-0001-000000000004',
   current_date + 400, current_date + 404, 20000, 10000, 'partial', 'confirmed');

set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0001-000000000001","role":"authenticated"}';

select results_eq(
  $$ select advance_paid::numeric, remaining_balance::numeric from public.record_refund('eeeeeeee-0000-0000-0001-000000000005', 4000, 'cash') $$,
  $$ values (6000::numeric, 14000::numeric) $$, 'active booking, refund 4,000: the guest owes it again');

select results_eq(
  $$ select advance_paid::numeric, remaining_balance::numeric, booking_status from public.cancel_booking('eeeeeeee-0000-0000-0001-000000000006') $$,
  $$ values (10000::numeric, 0::numeric, 'cancelled'::text) $$, 'cancelled: 10,000 kept, nothing owed');

select throws_like($$ select public.cancel_booking('eeeeeeee-0000-0000-0001-000000000006') $$,
  '%Only confirmed or checked-in%', 'a cancelled booking cannot be cancelled again');

select lives_ok(
  $$ insert into public.bookings (guest_id, room_id, check_in, check_out, total_amount, created_by)
     values ('eeeeeeee-0000-0000-0001-000000000002', 'eeeeeeee-0000-0000-0001-000000000004', current_date + 401, current_date + 403, 7000,
             'eeeeeeee-0000-0000-0001-000000000001') $$, 'the room is free again');

select is((select advance_paid from public.record_refund('eeeeeeee-0000-0000-0001-000000000006', 4000, 'cash')),
  6000::numeric, 'cancelled, then refund 4,000: 6,000 kept');

select throws_like($$ select public.record_refund('eeeeeeee-0000-0000-0001-000000000006', 6000.01, 'cash') $$,
  '%exceeds the amount paid%', 'cannot refund more than the amount paid');

select * from finish();
rollback;
