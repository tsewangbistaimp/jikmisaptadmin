-- ============================================================================
-- approve_payment(): record the amount the guest actually paid
--
-- Problems fixed:
--   1. It always recorded exactly 50% of the total, whatever the guest paid.
--   2. It SET advance_paid to that 50% instead of ADDING to it, so any
--      payment already recorded on the booking was wiped out.
--   3. It wrote the transaction and balance itself, duplicating the rules
--      in record_payment().
--
-- What changes:
--   - New parameter p_amount: the amount staff verified on the screenshot.
--   - The money part is now done by record_payment() (same function used by
--     Record Payment, Checkout and New Booking). It checks the amount is > 0
--     and not more than the remaining balance, saves the transaction and
--     ADDS to advance_paid, all in the same database transaction.
--   - The guest SMS/email now says the real amount instead of "50%".
--
-- Compatibility: p_amount defaults to NULL. If an older version of the admin
-- app calls this function without an amount, it falls back to 50% of the
-- total (the old behaviour), so approvals keep working until the updated
-- frontend is deployed. The bug where earlier payments were overwritten is
-- fixed either way.
--
-- Everything else is unchanged: same status rules, same staff/time stamps,
-- same audit device tag, same notification rows.
-- ============================================================================

-- Adding a parameter creates a new function signature in Postgres, so the
-- old version must be dropped first (same approach as earlier migrations).
drop function if exists public.approve_payment(uuid, text, text, text, text);

create or replace function public.approve_payment(
  p_booking_id uuid,
  p_payment_screenshot_path text default null,
  p_payment_method text default 'bank_transfer',
  p_notes text default null,
  p_device text default null,
  p_amount numeric default null
)
returns public.bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings;
  v_guest public.guests;
  v_room public.rooms;
  v_staff_name text;
  v_amount numeric;
  v_remaining numeric;
begin
  if not public.is_active_staff() then
    raise exception 'Not authorized to approve payments';
  end if;

  if p_payment_method not in ('cash', 'esewa', 'khalti', 'bank_transfer') then
    raise exception 'Invalid payment method';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'Booking not found';
  end if;

  if v_booking.booking_status != 'payment_under_review' then
    raise exception 'Only bookings awaiting payment review can be confirmed';
  end if;

  -- The amount staff verified. Older app versions send no amount: keep
  -- their old 50% behaviour so they don't break.
  v_amount := coalesce(p_amount, round(v_booking.total_amount * 0.5, 2));
  v_remaining := v_booking.total_amount - v_booking.advance_paid;

  -- Checked here too (not only in record_payment) so staff get the error
  -- before anything is changed.
  if v_amount is null or v_amount <= 0 then
    raise exception 'Payment amount must be greater than zero';
  end if;
  if v_amount > v_remaining then
    raise exception 'Payment amount (%) exceeds the remaining balance (%)', v_amount, v_remaining;
  end if;

  select full_name into v_staff_name from public.profiles where id = auth.uid();

  perform set_config('app.audit_device', coalesce(p_device, ''), true);

  -- 1. Confirm the booking (this reserves the room).
  begin
    update public.bookings
    set booking_status = 'confirmed',
        payment_screenshot_path = coalesce(p_payment_screenshot_path, payment_screenshot_path),
        payment_verified_at = now(),
        payment_verified_by = auth.uid(),
        payment_verified_by_name = v_staff_name,
        admin_notes = coalesce(p_notes, admin_notes)
    where id = p_booking_id;
  exception when exclusion_violation then
    raise exception 'This room is already booked for overlapping dates by another confirmed booking. Reject this request instead.';
  end;

  -- 2. Record the money through the single shared payment function. If it
  --    raises an error, step 1 is rolled back too.
  v_booking := public.record_payment(
    p_booking_id,
    v_amount,
    p_payment_method,
    'Advance payment verified from guest-submitted screenshot'
  );

  select * into v_guest from public.guests where id = v_booking.guest_id;
  select * into v_room from public.rooms where id = v_booking.room_id;

  insert into public.notification_log (booking_id, guest_id, channel, template, recipient, message, status)
  values (
    p_booking_id, v_booking.guest_id, 'sms', 'booking_approved', coalesce(v_guest.phone, ''),
    format(
      E'Dear %s,\n\nGreetings from Jikmis Apartment.\n\nThank you! We have received your advance payment of NPR %s and your booking is now confirmed.\n\nBooking Number:\n%s\n\nRoom:\n%s / %s\n\nCheck-in:\n%s\n\nCheck-out:\n%s\n\nTotal Amount:\nNPR %s\n\nPaid So Far:\nNPR %s\n\nRemaining Balance:\nNPR %s (please settle this within 2 days after your check-in date)\n\nWe are happy and look forward to welcoming you on your check-in day.\n\nPlease bring a valid government-issued ID at check-in.\n\nThank you for choosing Jikmis Apartment.',
      coalesce(v_guest.full_name, 'Guest'),
      v_amount::text,
      v_booking.booking_number,
      coalesce(v_room.room_number, ''),
      coalesce(v_room.room_type, ''),
      v_booking.check_in::text,
      v_booking.check_out::text,
      v_booking.total_amount::text,
      v_booking.advance_paid::text,
      v_booking.remaining_balance::text
    ),
    'pending'
  );

  if v_guest.email is not null and length(trim(v_guest.email)) > 0 then
    insert into public.notification_log (booking_id, guest_id, channel, template, recipient, subject, message, status)
    values (
      p_booking_id,
      v_booking.guest_id,
      'email',
      'booking_approved',
      trim(v_guest.email),
      'Advance Payment Received – Jikmis Apartment',
      format(
        E'Dear %s,\n\nGreetings from Jikmis Apartment.\n\nThank you! We have received your advance payment of NPR %s and your booking is now confirmed.\n\nBooking Number:\n%s\n\nRoom:\n%s\n\nCheck-in Date:\n%s\n\nCheck-out Date:\n%s\n\nTotal Amount:\nNPR %s\n\nPaid So Far:\nNPR %s\n\nRemaining Balance:\nNPR %s\n\nPlease note: the remaining balance must be paid within 2 days after your check-in date.\n\nWe are delighted and look forward to welcoming you on your check-in day.\n\nPlease bring a valid government-issued identification document during check-in.\n\nIf you need assistance before your arrival, please contact us.\n\nThank you for choosing Jikmis Apartment.\n\nJikmis Apartment',
        coalesce(v_guest.full_name, 'Guest'),
        v_amount::text,
        v_booking.booking_number,
        coalesce(v_room.room_number, ''),
        v_booking.check_in::text,
        v_booking.check_out::text,
        v_booking.total_amount::text,
        v_booking.advance_paid::text,
        v_booking.remaining_balance::text
      ),
      'pending'
    );
  end if;

  return v_booking;
end;
$$;

grant execute on function public.approve_payment(uuid, text, text, text, text, numeric) to authenticated;
