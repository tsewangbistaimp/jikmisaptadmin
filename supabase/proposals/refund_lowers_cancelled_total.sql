-- ============================================================================
-- PROPOSAL. NOT APPLIED. Do not run this before the owner says yes.
--
-- It is kept outside supabase/migrations on purpose, so that no tool runs it
-- by itself. If the owner agrees, move it to supabase/migrations with a new
-- date in the file name.
--
-- Question 7: should the database lower the total when a cancelled booking is
-- refunded?
--
-- The problem today
--   Total 20,000, paid 10,000, then cancelled:  total 10,000, paid 10,000
--   Then refund 4,000:                          total 10,000, paid  6,000
--   The database now says remaining_balance = 4,000. The guest does not owe
--   this. The staff website already hides it, but the app and any other
--   report that reads the total or remaining_balance still gets it wrong.
--
-- What this changes
--   record_refund() does exactly what it does now, plus one thing: when the
--   booking is cancelled, the total becomes the amount still kept. This is the
--   same rule that cancel_booking() already uses.
--   After the refund of 4,000:                  total  6,000, paid  6,000
--
-- What stays the same
--   - Refunds on active and checked-out bookings: the guest owes the amount
--     again, as today.
--   - Who may record a refund, the checks, and the saved refund itself.
--   - The staff website works the same with and without this change.
--
-- To undo: run the record_refund() part of
--   supabase/migrations/20260801020000_booking_discount_tax_refund.sql again.
-- ============================================================================

create or replace function public.record_refund(
  p_booking_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_notes text default null
)
returns public.bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings;
  v_new_advance numeric;
  v_new_total numeric;
  v_new_status text;
begin
  if not public.is_active_staff() then
    raise exception 'Not authorized to record refunds';
  end if;

  if p_payment_method not in ('cash', 'esewa', 'khalti', 'bank_transfer') then
    raise exception 'Invalid payment method';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'Booking not found';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Refund amount must be greater than zero';
  end if;

  if p_amount > v_booking.advance_paid then
    raise exception 'Refund amount (%) exceeds the amount paid (%)', p_amount, v_booking.advance_paid;
  end if;

  insert into public.transactions (booking_id, guest_id, amount, payment_method, transaction_type, notes, created_by)
  values (p_booking_id, v_booking.guest_id, p_amount, p_payment_method, 'refund', p_notes, auth.uid());

  v_new_advance := v_booking.advance_paid - p_amount;

  -- NEW: a cancelled booking is worth only the money still kept.
  v_new_total := case
    when v_booking.booking_status = 'cancelled' then v_new_advance
    else v_booking.total_amount
  end;

  v_new_status := case
    when v_new_advance <= 0 then 'unpaid'
    when v_new_advance >= v_new_total then 'paid'
    else 'partial'
  end;

  update public.bookings
  set advance_paid = v_new_advance,
      total_amount = v_new_total,
      payment_status = v_new_status
  where id = p_booking_id
  returning * into v_booking;

  return v_booking;
end;
$$;

grant execute on function public.record_refund(uuid, numeric, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- OPTIONAL, a separate yes is needed: correct old cancelled bookings.
-- This changes saved bookings. First look at the rows it would change:
--
--   select booking_number, total_amount, advance_paid, remaining_balance
--   from public.bookings
--   where booking_status = 'cancelled' and total_amount > advance_paid;
--
-- Then, only if they all look right:
--
--   update public.bookings
--   set total_amount = advance_paid,
--       payment_status = case when advance_paid > 0 then 'paid' else 'unpaid' end
--   where booking_status = 'cancelled' and total_amount > advance_paid;
-- ----------------------------------------------------------------------------
