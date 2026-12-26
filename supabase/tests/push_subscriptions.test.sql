-- ============================================================================
-- Tests for 20261228000000_push_subscriptions (phone alerts, Step 2)
--
-- Run with:  supabase test db
--
-- Checks who can turn alerts on and off. Rolled back at the end.
-- ============================================================================
begin;

create extension if not exists pgtap with schema extensions;

select plan(12);

insert into auth.users (id, email) values
  ('e7e7e7e7-0000-0000-0000-000000000001', 'test-ps-a@example.com'),
  ('e7e7e7e7-0000-0000-0000-000000000002', 'test-ps-b@example.com'),
  ('e7e7e7e7-0000-0000-0000-000000000003', 'test-ps-guest@example.com');
insert into public.profiles (id, full_name, username, role, status) values
  ('e7e7e7e7-0000-0000-0000-000000000001', 'PS A', 'test_ps_a', 'receptionist', 'active'),
  ('e7e7e7e7-0000-0000-0000-000000000002', 'PS B', 'test_ps_b', 'receptionist', 'active');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e7e7e7e7-0000-0000-0000-000000000001","role":"authenticated"}';

select lives_ok(
  $$select public.save_push_subscription('https://web.push.apple.com/test-ps-1', repeat('A', 87), repeat('B', 22))$$,
  'staff can turn on alerts');
select lives_ok(
  $$select public.save_push_subscription('https://web.push.apple.com/test-ps-1', repeat('C', 87), repeat('B', 22))$$,
  'turning on again is fine');
select throws_ok(
  $$select public.save_push_subscription('https://example.com/web.push.apple.com/', repeat('A', 87), repeat('B', 22))$$,
  '23514', null, 'another website is refused');
select throws_ok(
  $$select public.save_push_subscription('https://evilpush.apple.com.example.com/x', repeat('A', 87), repeat('B', 22))$$,
  '23514', null, 'a look-alike address is refused');
select throws_ok(
  $$select * from public.push_subscriptions$$,
  '42501', null, 'the browser cannot read the table');

set local request.jwt.claims = '{"sub":"e7e7e7e7-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select public.delete_push_subscription('https://web.push.apple.com/test-ps-1')$$,
  'removing the phone of somebody else gives no error');
reset role;
select is(
  (select staff_id::text || ' ' || left(p256dh, 1) from public.push_subscriptions where endpoint = 'https://web.push.apple.com/test-ps-1'),
  'e7e7e7e7-0000-0000-0000-000000000001 C', 'but it stays, saved once with the newest key');

set local role authenticated;
select public.save_push_subscription('https://web.push.apple.com/test-ps-1', repeat('A', 87), repeat('B', 22));
reset role;
select is(
  (select staff_id::text from public.push_subscriptions where endpoint = 'https://web.push.apple.com/test-ps-1'),
  'e7e7e7e7-0000-0000-0000-000000000002', 'a shared phone belongs to whoever logged in last');

set local role authenticated;
select public.delete_push_subscription('https://web.push.apple.com/test-ps-1');
reset role;
select is(
  (select count(*)::int from public.push_subscriptions where endpoint = 'https://web.push.apple.com/test-ps-1'),
  0, 'staff can turn off their own alerts');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e7e7e7e7-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$select public.save_push_subscription('https://web.push.apple.com/test-ps-2', repeat('A', 87), repeat('B', 22))$$,
  '42501', null, 'a logged-in guest cannot turn on alerts');
reset role;
select ok(
  not has_function_privilege('anon', 'public.save_push_subscription(text, text, text)', 'execute'),
  'visitors cannot turn on alerts');
select ok(
  not has_function_privilege('anon', 'public.delete_push_subscription(text)', 'execute'),
  'visitors cannot turn off alerts');

select * from finish();
rollback;
