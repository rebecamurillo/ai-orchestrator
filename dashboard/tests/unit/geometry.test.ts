/**
 * World geometry (story 3.2, AC9): where each island, district and plot stands, in ground
 * units, from the world model and its stable layout (G-10).
 */
import { describe, expect, it } from 'vitest';

import {
  DISTRICT_DEPTH,
  ISLAND_MIN_R,
  PLOT_PITCH,
  SIGN_ROOM,
  WATER_GAP,
  placeWorld,
  type IslandShape,
} from '../../src/lib/geometry';
import { layout, type Layout } from '../../src/lib/layout';
import { buildWorld } from '../../src/lib/world';
import type { InstanceState } from '../../src/lib/instance-state';
import type { InstanceView } from '../../src/stores/instances';
import { initiative, overview, project, run, view } from './world-fixtures';

/** A connected instance with `projects` districts, the n-th holding `plots[n]` initiatives. */
function busy(id: string, plots: number[], dashed = 0): InstanceView {
  const projects = plots.map((_, n) => project(`${id}-p${n}`, `project ${n}`));
  const initiatives = plots.flatMap((count, n) =>
    Array.from({ length: count }, (_, k) =>
      initiative(`${id}-p${n}-i${k}`, `${id}-p${n}`, {
        created_at: `2026-12-0${k + 1}T00:00:00Z`,
      }),
    ),
  );
  const runs = Array.from({ length: dashed }, (_, k) => run(`${id}-r${k}`, `${id}-p0`));
  return view(id, 'connected', overview({ projects, initiatives, runs }));
}

function place(instances: InstanceView[], previous: Layout | null = null) {
  const world = buildWorld(instances);
  const placed = layout(previous, world);
  return { world, layout: placed, geometry: placeWorld(world, placed) };
}

function corners(island: IslandShape) {
  return island.districts.flatMap((d) =>
    [-1, 1].flatMap((sx) =>
      [-1, 1].map((sz) => ({ x: d.x + (sx * d.w) / 2, z: d.z + (sz * d.d) / 2 })),
    ),
  );
}

describe('islands', () => {
  it('sit west to east in registry order with water between them', () => {
    const states: InstanceState[] = ['connected', 'down', 'reading', 'token_refused', 'too_old'];
    const instances = states.map((state, n) =>
      state === 'connected' ? busy(`i${n}`, [2, 1]) : view(`i${n}`, state),
    );
    const { geometry } = place(instances);

    expect(geometry.islands.map((i) => i.key)).toEqual(['i0', 'i1', 'i2', 'i3', 'i4']);
    for (let n = 1; n < geometry.islands.length; n += 1) {
      const prev = geometry.islands[n - 1]!;
      const next = geometry.islands[n]!;
      expect(next.cx - next.r - (prev.cx + prev.r + prev.signRoom)).toBeCloseTo(WATER_GAP);
      expect(next.cz).toBe(0);
    }
    expect(geometry.islands.map((i) => i.signRoom)).toEqual([
      0,
      SIGN_ROOM,
      0,
      SIGN_ROOM,
      SIGN_ROOM,
    ]);
    expect(geometry.islands[0]!.cx).toBe(geometry.islands[0]!.r);
  });

  it('have 11 to 18 sides and a radius enclosing their districts', () => {
    const { geometry } = place([
      view('empty', 'down'),
      busy('small', [1]),
      busy('large', [3, 1, 2, 0, 1, 4, 2, 1, 1]),
    ]);
    const [empty, small, large] = geometry.islands;

    expect(empty!.sides).toBe(11);
    expect(empty!.r).toBe(ISLAND_MIN_R);
    expect(empty!.districts).toEqual([]);
    expect(small!.sides).toBe(12);
    expect(large!.sides).toBe(18);
    for (const island of geometry.islands) {
      for (const c of corners(island)) {
        expect(Math.hypot(c.x - island.cx, c.z - island.cz)).toBeLessThanOrEqual(island.r);
      }
    }
    expect(large!.r).toBeGreaterThan(small!.r);
  });

  it('frame every island and its sign room in the bounds', () => {
    const { geometry } = place([busy('a', [1]), view('b', 'down')]);
    const [a, b] = geometry.islands;

    expect(geometry.bounds).toEqual({
      x0: a!.cx - a!.r,
      x1: b!.cx + b!.r + SIGN_ROOM,
      z0: -Math.max(a!.r, b!.r),
      z1: Math.max(a!.r, b!.r),
    });
  });

  it('give an empty world bounds the camera can still frame', () => {
    expect(place([]).geometry).toEqual({
      islands: [],
      bounds: { x0: -20, x1: 20, z0: -20, z1: 20 },
    });
  });
});

describe('districts and plots', () => {
  it('stack districts north to south in layout order', () => {
    const { geometry, layout: placed } = place([busy('a', [1, 2, 0])]);
    const island = geometry.islands[0]!;

    expect(island.districts.map((d) => d.key)).toEqual(placed.order.districts['a']);
    const zs = island.districts.map((d) => d.z);
    expect(zs).toEqual([...zs].sort((p, q) => p - q));
    expect(zs[0]! + zs[2]!).toBeCloseTo(2 * island.cz);
    for (const d of island.districts) {
      expect(d.d).toBe(DISTRICT_DEPTH);
      expect(d.house.x).toBeLessThan(d.x);
      expect(d.street.z).toBeGreaterThan(d.z);
      expect(d.gate.x).toBeGreaterThanOrEqual(d.x - d.w / 2);
      expect(d.gate.x).toBeLessThanOrEqual(d.x + d.w / 2);
    }
  });

  it('set plots 4.4 apart along their street in layout order, dashed plots flagged', () => {
    const { geometry, layout: placed } = place([busy('a', [3], 2)]);
    const district = geometry.islands[0]!.districts[0]!;

    expect(district.plots.map((p) => p.key)).toEqual(placed.order.plots[district.key]);
    expect(district.plots.map((p) => p.dashed)).toEqual([false, false, false, true, true]);
    for (let n = 1; n < district.plots.length; n += 1) {
      expect(district.plots[n]!.x - district.plots[n - 1]!.x).toBeCloseTo(PLOT_PITCH);
      expect(district.plots[n]!.z).toBe(district.plots[0]!.z);
    }
    for (const p of district.plots) {
      expect(p.x).toBeGreaterThan(district.house.x);
      expect(p.x).toBeLessThan(district.x + district.w / 2);
    }
  });

  it('append a new plot at the end of its street even when it sorts earlier', () => {
    const first = place([busy('a', [2])]);
    const earlier = initiative('a-p0-early', 'a-p0', { created_at: '2026-11-01T00:00:00Z' });
    const before = busy('a', [2]);
    const grown = view(
      'a',
      'connected',
      overview({ ...before.overview!, initiatives: [...before.overview!.initiatives, earlier] }),
    );
    const { geometry } = place([grown], first.layout);
    const plots = geometry.islands[0]!.districts[0]!.plots;

    expect(plots.at(-1)!.key).toBe(JSON.stringify(['a', 'a-p0-early']));
    expect(plots.slice(0, 2).map((p) => p.key)).toEqual(
      first.geometry.islands[0]!.districts[0]!.plots.map((p) => p.key),
    );
    expect(plots[2]!.x - plots[1]!.x).toBeCloseTo(PLOT_PITCH);
  });

  it('close the gap when a plot leaves', () => {
    const first = place([busy('a', [3])]);
    const shrunk = busy('a', [3]);
    shrunk.overview!.initiatives.splice(1, 1);
    const { geometry } = place([shrunk], first.layout);
    const before = first.geometry.islands[0]!.districts[0]!.plots;
    const after = geometry.islands[0]!.districts[0]!.plots;

    expect(after.map((p) => p.key)).toEqual([before[0]!.key, before[2]!.key]);
    expect(after[1]!.x - after[0]!.x).toBeCloseTo(PLOT_PITCH);
  });

  it('gives the same geometry for the same world and layout', () => {
    const instances = [busy('a', [2, 1], 1), view('b', 'down'), busy('c', [1])];
    const one = place(instances);
    const two = place(instances, one.layout);

    expect(two.geometry).toEqual(one.geometry);
    expect(placeWorld(one.world, one.layout)).toEqual(one.geometry);
  });

  it('moves an island only when one west of it changes size', () => {
    const one = place([busy('a', [1]), busy('b', [1])]);
    const two = place([busy('a', [1]), busy('b', [4, 4])], one.layout);
    const three = place([busy('a', [4, 4]), busy('b', [4, 4])], two.layout);

    expect(two.geometry.islands[0]).toEqual(one.geometry.islands[0]);
    expect(three.geometry.islands[1]!.cx).toBeGreaterThan(two.geometry.islands[1]!.cx);
  });
});
