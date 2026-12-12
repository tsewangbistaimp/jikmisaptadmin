-- ============================================================================
-- Let the Super Admin delete a staff account, and keep its history
--
-- Problem: Settings -> Staff -> Delete failed for any staff member who had
-- ever logged in or done any work. Deleting the login (auth.users) also
-- deletes their profile (public.profiles), but many tables point at that
-- profile with a plain foreign key, for example:
--   audit_logs.performed_by, audit_logs.admin_id   (every login is logged)
--   bookings.created_by / approved_by / rejected_by / cancelled_by /
--            payment_verified_by
--   transactions.created_by, expenses.created_by, auth_codes.created_by ...
-- A plain foreign key means "refuse to delete the profile while rows still
-- point at it", so the whole delete was rolled back.
--
-- Fix (same idea as 20261212020000_keep_transactions_when_booking_deleted):
-- every such foreign key becomes ON DELETE SET NULL. When a staff account is
-- deleted, their bookings, payments, expenses and log entries all STAY; only
-- the "done by" column on those rows becomes empty (NULL).
--
-- How: instead of listing each column by hand (your live database could have
-- a column that is not in these migration files), the block below finds every
-- foreign key in the public schema that points at public.profiles or
-- auth.users and has no delete rule yet, and re-creates it with
-- ON DELETE SET NULL. A column must be allowed to be empty for SET NULL to
-- work, so NOT NULL is removed from those columns (today that is only
-- auth_codes.created_by).
--
-- Not changed: no rows are deleted or edited, no tables or columns are added
-- or removed, and profiles.id keeps its ON DELETE CASCADE (deleting the login
-- still removes the profile). Foreign keys that already have a delete rule
-- (CASCADE or SET NULL, e.g. media_items.created_by) are left alone.
-- ============================================================================

do $$
declare
  fk record;
begin
  for fk in
    select
      con.conname                      as constraint_name,
      con.conrelid::regclass           as table_name,
      att.attname                      as column_name,
      con.confrelid::regclass          as target_table
    from pg_constraint con
    join pg_namespace nsp on nsp.oid = con.connamespace
    join pg_attribute att
      on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
    where con.contype = 'f'
      and nsp.nspname = 'public'
      and con.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
      and con.confdeltype in ('a', 'r')          -- 'a' = no action, 'r' = restrict
      and array_length(con.conkey, 1) = 1        -- single-column keys only
  loop
    raise notice 'ON DELETE SET NULL: %.% -> %', fk.table_name, fk.column_name, fk.target_table;

    execute format('alter table %s alter column %I drop not null',
                   fk.table_name, fk.column_name);
    execute format('alter table %s drop constraint %I',
                   fk.table_name, fk.constraint_name);
    execute format('alter table %s add constraint %I foreign key (%I) references %s (id) on delete set null',
                   fk.table_name, fk.constraint_name, fk.column_name, fk.target_table);
  end loop;
end;
$$;
