import { describe, expect, it } from 'vitest';
import { mapExpenseRow, mapGroupRow } from './mappers';

const groupId = '10000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000001';

describe('database row mappers', () => {
  it('maps database cents and budget amounts to the UI major-unit types', () => {
    const expense = mapExpenseRow({
      id: '20000000-0000-4000-8000-000000000001',
      group_id: groupId,
      title: 'Dinner',
      amount_cents: 1234,
      currency: 'EUR',
      category: 'dining',
      paid_by_user_id: userId,
      date: '2026-11-25',
      created_at: '2026-11-25T10:00:00Z',
      receipt_items: null,
    });
    const group = mapGroupRow({
      id: groupId,
      name: 'Friends',
      base_currency: 'EUR',
      created_by: userId,
      created_at: '2026-11-25T10:00:00Z',
      is_archived: false,
      budget_limit_cents: 5000,
    });

    expect(expense.amount).toBe(12.34);
    expect(expense.amount_cents).toBe(1234);
    expect(group.budget_limit).toBe(50);
  });

  it('rejects prototype IDs instead of allowing non-UUID rows into persistence', () => {
    expect(() => mapGroupRow({
      id: 'grp_123',
      name: 'Friends',
      base_currency: 'USD',
      created_by: userId,
      created_at: '2026-11-25T10:00:00Z',
      is_archived: false,
      budget_limit_cents: null,
    })).toThrow(/id must be a UUID/);
  });

  it('rejects rows without integer cents rather than inferring from display amounts', () => {
    expect(() => mapExpenseRow({
      id: '20000000-0000-4000-8000-000000000001',
      group_id: groupId,
      title: 'Dinner',
      amount: 12.34,
      currency: 'EUR',
      category: 'dining',
      paid_by_user_id: userId,
      date: '2026-11-25',
      created_at: '2026-11-25T10:00:00Z',
      receipt_items: null,
    })).toThrow(/amount_cents must be an integer/);
  });
});
