-- ============================================================================
-- Online booking: phone number must be exactly 10 digits
--
-- Run with:  supabase test db
-- Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(5);

insert into public.rooms (id, room_number, room_type, price) values
  ('ffffffff-0000-0000-0000-000000000001', 'T-P01', 'Standard', 2500);

insert into public.email_otp_verifications (email, code_hash, verification_token, verified, verified_at, expires_at)
values ('phone.test@example.com', 'x', 'phone-token-1', true, now(), now() + interval '10 minutes');

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';

select throws_like(
  $$ select * from public.create_public_booking('ffffffff-0000-0000-0000-000000000001', current_date + 5, current_date + 6, 1,
       'Phone Test', '987635363743', null, null, null, 'phone.test@example.com', 'phone-token-1') $$,
  '%exactly 10 digits%',
  '12-digit phone number is refused'
);

select throws_like(
  $$ select * from public.create_public_booking('ffffffff-0000-0000-0000-000000000001', current_date + 5, current_date + 6, 1,
       'Phone Test', '98123', null, null, null, 'phone.test@example.com', 'phone-token-1') $$,
  '%exactly 10 digits%',
  'too-short phone number is refused'
);

select throws_like(
  $$ select * from public.create_public_booking('ffffffff-0000-0000-0000-000000000001', current_date + 5, current_date + 6, 1,
       'Phone Test', '98abc12345', null, null, null, 'phone.test@example.com', 'phone-token-1') $$,
  '%exactly 10 digits%',
  'phone number with letters is refused'
);

select lives_ok(
  $$ select * from public.create_public_booking('ffffffff-0000-0000-0000-000000000001', current_date + 5, current_date + 6, 1,
       'Phone Test', '+9779812345678', null, null, null, 'phone.test@example.com', 'phone-token-1') $$,
  '+977 followed by 10 digits (what the website sends) is accepted'
);

select lives_ok(
  $$ select * from public.create_public_booking('ffffffff-0000-0000-0000-000000000001', current_date + 7, current_date + 8, 1,
       'Phone Test', '981-234 5678', null, null, null, 'phone.test@example.com', 'phone-token-1') $$,
  '10 digits with spaces or dashes is accepted'
);

reset role;

select * from finish();
rollback;
