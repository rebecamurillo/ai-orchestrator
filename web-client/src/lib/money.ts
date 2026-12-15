/**
 * The one money module (ARCHITECTURE.md § 5 "Money in the client", 2026-12-12): money stays a
 * decimal string from the API to the screen, and arithmetic happens on integer cents parsed
 * from the string. A binary float cannot hold 0.10 exactly, so no float conversion is used
 * here — `tests/unit/money.test.ts` greps this file for one.
 */

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

/** A decimal string as integer cents, half-up (away from zero) on the third decimal; `null`
 * for anything that is not `-?digits(.digits)?`. */
export function parseCents(s: string): bigint | null {
  const match = DECIMAL.exec(s);
  if (!match) return null;
  const [, sign, whole, fraction = ''] = match;
  const padded = fraction.padEnd(3, '0');
  let cents = BigInt(whole!) * 100n + BigInt(padded.slice(0, 2));
  if (padded.charCodeAt(2) >= '5'.charCodeAt(0)) cents += 1n;
  return sign === '-' && cents !== 0n ? -cents : cents;
}

/** Integer cents as a two-decimal string: `30n` → `"0.30"`. */
export function centsToDecimal(c: bigint): string {
  const negative = c < 0n;
  const abs = negative ? -c : c;
  const whole = (abs / 100n).toString();
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

export function addMoney(a: string, b: string): string | null {
  const x = parseCents(a);
  const y = parseCents(b);
  if (x === null || y === null) return null;
  return centsToDecimal(x + y);
}

/** Compares two amounts on cents, so `"12.500000"` equals `"12.50"`; `null` if either does
 * not parse. */
export function compareMoney(a: string, b: string): -1 | 0 | 1 | null {
  const x = parseCents(a);
  const y = parseCents(b);
  if (x === null || y === null) return null;
  if (x === y) return 0;
  return x > y ? 1 : -1;
}

function group(digits: string): string {
  let out = '';
  for (let i = 0; i < digits.length; i += 1) {
    const left = digits.length - i;
    out += digits[i];
    if (left > 1 && (left - 1) % 3 === 0) out += ',';
  }
  return out;
}

/** `"1234.5"` → `"$1,234.50"`; a string that does not parse is shown as it is. */
export function formatMoney(s: string): string {
  const cents = parseCents(s);
  if (cents === null) return s;
  const text = centsToDecimal(cents);
  const negative = text.startsWith('-');
  const [whole, fraction] = (negative ? text.slice(1) : text).split('.');
  return `${negative ? '-' : ''}$${group(whole!)}.${fraction}`;
}
