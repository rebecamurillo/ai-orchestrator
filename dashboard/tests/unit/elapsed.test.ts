/**
 * `src/lib/elapsed.ts` (story 3.6, AC5; ARCHITECTURE G-5 "Time running"): time since a start is
 * the instance's `read_at − start` plus the local time since that read — never the browser's
 * clock against the start.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { elapsedMs, formatElapsed } from '../../src/lib/elapsed';

const MIN = 60_000;

afterEach(() => {
  vi.useRealTimers();
});

describe('elapsedMs', () => {
  it('adds the local time since the read to read_at − start, whatever the browser clock', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2031-05-07T23:59:00Z'));
    const ms = elapsedMs('2026-12-22T10:12:00Z', '2026-12-22T10:00:00Z', 30_000);
    expect(ms).toBe(12 * MIN + 30_000);
    expect(formatElapsed(ms!)).toBe('12 min');
  });

  it('is null without a start or with a date that does not parse', () => {
    expect(elapsedMs('2026-12-22T10:12:00Z', null, 0)).toBeNull();
    expect(elapsedMs('2026-12-22T10:12:00Z', 'yesterday', 0)).toBeNull();
    expect(elapsedMs('not a date', '2026-12-22T10:00:00Z', 0)).toBeNull();
  });

  it('is 0 for a start after read_at, and ignores a negative local time', () => {
    expect(elapsedMs('2026-12-22T10:00:00Z', '2026-12-22T10:05:00Z', 0)).toBe(0);
    expect(elapsedMs('2026-12-22T10:01:00Z', '2026-12-22T10:00:00Z', -5_000)).toBe(MIN);
  });
});

describe('formatElapsed', () => {
  it.each([
    [0, 'under 1 min'],
    [59_000, 'under 1 min'],
    [12 * MIN, '12 min'],
    [59 * MIN, '59 min'],
    [60 * MIN, '1 h 00 min'],
    [65 * MIN, '1 h 05 min'],
    [125 * MIN, '2 h 05 min'],
  ])('%i ms reads %s', (ms, text) => {
    expect(formatElapsed(ms)).toBe(text);
  });
});
