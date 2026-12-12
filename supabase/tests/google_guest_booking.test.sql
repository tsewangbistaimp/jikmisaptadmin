-- ============================================================================
-- Tests for Google sign-in guest booking (database part)
--
-- Run with:  supabase test db
--
-- Simulates guests who signed in with Google (a row in auth.users plus a
-- 'google' row in auth.identities, which Supabase creates after checking
-- Google's token) and checks create_public_booking():
--   - takes the email from the server, never from the browser,
--   - only trusts emails Google marked as verified,
--   - reuses/links the existing guest instead of making duplicates,
--   - still works the old way (6-digit code) for typed emails.
-- Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(18);

-- ---- Test data (as the database owner, so RLS does not apply) --------------

-- Google guest whose email Google verified.
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'google.guest@example.com', now(),
   '{"provider":"google","providers":["google"]}');
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at) values
  ('google-sub-1', 'eeeeeeee-0000-0000-0000-000000000001',
   '{"sub":"google-sub-1","email":"google.guest@example.com","email_verified":true,"full_name":"Google Guest"}',
   'google', now(), now(), now());

-- Google login whose email Google did NOT verify.
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('eeeeeeee-0000-0000-0000-000000000002', 'unverified@example.com', now(),
   '{"provider":"google","providers":["google"]}');
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at) values
  ('google-sub-2', 'eeeeeeee-0000-0000-0000-000000000002',
   '{"sub":"google-sub-2","email":"unverified@example.com","email_verified":false}',
   'google', now(), now(), now());

-- An older guest record (from before Google sign-in) with the same email.
insert into public.guests (id, full_name, phone, email, created_at)
values ('eeeeeeee-0000-0000-0000-000000000010', 'Old Name', '9800000001', 'Google.Guest@example.com', now() - interval '30 days');

insert into public.rooms (id, room_number, room_type, price) values
  ('eeeeeeee-0000-0000-0000-000000000021', 'T-G01', 'Standard', 2500),
  ('eeeeeeee-0000-0000-0000-000000000022', 'T-G02', 'Standard', 2500),
  ('eeeeeeee-0000-0000-0000-000000000023', 'T-G03', 'Standard', 2500);

-- A valid 6-digit-code verification for a typed-email guest.
insert into public.email_otp_verifications (email, code_hash, verification_token, verified, verified_at, expires_at)
values ('typed.guest@example.com', 'x', 'test-token-123', true, now(), now() + interval '10 minutes');

-- 1. New column exists.
select has_column('public', 'guests', 'auth_user_id', 'guests.auth_user_id exists');

-- 1b. A Google guest signing in (Supabase updates last_sign_in_at) works,
--     and is not written into the staff Login History.
select lives_ok(
  $$ update auth.users set last_sign_in_at = now() where id = 'eeeeeeee-0000-0000-0000-000000000001' $$,
  'Google guest sign-in does not fail'
);
select is(
  (select count(*)::int from public.audit_logs
   where action = 'login' and details ->> 'email' = 'google.guest@example.com'),
  0,
  'guest sign-in is not added to the staff Login History'
);

-- ---- Signed in as the verified Google guest ---------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';

-- 2. Signed-in guests can see rooms (this used to return nothing).
select ok(
  (select count(*) from public.rooms where id = 'eeeeeeee-0000-0000-0000-000000000021') = 1,
  'signed-in guest can see the room list'
);

-- 3. But still cannot read guest records.
select is(
  (select count(*)::int from public.guests),
  0,
  'signed-in guest still cannot read guest records'
);

-- 4. Booking works with NO 6-digit code, and a fake email from the browser is ignored.
select lives_ok(
  $$ select * from public.create_public_booking(
       'eeeeeeee-0000-0000-0000-000000000021', current_date + 10, current_date + 12, 2,
       'Google Guest', '9811111111', null, null, null,
       'someone-else@example.com', null) $$,
  'Google guest can book without the 6-digit code'
);

reset role;

-- 5. The booking used the Google email, not the one the browser sent.
select is(
  (select g.email from public.bookings b join public.guests g on g.id = b.guest_id
   where b.room_id = 'eeeeeeee-0000-0000-0000-000000000021'),
  'google.guest@example.com',
  'booking uses the email from Google, not the browser'
);

-- 6. It reused and linked the older guest record with the same email.
select is(
  (select guest_id from public.bookings where room_id = 'eeeeeeee-0000-0000-0000-000000000021'),
  'eeeeeeee-0000-0000-0000-000000000010'::uuid,
  'existing guest with the same email is reused'
);
select is(
  (select auth_user_id from public.guests where id = 'eeeeeeee-0000-0000-0000-000000000010'),
  'eeeeeeee-0000-0000-0000-000000000001'::uuid,
  'existing guest is now linked to the Google account'
);

-- 7. Name and phone were updated to what the guest typed this time.
select is(
  (select full_name || ' / ' || phone from public.guests where id = 'eeeeeeee-0000-0000-0000-000000000010'),
  'Google Guest / 9811111111',
  'guest name and phone are updated to the latest booking'
);

-- 8. The booking is marked email-verified and is waiting for approval.
select is(
  (select email_verified::text || ' / ' || booking_status from public.bookings
   where room_id = 'eeeeeeee-0000-0000-0000-000000000021'),
  'true / pending_approval',
  'Google booking is email-verified and pending approval'
);

-- ---- A second booking by the same Google guest ------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ select * from public.create_public_booking(
       'eeeeeeee-0000-0000-0000-000000000022', current_date + 20, current_date + 21, 1,
       'Google Guest', '9811111111') $$,
  'Google guest can book a second time'
);
reset role;

-- 9. Still exactly one guest record for that email (no duplicates).
select is(
  (select count(*)::int from public.guests where lower(email) = 'google.guest@example.com'),
  1,
  'no duplicate guest record for a returning Google guest'
);

-- ---- Google login whose email is NOT verified --------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';

-- 10. Not trusted: falls back to needing the 6-digit code.
select throws_like(
  $$ select * from public.create_public_booking(
       'eeeeeeee-0000-0000-0000-000000000023', current_date + 10, current_date + 11, 1,
       'Unverified Person', '9822222222', null, null, null,
       'unverified@example.com', null) $$,
  '%verify your email%',
  'Google email that is not verified is not trusted'
);
reset role;

-- ---- Not signed in (the current website, unchanged) -------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';

-- 11. Without a code: refused, as before.
select throws_like(
  $$ select * from public.create_public_booking(
       'eeeeeeee-0000-0000-0000-000000000023', current_date + 10, current_date + 11, 1,
       'Typed Guest', '9833333333', null, null, null,
       'google.guest@example.com', null) $$,
  '%verify your email%',
  'anonymous booking without a code is still refused'
);

-- 12. With a valid code: works, as before.
select lives_ok(
  $$ select * from public.create_public_booking(
       'eeeeeeee-0000-0000-0000-000000000023', current_date + 10, current_date + 11, 1,
       'Typed Guest', '9833333333', null, null, null,
       'typed.guest@example.com', 'test-token-123') $$,
  'typed-email booking with a valid code still works'
);

-- 13. Anonymous visitors can still see rooms.
select ok(
  (select count(*) from public.rooms where id = 'eeeeeeee-0000-0000-0000-000000000023') = 1,
  'anonymous visitor can still see the room list'
);
reset role;

-- 14. The typed-email guest is a new, unlinked guest record.
select is(
  (select auth_user_id::text from public.guests where email = 'typed.guest@example.com'),
  null,
  'typed-email guest is not linked to any login'
);

select * from finish();
rollback;
