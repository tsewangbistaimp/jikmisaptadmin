-- ============================================================================
-- eSewa Step 1: a table that records every eSewa payment attempt
--
-- Why: before we send a guest to eSewa, the server will save one row here
-- with a unique transaction_uuid (our payment ID). When eSewa answers, the
-- server checks the payment with eSewa's status API and updates the same
-- row. Keeping every attempt (paid, failed, cancelled, pending) gives staff
-- a full history, and the UNIQUE rules below make it impossible to count
-- the same eSewa payment twice, even if eSewa or the browser calls us again.
--
-- What this adds (nothing existing is changed or deleted):
--   - one new table: public.esewa_payments
--   - security: staff can read it; guests and visitors cannot read or write
--     it. No one can write to it from the browser. Only server code (Edge
--     Functions using the service-role key, added in a later step) will.
--
-- Money: amount is numeric(12,2), the same exact-decimal type the bookings
-- and transactions tables use (never floating point).
--
-- Rollback (only if ever needed):
--   drop table if exists public.esewa_payments;
-- ============================================================================

create table if not exists public.esewa_payments (
  id                      uuid primary key default gen_random_uuid(),

  -- What is being paid for. If the booking is ever deleted, this payment
  -- record stays (booking_id becomes empty) and booking_number keeps a copy.
  booking_id              uuid references public.bookings (id) on delete set null,
  booking_number          text,
  guest_id                uuid references public.guests (id) on delete set null,

  -- Our own payment ID, sent to eSewa. Must be unique; eSewa allows only
  -- letters, numbers and hyphens.
  transaction_uuid        text not null unique
                          check (transaction_uuid ~ '^[A-Za-z0-9-]+$'),

  -- EPAYTEST while testing in the sandbox, the real merchant code later.
  product_code            text not null,

  -- The exact amount we asked eSewa to collect.
  amount                  numeric(12, 2) not null check (amount > 0),

  -- initiated  = we created it, guest not back from eSewa yet
  -- the others = eSewa's status API answers (lower case), plus "failed"
  --              when eSewa sent the guest to our failure page or the
  --              check found a wrong amount.
  status                  text not null default 'initiated'
                          check (status in (
                            'initiated', 'pending', 'complete', 'failed',
                            'canceled', 'ambiguous', 'not_found',
                            'full_refund', 'partial_refund'
                          )),

  -- eSewa's own reference for a completed payment. Unique, so one eSewa
  -- payment can never be recorded twice.
  esewa_transaction_code  text unique,

  -- eSewa's last raw answer, kept for checking problems later.
  esewa_response          jsonb,

  -- The row in public.transactions created when the payment was verified.
  -- Unique, so one eSewa payment can only ever create one transaction.
  transaction_id          uuid unique references public.transactions (id) on delete set null,

  verified_at             timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),

  -- A "complete" payment must have eSewa's reference and a verified time.
  constraint esewa_complete_needs_reference check (
    status <> 'complete'
    or (esewa_transaction_code is not null and verified_at is not null)
  )
);

create index if not exists idx_esewa_payments_booking on public.esewa_payments (booking_id);
create index if not exists idx_esewa_payments_status on public.esewa_payments (status);
create index if not exists idx_esewa_payments_created_at on public.esewa_payments (created_at desc);

-- Fill booking_number automatically from the booking, the same way
-- transactions does (reuses the existing function from
-- 20261212020000_keep_transactions_when_booking_deleted.sql).
drop trigger if exists trg_esewa_payments_booking_number on public.esewa_payments;
create trigger trg_esewa_payments_booking_number
  before insert on public.esewa_payments
  for each row execute function public.set_transaction_booking_number();

-- Keep updated_at current (reuses the existing set_updated_at() function).
drop trigger if exists trg_esewa_payments_updated_at on public.esewa_payments;
create trigger trg_esewa_payments_updated_at
  before update on public.esewa_payments
  for each row execute function public.set_updated_at();

-- ---- Security ---------------------------------------------------------------
alter table public.esewa_payments enable row level security;

-- Browsers may only ever read (and only staff, see the policy below).
-- Writes happen only from server code using the service-role key.
revoke all on public.esewa_payments from anon, authenticated;
grant select on public.esewa_payments to authenticated;

drop policy if exists "esewa_payments_staff_select" on public.esewa_payments;
create policy "esewa_payments_staff_select" on public.esewa_payments
  for select to authenticated
  using (public.is_active_staff());
