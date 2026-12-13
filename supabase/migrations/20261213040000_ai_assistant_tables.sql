-- ============================================================================
-- AI Guest Assistant, Step 1: chat tables
--
-- Why: "Jikmis Assistant" (website chat now, WhatsApp later) needs a place
-- to keep its settings, chats, messages and costs before anything else can
-- be built. Nothing here talks to an AI yet. These are empty tables.
--
-- What this adds (nothing existing is changed or deleted):
--   - public.ai_settings       one row of settings. AI starts OFF.
--   - public.ai_conversations  one row per chat (website or WhatsApp)
--   - public.ai_messages       every message in a chat
--   - public.ai_usage          tokens and cost of every AI reply (for the
--                              $8 alert, the $10 pause and the cost report)
--
-- Security:
--   - Visitors (anon) can't read or write any of these tables.
--   - Active staff can READ chats and messages, and the settings.
--   - Only admin can CHANGE settings, and only admin can read costs.
--   - Chats, messages and usage are written only by server code (Edge
--     Functions using the service-role key, added in a later step).
--
-- Rollback (only if ever needed):
--   drop table if exists public.ai_usage;
--   drop table if exists public.ai_messages;
--   drop table if exists public.ai_conversations;
--   drop table if exists public.ai_settings;
-- ============================================================================

-- ---- 1. ai_settings (exactly one row) --------------------------------------
create table if not exists public.ai_settings (
  -- Always true, so the table can only ever hold one row.
  id                  boolean primary key default true check (id),

  -- Master on/off switch. Starts OFF, so nothing happens until admin turns it on.
  enabled             boolean not null default false,

  -- AI model name. A setting, not hard-coded, so it can be changed later.
  model               text not null default 'claude-haiku-5-5'
                      check (length(trim(model)) > 0),

  -- Monthly AI budget in US dollars: alert at alert_at_usd, pause at the budget.
  monthly_budget_usd  numeric(10, 2) not null default 10 check (monthly_budget_usd > 0),
  alert_at_usd        numeric(10, 2) not null default 8 check (alert_at_usd > 0),

  -- Reception working hours (Nepal time). Outside them the AI tells guests
  -- that reception will reply in the morning.
  reception_opens     time not null default '08:00',
  reception_closes    time not null default '22:00',
  timezone            text not null default 'Asia/Kathmandu',

  updated_by          uuid references public.profiles (id) on delete set null,
  updated_at          timestamptz not null default now(),

  constraint ai_settings_alert_below_budget check (alert_at_usd <= monthly_budget_usd),
  constraint ai_settings_hours_order check (reception_opens < reception_closes)
);

insert into public.ai_settings (id) values (true) on conflict (id) do nothing;

drop trigger if exists trg_ai_settings_updated_at on public.ai_settings;
create trigger trg_ai_settings_updated_at
  before update on public.ai_settings
  for each row execute function public.set_updated_at();

-- ---- 2. ai_conversations -----------------------------------------------------
create table if not exists public.ai_conversations (
  id                    uuid primary key default gen_random_uuid(),

  channel               text not null check (channel in ('website', 'whatsapp')),

  -- WhatsApp: the guest's number (digits only, like 9779812345678).
  whatsapp_phone        text check (whatsapp_phone is null or whatsapp_phone ~ '^[0-9]{8,15}$'),

  -- Website: a hash of the secret chat token kept in the guest's browser.
  -- Only the hash is stored, so a database leak can't be used to join a chat.
  website_token_hash    text unique,

  -- Filled in only after the guest is verified (booking code + phone, or
  -- WhatsApp number matching a booking). Kept empty otherwise.
  guest_id              uuid references public.guests (id) on delete set null,
  verified_booking_id   uuid references public.bookings (id) on delete set null,
  verified_at           timestamptz,

  -- 'en' or 'ne' (Nepali, including Roman Nepali). Empty until known.
  language              text check (language is null or language in ('en', 'ne')),

  -- ai     = Jikmis Assistant replies
  -- human  = reception has taken over, so the AI stays quiet
  -- closed = chat finished
  mode                  text not null default 'ai' check (mode in ('ai', 'human', 'closed')),
  handled_by            uuid references public.profiles (id) on delete set null,

  last_message_at       timestamptz not null default now(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint ai_conversations_whatsapp_needs_phone
    check (channel <> 'whatsapp' or whatsapp_phone is not null),
  constraint ai_conversations_website_needs_token
    check (channel <> 'website' or website_token_hash is not null)
);

create index if not exists idx_ai_conversations_last_message
  on public.ai_conversations (last_message_at desc);
create index if not exists idx_ai_conversations_whatsapp_phone
  on public.ai_conversations (whatsapp_phone) where whatsapp_phone is not null;
create index if not exists idx_ai_conversations_mode
  on public.ai_conversations (mode);

drop trigger if exists trg_ai_conversations_updated_at on public.ai_conversations;
create trigger trg_ai_conversations_updated_at
  before update on public.ai_conversations
  for each row execute function public.set_updated_at();

-- ---- 3. ai_messages ------------------------------------------------------------
create table if not exists public.ai_messages (
  id                    uuid primary key default gen_random_uuid(),
  conversation_id       uuid not null references public.ai_conversations (id) on delete cascade,

  -- guest = the guest, assistant = Jikmis Assistant, staff = reception,
  -- system = automatic notes (e.g. "handed over to reception")
  sender                text not null check (sender in ('guest', 'assistant', 'staff', 'system')),
  content               text not null check (length(content) between 1 and 8000),

  -- Which staff member wrote it (only for sender = 'staff').
  staff_id              uuid references public.profiles (id) on delete set null,

  -- WhatsApp's own message ID. Unique, so if Meta sends the same webhook
  -- twice the message is only saved once.
  whatsapp_message_id   text,

  created_at            timestamptz not null default now()
);

create unique index if not exists uq_ai_messages_whatsapp_message_id
  on public.ai_messages (whatsapp_message_id) where whatsapp_message_id is not null;
create index if not exists idx_ai_messages_conversation
  on public.ai_messages (conversation_id, created_at);

-- ---- 4. ai_usage ----------------------------------------------------------------
create table if not exists public.ai_usage (
  id                    uuid primary key default gen_random_uuid(),

  -- Kept even after old chats are deleted (90-day clean-up), so the monthly
  -- cost report stays correct.
  conversation_id       uuid references public.ai_conversations (id) on delete set null,

  model                 text not null,
  input_tokens          int not null default 0 check (input_tokens >= 0),
  cached_input_tokens   int not null default 0 check (cached_input_tokens >= 0),
  output_tokens         int not null default 0 check (output_tokens >= 0),
  cost_usd              numeric(12, 6) not null default 0 check (cost_usd >= 0),

  created_at            timestamptz not null default now()
);

create index if not exists idx_ai_usage_created_at on public.ai_usage (created_at desc);

-- ---- Security -------------------------------------------------------------------
alter table public.ai_settings      enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages      enable row level security;
alter table public.ai_usage         enable row level security;

-- Visitors get nothing. Logged-in users may only read (and admin may update
-- settings). Everything else is server-only.
revoke all on public.ai_settings, public.ai_conversations, public.ai_messages, public.ai_usage
  from anon, authenticated;
grant select on public.ai_settings, public.ai_conversations, public.ai_messages, public.ai_usage
  to authenticated;
grant update on public.ai_settings to authenticated;

drop policy if exists "ai_settings_staff_select" on public.ai_settings;
create policy "ai_settings_staff_select" on public.ai_settings
  for select to authenticated using (public.is_active_staff());

drop policy if exists "ai_settings_admin_update" on public.ai_settings;
create policy "ai_settings_admin_update" on public.ai_settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "ai_conversations_staff_select" on public.ai_conversations;
create policy "ai_conversations_staff_select" on public.ai_conversations
  for select to authenticated using (public.is_active_staff());

drop policy if exists "ai_messages_staff_select" on public.ai_messages;
create policy "ai_messages_staff_select" on public.ai_messages
  for select to authenticated using (public.is_active_staff());

drop policy if exists "ai_usage_admin_select" on public.ai_usage;
create policy "ai_usage_admin_select" on public.ai_usage
  for select to authenticated using (public.is_admin());
