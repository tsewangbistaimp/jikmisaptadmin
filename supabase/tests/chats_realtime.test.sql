-- ============================================================================
-- Tests for 20261225000000_chats_realtime
--
-- Run with:  supabase test db
--
-- Checks that both chat tables send live updates, and that the rules which
-- decide who may receive them are still in place. Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(6);

select ok(
  exists (select 1 from pg_publication_tables
          where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ai_conversations'),
  'ai_conversations sends live updates');
select ok(
  exists (select 1 from pg_publication_tables
          where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ai_messages'),
  'ai_messages sends live updates');

-- Live updates follow row level security, so it must stay on.
select ok((select relrowsecurity from pg_class where oid = 'public.ai_conversations'::regclass),
  'row level security is on for ai_conversations');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_messages'::regclass),
  'row level security is on for ai_messages');

-- Visitors can read neither table, so they get no live updates.
select ok(not has_table_privilege('anon', 'public.ai_conversations', 'select'), 'visitors cannot read chats');
select ok(not has_table_privilege('anon', 'public.ai_messages', 'select'), 'visitors cannot read messages');

select * from finish();
rollback;
