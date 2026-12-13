-- ============================================================================
-- WhatsApp Step 4a: database changes for WhatsApp booking confirmations
--
-- Why: the admin panel will soon send guests a WhatsApp booking confirmation
-- (and payment updates) with a PDF invoice attached. The sending itself is
-- done later by an Edge Function. This migration only prepares the database
-- so that function can record what it did.
--
-- What this adds (nothing existing is changed, renamed or deleted):
--   1. guests.whatsapp_consent / whatsapp_consent_at
--        Has the guest agreed to WhatsApp messages? Starts as "no" for every
--        guest, old and new. The date is filled in by the database itself
--        (a trigger), so the browser cannot fake it.
--   2. New columns on the existing notification_log table, so each WhatsApp
--      message can be tracked: Meta's message id, delivery status
--      (sent / delivered / read / failed), delivered/read times, the
--      private invoice file, the payment it was about, updated_at, and a
--      dedupe_key. dedupe_key is UNIQUE: the database refuses a second row
--      with the same key, which is what stops duplicate messages.
--   3. Two new allowed template names: booking_confirmation, payment_update.
--      All old template names stay allowed.
--   4. A private storage bucket "invoices" for the PDF invoices. No policy
--      is added for it on purpose: browsers (guests AND staff) cannot list,
--      read or upload files there. Only server code using the service-role
--      key can, and it will hand staff short-lived links when needed.
--
-- Security: notification_log keeps its existing rules. Staff can read it;
-- nobody can insert/update/delete rows from the browser directly. Writes
-- come from server code (service role) and the existing staff-only
-- functions update_notification_status() / retry_notification().
--
-- Rollback (only if ever needed):
--   drop trigger if exists trg_guests_whatsapp_consent_at on public.guests;
--   drop function if exists public.set_whatsapp_consent_at();
--   drop trigger if exists trg_notification_log_updated_at on public.notification_log;
--   alter table public.guests drop column if exists whatsapp_consent,
--                             drop column if exists whatsapp_consent_at;
--   alter table public.notification_log
--     drop column if exists whatsapp_message_id, drop column if exists delivery_status,
--     drop column if exists delivered_at, drop column if exists read_at,
--     drop column if exists invoice_path, drop column if exists transaction_id,
--     drop column if exists dedupe_key, drop column if exists updated_at;
--   (then restore the template check from 20260803000000 and delete the
--    "invoices" bucket in the Supabase dashboard once it is empty)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Guest WhatsApp consent
-- ----------------------------------------------------------------------------
alter table public.guests
  add column if not exists whatsapp_consent boolean not null default false,
  add column if not exists whatsapp_consent_at timestamptz;

-- Fill in / clear the consent date automatically:
--   consent turned on  -> whatsapp_consent_at = now()
--   consent turned off -> whatsapp_consent_at = null
--   consent unchanged  -> whatsapp_consent_at keeps its old value
create or replace function public.set_whatsapp_consent_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.whatsapp_consent then
    if tg_op = 'INSERT' or not coalesce(old.whatsapp_consent, false) then
      new.whatsapp_consent_at := now();
    else
      new.whatsapp_consent_at := old.whatsapp_consent_at;
    end if;
  else
    new.whatsapp_consent_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guests_whatsapp_consent_at on public.guests;
create trigger trg_guests_whatsapp_consent_at
  before insert or update of whatsapp_consent, whatsapp_consent_at on public.guests
  for each row execute function public.set_whatsapp_consent_at();

-- ----------------------------------------------------------------------------
-- 2. notification_log: WhatsApp tracking columns
-- ----------------------------------------------------------------------------
alter table public.notification_log
  add column if not exists whatsapp_message_id text,
  add column if not exists delivery_status     text,
  add column if not exists delivered_at        timestamptz,
  add column if not exists read_at             timestamptz,
  add column if not exists invoice_path        text,
  add column if not exists transaction_id      uuid references public.transactions (id) on delete set null,
  add column if not exists dedupe_key          text,
  add column if not exists updated_at          timestamptz not null default now();

-- What Meta reports about a message. Empty (null) for email/SMS rows and
-- for WhatsApp rows that were never accepted by Meta.
alter table public.notification_log drop constraint if exists notification_log_delivery_status_check;
alter table public.notification_log add constraint notification_log_delivery_status_check
  check (delivery_status is null or delivery_status in ('sent', 'delivered', 'read', 'failed'));

-- One Meta message id belongs to exactly one row, so a delivery update from
-- Meta's webhook can never touch the wrong row.
create unique index if not exists uq_notification_log_whatsapp_message_id
  on public.notification_log (whatsapp_message_id)
  where whatsapp_message_id is not null;

-- The duplicate guard. Examples of keys the server will use:
--   'booking_confirmation:<booking id>'  -> only one automatic confirmation
--   'payment_update:<transaction id>'    -> only one update per payment
-- Old rows and email/SMS rows leave it empty (null), which is always allowed.
create unique index if not exists uq_notification_log_dedupe_key
  on public.notification_log (dedupe_key)
  where dedupe_key is not null;

-- The booking details dialog will look up messages by booking.
create index if not exists idx_notification_log_booking
  on public.notification_log (booking_id, created_at desc);

-- Keep updated_at current (reuses the existing set_updated_at() function).
drop trigger if exists trg_notification_log_updated_at on public.notification_log;
create trigger trg_notification_log_updated_at
  before update on public.notification_log
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Allow the two new WhatsApp templates (additive: every old name stays)
-- ----------------------------------------------------------------------------
alter table public.notification_log drop constraint if exists notification_log_template_check;
alter table public.notification_log add constraint notification_log_template_check
  check (template in (
    'booking_approved', 'booking_rejected', 'new_booking_alert',
    'pending_confirmation', 'payment_screenshot_requested',
    'booking_confirmation', 'payment_update'
  ));

-- ----------------------------------------------------------------------------
-- 4. Private "invoices" bucket (PDF only, max 5 MB). No storage policies on
--    purpose: only server code with the service-role key can use it.
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('invoices', 'invoices', false, 5242880, array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
