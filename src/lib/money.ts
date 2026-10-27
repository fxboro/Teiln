import type { CurrencyCode } from '../types';

/**
 * Major-unit amounts (dollars, euros) cross the UI boundary.
 * Balances and splits are computed in integer cents so 0.1 + 0.2 cannot drift.
 * JPY is still stored as cents in this step; per-currency minor units come later.
 */

export function toCents(major: number): number {
  if (!Number.isFinite(major)) {
    throw new Error('Amount must be a finite number');
  }
  const negative = major < 0;
  // toFixed rounds in decimal space, so (0.1 + 0.2) becomes 30 cents, not 29 or 31.
  const text = Math.abs(major).toFixed(2);
  const cents = Number(text.replace('.', ''));
  return negative ? -cents : cents;
}

export function fromCents(cents: number): number {
  if (!Number.isInteger(cents)) {
    throw new Error('cents must be an integer');
  }
  return cents / 100;
}

/** Display adapter. Locale is fixed so tests and the UI do not depend on the OS locale. */
export function formatMoney(cents: number, currency: CurrencyCode = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(fromCents(cents));
}

/**
 * Split an integer total into `parts` integer cents that sum back to the total.
 * The first `remainder` parts receive one extra cent: 100 across 3 is [34, 33, 33].
 * Expense splits do not use this order; they give the whole remainder to the payer.
 */
export function splitEqualCents(totalCents: number, parts: number): number[] {
  if (!Number.isInteger(totalCents) || totalCents < 0) {
    throw new Error('totalCents must be a non-negative integer');
  }
  if (!Number.isInteger(parts) || parts < 1) {
    throw new Error('parts must be a positive integer');
  }
  const base = Math.trunc(totalCents / parts);
  const remainder = totalCents - base * parts;
  return Array.from({ length: parts }, (_, index) => base + (index < remainder ? 1 : 0));
}

export function sumCents(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    if (!Number.isInteger(value)) {
      throw new Error('sumCents expects integer cents');
    }
    total += value;
  }
  return total;
}
