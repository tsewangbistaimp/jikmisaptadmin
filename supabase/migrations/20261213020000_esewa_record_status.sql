-- ============================================================================
-- eSewa Step 3: esewa_record_status() - save what eSewa's status API said
-- about a payment, and if it is COMPLETE, record the money and confirm the
-- booking
--
-- Called ONLY by the esewa-verify Edge Function, AFTER it has asked eSewa's
-- status API directly (server to server). The browser's redirect from eSewa
-- is never trusted on its own.
--
-- For a COMPLETE payment, all of this happens in one database transaction
-- (all or nothing):
--   1. lock the esewa_payments row. If it is already 'complete', stop and
--      report 'already_complete', so a second check never counts the money
--      twice,
--   2. check the amount eSewa reports is exactly the amount we asked for.
--      If not, mark the attempt 'failed' and record nothing,
--   3. lock the booking, insert one 'esewa' row in transactions, and add the
--      amount to bookings.advance_paid,
--   4. mark the attempt 'complete' with eSewa's reference code and link it to
--      the transaction (both UNIQUE, see 20261213000000_esewa_payments.sql),
--   5. confirm the booking automatically (owner's choice). If the room was
--      meanwhile taken by another confirmed booking, or the booking is no
--      longer waiting (expired, rejected, cancelled...), the money stays
--      recorded but the booking is NOT confirmed, and a note is added to
--      admin_notes so staff can refund or move the guest (owner's choice A),
--   6. queue the "payment received, booking confirmed" email in
--      notification_log (owner's choice: yes), which the Edge Function then
--      sends.
--
-- For any other status (pending, canceled, not_found, ambiguous, refunds),
-- it only saves that status on the attempt, unless the attempt is already
-- complete.
--
-- record_payment() is not reused here because it only allows logged-in
-- staff (is_active_staff()), and this runs from server code with no staff
-- login. The same rules are applied: row lock, amount checks, transaction +
-- balance update together.
--
-- Security: execute is granted to service_role only.
--
-- Rollback (only if ever needed):
--   drop function if exists public.esewa_record_status(text, text, text, numeric, jsonb);
-- ============================================================================

create or replace function public.esewa_record_status(
  p_transaction_uuid text,
  p_status text,
  p_esewa_transaction_code text,
  p_total_amount numeric,
  p_response jsonb
)
returns table (
  outcome text,
  booking_id uuid,
  booking_number text,
  notification_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.esewa_payments;
  v_booking public.bookings;
  v_guest public.guests;
  v_room public.rooms;
  v_tx_id uuid;
  v_new_paid numeric(12, 2);
  v_outcome text;
  v_staff_note text;
  v_notification_id uuid;
begin
  if p_status is null or p_status not in (
    'pending', 'complete', 'failed', 'canceled', 'ambiguous', 'not_found',
    'full_refund', 'partial_refund'
  ) then
    raise exception 'Invalid eSewa status';
  end if;

  -- 1. Lock this attempt so two checks at the same time are handled one by one.
  select * into v_payment from public.esewa_payments
  where transaction_uuid = p_transaction_uuid
  for update;
  if not found then
    raise exception 'eSewa payment not found';
  end if;

  if v_payment.status = 'complete' then
    -- Refund statuses on a completed payment are saved for staff to see,
    -- but never undo the recorded money automatically.
    if p_status in ('full_refund', 'partial_refund') then
      update public.esewa_payments
      set esewa_response = coalesce(p_response, esewa_response)
      where id = v_payment.id;
    end if;
    return query select 'already_complete'::text, v_payment.booking_id, v_payment.booking_number, null::uuid;
    return;
  end if;

  -- Not complete: just save what eSewa said.
  if p_status <> 'complete' then
    update public.esewa_payments
    set status = p_status,
        esewa_response = coalesce(p_response, esewa_response)
    where id = v_payment.id;
    return query select p_status, v_payment.booking_id, v_payment.booking_number, null::uuid;
    return;
  end if;

  -- ---- COMPLETE ----
  if p_esewa_transaction_code is null or length(trim(p_esewa_transaction_code)) = 0 then
    raise exception 'A complete eSewa payment needs its transaction code';
  end if;

  -- 2. The amount eSewa collected must be exactly what we asked for.
  if p_total_amount is null or p_total_amount <> v_payment.amount then
    update public.esewa_payments
    set status = 'failed',
        esewa_response = coalesce(p_response, esewa_response)
    where id = v_payment.id;
    return query select 'amount_mismatch'::text, v_payment.booking_id, v_payment.booking_number, null::uuid;
    return;
  end if;

  -- The booking may have been deleted by staff meanwhile. The money was still
  -- received, so it is recorded without a booking for staff to handle.
  if v_payment.booking_id is not null then
    select * into v_booking from public.bookings where id = v_payment.booking_id for update;
  end if;

  -- 3. Record the money.
  insert into public.transactions (booking_id, booking_number, guest_id, amount, payment_method,
                                   transaction_type, notes, created_by)
  values (
    v_booking.id,
    v_payment.booking_number,
    v_payment.guest_id,
    v_payment.amount,
    'esewa',
    case when v_booking.id is not null
              and v_booking.advance_paid + v_payment.amount >= v_booking.total_amount
         then 'final' else 'advance' end,
    'eSewa payment verified automatically (eSewa ref ' || trim(p_esewa_transaction_code) || ')',
    null
  )
  returning id into v_tx_id;

  -- 4. Mark the attempt complete (UNIQUE code + transaction link).
  update public.esewa_payments
  set status = 'complete',
      esewa_transaction_code = trim(p_esewa_transaction_code),
      esewa_response = coalesce(p_response, esewa_response),
      transaction_id = v_tx_id,
      verified_at = now()
  where id = v_payment.id;

  if v_booking.id is null then
    return query select 'paid_booking_missing'::text, null::uuid, v_payment.booking_number, null::uuid;
    return;
  end if;

  v_new_paid := v_booking.advance_paid + v_payment.amount;

  update public.bookings
  set advance_paid = v_new_paid,
      payment_status = case when v_new_paid >= total_amount then 'paid' else 'partial' end,
      payment_method = 'esewa',
      payment_verified_at = now(),
      payment_verified_by = null,
      payment_verified_by_name = 'eSewa (automatic)'
  where id = v_booking.id
  returning * into v_booking;

  -- 5. Confirm the booking automatically, if it is still waiting.
  if v_booking.booking_status in ('pending_approval', 'payment_under_review') then
    begin
      update public.bookings
      set booking_status = 'confirmed'
      where id = v_booking.id
      returning * into v_booking;
      v_outcome := 'confirmed';
    exception when exclusion_violation then
      v_outcome := 'paid_room_unavailable';
      v_staff_note := format(
        'eSewa payment of NPR %s received (ref %s), but the room is already booked for these dates by another confirmed booking. Please refund or move the guest.',
        v_payment.amount::text, trim(p_esewa_transaction_code));
    end;
  elsif v_booking.booking_status in ('confirmed', 'checked_in', 'checked_out') then
    v_outcome := 'paid_already_confirmed';
  else
    v_outcome := 'paid_needs_staff';
    v_staff_note := format(
      'eSewa payment of NPR %s received (ref %s) after this booking became %s. Please refund the guest or reopen the booking.',
      v_payment.amount::text, trim(p_esewa_transaction_code), v_booking.booking_status);
  end if;

  if v_staff_note is not null then
    update public.bookings
    set admin_notes = concat_ws(E'\n', nullif(admin_notes, ''), v_staff_note)
    where id = v_booking.id
    returning * into v_booking;
  end if;

  -- 6. Queue the guest email (sent by the esewa-verify Edge Function).
  if v_outcome = 'confirmed' then
    select * into v_guest from public.guests where id = v_booking.guest_id;
    select * into v_room from public.rooms where id = v_booking.room_id;

    if v_guest.email is not null and length(trim(v_guest.email)) > 0 then
      insert into public.notification_log (booking_id, guest_id, channel, template, recipient, subject, message, status)
      values (
        v_booking.id,
        v_booking.guest_id,
        'email',
        'booking_approved',
        trim(v_guest.email),
        'Advance Payment Received – Jikmis Apartment',
        format(
          E'Dear %s,\n\nGreetings from Jikmis Apartment.\n\nThank you! We have received your eSewa payment of NPR %s and your booking is now confirmed.\n\nBooking Number:\n%s\n\neSewa Reference:\n%s\n\nRoom:\n%s\n\nCheck-in Date:\n%s\n\nCheck-out Date:\n%s\n\nTotal Amount:\nNPR %s\n\nPaid So Far:\nNPR %s\n\nRemaining Balance:\nNPR %s\n\nPlease note: any remaining balance must be paid within 2 days after your check-in date.\n\nWe are delighted and look forward to welcoming you on your check-in day.\n\nPlease bring a valid government-issued identification document during check-in.\n\nIf you need assistance before your arrival, please contact us.\n\nThank you for choosing Jikmis Apartment.\n\nJikmis Apartment',
          coalesce(v_guest.full_name, 'Guest'),
          v_payment.amount::text,
          v_booking.booking_number,
          trim(p_esewa_transaction_code),
          coalesce(v_room.room_number, ''),
          v_booking.check_in::text,
          v_booking.check_out::text,
          v_booking.total_amount::text,
          v_booking.advance_paid::text,
          v_booking.remaining_balance::text
        ),
        'pending'
      )
      returning id into v_notification_id;
    end if;
  end if;

  return query select v_outcome, v_booking.id, v_booking.booking_number, v_notification_id;
end;
$$;

revoke all on function public.esewa_record_status(text, text, text, numeric, jsonb) from public, anon, authenticated;
grant execute on function public.esewa_record_status(text, text, text, numeric, jsonb) to service_role;
