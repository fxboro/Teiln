import { describe, expect, it } from 'vitest';
import type { Expense, ExpenseSplit, Settlement } from '../types';
import { calculateBalances, toDisplayBalances } from './debtSimplification';
import { sumCents } from './money';

function expense(partial: {
  id?: string;
  amount_cents: number;
  amount?: number;
  paid_by_user_id: string;
  splits?: ExpenseSplit[];
}): Expense {
  return {
    id: partial.id ?? 'exp',
    group_id: 'grp',
    title: 'Expense',
    amount: partial.amount ?? partial.amount_cents / 100,
    amount_cents: partial.amount_cents,
    currency: 'USD',
    category: 'other',
    paid_by_user_id: partial.paid_by_user_id,
    date: '2026-01-01',
    created_at: '2026-01-01T00:00:00Z',
    splits: partial.splits ?? [],
  };
}

function split(userId: string, amountCents: number, expenseId = 'exp'): ExpenseSplit {
  return {
    id: `sp-${userId}`,
    expense_id: expenseId,
    user_id: userId,
    amount: amountCents / 100,
    amount_cents: amountCents,
    split_type: 'equal',
  };
}

function settlement(payerId: string, receiverId: string, amountCents: number): Settlement {
  return {
    id: `stl-${payerId}-${receiverId}`,
    group_id: 'grp',
    payer_id: payerId,
    receiver_id: receiverId,
    amount: amountCents / 100,
    amount_cents: amountCents,
    currency: 'USD',
    date: '2026-01-02',
    created_at: '2026-01-02T00:00:00Z',
  };
}

function netSum(nets: Record<string, number>): number {
  return sumCents(Object.values(nets));
}

describe('calculateBalances', () => {
  it('returns zeros for an empty member list', () => {
    const result = calculateBalances([], [], [], {});
    expect(result).toEqual({
      netBalances: {},
      simplifiedDebts: [],
      totalGroupSpent: 0,
    });
  });

  it('does not emit a debt for a zero amount', () => {
    const result = calculateBalances(
      ['A', 'B'],
      [expense({ amount_cents: 0, paid_by_user_id: 'A' })],
      [],
      {},
    );
    expect(result.simplifiedDebts).toEqual([]);
    expect(result.netBalances).toEqual({ A: 0, B: 0 });
  });

  it('settles to zero after an equal split and a full repayment', () => {
    const result = calculateBalances(
      ['A', 'B'],
      [
        expense({
          amount_cents: 100,
          paid_by_user_id: 'A',
          splits: [split('A', 50), split('B', 50)],
        }),
      ],
      [settlement('B', 'A', 50)],
      {},
    );

    expect(result.netBalances.A).toBe(0);
    expect(result.netBalances.B).toBe(0);
    expect(result.simplifiedDebts).toEqual([]);
  });

  it('keeps a zero-sum after two expenses and a partial settlement', () => {
    const result = calculateBalances(
      ['A', 'B'],
      [
        expense({
          id: 'e1',
          amount_cents: 1000,
          paid_by_user_id: 'A',
          splits: [split('A', 500, 'e1'), split('B', 500, 'e1')],
        }),
        expense({
          id: 'e2',
          amount_cents: 400,
          paid_by_user_id: 'B',
          splits: [split('A', 200, 'e2'), split('B', 200, 'e2')],
        }),
      ],
      [settlement('B', 'A', 200)],
      {},
    );

    expect(netSum(result.netBalances)).toBe(0);
    expect(result.netBalances.A).toBe(100);
    expect(result.netBalances.B).toBe(-100);
    expect(result.simplifiedDebts).toEqual([
      expect.objectContaining({ from_user_id: 'B', to_user_id: 'A', amount: 100 }),
    ]);
  });

  it('splits a missing splits array equally and gives the remainder to the payer', () => {
    const result = calculateBalances(
      ['A', 'B', 'C'],
      [expense({ amount_cents: 100, paid_by_user_id: 'B' })],
      [],
      {},
    );

    // B paid 100 and is debited 34; A and C are debited 33.
    expect(result.netBalances).toEqual({ A: -33, B: 66, C: -33 });
    expect(netSum(result.netBalances)).toBe(0);
    expect(result.totalGroupSpent).toBe(100);
  });

  it('gives a 1-cent remainder to the payer and never a negative share', () => {
    const result = calculateBalances(
      ['A', 'B', 'C'],
      [expense({ amount_cents: 1, paid_by_user_id: 'A' })],
      [],
      {},
    );

    expect(result.netBalances).toEqual({ A: 0, B: 0, C: 0 });
    expect(result.simplifiedDebts).toEqual([]);
  });

  it('falls back to the first member when the payer is not in the group', () => {
    const result = calculateBalances(
      ['B', 'C', 'D'],
      [expense({ amount_cents: 100, paid_by_user_id: 'A' })],
      [],
      {},
    );

    // 100 cents across 3 members leaves 1 cent. A is not a member, so B gets it.
    expect(result.netBalances.A).toBe(100);
    expect(result.netBalances.B).toBe(-34);
    expect(result.netBalances.C).toBe(-33);
    expect(result.netBalances.D).toBe(-33);
  });

  it('prefers amount_cents over a conflicting major-unit amount', () => {
    const result = calculateBalances(
      ['A', 'B'],
      [
        expense({
          amount_cents: 100,
          amount: 999,
          paid_by_user_id: 'A',
          splits: [split('A', 50), split('B', 50)],
        }),
      ],
      [],
      {},
    );

    expect(result.totalGroupSpent).toBe(100);
    expect(result.netBalances.B).toBe(-50);
  });

  it('keeps a 1-cent debt instead of treating it as settled', () => {
    const result = calculateBalances(
      ['A', 'B'],
      [
        expense({
          amount_cents: 1,
          paid_by_user_id: 'A',
          splits: [split('B', 1)],
        }),
      ],
      [],
      {},
    );

    expect(result.simplifiedDebts).toEqual([
      expect.objectContaining({ from_user_id: 'B', to_user_id: 'A', amount: 1 }),
    ]);
  });
});

describe('toDisplayBalances', () => {
  it('converts cent balances back to major units for the UI', () => {
    const cents = calculateBalances(
      ['A', 'B'],
      [
        expense({
          amount_cents: 100,
          paid_by_user_id: 'A',
          splits: [split('A', 50), split('B', 50)],
        }),
      ],
      [],
      {},
    );

    const display = toDisplayBalances(cents);
    expect(display.netBalances).toEqual({ A: 0.5, B: -0.5 });
    expect(display.totalGroupSpent).toBe(1);
    expect(display.simplifiedDebts[0].amount).toBe(0.5);
    expect(display.simplifiedDebts[0].amount_cents).toBe(50);
  });
});
