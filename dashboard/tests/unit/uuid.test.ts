/**
 * Registry ids are UUIDv7 (story 2.3; root § Conventions, RFC 9562).
 */
import { describe, expect, it } from 'vitest';

import { uuidv7 } from '../../src/lib/uuid';

const SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uuidv7', () => {
  it('has the version 7 nibble and the RFC variant bits', () => {
    for (let i = 0; i < 50; i += 1) expect(uuidv7()).toMatch(SHAPE);
  });

  it('keeps the variant and version even when the random bytes are all set', () => {
    expect(uuidv7(0, Buffer.alloc(10, 0xff))).toBe('00000000-0000-7fff-bfff-ffffffffffff');
  });

  it('starts with the 48-bit millisecond timestamp', () => {
    const now = 0x0123456789ab;
    const id = uuidv7(now, Buffer.alloc(10, 0));

    expect(id).toBe('01234567-89ab-7000-8000-000000000000');
  });

  it('sorts by time as text', () => {
    const earlier = uuidv7(1_800_000_000_000, Buffer.alloc(10, 0xff));
    const later = uuidv7(1_800_000_000_001, Buffer.alloc(10, 0));

    expect([later, earlier].sort()).toEqual([earlier, later]);
  });

  it('differs between two ids of the same millisecond', () => {
    expect(uuidv7(5)).not.toBe(uuidv7(5));
  });
});
