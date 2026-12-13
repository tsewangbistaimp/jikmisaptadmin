-- ============================================================================
-- AI assistant, Step 13: reception can take over a chat ("AI Chats" page)
--
-- Adds to public.ai_conversations:
--   needs_human     true when the guest asked for a person, or wrote while
--                   reception had the chat and nobody has answered yet
--   needs_human_at  when that started (oldest waiting chats first)
-- (handled_by already exists: the staff member who took over.)
--
-- Three small functions for staff (the ai_* tables stay read-only for the
-- browser; these are the only way staff can change a chat):
--   staff_take_over_chat(chat)          AI stops, reception replies
--   staff_hand_back_chat(chat)          AI replies again
--   staff_send_chat_message(chat, text) reception's reply (only after take over)
-- Each one checks that the caller is active staff (admin or reception).
-- Visitors and logged-in guests cannot run them.
--
-- Additive only: no existing data is changed.
--
-- Rollback (only if ever needed):
--   drop function if exists public.staff_take_over_chat(uuid);
--   drop function if exists public.staff_hand_back_chat(uuid);
--   drop function if exists public.staff_send_chat_message(uuid, text);
--   alter table public.ai_conversations drop column if exists needs_human,
--     drop column if exists needs_human_at;
-- ============================================================================

alter table public.ai_conversations
  add column if not exists needs_human    boolean not null default false,
  add column if not exists needs_human_at timestamptz;

create index if not exists idx_ai_conversations_needs_human
  on public.ai_conversations (needs_human_at) where needs_human;

-- ---- Take over ------------------------------------------------------------------
create or replace function public.staff_take_over_chat(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_active_staff() then
    raise exception 'Only staff can take over a chat' using errcode = '42501';
  end if;

  update public.ai_conversations
     set mode = 'human', handled_by = auth.uid()
   where id = p_conversation_id and mode <> 'closed';
  if not found then
    raise exception 'Chat not found or closed' using errcode = 'P0002';
  end if;

  insert into public.ai_messages (conversation_id, sender, content)
  values (p_conversation_id, 'system', 'Reception took over the chat');
end;
$$;

-- ---- Hand back to the AI --------------------------------------------------------------
create or replace function public.staff_hand_back_chat(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_active_staff() then
    raise exception 'Only staff can hand a chat back' using errcode = '42501';
  end if;

  update public.ai_conversations
     set mode = 'ai', handled_by = null, needs_human = false, needs_human_at = null
   where id = p_conversation_id and mode = 'human';
  if not found then
    raise exception 'Chat not found or not taken over' using errcode = 'P0002';
  end if;

  insert into public.ai_messages (conversation_id, sender, content)
  values (p_conversation_id, 'system', 'Chat handed back to the AI');
end;
$$;

-- ---- Reception's reply ----------------------------------------------------------------
create or replace function public.staff_send_chat_message(p_conversation_id uuid, p_content text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_text text := btrim(coalesce(p_content, ''));
  v_id uuid;
begin
  if not public.is_active_staff() then
    raise exception 'Only staff can reply' using errcode = '42501';
  end if;
  if length(v_text) = 0 or length(v_text) > 2000 then
    raise exception 'A reply must be 1 to 2000 characters' using errcode = '22023';
  end if;

  -- Only in a chat reception has taken over, so the AI and staff never both answer.
  update public.ai_conversations
     set needs_human = false, needs_human_at = null, last_message_at = now()
   where id = p_conversation_id and mode = 'human';
  if not found then
    raise exception 'Take over the chat first' using errcode = 'P0002';
  end if;

  insert into public.ai_messages (conversation_id, sender, content, staff_id)
  values (p_conversation_id, 'staff', v_text, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.staff_take_over_chat(uuid) from public, anon;
revoke all on function public.staff_hand_back_chat(uuid) from public, anon;
revoke all on function public.staff_send_chat_message(uuid, text) from public, anon;
grant execute on function public.staff_take_over_chat(uuid) to authenticated;
grant execute on function public.staff_hand_back_chat(uuid) to authenticated;
grant execute on function public.staff_send_chat_message(uuid, text) to authenticated;
