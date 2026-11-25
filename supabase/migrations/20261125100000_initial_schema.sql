CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  email text,
  full_name text NOT NULL DEFAULT '',
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  description text,
  base_currency text NOT NULL DEFAULT 'USD'
    CHECK (base_currency IN ('USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF', 'AUD')),
  created_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  is_archived boolean NOT NULL DEFAULT false,
  budget_limit_cents integer CHECK (budget_limit_cents IS NULL OR budget_limit_cents >= 0),
  category_icon text DEFAULT 'receipt',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.group_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (group_id, user_id)
);

CREATE TABLE public.group_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) > 0),
  date date,
  day_number integer CHECK (day_number IS NULL OR day_number >= 0),
  description text,
  icon text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.recurring_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) > 0),
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  currency text NOT NULL,
  category text NOT NULL DEFAULT 'other'
    CHECK (category IN ('dining', 'groceries', 'transport', 'housing', 'entertainment', 'travel', 'utilities', 'shopping', 'other')),
  paid_by_user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  frequency text NOT NULL CHECK (frequency IN ('weekly', 'biweekly', 'monthly', 'yearly')),
  start_date date NOT NULL,
  next_run_date date NOT NULL,
  last_run_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (group_id, paid_by_user_id)
    REFERENCES public.group_members (group_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE public.recurring_expense_splits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recurring_expense_id uuid NOT NULL REFERENCES public.recurring_expenses (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  shares numeric(8, 3) NOT NULL DEFAULT 1 CHECK (shares > 0),
  split_type text NOT NULL DEFAULT 'equal' CHECK (split_type IN ('equal', 'exact', 'shares')),
  UNIQUE (recurring_expense_id, user_id)
);

CREATE TABLE public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) > 0),
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  currency text NOT NULL,
  category text NOT NULL DEFAULT 'dining'
    CHECK (category IN ('dining', 'groceries', 'transport', 'housing', 'entertainment', 'travel', 'utilities', 'shopping', 'other')),
  paid_by_user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  date date NOT NULL DEFAULT current_date,
  notes text,
  receipt_items jsonb,
  milestone_id uuid REFERENCES public.milestones (id) ON DELETE SET NULL,
  recurring_parent_id uuid REFERENCES public.recurring_expenses (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (group_id, paid_by_user_id)
    REFERENCES public.group_members (group_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE public.expense_splits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL REFERENCES public.expenses (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  shares numeric(8, 3) NOT NULL DEFAULT 1 CHECK (shares > 0),
  split_type text NOT NULL DEFAULT 'equal' CHECK (split_type IN ('equal', 'exact', 'shares')),
  UNIQUE (expense_id, user_id)
);

CREATE TABLE public.settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  payer_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  receiver_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL,
  date date NOT NULL DEFAULT current_date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (payer_id <> receiver_id),
  FOREIGN KEY (group_id, payer_id)
    REFERENCES public.group_members (group_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, receiver_id)
    REFERENCES public.group_members (group_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  content text NOT NULL CHECK (length(btrim(content)) > 0),
  message_type text NOT NULL DEFAULT 'chat'
    CHECK (message_type IN ('chat', 'system_expense', 'system_settlement')),
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (group_id, user_id)
    REFERENCES public.group_members (group_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE public.reactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  target_id uuid NOT NULL,
  target_type text NOT NULL CHECK (target_type IN ('expense', 'message', 'settlement')),
  emoji text NOT NULL CHECK (length(emoji) BETWEEN 1 AND 32),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (group_id, user_id)
    REFERENCES public.group_members (group_id, user_id) ON DELETE RESTRICT,
  UNIQUE (target_id, target_type, user_id, emoji)
);

CREATE TABLE public.settlement_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  from_user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  to_user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL,
  notes text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'settled', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_user_id <> to_user_id),
  FOREIGN KEY (group_id, from_user_id)
    REFERENCES public.group_members (group_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, to_user_id)
    REFERENCES public.group_members (group_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('paddle', 'creem')),
  provider_customer_id text,
  provider_subscription_id text UNIQUE,
  plan text NOT NULL CHECK (plan IN ('supporter', 'pro')),
  status text NOT NULL CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'paused')),
  current_period_end timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.receipt_scans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX groups_created_by_idx ON public.groups (created_by);
CREATE INDEX group_members_user_id_idx ON public.group_members (user_id);
CREATE INDEX group_invites_group_id_idx ON public.group_invites (group_id);
CREATE INDEX milestones_group_id_idx ON public.milestones (group_id);
CREATE INDEX recurring_expenses_group_id_idx ON public.recurring_expenses (group_id);
CREATE INDEX recurring_expense_splits_user_id_idx ON public.recurring_expense_splits (user_id);
CREATE INDEX expenses_group_id_date_idx ON public.expenses (group_id, date);
CREATE INDEX expenses_paid_by_user_id_idx ON public.expenses (paid_by_user_id);
CREATE INDEX expense_splits_user_id_idx ON public.expense_splits (user_id);
CREATE INDEX settlements_group_id_idx ON public.settlements (group_id);
CREATE INDEX messages_group_id_created_at_idx ON public.messages (group_id, created_at);
CREATE INDEX reactions_group_id_idx ON public.reactions (group_id);
CREATE INDEX settlement_requests_group_id_idx ON public.settlement_requests (group_id);
CREATE INDEX subscriptions_user_id_idx ON public.subscriptions (user_id);
CREATE INDEX receipt_scans_user_id_created_at_idx ON public.receipt_scans (user_id, created_at);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', ''),
    NEW.raw_user_meta_data ->> 'avatar_url'
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.validate_group_currency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  group_currency text;
BEGIN
  SELECT base_currency INTO group_currency
  FROM public.groups
  WHERE id = NEW.group_id;

  IF group_currency IS NULL OR NEW.currency IS DISTINCT FROM group_currency THEN
    RAISE EXCEPTION 'Transaction currency must match the group base currency'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER expenses_group_currency
  BEFORE INSERT OR UPDATE OF group_id, currency ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.validate_group_currency();
CREATE TRIGGER settlements_group_currency
  BEFORE INSERT OR UPDATE OF group_id, currency ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.validate_group_currency();
CREATE TRIGGER recurring_expenses_group_currency
  BEFORE INSERT OR UPDATE OF group_id, currency ON public.recurring_expenses
  FOR EACH ROW EXECUTE FUNCTION public.validate_group_currency();
CREATE TRIGGER settlement_requests_group_currency
  BEFORE INSERT OR UPDATE OF group_id, currency ON public.settlement_requests
  FOR EACH ROW EXECUTE FUNCTION public.validate_group_currency();

CREATE OR REPLACE FUNCTION public.prevent_base_currency_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.base_currency IS DISTINCT FROM NEW.base_currency
    AND (
      EXISTS (SELECT 1 FROM public.expenses WHERE group_id = OLD.id)
      OR EXISTS (SELECT 1 FROM public.settlements WHERE group_id = OLD.id)
      OR EXISTS (SELECT 1 FROM public.recurring_expenses WHERE group_id = OLD.id)
      OR EXISTS (SELECT 1 FROM public.settlement_requests WHERE group_id = OLD.id)
    )
  THEN
    RAISE EXCEPTION 'Group currency cannot change after financial records exist'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER groups_immutable_currency_after_activity
  BEFORE UPDATE OF base_currency ON public.groups
  FOR EACH ROW EXECUTE FUNCTION public.prevent_base_currency_change();

CREATE OR REPLACE FUNCTION public.assert_expense_split_total(p_expense_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  expected_cents integer;
  actual_cents bigint;
BEGIN
  SELECT amount_cents INTO expected_cents
  FROM public.expenses
  WHERE id = p_expense_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(sum(amount_cents), 0) INTO actual_cents
  FROM public.expense_splits
  WHERE expense_id = p_expense_id;

  IF actual_cents <> expected_cents THEN
    RAISE EXCEPTION 'Expense split total must equal expense amount'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_expense_split_total()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'expenses' THEN
    PERFORM public.assert_expense_split_total(NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.assert_expense_split_total(OLD.expense_id);
  ELSE
    PERFORM public.assert_expense_split_total(NEW.expense_id);
    IF TG_OP = 'UPDATE' AND NEW.expense_id IS DISTINCT FROM OLD.expense_id THEN
      PERFORM public.assert_expense_split_total(OLD.expense_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER expenses_split_total
  AFTER INSERT OR UPDATE OF amount_cents ON public.expenses
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.enforce_expense_split_total();
CREATE CONSTRAINT TRIGGER expense_splits_total
  AFTER INSERT OR UPDATE OR DELETE ON public.expense_splits
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.enforce_expense_split_total();

CREATE OR REPLACE FUNCTION public.validate_expense_split_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  split_group_id uuid;
BEGIN
  SELECT group_id INTO split_group_id
  FROM public.expenses
  WHERE id = NEW.expense_id;

  IF NOT EXISTS (
    SELECT 1
    FROM public.group_members
    WHERE group_id = split_group_id AND user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Expense split user must be a group member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER expense_splits_group_member
  BEFORE INSERT OR UPDATE OF expense_id, user_id ON public.expense_splits
  FOR EACH ROW EXECUTE FUNCTION public.validate_expense_split_member();

CREATE OR REPLACE FUNCTION public.validate_recurring_split_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  split_group_id uuid;
BEGIN
  SELECT group_id INTO split_group_id
  FROM public.recurring_expenses
  WHERE id = NEW.recurring_expense_id;

  IF NOT EXISTS (
    SELECT 1
    FROM public.group_members
    WHERE group_id = split_group_id AND user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Recurring expense split user must be a group member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER recurring_expense_splits_group_member
  BEFORE INSERT OR UPDATE OF recurring_expense_id, user_id ON public.recurring_expense_splits
  FOR EACH ROW EXECUTE FUNCTION public.validate_recurring_split_member();

CREATE OR REPLACE FUNCTION public.validate_reaction_target()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_group_id uuid;
BEGIN
  IF NEW.target_type = 'expense' THEN
    SELECT group_id INTO target_group_id
    FROM public.expenses
    WHERE id = NEW.target_id;
  ELSIF NEW.target_type = 'message' THEN
    SELECT group_id INTO target_group_id
    FROM public.messages
    WHERE id = NEW.target_id;
  ELSE
    SELECT group_id INTO target_group_id
    FROM public.settlements
    WHERE id = NEW.target_id;
  END IF;

  IF target_group_id IS DISTINCT FROM NEW.group_id THEN
    RAISE EXCEPTION 'Reaction target must belong to the same group'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER reactions_target_group
  BEFORE INSERT OR UPDATE OF group_id, target_id, target_type ON public.reactions
  FOR EACH ROW EXECUTE FUNCTION public.validate_reaction_target();

CREATE OR REPLACE FUNCTION public.validate_recurring_split_total(p_recurring_expense_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  expected_cents integer;
  actual_cents bigint;
BEGIN
  SELECT amount_cents INTO expected_cents
  FROM public.recurring_expenses
  WHERE id = p_recurring_expense_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(sum(amount_cents), 0) INTO actual_cents
  FROM public.recurring_expense_splits
  WHERE recurring_expense_id = p_recurring_expense_id;

  IF actual_cents <> expected_cents THEN
    RAISE EXCEPTION 'Recurring expense split total must equal expense amount'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_recurring_split_total()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'recurring_expenses' THEN
    PERFORM public.validate_recurring_split_total(NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.validate_recurring_split_total(OLD.recurring_expense_id);
  ELSE
    PERFORM public.validate_recurring_split_total(NEW.recurring_expense_id);
    IF TG_OP = 'UPDATE' AND NEW.recurring_expense_id IS DISTINCT FROM OLD.recurring_expense_id THEN
      PERFORM public.validate_recurring_split_total(OLD.recurring_expense_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER recurring_expenses_split_total
  AFTER INSERT OR UPDATE OF amount_cents ON public.recurring_expenses
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.enforce_recurring_split_total();
CREATE CONSTRAINT TRIGGER recurring_expense_splits_total
  AFTER INSERT OR UPDATE OR DELETE ON public.recurring_expense_splits
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.enforce_recurring_split_total();

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'profiles', 'groups', 'group_members', 'group_invites', 'milestones',
    'recurring_expenses', 'recurring_expense_splits', 'expenses',
    'expense_splits', 'settlements', 'messages', 'reactions',
    'settlement_requests', 'subscriptions', 'receipt_scans'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
  END LOOP;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE
      public.expenses,
      public.messages,
      public.settlements,
      public.settlement_requests;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END;
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
