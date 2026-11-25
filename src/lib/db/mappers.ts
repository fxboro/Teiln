import type {
  CurrencyCode,
  Expense,
  ExpenseCategory,
  ExpenseSplit,
  Group,
  GroupMember,
  Milestone,
  Message,
  Reaction,
  RecurringExpense,
  Settlement,
  SettlementRequest,
  SubscriptionTier,
} from '../../types';
import { fromCents } from '../money';

type Row = Record<string, unknown>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function asRow(value: unknown, label: string): Row {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Row;
}

function requiredString(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value;
}

function requiredUuid(row: Row, key: string): string {
  const value = requiredString(row, key);
  if (!UUID_PATTERN.test(value)) {
    throw new Error(`${key} must be a UUID`);
  }
  return value;
}

function requiredInteger(row: Row, key: string): number {
  const value = row[key];
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`${key} must be an integer`);
  }
  return value;
}

function requiredCurrency(row: Row): CurrencyCode {
  const value = requiredString(row, 'currency');
  if (
    value === 'USD' || value === 'EUR' || value === 'GBP' || value === 'JPY'
    || value === 'CAD' || value === 'CHF' || value === 'AUD'
  ) {
    return value;
  }
  throw new Error('currency is unsupported');
}

function requiredCategory(row: Row): ExpenseCategory {
  const value = requiredString(row, 'category');
  if (
    value === 'dining' || value === 'groceries' || value === 'transport'
    || value === 'housing' || value === 'entertainment' || value === 'travel'
    || value === 'utilities' || value === 'shopping' || value === 'other'
  ) {
    return value;
  }
  throw new Error('category is unsupported');
}

function optionalString(row: Row, key: string): string | undefined {
  const value = row[key];
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`${key} must be a string`);
  return value;
}

function requiredBoolean(row: Row, key: string): boolean {
  const value = row[key];
  if (typeof value !== 'boolean') throw new Error(`${key} must be a boolean`);
  return value;
}

function optionalNumber(row: Row, key: string): number | undefined {
  const value = row[key];
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${key} must be a finite number`);
  }
  return value;
}

function optionalUuid(row: Row, key: string): string | null | undefined {
  const value = row[key];
  if (value === null) return null;
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new Error(`${key} must be a UUID`);
  }
  return value;
}

function mapTier(value: unknown): SubscriptionTier {
  if (value === 'supporter' || value === 'pro') return value;
  return 'free';
}

export function mapGroupMemberRow(value: unknown): GroupMember {
  const row = asRow(value, 'group member');
  const profile = asRow(row.user, 'group member profile');
  const role = requiredString(row, 'role');
  if (role !== 'admin' && role !== 'member') {
    throw new Error('role is unsupported');
  }
  const email = profile.email;
  let profileEmail = '';
  if (typeof email === 'string') {
    profileEmail = email;
  } else if (email !== null && email !== undefined) {
    throw new Error('profile email must be a string or null');
  }
  const fullName = profile.full_name;
  if (typeof fullName !== 'string') throw new Error('profile full_name must be a string');
  const avatarUrl = optionalString(profile, 'avatar_url');

  return {
    id: requiredUuid(row, 'id'),
    group_id: requiredUuid(row, 'group_id'),
    user_id: requiredUuid(row, 'user_id'),
    role,
    joined_at: requiredString(row, 'joined_at'),
    user: {
      id: requiredUuid(profile, 'id'),
      email: profileEmail,
      full_name: fullName,
      avatar_url: avatarUrl,
      tier: mapTier(profile.tier),
      created_at: requiredString(profile, 'created_at'),
    },
  };
}

export function mapGroupRow(value: unknown): Group {
  const row = asRow(value, 'group');
  const budgetCents = row.budget_limit_cents;
  let parsedBudgetCents: number | null;
  if (budgetCents === null || budgetCents === undefined) {
    parsedBudgetCents = null;
  } else if (typeof budgetCents === 'number' && Number.isInteger(budgetCents)) {
    parsedBudgetCents = budgetCents;
  } else {
    throw new Error('budget_limit_cents must be an integer');
  }
  const baseCurrency = requiredString(row, 'base_currency');
  const currency = requiredCurrency({ currency: baseCurrency });

  return {
    id: requiredUuid(row, 'id'),
    name: requiredString(row, 'name'),
    description: optionalString(row, 'description'),
    base_currency: currency,
    created_by: requiredUuid(row, 'created_by'),
    created_at: requiredString(row, 'created_at'),
    is_archived: requiredBoolean(row, 'is_archived'),
    budget_limit: parsedBudgetCents === null
      ? null
      : fromCents(parsedBudgetCents),
    category_icon: optionalString(row, 'category_icon'),
  };
}

export function mapMilestoneRow(value: unknown): Milestone {
  const row = asRow(value, 'milestone');
  const dayNumber = row.day_number;
  let parsedDayNumber: number | undefined;
  if (dayNumber === null || dayNumber === undefined) {
    parsedDayNumber = undefined;
  } else if (typeof dayNumber === 'number' && Number.isInteger(dayNumber)) {
    parsedDayNumber = dayNumber;
  } else {
    throw new Error('day_number must be an integer');
  }
  return {
    id: requiredUuid(row, 'id'),
    group_id: requiredUuid(row, 'group_id'),
    title: requiredString(row, 'title'),
    date: optionalString(row, 'date'),
    day_number: parsedDayNumber,
    description: optionalString(row, 'description'),
    icon: optionalString(row, 'icon'),
    created_at: requiredString(row, 'created_at'),
  };
}

export function mapRecurringExpenseRow(
  value: unknown,
  splitRows: unknown[] = [],
): RecurringExpense {
  const row = asRow(value, 'recurring expense');
  const amountCents = requiredInteger(row, 'amount_cents');
  const frequency = requiredString(row, 'frequency');
  const status = requiredString(row, 'status');
  if (
    frequency !== 'weekly' && frequency !== 'biweekly'
    && frequency !== 'monthly' && frequency !== 'yearly'
  ) {
    throw new Error('frequency is unsupported');
  }
  if (status !== 'active' && status !== 'paused') {
    throw new Error('status is unsupported');
  }

  return {
    id: requiredUuid(row, 'id'),
    group_id: requiredUuid(row, 'group_id'),
    title: requiredString(row, 'title'),
    amount: fromCents(amountCents),
    amount_cents: amountCents,
    currency: requiredCurrency(row),
    category: requiredCategory(row),
    paid_by_user_id: requiredUuid(row, 'paid_by_user_id'),
    frequency,
    start_date: requiredString(row, 'start_date'),
    next_run_date: requiredString(row, 'next_run_date'),
    last_run_date: optionalString(row, 'last_run_date'),
    status,
    notes: optionalString(row, 'notes'),
    splits: splitRows.map((value) => {
      const split = asRow(value, 'recurring expense split');
      const splitAmountCents = requiredInteger(split, 'amount_cents');
      const splitType = requiredString(split, 'split_type');
      if (splitType !== 'equal' && splitType !== 'exact' && splitType !== 'shares') {
        throw new Error('split_type is unsupported');
      }
      return {
        user_id: requiredUuid(split, 'user_id'),
        amount: fromCents(splitAmountCents),
        amount_cents: splitAmountCents,
        split_type: splitType,
      };
    }),
    created_at: requiredString(row, 'created_at'),
  };
}

export function mapExpenseSplitRow(value: unknown): ExpenseSplit {
  const row = asRow(value, 'expense split');
  const amountCents = requiredInteger(row, 'amount_cents');
  const splitType = requiredString(row, 'split_type');
  if (splitType !== 'equal' && splitType !== 'exact' && splitType !== 'shares') {
    throw new Error('split_type is unsupported');
  }

  return {
    id: requiredUuid(row, 'id'),
    expense_id: requiredUuid(row, 'expense_id'),
    user_id: requiredUuid(row, 'user_id'),
    amount: fromCents(amountCents),
    amount_cents: amountCents,
    shares: optionalNumber(row, 'shares'),
    split_type: splitType,
  };
}

export function mapExpenseRow(value: unknown, splitRows: unknown[] = []): Expense {
  const row = asRow(value, 'expense');
  const amountCents = requiredInteger(row, 'amount_cents');
  const receiptItems = row.receipt_items;
  if (receiptItems !== null && receiptItems !== undefined && !Array.isArray(receiptItems)) {
    throw new Error('receipt_items must be an array');
  }
  const mappedReceiptItems = Array.isArray(receiptItems) ? receiptItems.map((item) => {
    const receiptItem = asRow(item, 'receipt item');
    const amount = receiptItem.amount;
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      throw new Error('receipt item amount must be a finite number');
    }
    return { name: requiredString(receiptItem, 'name'), amount };
  }) : undefined;

  return {
    id: requiredUuid(row, 'id'),
    group_id: requiredUuid(row, 'group_id'),
    title: requiredString(row, 'title'),
    amount: fromCents(amountCents),
    amount_cents: amountCents,
    currency: requiredCurrency(row),
    category: requiredCategory(row),
    paid_by_user_id: requiredUuid(row, 'paid_by_user_id'),
    date: requiredString(row, 'date'),
    notes: optionalString(row, 'notes'),
    milestone_id: optionalUuid(row, 'milestone_id'),
    recurring_parent_id: optionalUuid(row, 'recurring_parent_id'),
    receipt_items: mappedReceiptItems,
    created_at: requiredString(row, 'created_at'),
    splits: splitRows.map(mapExpenseSplitRow),
  };
}

export function mapSettlementRow(value: unknown): Settlement {
  const row = asRow(value, 'settlement');
  const amountCents = requiredInteger(row, 'amount_cents');
  return {
    id: requiredUuid(row, 'id'),
    group_id: requiredUuid(row, 'group_id'),
    payer_id: requiredUuid(row, 'payer_id'),
    receiver_id: requiredUuid(row, 'receiver_id'),
    amount: fromCents(amountCents),
    amount_cents: amountCents,
    currency: requiredCurrency(row),
    date: requiredString(row, 'date'),
    notes: optionalString(row, 'notes'),
    created_at: requiredString(row, 'created_at'),
  };
}

export function mapReactionRow(value: unknown): Reaction {
  const row = asRow(value, 'reaction');
  const targetType = requiredString(row, 'target_type');
  if (targetType !== 'expense' && targetType !== 'message' && targetType !== 'settlement') {
    throw new Error('target_type is unsupported');
  }
  return {
    id: requiredUuid(row, 'id'),
    group_id: requiredUuid(row, 'group_id'),
    target_id: requiredUuid(row, 'target_id'),
    target_type: targetType,
    emoji: requiredString(row, 'emoji'),
    user_id: requiredUuid(row, 'user_id'),
    user_name: optionalString(row, 'user_name'),
    created_at: requiredString(row, 'created_at'),
  };
}

export function mapSettlementRequestRow(value: unknown): SettlementRequest {
  const row = asRow(value, 'settlement request');
  const amountCents = requiredInteger(row, 'amount_cents');
  const status = requiredString(row, 'status');
  if (status !== 'pending' && status !== 'settled' && status !== 'declined') {
    throw new Error('status is unsupported');
  }
  return {
    id: requiredUuid(row, 'id'),
    group_id: requiredUuid(row, 'group_id'),
    from_user_id: requiredUuid(row, 'from_user_id'),
    to_user_id: requiredUuid(row, 'to_user_id'),
    amount: fromCents(amountCents),
    amount_cents: amountCents,
    currency: requiredCurrency(row),
    notes: optionalString(row, 'notes'),
    status,
    created_at: requiredString(row, 'created_at'),
  };
}

export function mapMessageRow(value: unknown): Message {
  const row = asRow(value, 'message');
  const messageType = requiredString(row, 'message_type');
  if (
    messageType !== 'chat' && messageType !== 'system_expense'
    && messageType !== 'system_settlement'
  ) {
    throw new Error('message_type is unsupported');
  }
  const metadata = row.metadata;
  if (metadata !== null && metadata !== undefined
    && (typeof metadata !== 'object' || Array.isArray(metadata))) {
    throw new Error('metadata must be an object');
  }

  return {
    id: requiredUuid(row, 'id'),
    group_id: requiredUuid(row, 'group_id'),
    user_id: requiredUuid(row, 'user_id'),
    content: requiredString(row, 'content'),
    message_type: messageType,
    metadata: metadata as Message['metadata'],
    created_at: requiredString(row, 'created_at'),
  };
}
