import type { CurrencyCode, ExpenseCategory } from '../../types';
import { toCents } from '../money';
import { assertUuid, requireSupabaseClient } from './client';

interface ExpenseWriteSplit {
  userId: string;
  amount: number;
  splitType: 'equal' | 'exact' | 'shares';
  shares?: number;
}

interface ExpenseWriteInput {
  groupId: string;
  title: string;
  amount: number;
  currency: CurrencyCode;
  category: ExpenseCategory;
  paidByUserId: string;
  date: string;
  notes?: string;
  milestoneId?: string | null;
  receiptItems?: Array<{ name: string; amount: number }>;
  recurringParentId?: string | null;
  splits: ExpenseWriteSplit[];
}

export async function createExpense(input: ExpenseWriteInput): Promise<string> {
  assertUuid(input.groupId, 'groupId');
  assertUuid(input.paidByUserId, 'paidByUserId');
  if (input.milestoneId) assertUuid(input.milestoneId, 'milestoneId');
  if (input.recurringParentId) assertUuid(input.recurringParentId, 'recurringParentId');
  if (input.splits.length === 0) throw new Error('An expense must include at least one split');

  const splits = input.splits.map((split) => {
    assertUuid(split.userId, 'split.userId');
    return {
      user_id: split.userId,
      amount_cents: toCents(split.amount),
      split_type: split.splitType,
      shares: split.shares,
    };
  });

  const client = requireSupabaseClient();
  const { data, error } = await client.rpc('create_expense_with_splits', {
    p_group_id: input.groupId,
    p_title: input.title.trim(),
    p_amount_cents: toCents(input.amount),
    p_currency: input.currency,
    p_category: input.category,
    p_paid_by_user_id: input.paidByUserId,
    p_date: input.date,
    p_splits: splits,
    p_notes: input.notes ?? null,
    p_milestone_id: input.milestoneId ?? null,
    p_receipt_items: input.receiptItems ?? null,
    p_recurring_parent_id: input.recurringParentId ?? null,
  });

  if (error) throw new Error(`Failed to create expense: ${error.message}`);
  if (typeof data !== 'string') {
    throw new Error('Supabase returned an invalid create_expense response');
  }
  assertUuid(data, 'expense_id');
  return data;
}
