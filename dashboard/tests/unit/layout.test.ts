/**
 * Stable places (story 3.1 AC1, AC2; AC-13; G-10; EXPERIENCE § 7): first-draw order, and later
 * reads that keep every existing place, close gaps and append what is new.
 */
import { describe, expect, it } from 'vitest';

import { CHARACTER_STEP, layout, type Layout } from '../../src/lib/layout';
import { buildWorld, districtKey, plotKey } from '../../src/lib/world';
import { initiative, overview, project, run, step, view } from './world-fixtures';
import type { OverviewOut } from '../../src/lib/read-result';

const P1 = 'p-1';

function worldOf(read: OverviewOut, id = 'i-1') {
  return buildWorld([view(id, 'connected', read)]);
}

function street(l: Layout, id = 'i-1', projectId = P1): string[] {
  return l.order.plots[districtKey(id, projectId)];
}

function plotsAt(ids: string[], extra: Partial<OverviewOut> = {}): OverviewOut {
  return overview({
    projects: [project(P1, 'alpha')],
    initiatives: ids.map((id, i) =>
      initiative(id, P1, { created_at: `2026-12-0${i + 1}T00:00:00Z` }),
    ),
    ...extra,
  });
}

describe('layout', () => {
  it('stable_places', () => {
    const first = layout(null, worldOf(plotsAt(['n-a', 'n-b', 'n-c', 'n-d'])));
    // n-b leaves; n-0 is new and would sort first on a first draw (earliest created_at)
    const read = plotsAt(['n-a', 'n-c', 'n-d']);
    read.initiatives.push(initiative('n-0', P1, { created_at: '2026-11-01T00:00:00Z' }));
    const second = layout(first, worldOf(read));
    const k = (id: string) => plotKey('i-1', id);
    expect(street(second)).toEqual([k('n-a'), k('n-c'), k('n-d'), k('n-0')]);
    expect(second.plots[k('n-a')]).toEqual({ order: 0, col: 0, row: 0 });
    expect(second.plots[k('n-c')]).toEqual({ order: 1, col: 1, row: 0 });
    expect(second.plots[k('n-d')]).toEqual({ order: 2, col: 2, row: 0 });
    expect(second.plots[k('n-0')]).toEqual({ order: 3, col: 3, row: 0 });
    expect(second.plots[k('n-b')]).toBeUndefined();
  });

  it('first_draw_order', () => {
    const read = overview({
      projects: [project('p-z', 'zeta'), project('p-2', 'alpha'), project('p-1', 'alpha')],
      initiatives: [
        initiative('n-2', 'p-1', { created_at: '2026-12-01T00:00:00Z' }),
        initiative('n-1', 'p-1', { created_at: '2026-12-01T00:00:00Z' }),
        initiative('n-0', 'p-1', { created_at: '2026-12-03T00:00:00Z' }),
      ],
      runs: [
        run('r-9', 'p-1', { steps: [step('a')] }),
        run('r-5', 'p-1', { initiative_id: 'n-gone', steps: [step('a')] }),
      ],
    });
    const world = worldOf(read);
    const a = layout(null, world);
    const b = layout(null, world);
    expect(a).toEqual(b);
    expect(a.order.districts['i-1']).toEqual([
      districtKey('i-1', 'p-1'),
      districtKey('i-1', 'p-2'),
      districtKey('i-1', 'p-z'),
    ]);
    expect(a.districts[districtKey('i-1', 'p-z')]).toEqual({ order: 2, col: 0, row: 2 });
    expect(street(a, 'i-1', 'p-1')).toEqual(
      ['n-1', 'n-2', 'n-0', 'r-5', 'r-9'].map((id) => plotKey('i-1', id)),
    );
  });

  it('a new district appends after existing ones even when its name sorts first', () => {
    const first = layout(null, worldOf(overview({ projects: [project('p-m', 'middle')] })));
    const second = layout(
      first,
      worldOf(overview({ projects: [project('p-m', 'middle'), project('p-a', 'aaa')] })),
    );
    expect(second.order.districts['i-1']).toEqual([
      districtKey('i-1', 'p-m'),
      districtKey('i-1', 'p-a'),
    ]);
    expect(second.districts[districtKey('i-1', 'p-a')]).toEqual({ order: 1, col: 0, row: 1 });
  });

  it('islands follow a reordered registry', () => {
    const first = layout(null, buildWorld([view('i-1'), view('i-2')]));
    const second = layout(first, buildWorld([view('i-2'), view('i-1'), view('i-3', 'down')]));
    expect(second.order.islands).toEqual(['i-2', 'i-1', 'i-3']);
    expect(second.islands['i-1']).toEqual({ order: 1, col: 1, row: 0 });
    expect(second.order.districts['i-3']).toEqual([]);
  });

  it('offsets characters on one plot by a fixed step in key order', () => {
    const read = overview({
      projects: [project(P1, 'alpha')],
      runs: [run('r-1', P1, { steps: [step('c'), step('a'), step('b')] })],
    });
    const l = layout(null, worldOf(read));
    const plot = plotKey('i-1', 'r-1');
    const key = (path: string) => JSON.stringify(['i-1', 'r-1', path]);
    expect(l.characters[key('a')]).toEqual({ plot, offset: 0 });
    expect(l.characters[key('b')]).toEqual({ plot, offset: CHARACTER_STEP });
    expect(l.characters[key('c')]).toEqual({ plot, offset: 2 * CHARACTER_STEP });
  });

  it('never mutates the previous layout', () => {
    const first = layout(null, worldOf(plotsAt(['n-a', 'n-b'])));
    const snapshot = structuredClone(first);
    layout(first, worldOf(plotsAt(['n-b', 'n-c'])));
    expect(first).toEqual(snapshot);
  });
});
