-- ============================================================================
-- eSewa Step 2: esewa_start_payment() - check a booking and save a new
-- eSewa payment attempt
--
-- Called ONLY by the esewa-initiate Edge Function (server code). The Edge
-- Function first checks the guest's Google login, then passes that login's
-- id here. This function then, all inside the database:
--
--   1. locks the booking row, so two clicks at the same time can't both pass
--      the checks below,
--   2. checks the booking belongs to that guest (guests.auth_user_id),
--   3. checks the booking is a website request still waiting for its advance
--      payment (pending_approval or payment_under_review), not past its
--      check-in date, with nothing paid yet,
--   4. works out the amount ITSELF from the booking total: 'half' = 50%
--      (rounded to 2 decimals) or 'full' = the whole total. The browser never
--      sends an amount,
--   5. saves an 'initiated' row in esewa_payments with a new unique
--      transaction_uuid and returns it.
--
-- Business rules (chosen by the owner, 2026-12-12):
--   - only a guest signed in with Google who owns the booking can pay,
--   - the guest pays exactly 50% or the full amount, nothing else.
--
-- Security: execute is granted to service_role only. Visitors and signed-in
-- users cannot call it directly, because it trusts the login id it is given.
--
-- Rollback (only if ever needed):
--   drop function if exists public.esewa_start_payment(uuid, uuid, text, text);
-- ============================================================================

create or replace function public.esewa_start_payment(
  p_auth_user_id uuid,
  p_booking_id uuid,
  p_option text,
  p_product_code text
)
returns table (
  esewa_payment_id uuid,
  transaction_uuid text,
  amount text,
  booking_number text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings;
  v_guest public.guests;
  v_amount numeric(12, 2);
  v_row public.esewa_payments;
begin
  if p_auth_user_id is null then
    raise exception 'Please sign in with Google to pay';
  end if;

  if p_option is null or p_option not in ('half', 'full') then
    raise exception 'Payment option must be half or full';
  end if;

  if p_product_code is null or length(trim(p_product_code)) = 0 then
    raise exception 'eSewa product code is not configured';
  end if;

  -- 1. Lock the booking so two payments can't start for it at the same time.
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'Booking not found';
  end if;

  -- 2. The booking must belong to the signed-in guest. Same message as "not
  --    found", so nobody can probe which booking ids exist.
  select * into v_guest from public.guests where id = v_booking.guest_id;
  if v_guest.auth_user_id is null or v_guest.auth_user_id <> p_auth_user_id then
    raise exception 'Booking not found';
  end if;

  -- 3. Only a website request still waiting for its advance can be paid here.
  if v_booking.booking_status not in ('pending_approval', 'payment_under_review') then
    raise exception 'This booking is not waiting for an advance payment (status: %)', v_booking.booking_status;
  end if;

  if v_booking.check_in < current_date then
    raise exception 'This booking''s check-in date has already passed';
  end if;

  if v_booking.advance_paid > 0
     or exists (select 1 from public.esewa_payments ep
                where ep.booking_id = v_booking.id and ep.status = 'complete') then
    raise exception 'A payment has already been received for this booking';
  end if;

  if v_booking.total_amount is null or v_booking.total_amount <= 0 then
    raise exception 'This booking has no amount to pay';
  end if;

  -- 4. The amount is decided here, never by the browser.
  v_amount := case p_option
    when 'half' then round(v_booking.total_amount * 0.5, 2)
    else v_booking.total_amount
  end;

  -- 5. Save the attempt. transaction_uuid is a random UUID (letters, numbers
  --    and hyphens only, as eSewa requires) and the column is UNIQUE.
  insert into public.esewa_payments (booking_id, guest_id, transaction_uuid, product_code, amount)
  values (v_booking.id, v_booking.guest_id, gen_random_uuid()::text, trim(p_product_code), v_amount)
  returning * into v_row;

  -- amount is returned as text (e.g. '5000.00') so the Edge Function never
  -- handles money as a floating-point number.
  return query select v_row.id, v_row.transaction_uuid, v_row.amount::text, v_row.booking_number;
end;
$$;

revoke all on function public.esewa_start_payment(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.esewa_start_payment(uuid, uuid, text, text) to service_role;
