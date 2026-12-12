-- ============================================================================
-- Security fix: stop staff from changing their own role or status
--
-- Problem: the "profiles_self_update" policy (20260707000000_init.sql) let any
-- logged-in user update their OWN profiles row with no column limits. A
-- receptionist could run, from the browser console:
--   supabase.from('profiles').update({ role: 'admin' }).eq('id', myId)
-- and become an admin.
--
-- Fix: remove that policy. No screen in the admin app updates the logged-in
-- user's own profile, so no feature depends on it. Admins still manage every
-- profile through the existing "profiles_admin_all" policy and the
-- admin-manage-user Edge Function. No data or columns are changed.
--
-- Rollback (only if ever needed - it re-opens the hole):
--   create policy "profiles_self_update" on public.profiles for update
--     using (id = auth.uid());
-- ============================================================================

drop policy if exists "profiles_self_update" on public.profiles;
