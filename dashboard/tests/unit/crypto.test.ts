/**
 * Registry tokens are sealed with AES-256-GCM (story 2.3 AC1; G-6).
 */
import { describe, expect, it } from 'vitest';

import { open, seal } from '../../src/lib/crypto';

const KEY = Buffer.alloc(32, 7);
const OTHER_KEY = Buffer.alloc(32, 8);
const PLAIN = 'unit-read-token';
const OPEN_REFUSED = 'sealed value cannot be opened';

describe('seal and open', () => {
  it('returns the plain text with the same key', () => {
    expect(open(seal(PLAIN, KEY), KEY)).toBe(PLAIN);
    expect(open(seal('', KEY), KEY)).toBe('');
    expect(open(seal('é ✓ 🌱', KEY), KEY)).toBe('é ✓ 🌱');
  });

  it('never holds the plain text and differs on every seal (random IV)', () => {
    const first = seal(PLAIN, KEY);
    const second = seal(PLAIN, KEY);

    expect(first).not.toBe(second);
    expect(first).not.toContain(PLAIN);
    expect(Buffer.from(first, 'base64url').toString('utf8')).not.toContain(PLAIN);
    // iv(12) + ciphertext + tag(16)
    expect(Buffer.from(first, 'base64url').length).toBe(12 + PLAIN.length + 16);
  });

  it('refuses another key', () => {
    expect(() => open(seal(PLAIN, KEY), OTHER_KEY)).toThrow(OPEN_REFUSED);
  });

  it('refuses a sealed value with one changed byte, wherever it is', () => {
    const bytes = Buffer.from(seal(PLAIN, KEY), 'base64url');
    for (const at of [0, 12, bytes.length - 1]) {
      const changed = Buffer.from(bytes);
      changed[at] = changed[at]! ^ 0x01;
      expect(() => open(changed.toString('base64url'), KEY)).toThrow(OPEN_REFUSED);
    }
  });

  it('refuses a truncated or empty value without echoing it', () => {
    const sealed = seal(PLAIN, KEY);
    for (const value of [sealed.slice(0, 20), '', 'not-sealed']) {
      expect(() => open(value, KEY)).toThrow(OPEN_REFUSED);
      try {
        open(value, KEY);
      } catch (error) {
        if (value !== '') expect((error as Error).message).not.toContain(value);
      }
    }
  });

  it('refuses a key that is not 32 bytes', () => {
    expect(() => seal(PLAIN, Buffer.alloc(16))).toThrow();
    expect(() => open(seal(PLAIN, KEY), Buffer.alloc(33))).toThrow(OPEN_REFUSED);
  });
});
