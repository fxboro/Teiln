import { User, Expense, Settlement, SimplifiedDebt } from '../types';
import { fromCents, sumCents, toCents } from './money';

export interface GroupBalancesResult {
  /** Integer cents from `calculateBalances`. Major units after `toDisplayBalances`. */
  netBalances: Record<string, number>;
  simplifiedDebts: SimplifiedDebt[];
  totalGroupSpent: number;
}

function readCents(amount: number, amountCents: number | undefined): number {
  if (amountCents !== undefined) {
    if (!Number.isInteger(amountCents)) {
      throw new Error('amount_cents must be an integer');
    }
    return amountCents;
  }
  return toCents(amount);
}

/**
 * Equal split in cents. The whole remainder goes to the payer when they are in
 * the member list, otherwise to the first member. Shares are never negative.
 */
function splitAcrossMembers(
  totalCents: number,
  memberIds: readonly string[],
  payerId: string,
): Array<{ userId: string; cents: number }> {
  if (memberIds.length === 0 || totalCents === 0) {
    return memberIds.map((userId) => ({ userId, cents: 0 }));
  }
  const base = Math.trunc(totalCents / memberIds.length);
  const remainder = totalCents - base * memberIds.length;
  const recipient = memberIds.includes(payerId) ? payerId : memberIds[0];
  return memberIds.map((userId) => ({
    userId,
    cents: base + (userId === recipient ? remainder : 0),
  }));
}

function expenseShares(
  exp: Expense,
  memberIds: readonly string[],
): Array<{ userId: string; cents: number }> {
  const total = readCents(exp.amount, exp.amount_cents);
  if (exp.splits && exp.splits.length > 0) {
    const parts = exp.splits.map((split) => ({
      userId: split.user_id,
      cents: readCents(split.amount, split.amount_cents),
    }));
    const diff = total - sumCents(parts.map((part) => part.cents));
    if (diff !== 0 && parts.length > 0) {
      const payerIndex = parts.findIndex((part) => part.userId === exp.paid_by_user_id);
      parts[payerIndex >= 0 ? payerIndex : 0].cents += diff;
    }
    return parts;
  }
  return splitAcrossMembers(total, memberIds, exp.paid_by_user_id);
}

/**
 * Net balances and a greedy settlement list, computed entirely in integer cents.
 * A balance is settled only at 0 cents. Call `toDisplayBalances` before rendering.
 */
export function calculateBalances(
  memberIds: string[],
  expenses: Expense[],
  settlements: Settlement[],
  usersMap: Record<string, User>,
): GroupBalancesResult {
  const netBalances: Record<string, number> = {};

  for (const id of memberIds) {
    netBalances[id] = 0;
  }

  let totalGroupSpent = 0;

  for (const exp of expenses) {
    const total = readCents(exp.amount, exp.amount_cents);
    totalGroupSpent += total;

    if (netBalances[exp.paid_by_user_id] === undefined) {
      netBalances[exp.paid_by_user_id] = 0;
    }
    netBalances[exp.paid_by_user_id] += total;

    for (const share of expenseShares(exp, memberIds)) {
      if (netBalances[share.userId] === undefined) {
        netBalances[share.userId] = 0;
      }
      netBalances[share.userId] -= share.cents;
    }
  }

  for (const settlement of settlements) {
    const amount = readCents(settlement.amount, settlement.amount_cents);
    if (netBalances[settlement.payer_id] === undefined) {
      netBalances[settlement.payer_id] = 0;
    }
    if (netBalances[settlement.receiver_id] === undefined) {
      netBalances[settlement.receiver_id] = 0;
    }
    netBalances[settlement.payer_id] += amount;
    netBalances[settlement.receiver_id] -= amount;
  }

  interface BalanceNode {
    id: string;
    amount: number;
  }

  const debtors: BalanceNode[] = [];
  const creditors: BalanceNode[] = [];

  for (const [id, net] of Object.entries(netBalances)) {
    if (net < 0) {
      debtors.push({ id, amount: -net });
    } else if (net > 0) {
      creditors.push({ id, amount: net });
    }
  }

  const simplifiedDebts: SimplifiedDebt[] = [];

  while (debtors.length > 0 && creditors.length > 0) {
    debtors.sort((a, b) => b.amount - a.amount);
    creditors.sort((a, b) => b.amount - a.amount);

    const debtor = debtors[0];
    const creditor = creditors[0];
    const payment = Math.min(debtor.amount, creditor.amount);
    if (payment === 0) {
      break;
    }

    simplifiedDebts.push({
      from_user_id: debtor.id,
      to_user_id: creditor.id,
      amount: payment,
      amount_cents: payment,
      from_user: usersMap[debtor.id],
      to_user: usersMap[creditor.id],
    });

    debtor.amount -= payment;
    creditor.amount -= payment;

    if (debtor.amount === 0) {
      debtors.shift();
    }
    if (creditor.amount === 0) {
      creditors.shift();
    }
  }

  return {
    netBalances,
    simplifiedDebts,
    totalGroupSpent,
  };
}

/** Convert a cent result back to major units for the existing UI. */
export function toDisplayBalances(result: GroupBalancesResult): GroupBalancesResult {
  const netBalances: Record<string, number> = {};
  for (const [id, cents] of Object.entries(result.netBalances)) {
    netBalances[id] = fromCents(cents);
  }

  return {
    netBalances,
    simplifiedDebts: result.simplifiedDebts.map((debt) => ({
      ...debt,
      amount: fromCents(debt.amount_cents ?? debt.amount),
      amount_cents: debt.amount_cents ?? debt.amount,
    })),
    totalGroupSpent: fromCents(result.totalGroupSpent),
  };
}
