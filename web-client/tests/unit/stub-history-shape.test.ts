/**
 * The e2e stub's `GET /initiatives/{id}/history` reply against the generated contract
 * (ARCH-7, AC12). `tsc` proves the assignment below; the assertions prove every field is there.
 */
import { describe, expect, it } from 'vitest';

import type { components } from '../../src/api/schema';
import { historyPage } from '../e2e/initiative-history-fixtures.mjs';

type InitiativeHistoryOut = components['schemas']['InitiativeHistoryOut'];

const INITIATIVE = '0193a000-0000-7000-8000-0000000000a0';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ITEM_FIELDS = [
  'actor',
  'at',
  'attempt_n',
  'event',
  'id',
  'mode',
  'path',
  'round',
  'run_id',
  'text',
  'workflow',
  'workflow_name',
];

describe('initiative history stub', () => {
  it('stub history matches the contract', () => {
    const page: InitiativeHistoryOut = historyPage(INITIATIVE, new URLSearchParams());

    expect(Object.keys(page).sort()).toEqual(['items', 'next_cursor', 'total']);
    expect(page.next_cursor).toBeNull();
    expect(page.total).toBe(page.items.length);
    expect(page.items.length).toBeGreaterThan(1);
    for (const item of page.items) {
      expect(Object.keys(item).sort()).toEqual(ITEM_FIELDS);
      expect(item.id).toMatch(UUID);
      expect(item.run_id).toMatch(UUID);
      expect(item.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      expect(item.path === null || typeof item.path === 'string').toBe(true);
      expect(typeof item.event).toBe('string');
      expect(typeof item.actor).toBe('string');
      expect(typeof item.text).toBe('string');
      expect(item.attempt_n === null || Number.isInteger(item.attempt_n)).toBe(true);
      expect(item.mode === null || typeof item.mode === 'string').toBe(true);
      expect(Number.isInteger(item.round)).toBe(true);
      expect(Number.isInteger(item.workflow)).toBe(true);
      expect(typeof item.workflow_name).toBe('string');
    }
    const order = page.items.map((item) => `${item.at}|${item.id}`);
    expect(order).toEqual([...order].sort().reverse());
    expect(new Set(page.items.map((item) => item.round))).toEqual(new Set([1, 2]));
    expect(new Set(page.items.map((item) => item.workflow))).toEqual(new Set([1, 2]));

    const first: InitiativeHistoryOut = historyPage(
      INITIATIVE,
      new URLSearchParams({ limit: '1' }),
    );
    expect(first.items).toEqual(page.items.slice(0, 1));
    expect(first.total).toBe(page.total);
    expect(first.next_cursor).not.toBeNull();
  });
});
