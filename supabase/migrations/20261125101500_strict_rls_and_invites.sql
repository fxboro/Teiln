CREATE OR REPLACE FUNCTION public.is_group_member(p_group_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.group_members AS gm
      WHERE gm.group_id = p_group_id
        AND gm.user_id = p_user_id
    );
$$;

CREATE OR REPLACE FUNCTION public.is_group_admin(p_group_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.group_members AS gm
      WHERE gm.group_id = p_group_id
        AND gm.user_id = p_user_id
        AND gm.role = 'admin'
    );
$$;

CREATE OR REPLACE FUNCTION public.current_plan(p_user_id uuid DEFAULT auth.uid())
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  selected_plan text;
BEGIN
  IF p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Users can only read their own plan'
      USING ERRCODE = '42501';
  END IF;

  SELECT s.plan INTO selected_plan
  FROM public.subscriptions AS s
  WHERE s.user_id = p_user_id
    AND s.status IN ('active', 'trialing')
    AND s.current_period_end > now()
  ORDER BY (s.plan = 'pro') DESC, s.current_period_end DESC
  LIMIT 1;

  RETURN COALESCE(selected_plan, 'free');
END;
$$;

CREATE OR REPLACE FUNCTION public.create_group(
  p_name text,
  p_base_currency text DEFAULT 'USD',
  p_description text DEFAULT NULL,
  p_budget_limit_cents integer DEFAULT NULL,
  p_category_icon text DEFAULT 'receipt'
)
RETURNS TABLE (group_id uuid, invite_token text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  created_group_id uuid;
  raw_token text;
  caller_id uuid := auth.uid();
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required'
      USING ERRCODE = '42501';
  END IF;
  IF auth.jwt() ->> 'is_anonymous' = 'true' THEN
    RAISE EXCEPTION 'Anonymous users cannot create groups'
      USING ERRCODE = '42501';
  END IF;

  raw_token := encode(extensions.gen_random_bytes(16), 'hex');

  INSERT INTO public.groups (
    name,
    description,
    base_currency,
    created_by,
    budget_limit_cents,
    category_icon
  )
  VALUES (
    p_name,
    p_description,
    p_base_currency,
    caller_id,
    p_budget_limit_cents,
    p_category_icon
  )
  RETURNING id INTO created_group_id;

  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (created_group_id, caller_id, 'admin');

  INSERT INTO public.group_invites (group_id, token_hash, expires_at, created_by)
  VALUES (
    created_group_id,
    encode(extensions.digest(convert_to(raw_token, 'UTF8'), 'sha256'), 'hex'),
    now() + interval '30 days',
    caller_id
  );

  RETURN QUERY SELECT created_group_id, raw_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_group(p_raw_token text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller_id uuid := auth.uid();
  joined_group_id uuid;
  token_digest text;
BEGIN
  IF caller_id IS NULL OR p_raw_token IS NULL OR length(p_raw_token) <> 32 THEN
    RAISE EXCEPTION 'Invalid or expired invitation'
      USING ERRCODE = 'P0001';
  END IF;

  token_digest := encode(
    extensions.digest(convert_to(p_raw_token, 'UTF8'), 'sha256'),
    'hex'
  );

  SELECT gi.group_id INTO joined_group_id
  FROM public.group_invites AS gi
  WHERE gi.token_hash = token_digest
    AND gi.revoked_at IS NULL
    AND (gi.expires_at IS NULL OR gi.expires_at > now())
  FOR UPDATE;

  IF joined_group_id IS NULL THEN
    RAISE EXCEPTION 'Invalid or expired invitation'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (joined_group_id, caller_id, 'member')
  ON CONFLICT (group_id, user_id) DO NOTHING;

  RETURN joined_group_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.rotate_invite(p_group_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller_id uuid := auth.uid();
  raw_token text;
BEGIN
  IF caller_id IS NULL OR NOT public.is_group_admin(p_group_id, caller_id) THEN
    RAISE EXCEPTION 'Group administrator permission is required'
      USING ERRCODE = '42501';
  END IF;

  raw_token := encode(extensions.gen_random_bytes(16), 'hex');

  UPDATE public.group_invites
  SET revoked_at = now()
  WHERE group_id = p_group_id
    AND revoked_at IS NULL;

  INSERT INTO public.group_invites (group_id, token_hash, expires_at, created_by)
  VALUES (
    p_group_id,
    encode(extensions.digest(convert_to(raw_token, 'UTF8'), 'sha256'), 'hex'),
    now() + interval '30 days',
    caller_id
  );

  RETURN raw_token;
END;
$$;

ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE public.groups FORCE ROW LEVEL SECURITY;
ALTER TABLE public.group_members FORCE ROW LEVEL SECURITY;
ALTER TABLE public.group_invites FORCE ROW LEVEL SECURITY;
ALTER TABLE public.milestones FORCE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_expenses FORCE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_expense_splits FORCE ROW LEVEL SECURITY;
ALTER TABLE public.expenses FORCE ROW LEVEL SECURITY;
ALTER TABLE public.expense_splits FORCE ROW LEVEL SECURITY;
ALTER TABLE public.settlements FORCE ROW LEVEL SECURITY;
ALTER TABLE public.messages FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reactions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_scans FORCE ROW LEVEL SECURITY;

CREATE POLICY profiles_select_shared
  ON public.profiles FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.group_members AS gm
      WHERE gm.user_id = profiles.id
        AND public.is_group_member(gm.group_id, auth.uid())
    )
  );
CREATE POLICY profiles_update_self
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

CREATE POLICY groups_select_member
  ON public.groups FOR SELECT TO authenticated
  USING (public.is_group_member(id, auth.uid()));
CREATE POLICY groups_update_admin
  ON public.groups FOR UPDATE TO authenticated
  USING (public.is_group_admin(id, auth.uid()))
  WITH CHECK (public.is_group_admin(id, auth.uid()));

CREATE POLICY group_members_select_member
  ON public.group_members FOR SELECT TO authenticated
  USING (public.is_group_member(group_id, auth.uid()));

CREATE POLICY milestones_group_member
  ON public.milestones FOR ALL TO authenticated
  USING (public.is_group_member(group_id, auth.uid()))
  WITH CHECK (public.is_group_member(group_id, auth.uid()));
CREATE POLICY recurring_expenses_group_member
  ON public.recurring_expenses FOR ALL TO authenticated
  USING (public.is_group_member(group_id, auth.uid()))
  WITH CHECK (public.is_group_member(group_id, auth.uid()));
CREATE POLICY expenses_group_member
  ON public.expenses FOR ALL TO authenticated
  USING (public.is_group_member(group_id, auth.uid()))
  WITH CHECK (public.is_group_member(group_id, auth.uid()));
CREATE POLICY settlements_group_member
  ON public.settlements FOR ALL TO authenticated
  USING (public.is_group_member(group_id, auth.uid()))
  WITH CHECK (public.is_group_member(group_id, auth.uid()));
CREATE POLICY messages_group_member
  ON public.messages FOR ALL TO authenticated
  USING (public.is_group_member(group_id, auth.uid()))
  WITH CHECK (public.is_group_member(group_id, auth.uid()));
CREATE POLICY reactions_group_member
  ON public.reactions FOR ALL TO authenticated
  USING (public.is_group_member(group_id, auth.uid()))
  WITH CHECK (public.is_group_member(group_id, auth.uid()));
CREATE POLICY settlement_requests_group_member
  ON public.settlement_requests FOR ALL TO authenticated
  USING (public.is_group_member(group_id, auth.uid()))
  WITH CHECK (public.is_group_member(group_id, auth.uid()));

CREATE POLICY expense_splits_group_member
  ON public.expense_splits FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.expenses AS e
      WHERE e.id = expense_splits.expense_id
        AND public.is_group_member(e.group_id, auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.expenses AS e
      WHERE e.id = expense_splits.expense_id
        AND public.is_group_member(e.group_id, auth.uid())
    )
  );
CREATE POLICY recurring_expense_splits_group_member
  ON public.recurring_expense_splits FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.recurring_expenses AS re
      WHERE re.id = recurring_expense_splits.recurring_expense_id
        AND public.is_group_member(re.group_id, auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.recurring_expenses AS re
      WHERE re.id = recurring_expense_splits.recurring_expense_id
        AND public.is_group_member(re.group_id, auth.uid())
    )
  );

GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (full_name, avatar_url) ON public.profiles TO authenticated;
GRANT SELECT ON public.groups TO authenticated;
GRANT UPDATE (name, description, base_currency, is_archived, budget_limit_cents, category_icon)
  ON public.groups TO authenticated;
GRANT SELECT ON public.group_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.milestones,
  public.recurring_expenses,
  public.recurring_expense_splits,
  public.expenses,
  public.expense_splits,
  public.settlements,
  public.messages,
  public.reactions,
  public.settlement_requests
TO authenticated;

REVOKE ALL ON public.group_invites, public.subscriptions, public.receipt_scans FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.is_group_member(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_group_admin(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_plan(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_group(text, text, text, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_group(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rotate_invite(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_group_member(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_group_admin(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_plan(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_group(text, text, text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_group(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_invite(uuid) TO authenticated;
