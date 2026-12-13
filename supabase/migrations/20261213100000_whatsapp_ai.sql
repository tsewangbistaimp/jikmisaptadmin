-- ============================================================================
-- AI assistant, Step 16: the AI answers guests on WhatsApp
--
-- Adds:
--   ai_settings.whatsapp_enabled   a separate on/off switch for WhatsApp.
--                                  Starts OFF: until admin turns it on, guest
--                                  messages on WhatsApp are ignored exactly
--                                  as before (nothing is saved or answered).
--   One open WhatsApp chat per phone number (a unique index), so two quick
--   messages from the same guest can't start two chats.
--
-- The chat tables already had a WhatsApp channel, the guest's number and
-- WhatsApp message ids (Step 1), so nothing else changes. Additive only: no
-- existing data is changed.
--
-- Rollback (only if ever needed):
--   drop index if exists public.uq_ai_conversations_open_whatsapp;
--   alter table public.ai_settings drop column if exists whatsapp_enabled;
-- ============================================================================

alter table public.ai_settings
  add column if not exists whatsapp_enabled boolean not null default false;

create unique index if not exists uq_ai_conversations_open_whatsapp
  on public.ai_conversations (whatsapp_phone)
  where channel = 'whatsapp' and mode <> 'closed';
