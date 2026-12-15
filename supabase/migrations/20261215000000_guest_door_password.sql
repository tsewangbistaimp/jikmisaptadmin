-- ============================================================================
-- Door password for each guest
--
-- Why: the apartment doors use a password. Staff want to save the password
-- they gave each guest on that guest's record, so it is easy to find later.
--
-- What this adds (nothing existing is changed or deleted):
--   - public.guests.door_password: optional text, up to 50 characters.
--
-- Security:
--   - The guests table already only lets active staff (admin and reception)
--     read or change rows, so visitors and guests on the public website can
--     never see this column. No new policy is needed.
--   - Changes are recorded in the existing Activity Log (admin only), the same
--     as every other guest field.
--
-- Rollback (only if ever needed):
--   alter table public.guests drop column if exists door_password;
-- ============================================================================

alter table public.guests
  add column if not exists door_password text
  check (door_password is null or length(door_password) <= 50);
