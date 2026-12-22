/**
 * Sign placement (story 3.8, AC3; SPEC CAP-5): a closed island's sign stands in the open water
 * east of it, level with its centre, inside the bounds Fit all frames, over no other island and
 * no label — including when the island grew past its reserve before it closed.
 */
import { describe, expect, it } from 'vitest';

import { type Geometry, placeWorld } from '../../src/lib/geometry';
import { labelsOf } from '../../src/lib/labels';
import { layout } from '../../src/lib/layout';
import {
  contains,
  islandRect,
  overlaps,
  SIGN_DEPTH,
  SIGN_GAP,
  SIGN_WIDTH,
  signRect,
  signsOf,
} from '../../src/lib/sign-placement';
import { buildWorld, type World } from '../../src/lib/world';
import type { InstanceView } from '../../src/stores/instances';
import { initiative, overview, project, run, step, view } from './world-fixtures';

function busy(id: string, plants = 2): InstanceView {
  const initiatives = Array.from({ length: plants }, (_, n) =>
    initiative(`${id}-i${n}`, `${id}-p1`, { created_at: `2026-12-${10 + n}T00:00:00Z` }),
  );
  return view(
    id,
    'connected',
    overview({
      projects: [project(`${id}-p1`, `alpha ${id}`), project(`${id}-p2`, `beta ${id}`)],
      initiatives,
      runs: [
        run(`${id}-r1`, `${id}-p1`, {
          initiative_id: `${id}-i0`,
          steps: [step('build', { label: 'Build' })],
        }),
        run(`${id}-r2`, `${id}-p2`, { steps: [step('lint', { label: 'Lint' })] }),
      ],
    }),
  );
}

function place(world: World, previous: Geometry | null = null) {
  const geometry = placeWorld(world, layout(null, world), previous);
  return geometry;
}

function check(world: World, geometry: Geometry, closed: readonly string[]) {
  const signs = signsOf(geometry);
  expect(signs.map((s) => s.key)).toEqual([...closed]);
  const anchors = labelsOf(world, geometry).map((l) => ({ x: l.anchor.x, z: l.anchor.z }));
  for (const sign of signs) {
    const own = geometry.islands.find((i) => i.key === sign.key)!;
    expect(sign.rect.x0).toBeGreaterThan(own.cx + own.rx);
    expect((sign.rect.z0 + sign.rect.z1) / 2).toBe(own.cz);
    expect(sign.anchor).toEqual({ x: sign.rect.x0, z: own.cz });
    const { bounds } = geometry;
    expect(sign.rect.x0).toBeGreaterThanOrEqual(bounds.x0);
    expect(sign.rect.x1).toBeLessThanOrEqual(bounds.x1);
    expect(sign.rect.z0).toBeGreaterThanOrEqual(bounds.z0);
    expect(sign.rect.z1).toBeLessThanOrEqual(bounds.z1);
    for (const other of geometry.islands) {
      if (other.key === sign.key) continue;
      expect(overlaps(sign.rect, islandRect(other))).toBe(false);
    }
    for (const anchor of anchors) expect(contains(sign.rect, anchor)).toBe(false);
  }
}

describe('three islands', () => {
  it('places one sign east of the closed middle island', () => {
    const world = buildWorld([busy('w'), view('m', 'down'), busy('e')]);
    check(world, place(world), ['m']);
  });

  it('places it for every closed state and none for connected or reading', () => {
    for (const state of ['down', 'token_refused', 'too_old'] as const) {
      const world = buildWorld([busy('w'), view('m', state), view('e', 'reading')]);
      check(world, place(world), ['m']);
    }
  });

  it('holds when the middle island grew past its reserve, then closed', () => {
    const first = buildWorld([busy('w'), busy('m'), busy('e')]);
    const before = place(first);
    const grownWorld = buildWorld([busy('w'), busy('m', 14), busy('e')]);
    const grown = placeWorld(grownWorld, layout(null, grownWorld), before);
    const middle = grown.islands.find((i) => i.key === 'm')!;
    const firstMiddle = before.islands.find((i) => i.key === 'm')!;
    expect(middle.rx + middle.rz).toBeGreaterThan(firstMiddle.rx + firstMiddle.rz);

    const closedWorld = buildWorld([busy('w'), view('m', 'down'), busy('e')]);
    const closed = placeWorld(closedWorld, layout(null, closedWorld), grown);
    check(closedWorld, closed, ['m']);
  });
});

describe('helpers', () => {
  const a = { x0: 0, x1: 2, z0: 0, z1: 2 };

  it('overlaps strictly', () => {
    expect(overlaps(a, { x0: 1, x1: 3, z0: 1, z1: 3 })).toBe(true);
    expect(overlaps(a, { x0: 2, x1: 3, z0: 0, z1: 2 })).toBe(false);
    expect(overlaps(a, { x0: 0, x1: 2, z0: 2, z1: 3 })).toBe(false);
    expect(overlaps(a, { x0: -3, x1: -1, z0: 0, z1: 2 })).toBe(false);
    expect(overlaps(a, { x0: 0, x1: 2, z0: -3, z1: -1 })).toBe(false);
  });

  it('contains a point inside or on the edge', () => {
    expect(contains(a, { x: 1, z: 1 })).toBe(true);
    expect(contains(a, { x: 2, z: 0 })).toBe(true);
    expect(contains(a, { x: 3, z: 1 })).toBe(false);
    expect(contains(a, { x: 1, z: -1 })).toBe(false);
  });

  it('frames an island and its sign', () => {
    const world = buildWorld([view('a', 'connected'), view('b', 'reading'), view('c', 'down')]);
    const geometry = place(world);
    const [connected, reading, down] = geometry.islands;
    expect(islandRect(connected!)).toEqual({
      x0: connected!.cx - connected!.rx,
      x1: connected!.cx + connected!.rx,
      z0: connected!.cz - connected!.rz,
      z1: connected!.cz + connected!.rz,
    });
    expect(signRect(connected!)).toBeNull();
    expect(signRect(reading!)).toBeNull();
    const x0 = down!.cx + down!.rx + SIGN_GAP;
    expect(signRect(down!)).toEqual({
      x0,
      x1: x0 + SIGN_WIDTH,
      z0: down!.cz - SIGN_DEPTH / 2,
      z1: down!.cz + SIGN_DEPTH / 2,
    });
  });
});
