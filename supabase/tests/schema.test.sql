CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SELECT plan(22);

SELECT has_table('public', 'profiles', 'profiles table exists');
SELECT has_table('public', 'groups', 'groups table exists');
SELECT has_table('public', 'group_members', 'group_members table exists');
SELECT has_table('public', 'expenses', 'expenses table exists');
SELECT has_table('public', 'expense_splits', 'expense_splits table exists');
SELECT has_table('public', 'group_invites', 'group_invites table exists');
SELECT has_table('public', 'settlements', 'settlements table exists');
SELECT has_table('public', 'messages', 'messages table exists');
SELECT has_table('public', 'reactions', 'reactions table exists');
SELECT has_table('public', 'milestones', 'milestones table exists');
SELECT has_table('public', 'recurring_expenses', 'recurring_expenses table exists');
SELECT has_table('public', 'recurring_expense_splits', 'recurring_expense_splits table exists');
SELECT has_table('public', 'settlement_requests', 'settlement_requests table exists');
SELECT has_table('public', 'subscriptions', 'subscriptions table exists');
SELECT has_table('public', 'receipt_scans', 'receipt_scans table exists');

SELECT col_type_is('public', 'expenses', 'amount_cents', 'integer', 'expense amounts use integer cents');
SELECT col_type_is('public', 'expense_splits', 'amount_cents', 'integer', 'split amounts use integer cents');
SELECT col_type_is('public', 'settlements', 'amount_cents', 'integer', 'settlement amounts use integer cents');
SELECT ok(
  NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'tier'
  ),
  'profiles does not expose a writable tier column'
);
SELECT has_trigger('auth', 'users', 'on_auth_user_created', 'new auth users receive a profile');
SELECT has_trigger('public', 'expenses', 'expenses_split_total', 'expense split totals are checked');
SELECT has_trigger('public', 'expense_splits', 'expense_splits_total', 'split writes recheck totals');

SELECT * FROM finish();
ROLLBACK;
