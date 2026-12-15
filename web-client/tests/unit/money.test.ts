/**
 * `src/lib/money.ts` — money as decimal strings on integer cents, never `Number()`
 * (orchestrator-ui-rebuild 2-1, ARCHITECTURE.md § 5 "Money in the client").
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  addMoney,
  centsToDecimal,
  compareMoney,
  formatMoney,
  parseCents,
} from '../../src/lib/money';

describe('the money module', () => {
  it('AC2: sums 0.10 and 0.20 to exactly 0.30', () => {
    const sum = addMoney('0.10', '0.20');
    expect(sum).toBe('0.30');
    expect(formatMoney(sum!)).toBe('$0.30');
  });

  it('sums 0.1 and 0.2 written without trailing zeros', () => {
    expect(addMoney('0.1', '0.2')).toBe('0.30');
  });

  it('six-decimal strings round half-up', () => {
    expect(formatMoney('1.005000')).toBe('$1.01');
    expect(formatMoney('1.000000')).toBe('$1.00');
    expect(compareMoney('1.005000', '1.000000')).toBe(1);
    expect(compareMoney('1.000000', '1.005000')).toBe(-1);
    expect(parseCents('1.004999')).toBe(100n);
    expect(parseCents('1.005000')).toBe(101n);
    expect(parseCents('12.500000')).toBe(1250n);
    expect(parseCents('0.994')).toBe(99n);
    expect(parseCents('0.995')).toBe(100n);
  });

  it('compares differently written equal amounts as equal', () => {
    expect(compareMoney('12.500000', '12.50')).toBe(0);
    expect(compareMoney('7', '7.00')).toBe(0);
  });

  it('groups thousands by inserting commas', () => {
    expect(formatMoney('1234.56')).toBe('$1,234.56');
    expect(formatMoney('1234567.8')).toBe('$1,234,567.80');
    expect(formatMoney('999')).toBe('$999.00');
    expect(formatMoney('1000')).toBe('$1,000.00');
  });

  it('keeps the sign of a negative amount, rounding away from zero at the half', () => {
    expect(parseCents('-1.005')).toBe(-101n);
    expect(parseCents('-0.004')).toBe(0n);
    expect(centsToDecimal(-101n)).toBe('-1.01');
    expect(centsToDecimal(-5n)).toBe('-0.05');
    expect(formatMoney('-1234.5')).toBe('-$1,234.50');
    expect(addMoney('-0.10', '0.30')).toBe('0.20');
  });

  it('answers null for anything that is not a plain decimal string', () => {
    for (const bad of ['', '—', 'abc', '1.', '.5', '1e3', '1,000.00', ' 1.00', '+1', 'NaN']) {
      expect(parseCents(bad)).toBeNull();
    }
    expect(formatMoney('—')).toBe('—');
    expect(addMoney('x', '1.00')).toBeNull();
    expect(compareMoney('x', '1.00')).toBeNull();
  });

  it('writes cents as a two-decimal string', () => {
    expect(centsToDecimal(0n)).toBe('0.00');
    expect(centsToDecimal(30n)).toBe('0.30');
    expect(centsToDecimal(123456n)).toBe('1234.56');
  });

  it('AC2: src/lib/run/budget.ts holds no Number(', () => {
    const text = readFileSync(new URL('../../src/lib/run/budget.ts', import.meta.url), 'utf8');
    expect(text).not.toContain('Number(');
  });

  it('money.ts itself holds no Number( or parseFloat', () => {
    const text = readFileSync(new URL('../../src/lib/money.ts', import.meta.url), 'utf8');
    expect(text).not.toMatch(/Number\(|parseFloat|parseInt/);
  });
});
