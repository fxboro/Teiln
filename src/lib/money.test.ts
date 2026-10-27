import { describe, expect, it } from 'vitest';
import { formatMoney, fromCents, splitEqualCents, sumCents, toCents } from './money';

describe('toCents', () => {
  it('turns 0.1 + 0.2 dollars into 30 cents', () => {
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents(0.1) + toCents(0.2)).toBe(30);
  });

  it('rejects non-finite amounts', () => {
    expect(() => toCents(Number.NaN)).toThrow(/finite/);
  });
});

describe('fromCents and formatMoney', () => {
  it('round-trips integer cents through the display adapter', () => {
    expect(toCents(fromCents(30))).toBe(30);
    expect(toCents(fromCents(1))).toBe(1);
    expect(formatMoney(30, 'USD')).toBe('$0.30');
    expect(formatMoney(1234, 'EUR')).toBe('€12.34');
  });
});

describe('splitEqualCents', () => {
  it('splits 100 cents across 3 people as 34, 33, 33', () => {
    const parts = splitEqualCents(100, 3);
    expect(parts).toEqual([34, 33, 33]);
    expect(sumCents(parts)).toBe(100);
  });

  it('splits 1 cent across 3 people without a negative share', () => {
    const parts = splitEqualCents(1, 3);
    expect(sumCents(parts)).toBe(1);
    expect(parts.every((part) => part >= 0)).toBe(true);
  });

  it('rejects an empty split', () => {
    expect(() => splitEqualCents(100, 0)).toThrow(/positive/);
  });
});
