-- ============================================================================
-- Tests for the WhatsApp database changes (20261213030000_whatsapp_notifications)
--
-- Run with:  supabase test db
--
-- Checks guest consent (starts as "no", date filled by the database), the
-- duplicate-message guard, the new template names and delivery statuses,
-- that staff can still only READ notification_log, and that the invoices
-- bucket is private. Everything is rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(22);

-- ---- Test data (created as the database owner, so RLS does not apply) ----
insert into auth.users (id, email) values
  ('77777777-0000-0000-0000-000000000001', 'test-wa-staff@example.com'),
  ('77777777-0000-0000-0000-000000000003', 'test-wa-guest@example.com');

insert into public.profiles (id, full_name, username, role, status) values
  ('77777777-0000-0000-0000-000000000001', 'WA Receptionist', 'test_wa_rec', 'receptionist', 'active');

insert into public.guests (id, full_name, phone)
values ('77777777-0000-0000-0000-000000000002', 'WA Guest', '9812345678');

insert into public.rooms (id, room_number, room_type, price)
values ('77777777-0000-0000-0000-0000000000a1', 'T-W01', 'Standard', 2500);

insert into public.bookings (id, guest_id, room_id, check_in, check_out, total_amount)
values ('77777777-0000-0000-0000-0000000000b1', '77777777-0000-0000-0000-000000000002',
        '77777777-0000-0000-0000-0000000000a1', current_date + 5, current_date + 9, 10000);

insert into public.transactions (id, booking_id, guest_id, amount, payment_method, transaction_type)
values ('77777777-0000-0000-0000-0000000000c1', '77777777-0000-0000-0000-0000000000b1',
        '77777777-0000-0000-0000-000000000002', 4000, 'cash', 'partial');

-- ---- Guest consent ----------------------------------------------------------

-- 1. A new guest has NOT agreed to WhatsApp by default.
select results_eq(
  $$ select whatsapp_consent, whatsapp_consent_at is null
     from public.guests where id = '77777777-0000-0000-0000-000000000002' $$,
  $$ values (false, true) $$,
  'a new guest starts with no WhatsApp consent and no consent date'
);

-- 2. Turning consent on fills in the date automatically.
update public.guests set whatsapp_consent = true
where id = '77777777-0000-0000-0000-000000000002';
select ok(
  (select whatsapp_consent_at is not null from public.guests
   where id = '77777777-0000-0000-0000-000000000002'),
  'turning consent on records the consent date'
);

-- 3. The browser cannot fake the consent date.
update public.guests set whatsapp_consent_at = '2000-01-01'
where id = '77777777-0000-0000-0000-000000000002';
select ok(
  (select whatsapp_consent_at > '2000-01-02' from public.guests
   where id = '77777777-0000-0000-0000-000000000002'),
  'a hand-written consent date is ignored'
);

-- 4. Turning consent off clears the date.
update public.guests set whatsapp_consent = false
where id = '77777777-0000-0000-0000-000000000002';
select ok(
  (select whatsapp_consent_at is null from public.guests
   where id = '77777777-0000-0000-0000-000000000002'),
  'turning consent off clears the consent date'
);

-- 5. A guest created with consent already ticked gets a date too.
insert into public.guests (id, full_name, phone, whatsapp_consent)
values ('77777777-0000-0000-0000-000000000004', 'WA Guest Two', '9800000000', true);
select ok(
  (select whatsapp_consent_at is not null from public.guests
   where id = '77777777-0000-0000-0000-000000000004'),
  'a guest saved with consent ticked gets a consent date'
);

-- 6. Updating other guest fields does not touch consent.
update public.guests set full_name = 'WA Guest Two Renamed'
where id = '77777777-0000-0000-0000-000000000004';
select ok(
  (select whatsapp_consent and whatsapp_consent_at is not null from public.guests
   where id = '77777777-0000-0000-0000-000000000004'),
  'editing a guest name keeps their consent'
);

-- ---- notification_log: new columns and templates ----------------------------

-- 7. The new columns exist.
select has_column('public', 'notification_log', 'whatsapp_message_id', 'notification_log has whatsapp_message_id');
select has_column('public', 'notification_log', 'dedupe_key', 'notification_log has dedupe_key');

-- 9. A booking confirmation row can be saved by server code.
insert into public.notification_log (id, booking_id, guest_id, channel, template, recipient, message,
                                     status, dedupe_key, whatsapp_message_id, delivery_status)
values ('77777777-0000-0000-0000-0000000000d1', '77777777-0000-0000-0000-0000000000b1',
        '77777777-0000-0000-0000-000000000002', 'whatsapp', 'booking_confirmation',
        '9779812345678', 'Booking confirmation', 'sent',
        'booking_confirmation:77777777-0000-0000-0000-0000000000b1', 'wamid.TEST1', 'sent');
select ok(
  exists (select 1 from public.notification_log where id = '77777777-0000-0000-0000-0000000000d1'),
  'a booking_confirmation row can be saved'
);

-- 10. A second automatic confirmation for the same booking is refused.
select throws_ok(
  $$ insert into public.notification_log (booking_id, channel, template, message, dedupe_key)
     values ('77777777-0000-0000-0000-0000000000b1', 'whatsapp', 'booking_confirmation', 'again',
             'booking_confirmation:77777777-0000-0000-0000-0000000000b1') $$,
  '23505', null,
  'a duplicate dedupe_key is refused'
);

-- 11. A payment update linked to a payment can be saved.
select lives_ok(
  $$ insert into public.notification_log (booking_id, channel, template, message, dedupe_key, transaction_id)
     values ('77777777-0000-0000-0000-0000000000b1', 'whatsapp', 'payment_update', 'paid',
             'payment_update:77777777-0000-0000-0000-0000000000c1',
             '77777777-0000-0000-0000-0000000000c1') $$,
  'a payment_update row can be saved'
);

-- 12. Rows without a dedupe_key (resends, email, SMS) are never blocked.
select lives_ok(
  $$ insert into public.notification_log (booking_id, channel, template, message)
     values ('77777777-0000-0000-0000-0000000000b1', 'whatsapp', 'booking_confirmation', 'resend 1'),
            ('77777777-0000-0000-0000-0000000000b1', 'whatsapp', 'booking_confirmation', 'resend 2') $$,
  'rows without a dedupe_key are allowed more than once'
);

-- 13. Old template names still work.
select lives_ok(
  $$ insert into public.notification_log (booking_id, channel, template, message)
     values ('77777777-0000-0000-0000-0000000000b1', 'email', 'booking_approved', 'old template') $$,
  'existing template names are still allowed'
);

-- 14. An unknown template name is refused.
select throws_ok(
  $$ insert into public.notification_log (booking_id, channel, template, message)
     values ('77777777-0000-0000-0000-0000000000b1', 'whatsapp', 'something_else', 'x') $$,
  '23514', null,
  'an unknown template name is refused'
);

-- 15. An unknown delivery status is refused.
select throws_ok(
  $$ update public.notification_log set delivery_status = 'lost'
     where id = '77777777-0000-0000-0000-0000000000d1' $$,
  '23514', null,
  'an unknown delivery status is refused'
);

-- 16. The same Meta message id cannot be stored on two rows.
select throws_ok(
  $$ insert into public.notification_log (booking_id, channel, template, message, whatsapp_message_id)
     values ('77777777-0000-0000-0000-0000000000b1', 'whatsapp', 'payment_update', 'x', 'wamid.TEST1') $$,
  '23505', null,
  'a duplicate WhatsApp message id is refused'
);

-- 17. updated_at moves forward when a row changes.
update public.notification_log set updated_at = '2000-01-01'
where id = '77777777-0000-0000-0000-0000000000d1';
update public.notification_log set delivery_status = 'delivered'
where id = '77777777-0000-0000-0000-0000000000d1';
select ok(
  (select updated_at > '2000-01-02' from public.notification_log
   where id = '77777777-0000-0000-0000-0000000000d1'),
  'updated_at is refreshed on every change'
);

-- ---- Security ---------------------------------------------------------------

-- 18. Staff can read the log.
set local role authenticated;
set local request.jwt.claims = '{"sub":"77777777-0000-0000-0000-000000000001","role":"authenticated"}';
select ok(
  (select count(*) from public.notification_log
   where booking_id = '77777777-0000-0000-0000-0000000000b1') >= 5,
  'staff can read notification_log'
);

-- 19. Staff cannot write rows from the browser.
select throws_ok(
  $$ insert into public.notification_log (booking_id, channel, template, message)
     values ('77777777-0000-0000-0000-0000000000b1', 'whatsapp', 'payment_update', 'fake') $$,
  '42501', null,
  'staff cannot insert notification_log rows from the browser'
);
reset role;

-- 20. A signed-in non-staff user (e.g. a Google guest) sees nothing.
set local role authenticated;
set local request.jwt.claims = '{"sub":"77777777-0000-0000-0000-000000000003","role":"authenticated"}';
select is(
  (select count(*) from public.notification_log
   where booking_id = '77777777-0000-0000-0000-0000000000b1'),
  0::bigint,
  'a non-staff user cannot read notification_log'
);
reset role;

-- 21. The invoices bucket exists and is private.
select results_eq(
  $$ select public from storage.buckets where id = 'invoices' $$,
  $$ values (false) $$,
  'the invoices bucket is private'
);

-- 22. No storage policy opens the invoices bucket to browsers.
select is(
  (select count(*) from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and (coalesce(qual, '') ilike '%invoices%' or coalesce(with_check, '') ilike '%invoices%')),
  0::bigint,
  'no browser policy gives access to the invoices bucket'
);

select * from finish();
rollback;
