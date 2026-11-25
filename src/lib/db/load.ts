import type {
  Expense,
  Group,
  GroupMember,
  Message,
  Milestone,
  Reaction,
  RecurringExpense,
  Settlement,
  SettlementRequest,
} from '../../types';
import { requireSupabaseClient } from './client';
import {
  mapExpenseRow,
  mapExpenseSplitRow,
  mapGroupMemberRow,
  mapGroupRow,
  mapMessageRow,
  mapMilestoneRow,
  mapReactionRow,
  mapRecurringExpenseRow,
  mapSettlementRequestRow,
  mapSettlementRow,
} from './mappers';

export interface GroupDataSnapshot {
  groups: Group[];
  groupMembers: GroupMember[];
  expenses: Expense[];
  settlements: Settlement[];
  messages: Message[];
  reactions: Reaction[];
  milestones: Milestone[];
  recurringExpenses: RecurringExpense[];
  settlementRequests: SettlementRequest[];
}

interface IdentifiedRow {
  [key: string]: unknown;
}

async function loadRows(table: string, select = '*'): Promise<unknown[]> {
  const client = requireSupabaseClient();
  const { data, error } = await client.from(table).select(select);
  if (error) throw new Error(`Failed to load ${table}: ${error.message}`);
  if (!Array.isArray(data)) throw new Error(`Supabase returned invalid ${table} rows`);
  return data;
}

function groupByStringKey(rows: unknown[], key: string): Map<string, unknown[]> {
  const grouped = new Map<string, unknown[]>();
  for (const value of rows) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`Supabase returned an invalid row for ${key}`);
    }
    const row = value as IdentifiedRow;
    const id = row[key];
    if (typeof id !== 'string') throw new Error(`Supabase row is missing ${key}`);
    const collection = grouped.get(id) ?? [];
    collection.push(value);
    grouped.set(id, collection);
  }
  return grouped;
}

export async function loadGroupDataSnapshot(): Promise<GroupDataSnapshot> {
  const [
    groupRows,
    memberRows,
    expenseRows,
    expenseSplitRows,
    settlementRows,
    messageRows,
    reactionRows,
    milestoneRows,
    recurringExpenseRows,
    recurringSplitRows,
    settlementRequestRows,
  ] = await Promise.all([
    loadRows('groups'),
    loadRows('group_members', '*, user:profiles(*)'),
    loadRows('expenses'),
    loadRows('expense_splits'),
    loadRows('settlements'),
    loadRows('messages'),
    loadRows('reactions'),
    loadRows('milestones'),
    loadRows('recurring_expenses'),
    loadRows('recurring_expense_splits'),
    loadRows('settlement_requests'),
  ]);

  const splitsByExpenseId = groupByStringKey(expenseSplitRows, 'expense_id');
  const mappedExpenseSplits = new Map(
    Array.from(splitsByExpenseId, ([id, splits]) => [id, splits.map(mapExpenseSplitRow)]),
  );
  const splitsByRecurringId = groupByStringKey(recurringSplitRows, 'recurring_expense_id');

  return {
    groups: groupRows.map(mapGroupRow),
    groupMembers: memberRows.map(mapGroupMemberRow),
    expenses: expenseRows.map((row) => {
      if (typeof row !== 'object' || row === null || Array.isArray(row)) {
        throw new Error('Supabase returned an invalid expense row');
      }
      const id = (row as IdentifiedRow).id;
      if (typeof id !== 'string') throw new Error('Supabase expense is missing its id');
      return mapExpenseRow(row, mappedExpenseSplits.get(id) ?? []);
    }),
    settlements: settlementRows.map(mapSettlementRow),
    messages: messageRows.map(mapMessageRow),
    reactions: reactionRows.map(mapReactionRow),
    milestones: milestoneRows.map(mapMilestoneRow),
    recurringExpenses: recurringExpenseRows.map((row) => {
      if (typeof row !== 'object' || row === null || Array.isArray(row)) {
        throw new Error('Supabase returned an invalid recurring expense row');
      }
      const id = (row as IdentifiedRow).id;
      if (typeof id !== 'string') throw new Error('Supabase recurring expense is missing its id');
      return mapRecurringExpenseRow(row, splitsByRecurringId.get(id) ?? []);
    }),
    settlementRequests: settlementRequestRows.map(mapSettlementRequestRow),
  };
}
