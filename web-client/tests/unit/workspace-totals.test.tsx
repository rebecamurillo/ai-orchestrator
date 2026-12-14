// @vitest-environment jsdom
/**
 * The workspace totals line (orchestrator-ui-rebuild 3-2, AC1, AC5, AC7; EXPERIENCE § 5): every
 * figure is a `totals` field or `created_at`, shown as read.
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import TotalsLine from '../../src/components/workspace/TotalsLine';
import { costPhrase, sharePhrase, totalsLine } from '../../src/lib/workspace/totals';
import { detail, type Detail } from './initiative-fixtures';

afterEach(cleanup);

const NOW = new Date('2026-11-21T11:30:00Z');
const RUN = {
  id: 'r1',
  status: 'done',
  created_at: '2026-11-20T10:00:00Z',
  position: 1,
  round: 1,
  template_name: 'initiative-hub',
  template_version: 1,
  cost_usd: '3.305000',
  cost_partial_n: null,
  cost_partial_m: null,
  workflow: 1,
  wall_clock_seconds: 60,
} as unknown as Detail['runs'][number];

function withTotals(over: Partial<Detail['totals']>, d: Partial<Detail> = {}): Detail {
  const base = detail({ runs: [RUN], ...d });
  return { ...base, totals: { ...base.totals, ...over } };
}

const mount = (d: Detail) => render(createElement(TotalsLine, { detail: d, now: NOW }));
const line = () => screen.getByLabelText('Totals across workflows');

describe('the totals line', () => {
  it('AC1: the cost through formatMoney and the unrecorded runs said', () => {
    const d = withTotals({
      cost_usd: '3.305000',
      cost_unrecorded_runs: 2,
      items_done: 3,
      items_total: 6,
      needs_you: 1,
    });
    mount(d);
    expect(line().textContent).toContain('$3.31');
    expect(line().textContent).toContain('2 runs not counted');
    const t = totalsLine(d, NOW);
    expect(t.cost).toBe('$3.31 total cost');
    expect(t.since).toBe('2d 02h');
    expect(t.items).toBe('3 of 6 steps done');
    expect(t.waiting).toBe('1 waiting on you');
    expect(costPhrase(t)).toBe('$3.31 total cost · 2 runs not counted');
  });

  it('nothing else is totalled: exactly four segments', () => {
    const d = withTotals({ cost_usd: '1.00', items_done: 1, items_total: 2, needs_you: 0 });
    mount(d);
    const segments = line().querySelectorAll(':scope > span');
    expect(segments).toHaveLength(4);
    expect([...segments].map((s) => s.textContent?.includes('$1.00'))[0]).toBe(true);
    expect(segments[1]!.textContent).toBe('2d 02h since start');
    expect(segments[2]!.textContent).toBe('1 of 2 steps done');
    expect(segments[3]!.textContent).toBe('0 waiting on you');
  });

  it('the shares are reachable by focus: a button described by the share list', () => {
    const d = withTotals({
      cost_usd: '4.00',
      by_workflow: [
        { position: 1, cost_usd: '3.00', partial_runs: 0 },
        { position: 2, cost_usd: null, partial_runs: 0 },
        { position: 9, cost_usd: '1.00', partial_runs: 0 },
      ],
    });
    mount(d);
    const cost = screen.getByRole('button', { name: /\$4\.00 total cost/ });
    expect(cost.getAttribute('aria-describedby')).toBe('ws-shares');
    const shares = document.getElementById('ws-shares')!;
    expect(shares.getAttribute('role')).toBe('tooltip');
    expect([...shares.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'spec $3.00',
      'build not recorded',
      'workflow 9 $1.00',
    ]);
  });

  it('zero runs and all unrecorded', () => {
    const none = detail();
    mount(none);
    expect(totalsLine(none, NOW).cost).toBe('no runs yet');
    expect(line().textContent).toContain('no runs yet');
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.getElementById('ws-shares')).toBeNull();
    cleanup();

    const unrecorded = withTotals({ cost_usd: null, cost_unrecorded_runs: 3 });
    mount(unrecorded);
    expect(line().textContent).toContain('not recorded · 3 runs not counted');
    cleanup();

    const badDate = withTotals({}, { created_at: 'not a date' });
    expect(totalsLine(badDate, NOW).since).toBe('—');
    mount(badDate);
    expect(line().textContent).toContain('— since start');
  });

  it('partial runs said, never complete', () => {
    const d = withTotals({
      cost_usd: '2.50',
      cost_partial_runs: 1,
      by_workflow: [
        { position: 1, cost_usd: '2.50', partial_runs: 1 },
        { position: 2, cost_usd: null, partial_runs: 0 },
      ],
    });
    mount(d);
    const cost = screen.getByRole('button');
    expect(cost.textContent).toBe('$2.50 total cost · 1 runs partial');
    const t = totalsLine(d, NOW);
    expect(t.partial).toBe('1 runs partial');
    expect(t.notCounted).toBeNull();
    expect(sharePhrase(t.shares[0]!)).toBe('spec $2.50 · 1 runs partial');
    expect(document.getElementById('ws-shares')!.textContent).toContain(
      'spec $2.50 · 1 runs partial',
    );
  });

  it('sums nothing and converts no money to a number', () => {
    const source = readFileSync('src/lib/workspace/totals.ts', 'utf8');
    expect(source).not.toMatch(/Number\(|parseFloat|reduce\(/);
  });
});
