-- ============================================================================
-- Online booking: phone number must be exactly 10 digits
--
-- create_public_booking() (the website's only way to create a booking) now
-- refuses a phone number that isn't exactly 10 digits, e.g. 98XXXXXXXX. The
-- website sends it as +977 followed by the 10 digits, which is accepted.
-- Spaces, dashes and brackets are ignored. The website checks the same rule,
-- this is the server-side guard so it can't be skipped.
--
-- Only that one check changes; the rest of the function is identical to
-- 20261212050000_google_guest_booking.sql. Staff-entered bookings in the
-- admin panel are not affected.
--
-- Rollback: re-run create_public_booking() from
-- 20261212050000_google_guest_booking.sql.
-- ============================================================================

create or replace function public.create_public_booking(
  p_room_id uuid,
  p_check_in date,
  p_check_out date,
  p_guest_count int,
  p_full_name text,
  p_phone text,
  p_nationality text default null,
  p_passport_number text default null,
  p_notes text default null,
  p_email text default null,
  p_verification_token text default null
)
returns table (
  booking_id uuid,
  booking_number text,
  room_number text,
  room_type text,
  check_in date,
  check_out date,
  nights int,
  total_amount numeric,
  pricing_method text,
  booking_status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room public.rooms;
  v_guest_id uuid;
  v_booking public.bookings;
  v_price record;
  v_email text;
  v_otp public.email_otp_verifications;
  v_uid uuid := auth.uid();
  v_google_email text;
  v_verified_at timestamptz;
begin
  if p_check_in is null or p_check_out is null then
    raise exception 'Check-in and check-out dates are required';
  end if;

  if p_check_out <= p_check_in then
    raise exception 'Check-out must be after check-in';
  end if;

  if p_check_in < current_date then
    raise exception 'Check-in date cannot be in the past';
  end if;

  if p_full_name is null or length(trim(p_full_name)) < 2 then
    raise exception 'Guest name is required';
  end if;

  -- Phone is required: exactly 10 digits (e.g. 98XXXXXXXX). The website
  -- sends it as +977 followed by the 10 digits, so that form is accepted too.
  -- Spaces, dashes and brackets are ignored.
  if p_phone is null
     or regexp_replace(p_phone, '[\s\-()]', '', 'g') !~ '^(\+?977)?[0-9]{10}$' then
    raise exception 'Phone number must be exactly 10 digits';
  end if;

  if p_guest_count is null or p_guest_count < 1 then
    raise exception 'At least 1 guest is required';
  end if;

  -- ---- email verification is required to create a booking ----
  -- Path A: the guest is signed in with Google. The email comes from
  -- Supabase Auth's own records (auth.users + auth.identities), which
  -- Supabase filled in after checking Google's token on its server. We only
  -- accept it if Google says the email is verified. p_email and
  -- p_verification_token from the browser are ignored on this path, so a
  -- browser can never claim an email is verified.
  if v_uid is not null then
    select lower(trim(u.email)) into v_google_email
    from auth.users u
    join auth.identities i on i.user_id = u.id and i.provider = 'google'
    where u.id = v_uid
      and u.email is not null
      and u.email_confirmed_at is not null
      and lower(coalesce(i.identity_data ->> 'email_verified', 'false')) = 'true'
      and lower(trim(i.identity_data ->> 'email')) = lower(trim(u.email))
    limit 1;
  end if;

  if v_google_email is not null then
    v_email := v_google_email;
    v_verified_at := now();
  else
    -- Path B (unchanged): typed email + 6-digit code (verify-email-otp).
    v_email := lower(trim(coalesce(p_email, '')));
    if v_email = '' then
      raise exception 'A verified email address is required to book';
    end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'Please enter a valid email address';
    end if;
    if p_verification_token is null or length(trim(p_verification_token)) = 0 then
      raise exception 'Please verify your email address before booking';
    end if;

    select * into v_otp
    from public.email_otp_verifications
    where email = v_email
      and verification_token = p_verification_token
      and verified = true
      and verified_at is not null
      and verified_at > now() - interval '30 minutes'
    order by verified_at desc
    limit 1;

    if not found then
      raise exception 'Email verification failed. Please request a new verification code.';
    end if;
    v_verified_at := v_otp.verified_at;
  end if;

  -- ---- room + availability checks (unchanged) ----
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    raise exception 'Selected room could not be found';
  end if;

  if v_room.status = 'maintenance' then
    raise exception 'This room is currently unavailable for booking';
  end if;

  if exists (
    select 1 from public.bookings b
    where b.room_id = p_room_id
      and b.booking_status in ('confirmed', 'checked_in')
      and daterange(b.check_in, b.check_out, '[)') && daterange(p_check_in, p_check_out, '[)')
  ) then
    raise exception 'This room is no longer available for the selected dates';
  end if;

  select * into v_price from public.calculate_booking_price(p_room_id, p_check_in, p_check_out);

  -- ---- find or create the guest ----
  -- Google guests: reuse the guest already linked to this Google account;
  -- otherwise link the newest unlinked guest with the same email (the email
  -- is verified by Google, so it really is theirs); otherwise create one.
  -- Typed-email guests: a new guest row each time, exactly as before.
  if v_google_email is not null then
    select g.id into v_guest_id
    from public.guests g
    where g.auth_user_id = v_uid
    for update;

    if v_guest_id is null then
      select g.id into v_guest_id
      from public.guests g
      where lower(trim(g.email)) = v_email
        and g.auth_user_id is null
      order by g.created_at desc
      limit 1
      for update;
    end if;

    if v_guest_id is not null then
      update public.guests g set
        auth_user_id    = v_uid,
        full_name       = trim(p_full_name),
        phone           = trim(p_phone),
        email           = v_email,
        nationality     = coalesce(nullif(trim(coalesce(p_nationality, '')), ''), g.nationality),
        passport_number = coalesce(nullif(trim(coalesce(p_passport_number, '')), ''), g.passport_number),
        guest_count     = p_guest_count
      where g.id = v_guest_id;
    end if;
  end if;

  if v_guest_id is null then
    insert into public.guests (full_name, phone, email, nationality, passport_number, guest_count, notes, auth_user_id)
    values (
      trim(p_full_name),
      trim(p_phone),
      v_email,
      nullif(trim(coalesce(p_nationality, '')), ''),
      nullif(trim(coalesce(p_passport_number, '')), ''),
      p_guest_count,
      p_notes,
      case when v_google_email is not null then v_uid end
    )
    returning id into v_guest_id;
  end if;

  begin
    insert into public.bookings (
      guest_id, room_id, guest_count, check_in, check_out,
      total_amount, pricing_method, advance_paid, booking_source, payment_status, booking_status, notes,
      email_verified, phone_verified, verified_at
    ) values (
      v_guest_id, p_room_id, p_guest_count, p_check_in, p_check_out,
      v_price.total_amount, v_price.pricing_method, 0, 'website', 'unpaid', 'pending_approval', p_notes,
      true, false, v_verified_at
    )
    returning * into v_booking;
  exception when exclusion_violation then
    raise exception 'This room was just booked for an overlapping date range. Please choose another room or different dates.';
  end;

  return query
    select
      v_booking.id,
      v_booking.booking_number,
      v_room.room_number,
      v_room.room_type,
      v_booking.check_in,
      v_booking.check_out,
      v_booking.nights,
      v_booking.total_amount,
      v_booking.pricing_method,
      v_booking.booking_status;
end;
$$;

grant execute on function public.create_public_booking(uuid, date, date, int, text, text, text, text, text, text, text) to anon;
grant execute on function public.create_public_booking(uuid, date, date, int, text, text, text, text, text, text, text) to authenticated;
