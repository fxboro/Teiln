CREATE OR REPLACE FUNCTION public.create_expense_with_splits(
  p_group_id uuid,
  p_title text,
  p_amount_cents integer,
  p_currency text,
  p_category text,
  p_paid_by_user_id uuid,
  p_date date,
  p_splits jsonb,
  p_notes text DEFAULT NULL,
  p_milestone_id uuid DEFAULT NULL,
  p_receipt_items jsonb DEFAULT NULL,
  p_recurring_parent_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  created_expense_id uuid;
  split_row jsonb;
  split_user_id uuid;
  split_amount_cents integer;
  split_shares numeric;
  caller_id uuid := auth.uid();
BEGIN
  IF caller_id IS NULL OR NOT public.is_group_member(p_group_id, caller_id) THEN
    RAISE EXCEPTION 'Group membership is required'
      USING ERRCODE = '42501';
  END IF;

  IF p_splits IS NULL OR jsonb_typeof(p_splits) <> 'array' OR jsonb_array_length(p_splits) = 0 THEN
    RAISE EXCEPTION 'At least one expense split is required'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.expenses (
    group_id,
    title,
    amount_cents,
    currency,
    category,
    paid_by_user_id,
    date,
    notes,
    milestone_id,
    receipt_items,
    recurring_parent_id
  )
  VALUES (
    p_group_id,
    p_title,
    p_amount_cents,
    p_currency,
    p_category,
    p_paid_by_user_id,
    p_date,
    p_notes,
    p_milestone_id,
    p_receipt_items,
    p_recurring_parent_id
  )
  RETURNING id INTO created_expense_id;

  FOR split_row IN SELECT value FROM jsonb_array_elements(p_splits)
  LOOP
    IF COALESCE(split_row ->> 'user_id', '') !~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR COALESCE(split_row ->> 'amount_cents', '') !~ '^[0-9]+$'
    THEN
      RAISE EXCEPTION 'Expense split has invalid user_id or amount_cents'
        USING ERRCODE = '22023';
    END IF;

    split_user_id := (split_row ->> 'user_id')::uuid;
    split_amount_cents := (split_row ->> 'amount_cents')::integer;
    split_shares := COALESCE((split_row ->> 'shares')::numeric, 1);

    INSERT INTO public.expense_splits (
      expense_id,
      user_id,
      amount_cents,
      shares,
      split_type
    )
    VALUES (
      created_expense_id,
      split_user_id,
      split_amount_cents,
      split_shares,
      COALESCE(split_row ->> 'split_type', 'equal')
    );
  END LOOP;

  RETURN created_expense_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_recurring_expense_with_splits(
  p_group_id uuid,
  p_title text,
  p_amount_cents integer,
  p_currency text,
  p_category text,
  p_paid_by_user_id uuid,
  p_frequency text,
  p_start_date date,
  p_next_run_date date,
  p_splits jsonb,
  p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  created_recurring_expense_id uuid;
  split_row jsonb;
  split_user_id uuid;
  split_amount_cents integer;
  split_shares numeric;
  caller_id uuid := auth.uid();
BEGIN
  IF caller_id IS NULL OR NOT public.is_group_member(p_group_id, caller_id) THEN
    RAISE EXCEPTION 'Group membership is required'
      USING ERRCODE = '42501';
  END IF;

  IF p_splits IS NULL OR jsonb_typeof(p_splits) <> 'array' OR jsonb_array_length(p_splits) = 0 THEN
    RAISE EXCEPTION 'At least one recurring expense split is required'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.recurring_expenses (
    group_id,
    title,
    amount_cents,
    currency,
    category,
    paid_by_user_id,
    frequency,
    start_date,
    next_run_date,
    notes
  )
  VALUES (
    p_group_id,
    p_title,
    p_amount_cents,
    p_currency,
    p_category,
    p_paid_by_user_id,
    p_frequency,
    p_start_date,
    p_next_run_date,
    p_notes
  )
  RETURNING id INTO created_recurring_expense_id;

  FOR split_row IN SELECT value FROM jsonb_array_elements(p_splits)
  LOOP
    IF COALESCE(split_row ->> 'user_id', '') !~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR COALESCE(split_row ->> 'amount_cents', '') !~ '^[0-9]+$'
    THEN
      RAISE EXCEPTION 'Recurring expense split has invalid user_id or amount_cents'
        USING ERRCODE = '22023';
    END IF;

    split_user_id := (split_row ->> 'user_id')::uuid;
    split_amount_cents := (split_row ->> 'amount_cents')::integer;
    split_shares := COALESCE((split_row ->> 'shares')::numeric, 1);

    INSERT INTO public.recurring_expense_splits (
      recurring_expense_id,
      user_id,
      amount_cents,
      shares,
      split_type
    )
    VALUES (
      created_recurring_expense_id,
      split_user_id,
      split_amount_cents,
      split_shares,
      COALESCE(split_row ->> 'split_type', 'equal')
    );
  END LOOP;

  RETURN created_recurring_expense_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_expense_with_splits(
  uuid, text, integer, text, text, uuid, date, jsonb, text, uuid, jsonb, uuid
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_recurring_expense_with_splits(
  uuid, text, integer, text, text, uuid, text, date, date, jsonb, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_expense_with_splits(
  uuid, text, integer, text, text, uuid, date, jsonb, text, uuid, jsonb, uuid
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_recurring_expense_with_splits(
  uuid, text, integer, text, text, uuid, text, date, date, jsonb, text
) TO authenticated;
