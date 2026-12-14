-- ============================================================================
-- Lock the money columns: only server functions can change payments
--
-- Before: RLS let any logged-in staff member write bookings.advance_paid /
-- payment_status and insert, edit or delete rows in transactions directly
-- from the browser, skipping record_payment() and its checks.
--
-- After:
--   1. bookings: a trigger refuses direct browser changes to advance_paid and
--      payment_status. New bookings from the browser must start unpaid.
--      Staff can still edit total_amount (Edit Booking), but never below the
--      amount already paid, and payment_status is then recalculated here.
--   2. transactions: the browser can only READ payments. Adding, editing or
--      deleting them is only possible through the server functions
--      (record_payment, record_refund, approve_payment, esewa_record_status...).
--
-- How the trigger tells "browser" from "server": a request from the website or
-- admin app runs as the database role `authenticated` (or `anon` when logged
-- out). The SECURITY DEFINER payment functions and the Edge Functions run as
-- trusted roles (the function owner / service_role), so they are not affected.
-- ============================================================================

create or replace function public.guard_booking_money_columns()
returns trigger
language plpgsql
as $$
begin
  -- Trusted server code (payment functions, Edge Functions): allow as is.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if coalesce(new.advance_paid, 0) <> 0 or coalesce(new.payment_status, 'unpaid') <> 'unpaid' then
      raise exception 'New bookings must start unpaid. Record payments with Record Payment.';
    end if;
    return new;
  end if;

  -- UPDATE from the browser
  if new.advance_paid is distinct from old.advance_paid then
    raise exception 'The amount paid can only be changed by recording a payment or refund.';
  end if;
  if new.payment_status is distinct from old.payment_status then
    raise exception 'Payment status is set automatically and cannot be changed directly.';
  end if;

  if new.total_amount is distinct from old.total_amount then
    if new.total_amount is null or new.total_amount < 0 then
      raise exception 'Total amount must be zero or more.';
    end if;
    if new.total_amount < old.advance_paid then
      raise exception 'Total amount (%) can''t be less than the amount already paid (%).',
        new.total_amount, old.advance_paid;
    end if;
    new.payment_status := case
      when new.advance_paid <= 0 then 'unpaid'
      when new.advance_paid >= new.total_amount then 'paid'
      else 'partial'
    end;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_booking_money on public.bookings;
create trigger trg_guard_booking_money
  before insert or update on public.bookings
  for each row execute function public.guard_booking_money_columns();

-- Payments: read-only from the browser.
drop policy if exists "transactions_insert" on public.transactions;
drop policy if exists "transactions_update" on public.transactions;
drop policy if exists "transactions_delete" on public.transactions;
