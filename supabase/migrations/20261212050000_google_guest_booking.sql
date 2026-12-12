-- ============================================================================
-- Google sign-in for guest booking (database part)
--
-- 1. guests.auth_user_id - a new, empty, optional column that links a guest
--    record to the Supabase login (auth.users) of a guest who signed in with
--    Google. One guest record per Google account (unique). If that login is
--    ever deleted, the guest record stays and the link is just cleared.
--
-- 2. create_public_booking() - same inputs and outputs as before, so the
--    current website keeps working. New behaviour only when the caller is
--    signed in with Google:
--      - the email is read on the server from auth.users/auth.identities
--        (filled in by Supabase after it verified Google's token) and must
--        be marked verified by Google; p_email/p_verification_token from the
--        browser are ignored on this path,
--      - the guest record is reused (linked account first, then newest
--        unlinked guest with the same email), so no duplicate guests.
--    Typed-email bookings (6-digit code) work exactly as before.
--
-- 3. rooms/services public read policies now also apply to signed-in
--    visitors (role "authenticated"). Before, they applied only to "anon",
--    so a signed-in Google guest would have seen no rooms. Staff-only data
--    (guests, bookings, payments...) is unchanged and still staff-only.
--
-- 4. Audit logging must not break for guests. audit_logs.performed_by must
--    point at a staff profile, and Google guests have a login but no
--    profile. So:
--      - log_audit_event() records performed_by = null when the person is
--        not staff (body-only change, everything else identical),
--      - log_login_event() only records logins of staff. Without this, a
--        Google guest's sign-in itself would fail.
--
-- Rollback (only if ever needed): re-run the create_public_booking() and
-- grants from 20260803000000_verification_and_payment_review.sql, then
--   alter table public.guests drop column auth_user_id;
-- and re-create the two policies with "to anon" only.
-- ============================================================================

-- ---- 1. guests.auth_user_id ------------------------------------------------
alter table public.guests
  add column if not exists auth_user_id uuid references auth.users (id) on delete set null;

create unique index if not exists idx_guests_auth_user_id
  on public.guests (auth_user_id) where auth_user_id is not null;

create index if not exists idx_guests_email_lower
  on public.guests (lower(trim(email)));

-- ---- 2. create_public_booking() --------------------------------------------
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

  if p_phone is null or length(trim(p_phone)) < 7 then
    raise exception 'Please enter a valid phone number';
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

-- ---- 3. public read access also for signed-in visitors ---------------------
drop policy if exists "rooms_public_select" on public.rooms;
create policy "rooms_public_select" on public.rooms
  for select to anon, authenticated
  using (true);

drop policy if exists "services_public_select" on public.services;
create policy "services_public_select" on public.services
  for select to anon, authenticated
  using (status = 'active');

-- ---- 4. audit logging that works for guests --------------------------------
create or replace function public.log_audit_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_action text;
  v_booking_id uuid;
  v_details jsonb;
  v_device text;
begin
  v_device := nullif(current_setting('app.audit_device', true), '');

  if TG_TABLE_NAME = 'transactions' then
    v_action := case when new.transaction_type = 'refund' then 'refund' else 'payment' end;
    v_booking_id := new.booking_id;
    v_details := jsonb_build_object('amount', new.amount, 'payment_method', new.payment_method, 'transaction_type', new.transaction_type);
  elsif TG_TABLE_NAME = 'bookings' then
    v_booking_id := coalesce(new.id, old.id);
    if TG_OP = 'UPDATE' and old.booking_status = 'pending_approval' and new.booking_status = 'payment_under_review' then
      v_action := 'booking_approved';
      v_details := jsonb_build_object('booking_number', new.booking_number, 'approved_by_name', new.approved_by_name);
    elsif TG_OP = 'UPDATE' and old.booking_status = 'pending_approval' and new.booking_status = 'rejected' then
      v_action := 'booking_rejected';
      v_details := jsonb_build_object(
        'booking_number', new.booking_number,
        'rejection_reason', new.rejection_reason,
        'rejected_by_name', new.rejected_by_name
      );
    elsif TG_OP = 'UPDATE' and old.booking_status = 'payment_under_review' and new.booking_status = 'confirmed' then
      v_action := 'payment_approved';
      v_details := jsonb_build_object(
        'booking_number', new.booking_number,
        'advance_paid', new.advance_paid,
        'payment_verified_by_name', new.payment_verified_by_name
      );
    elsif TG_OP = 'UPDATE' and old.booking_status = 'payment_under_review' and new.booking_status = 'rejected' then
      v_action := 'payment_rejected';
      v_details := jsonb_build_object(
        'booking_number', new.booking_number,
        'rejection_reason', new.rejection_reason,
        'rejected_by_name', new.rejected_by_name
      );
    elsif TG_OP = 'UPDATE' and old.booking_status != 'expired' and new.booking_status = 'expired' then
      v_action := 'booking_expired';
      v_details := jsonb_build_object('booking_number', new.booking_number);
    else
      v_action := 'booking_' || lower(TG_OP);
      v_details := jsonb_build_object('booking_number', coalesce(new.booking_number, old.booking_number));
    end if;
  elsif TG_OP = 'DELETE' then
    v_action := TG_TABLE_NAME || '_deleted';
    v_details := to_jsonb(old) - 'created_at' - 'updated_at';
  else
    v_action := TG_TABLE_NAME || '_' || lower(TG_OP);
    v_details := to_jsonb(new) - 'created_at' - 'updated_at';
  end if;

  if v_device is not null then
    v_details := v_details || jsonb_build_object('device', v_device);
  end if;

  -- performed_by points at public.profiles (staff). A signed-in Google
  -- guest has a login but no profile, so record them as "no staff member"
  -- (null) instead of failing their booking with a foreign-key error.
  insert into public.audit_logs (action, booking_id, performed_by, details)
  values (
    v_action,
    v_booking_id,
    (select p.id from public.profiles p where p.id = auth.uid()),
    v_details
  );

  return coalesce(new, old);
end;
$$;

create or replace function public.log_login_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Only staff logins go into the Login History. Guests (Google sign-in)
  -- have no profile, and audit_logs.performed_by must point at one.
  if exists (select 1 from public.profiles p where p.id = new.id) then
    insert into public.audit_logs (action, performed_by, details)
    values ('login', new.id, jsonb_build_object('email', new.email));
  end if;
  return new;
end;
$$;
