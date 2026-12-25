/**
 * `GARDEN_SECRET_KEY` must decode to 32 bytes or Garden refuses to start, naming the variable
 * and never its value (story 2.3 AC2; G-6, § 14 A-13).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { decodeSecretKey } from '../../src/lib/secret-key';

// the static import above loads the module once, so the starting value is a valid key
const env = vi.hoisted(() => ({ GARDEN_SECRET_KEY: Buffer.alloc(32, 3).toString('base64') }));

vi.mock('astro:env/server', () => env);

const MODULE = '../../src/lib/secret-key';

function keyOf(bytes: number): string {
  return Buffer.alloc(bytes, 3).toString('base64');
}

afterEach(() => {
  env.GARDEN_SECRET_KEY = keyOf(32);
});

describe('key_length', () => {
  it.each([16, 33, 0])('refuses loading with a key of %i bytes', async (bytes) => {
    env.GARDEN_SECRET_KEY = keyOf(bytes);
    vi.resetModules();

    const load = import(MODULE);

    await expect(load).rejects.toThrow('GARDEN_SECRET_KEY');
    const error = await load.catch((reason: unknown) => reason as Error);
    if (bytes > 0) expect((error as Error).message).not.toContain(env.GARDEN_SECRET_KEY);
  });

  it('exports a 32-byte key when the value decodes to 32 bytes', async () => {
    env.GARDEN_SECRET_KEY = keyOf(32);
    vi.resetModules();

    const { SECRET_KEY } = (await import(MODULE)) as typeof import('../../src/lib/secret-key');

    expect(Buffer.isBuffer(SECRET_KEY)).toBe(true);
    expect(SECRET_KEY.length).toBe(32);
    expect(SECRET_KEY.equals(Buffer.alloc(32, 3))).toBe(true);
  });
});

describe('decodeSecretKey', () => {
  it('decodes base64 to the key bytes', () => {
    expect(decodeSecretKey(keyOf(32)).equals(Buffer.alloc(32, 3))).toBe(true);
  });

  it.each(['', 'c2hvcnQ=', keyOf(31), keyOf(64)])('refuses %j without echoing it', (value) => {
    expect(() => decodeSecretKey(value)).toThrow(
      'GARDEN_SECRET_KEY must be 32 bytes, base64-encoded',
    );
    try {
      decodeSecretKey(value);
    } catch (error) {
      if (value !== '') expect((error as Error).message).not.toContain(value);
    }
  });
});
