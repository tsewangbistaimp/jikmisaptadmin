-- ============================================================================
-- Live updates for the AI Chats page
--
-- Why: the AI Chats page asked for new messages every 5 to 10 seconds, so
-- staff saw them late. With these two tables in the "supabase_realtime"
-- publication, the page is told the moment something changes, the same way
-- the Bookings pages already work (20260726000000_enable_bookings_realtime).
--
-- Security: the existing row level security still applies. Only active staff
-- can read these tables, so only active staff receive what is in a chat. (A
-- visitor who listens on purpose gets an empty "Unauthorized" notice that
-- something changed: no text, phone number or chat id.)
--
-- No data, columns or policies change. Safe to run more than once.
--
-- Rollback (only if ever needed):
--   alter publication supabase_realtime drop table public.ai_messages;
--   alter publication supabase_realtime drop table public.ai_conversations;
-- ============================================================================

do $$
declare
  t text;
begin
  foreach t in array array['ai_conversations', 'ai_messages'] loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
