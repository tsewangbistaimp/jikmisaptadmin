-- ============================================================================
-- Chat upgrade, Phase 4: hear guests' voice messages
--
-- Adds to public.ai_messages (all empty for other messages):
--   audio_status   saving -> ready, or failed
--   audio_path     the file in the chat-audio folder
--   audio_type     the kind of file, e.g. audio/ogg
--   audio_seconds  the length, when we could read it
--
-- And one private storage bucket, "chat-audio" (audio only, max 5 MB, which
-- is far more than a normal voice message). Active staff can open the files
-- through links that expire. Only server code can add files; nobody can
-- change or delete them from the browser.
--
-- Additive only: no existing data, column, function or policy changes. Safe
-- to run more than once.
--
-- Rollback (only if ever needed; deploy the older function and page first,
-- and empty the bucket on the Storage page):
--   drop policy if exists "chat_audio_staff_select" on storage.objects;
--   alter table public.ai_messages drop column if exists audio_status,
--     drop column if exists audio_path, drop column if exists audio_type,
--     drop column if exists audio_seconds;
-- ============================================================================

alter table public.ai_messages
  add column if not exists audio_status text
    check (audio_status is null or audio_status in ('saving', 'ready', 'failed')),
  add column if not exists audio_path text,
  add column if not exists audio_type text,
  add column if not exists audio_seconds integer
    check (audio_seconds is null or audio_seconds >= 0);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-audio', 'chat-audio', false, 5242880,
        array['audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/amr'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "chat_audio_staff_select" on storage.objects;
create policy "chat_audio_staff_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'chat-audio' and public.is_active_staff());
