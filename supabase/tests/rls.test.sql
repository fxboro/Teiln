CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SELECT plan(17);

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, is_anonymous
) VALUES
  ('00000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'rls-a@example.test', '', now(), '{"provider":"email","providers":["email"]}', '{}', false),
  ('00000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'rls-b@example.test', '', now(), '{"provider":"email","providers":["email"]}', '{}', false),
  ('00000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'rls-c@example.test', '', now(), '{"provider":"email","providers":["email"]}', '{}', false),
  ('00000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', NULL, '', NULL, '{"provider":"anonymous","providers":["anonymous"]}', '{}', true);

INSERT INTO public.groups (id, name, created_by, base_currency) VALUES
  ('10000000-0000-4000-8000-000000000001', 'Group A', '00000000-0000-4000-8000-000000000001', 'USD'),
  ('10000000-0000-4000-8000-000000000002', 'Group B', '00000000-0000-4000-8000-000000000002', 'USD');

INSERT INTO public.group_members (group_id, user_id, role) VALUES
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'admin'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', 'admin');

INSERT INTO public.expenses (id, group_id, title, amount_cents, currency, paid_by_user_id) VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'A expense', 100, 'USD', '00000000-0000-4000-8000-000000000001'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'B expense', 200, 'USD', '00000000-0000-4000-8000-000000000002');

INSERT INTO public.expense_splits (expense_id, user_id, amount_cents) VALUES
  ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 100),
  ('20000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', 200);

INSERT INTO public.group_invites (group_id, token_hash, expires_at, created_by) VALUES
  (
    '10000000-0000-4000-8000-000000000001',
    encode(extensions.digest(convert_to('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'UTF8'), 'sha256'), 'hex'),
    now() + interval '30 days',
    '00000000-0000-4000-8000-000000000001'
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    encode(extensions.digest(convert_to('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'UTF8'), 'sha256'), 'hex'),
    now() - interval '1 day',
    '00000000-0000-4000-8000-000000000002'
  );

SET LOCAL ROLE anon;
SELECT throws_ok(
  $$SELECT count(*) FROM public.expenses$$,
  '42501'::char(5),
  NULL::text,
  'anonymous role cannot read expenses'
);
SELECT throws_ok(
  $$SELECT count(*) FROM public.groups$$,
  '42501'::char(5),
  NULL::text,
  'anonymous role cannot enumerate groups'
);
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
SET LOCAL ROLE authenticated;
SELECT is(
  (SELECT count(*) FROM public.expenses WHERE group_id = '10000000-0000-4000-8000-000000000002'),
  0::bigint,
  'user A cannot read user B group expenses'
);
SELECT is(
  (SELECT count(*) FROM public.expenses WHERE group_id = '10000000-0000-4000-8000-000000000001'),
  1::bigint,
  'user A can read their own group expenses'
);
SELECT throws_ok(
  $$INSERT INTO public.expenses (group_id, title, amount_cents, currency, paid_by_user_id)
    VALUES ('10000000-0000-4000-8000-000000000002', 'Cross-group write', 1, 'USD',
            '00000000-0000-4000-8000-000000000001')$$,
  '42501'::char(5),
  NULL::text,
  'user A cannot write into user B group'
);
SELECT throws_ok(
  $$SELECT public.join_group('wrong-token')$$,
  'P0001'::char(5),
  'Invalid or expired invitation',
  'invalid invite tokens are rejected'
);
SELECT is(public.current_plan(), 'free', 'users without a subscription have the free plan');
SELECT throws_ok(
  $$SELECT public.current_plan('00000000-0000-4000-8000-000000000002')$$,
  '42501'::char(5),
  'Users can only read their own plan',
  'users cannot read another user plan'
);
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
SET LOCAL ROLE authenticated;
SELECT is(
  public.join_group('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
  '10000000-0000-4000-8000-000000000001'::uuid,
  'a valid invite joins the requested group'
);
SELECT ok(
  public.create_expense_with_splits(
    '10000000-0000-4000-8000-000000000001',
    'Atomic expense',
    300,
    'USD',
    'dining',
    '00000000-0000-4000-8000-000000000002',
    current_date,
    '[{"user_id":"00000000-0000-4000-8000-000000000002","amount_cents":300,"split_type":"equal"}]'::jsonb
  ) IS NOT NULL,
  'members can create expenses with exact splits in one transaction'
);
SELECT is(
  (SELECT count(*) FROM public.expenses WHERE group_id = '10000000-0000-4000-8000-000000000001'),
  2::bigint,
  'joined user can read group expenses'
);
SELECT throws_ok(
  $$SELECT public.join_group('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')$$,
  'P0001'::char(5),
  'Invalid or expired invitation',
  'expired invites are rejected'
);
SELECT throws_ok(
  $$INSERT INTO public.subscriptions (user_id, provider, plan, status)
    VALUES ('00000000-0000-4000-8000-000000000002', 'paddle', 'pro', 'active')$$,
  '42501'::char(5),
  NULL::text,
  'clients cannot insert subscriptions'
);
SELECT throws_ok(
  $$SELECT count(*) FROM public.group_invites$$,
  '42501'::char(5),
  NULL::text,
  'invite token hashes are not readable by clients'
);
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000004","role":"authenticated","is_anonymous":true}', true);
SET LOCAL ROLE authenticated;
SELECT is(
  (SELECT count(*) FROM public.expenses),
  0::bigint,
  'an anonymous user without membership cannot read group expenses'
);
RESET ROLE;

SELECT throws_ok(
  $$INSERT INTO public.expenses (group_id, title, amount_cents, currency, paid_by_user_id)
    VALUES ('10000000-0000-4000-8000-000000000001', 'Non-member payer', 1, 'USD',
              '00000000-0000-4000-8000-000000000003')$$,
  '23503'::char(5),
  NULL::text,
  'an expense payer must be a group member'
);
UPDATE public.expense_splits
SET amount_cents = 99
WHERE expense_id = '20000000-0000-4000-8000-000000000001';
SELECT throws_ok(
  $$SELECT public.assert_expense_split_total('20000000-0000-4000-8000-000000000001')$$,
  '23514'::char(5),
  'Expense split total must equal expense amount',
  'split totals must match the expense amount'
);

SELECT * FROM finish();
ROLLBACK;
