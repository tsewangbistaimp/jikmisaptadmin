-- ============================================================================
-- Chat upgrade, Phase 3: message ticks and no double replies
--
-- Adds to public.ai_messages (all empty for old messages):
--   delivery_status  for messages we send on WhatsApp:
--                    sending -> sent -> delivered -> read, or failed
--   delivery_error   why it failed, in plain words for staff
--   client_id        a key the staff page makes for each reply. Unique, so
--                    the same reply can't be saved and sent twice.
--
-- And one function, used by the whatsapp-staff-reply Edge Function:
--   staff_send_whatsapp_message(chat, text, key)  the same checks as
--   staff_send_chat_message (which stays, for website chats).
--
-- Additive only: no existing data, column, function or policy changes. Safe
-- to run more than once.
--
-- Rollback (only if ever needed; deploy the older functions and page first):
--   drop function if exists public.staff_send_whatsapp_message(uuid, text, uuid);
--   drop index if exists public.uq_ai_messages_client_id;
--   alter table public.ai_messages drop column if exists delivery_status,
--     drop column if exists delivery_error, drop column if exists client_id;
-- ============================================================================

alter table public.ai_messages
  add column if not exists delivery_status text
    check (delivery_status is null or delivery_status in ('sending', 'sent', 'delivered', 'read', 'failed')),
  add column if not exists delivery_error text
    check (delivery_error is null or length(delivery_error) <= 500),
  add column if not exists client_id uuid;

create unique index if not exists uq_ai_messages_client_id
  on public.ai_messages (client_id) where client_id is not null;

-- ---- Reception's WhatsApp reply ---------------------------------------------
-- is_new is false when this key was already used: the caller must not send it
-- on WhatsApp again, and gets the status of the reply saved the first time.
create or replace function public.staff_send_whatsapp_message(
  p_conversation_id uuid,
  p_content text,
  p_client_id uuid
)
returns table (message_id uuid, is_new boolean, delivery_status text, delivery_error text)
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
  if p_client_id is null then
    raise exception 'The reply has no key' using errcode = '22023';
  end if;
  if length(v_text) = 0 or length(v_text) > 2000 then
    raise exception 'A reply must be 1 to 2000 characters' using errcode = '22023';
  end if;

  -- Only in a chat reception has taken over, so the AI and staff never both
  -- answer. This also locks the chat, so two clicks are handled one by one.
  perform 1 from public.ai_conversations c
   where c.id = p_conversation_id and c.mode = 'human' and c.channel = 'whatsapp'
   for update;
  if not found then
    raise exception 'Take over the chat first' using errcode = 'P0002';
  end if;

  insert into public.ai_messages (conversation_id, sender, content, staff_id, delivery_status, client_id)
  values (p_conversation_id, 'staff', v_text, auth.uid(), 'sending', p_client_id)
  on conflict (client_id) where client_id is not null do nothing
  returning id into v_id;

  if v_id is null then
    return query
      select m.id, false, m.delivery_status, m.delivery_error
        from public.ai_messages m
       where m.client_id = p_client_id and m.conversation_id = p_conversation_id;
    if not found then
      raise exception 'This reply key was used in another chat' using errcode = '22023';
    end if;
    return;
  end if;

  update public.ai_conversations
     set needs_human = false, needs_human_at = null, last_message_at = now()
   where id = p_conversation_id;
  return query select v_id, true, 'sending'::text, null::text;
end;
$$;

revoke all on function public.staff_send_whatsapp_message(uuid, text, uuid) from public, anon;
grant execute on function public.staff_send_whatsapp_message(uuid, text, uuid) to authenticated;
