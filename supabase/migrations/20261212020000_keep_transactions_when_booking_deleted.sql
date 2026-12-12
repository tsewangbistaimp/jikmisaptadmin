-- ============================================================================
-- Keep payment history when a booking is deleted
--
-- Problem: transactions.booking_id was "on delete cascade", so deleting a
-- booking silently deleted every payment and refund recorded on it. Money
-- that was really received disappeared from Transactions and Reports.
--
-- What this changes (no existing rows are deleted or altered in value):
--   1. New column transactions.booking_number: a copy of the booking number,
--      filled for all existing rows and automatically for every new payment,
--      so a payment still shows which booking it was for after that booking
--      is deleted.
--   2. transactions.booking_id may now be empty (NULL), and deleting a booking
--      sets it to NULL instead of deleting the payment.
--
-- Deleting bookings still works exactly as before for staff; only the
-- payment rows are now kept.
-- ============================================================================

-- 1. Remember the booking number on each payment ---------------------------
alter table public.transactions
  add column if not exists booking_number text;

update public.transactions t
set booking_number = b.booking_number
from public.bookings b
where b.id = t.booking_id
  and t.booking_number is null;

create or replace function public.set_transaction_booking_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.booking_number is null and new.booking_id is not null then
    select booking_number into new.booking_number
    from public.bookings where id = new.booking_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_transactions_booking_number on public.transactions;
create trigger trg_transactions_booking_number
  before insert on public.transactions
  for each row execute function public.set_transaction_booking_number();

-- 2. Keep the payment when its booking is deleted --------------------------
alter table public.transactions
  alter column booking_id drop not null;

-- Find the existing foreign key on transactions.booking_id by its column (its
-- name could differ between databases), drop it, and add it back with
-- ON DELETE SET NULL instead of ON DELETE CASCADE.
do $$
declare
  v_name text;
begin
  for v_name in
    select con.conname
    from pg_constraint con
    join pg_attribute att
      on att.attrelid = con.conrelid and att.attnum = any (con.conkey)
    where con.conrelid = 'public.transactions'::regclass
      and con.contype = 'f'
      and att.attname = 'booking_id'
  loop
    execute format('alter table public.transactions drop constraint %I', v_name);
  end loop;
end;
$$;

alter table public.transactions
  add constraint transactions_booking_id_fkey
  foreign key (booking_id) references public.bookings (id) on delete set null;
