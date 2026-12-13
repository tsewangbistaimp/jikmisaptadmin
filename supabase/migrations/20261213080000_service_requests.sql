-- ============================================================================
-- AI assistant, Step 11: Service requests ("Service Requests" page)
--
-- New table public.service_requests: one row per guest request (cleaning,
-- towels, a repair, a taxi, ...). In this step reception adds them by hand;
-- in Step 12 the AI will add them too (source = 'ai', with the chat linked).
--
-- Status: new, assigned, in_progress, pending, completed, cancelled, escalated.
-- Reception assigns a staff member by hand.
--
-- Who can do what:
--   - Active staff (admin + reception): see, add, edit, assign, change status.
--   - Only admin: delete.
--   - Visitors and logged-in guests: nothing.
--
-- The database fills in automatically (can't be faked from the browser):
--   created_by / updated_by / updated_at, completed_at (when status becomes
--   completed), and status 'assigned' when a new request gets a staff member.
--
-- Additive only: no existing data is changed.
--
-- Rollback (only if ever needed):
--   drop table if exists public.service_requests;
--   drop function if exists public.set_service_request_fields();
-- ============================================================================

create table if not exists public.service_requests (
  id               uuid primary key default gen_random_uuid(),
  -- Short number shown to people, like SR-12.
  request_no       bigint generated always as identity unique,
  category         text not null default 'other'
                   check (category in ('cleaning', 'towels_linen', 'maintenance', 'taxi', 'food', 'laundry', 'other')),
  title            text not null check (length(trim(title)) between 1 and 200),
  details          text check (details is null or length(details) <= 2000),
  room_id          uuid references public.rooms (id) on delete set null,
  booking_id       uuid references public.bookings (id) on delete set null,
  priority         text not null default 'normal' check (priority in ('low', 'normal', 'urgent')),
  status           text not null default 'new'
                   check (status in ('new', 'assigned', 'in_progress', 'pending', 'completed', 'cancelled', 'escalated')),
  assigned_to      uuid references public.profiles (id) on delete set null,
  staff_notes      text check (staff_notes is null or length(staff_notes) <= 4000),
  -- Where it came from: 'staff' (added on the page) or 'ai' (Step 12).
  source           text not null default 'staff' check (source in ('staff', 'ai')),
  conversation_id  uuid references public.ai_conversations (id) on delete set null,
  created_by       uuid references public.profiles (id) on delete set null,
  updated_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  completed_at     timestamptz
);

create index if not exists idx_service_requests_status on public.service_requests (status, created_at desc);
create index if not exists idx_service_requests_booking on public.service_requests (booking_id);
create index if not exists idx_service_requests_room on public.service_requests (room_id);
create index if not exists idx_service_requests_assigned on public.service_requests (assigned_to);

create or replace function public.set_service_request_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    -- Where a request came from never changes.
    new.source := old.source;
    new.conversation_id := old.conversation_id;
  end if;

  -- A new request that gets a staff member becomes "assigned".
  if new.status = 'new' and new.assigned_to is not null
     and (tg_op = 'INSERT' or old.assigned_to is distinct from new.assigned_to) then
    new.status := 'assigned';
  end if;

  -- Completed time: set when it becomes completed, cleared if it is reopened.
  if new.status = 'completed' then
    if tg_op = 'INSERT' or old.status is distinct from 'completed' then
      new.completed_at := now();
    else
      new.completed_at := old.completed_at;
    end if;
  else
    new.completed_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_service_requests_fields on public.service_requests;
create trigger trg_service_requests_fields
  before insert or update on public.service_requests
  for each row execute function public.set_service_request_fields();

-- ---- Security ----------------------------------------------------------------
alter table public.service_requests enable row level security;

revoke all on public.service_requests from anon, authenticated;
grant select, insert, update, delete on public.service_requests to authenticated;

drop policy if exists "service_requests_staff_select" on public.service_requests;
create policy "service_requests_staff_select" on public.service_requests
  for select to authenticated using (public.is_active_staff());

drop policy if exists "service_requests_staff_insert" on public.service_requests;
create policy "service_requests_staff_insert" on public.service_requests
  for insert to authenticated with check (public.is_active_staff());

drop policy if exists "service_requests_staff_update" on public.service_requests;
create policy "service_requests_staff_update" on public.service_requests
  for update to authenticated using (public.is_active_staff()) with check (public.is_active_staff());

drop policy if exists "service_requests_admin_delete" on public.service_requests;
create policy "service_requests_admin_delete" on public.service_requests
  for delete to authenticated using (public.is_admin());
