/**
 * Gardeners (story 3.4, SPEC CAP-2; PRD AC-8, AC-9): `src/lib/gardener-motion.ts` casts one
 * walker per character and poses it over time — out of the house, working at its plot, waving
 * when its run waits, back into the house when its character leaves.
 */
import { describe, expect, it } from 'vitest';

import {
  ARM_RAISED,
  ENTRANCE_MS,
  SPOT_RADIUS,
  STEP_MS,
  WALK_MS,
  WAVE_MS,
  WORK_MS,
  type Walker,
  cast,
  doorOf,
  frontSpot,
  pose,
  workSpots,
} from '../../src/lib/gardener-motion';
import { type Geometry, PLOT_SIZE, placeWorld } from '../../src/lib/geometry';
import { CHARACTER_STEP, type Layout, layout } from '../../src/lib/layout';
import type { InstanceView } from '../../src/stores/instances';
import { buildWorld } from '../../src/lib/world';
import { initiative, overview, park, project, run, step, view } from './world-fixtures';

type Read = { world: ReturnType<typeof buildWorld>; placed: Layout; geometry: Geometry };

function read(views: InstanceView[], previous: Read | null = null): Read {
  const world = buildWorld(views);
  const placed = layout(previous?.placed ?? null, world);
  const geometry = placeWorld(world, placed, previous?.geometry ?? null);
  return { world, placed, geometry };
}

function instance(runs: ReturnType<typeof run>[]): InstanceView {
  return view(
    'a',
    'connected',
    overview({
      projects: [project('p1', 'one')],
      initiatives: [initiative('i1', 'p1')],
      runs,
    }),
  );
}

/** The same instance answering a later read (its `last_answer_at` moves). */
function answeredAt(v: InstanceView, at: string): InstanceView {
  return { ...v, last_read_at: at, last_answer_at: at };
}

function working(...paths: string[]) {
  return run('r1', 'p1', { initiative_id: 'i1', steps: paths.map((p) => step(p)) });
}

function parked() {
  return run('r2', 'p1', { initiative_id: 'i1', status: 'needs_you', park: park() });
}

function plotOf(geometry: Geometry, key: string) {
  for (const island of geometry.islands) {
    for (const d of island.districts) {
      const plot = d.plots.find((p) => p.key === key);
      if (plot) return plot;
    }
  }
  throw new Error(`no plot ${key}`);
}

function first(r: Read, now = 0, reducedMotion = false): Walker[] {
  return cast(null, r.world, r.placed, r.geometry, now, reducedMotion);
}

function at(p: { x: number; z: number }) {
  return { x: p.x, z: p.z };
}

function distance(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

it('works_at_its_plot', () => {
  const r = read([instance([working('s1')])]);
  const [walker] = first(r);
  const plot = plotOf(r.geometry, walker!.plot);
  const arrival = walker!.enterAt! + WALK_MS;
  const visited = new Set<number>();

  for (let t = arrival; t <= arrival + 30_000; t += 100) {
    const p = pose(walker!, t, false);
    expect(Math.abs(p.x - plot.x)).toBeLessThanOrEqual(PLOT_SIZE / 2);
    expect(Math.abs(p.z - plot.z)).toBeLessThanOrEqual(PLOT_SIZE / 2);
    if (p.pose === 'work') {
      const k = walker!.spots.findIndex((s) => s.x === p.x && s.z === p.z);
      expect(k).toBeGreaterThanOrEqual(0);
      visited.add(k);
    }
  }

  expect(visited).toEqual(new Set([0, 1, 2]));
  const [a, b, c] = walker!.spots;
  expect(distance(a, b)).toBeGreaterThan(0);
  expect(distance(b, c)).toBeGreaterThan(0);
  expect(distance(a, c)).toBeGreaterThan(0);
});

it('waits', () => {
  const r = read([instance([parked()])]);
  const [walker] = first(r);
  expect(walker!.state).toBe('waiting');
  const arrival = walker!.enterAt! + WALK_MS;
  const k = Math.ceil(arrival / WAVE_MS);
  const t1 = k * WAVE_MS + WAVE_MS / 4;
  const t2 = t1 + WAVE_MS / 2;

  const p1 = pose(walker!, t1, false);
  const p2 = pose(walker!, t2, false);
  for (const p of [p1, p2]) {
    expect(p.pose).toBe('wave');
    expect(p.facing).toBe(0);
    expect(at(p)).toEqual(walker!.front);
  }
  expect(p1.arm).not.toBe(p2.arm);

  const [still] = first(r, 0, true);
  const q1 = pose(still!, 0, true);
  const q2 = pose(still!, 7_321, true);
  for (const q of [q1, q2]) {
    expect(q.pose).toBe('wave');
    expect(q.facing).toBe(0);
    expect(at(q)).toEqual(still!.front);
    expect(q.arm).toBe(ARM_RAISED);
  }
});

it('leaves', () => {
  const r1 = read([instance([working('s1')])]);
  const walkers1 = first(r1);
  const key = walkers1[0]!.key;

  const r2 = read([instance([working()])], r1);
  const walkers2 = cast(walkers1, r2.world, r2.placed, r2.geometry, 30_000, false);
  const leaving = walkers2.find((w) => w.key === key)!;
  expect(leaving.leaveAt).toBe(30_000);

  const p = pose(leaving, 30_000 + WALK_MS, false);
  expect(at(p)).toEqual(leaving.door);
  expect(p.gone).toBe(true);

  const r3 = read([answeredAt(instance([working()]), '2026-12-22T10:01:00Z')], r2);
  const walkers3 = cast(walkers2, r3.world, r3.placed, r3.geometry, 60_000, false);
  expect(walkers3.find((w) => w.key === key)).toBeUndefined();
  const later = cast(walkers2, r3.world, r3.placed, r3.geometry, 31_000, false);
  expect(later.find((w) => w.key === key)).toBeUndefined();
});

it('walks_out', () => {
  const r = read([instance([working('s1', 's2'), parked()])]);
  const walkers = first(r);
  expect(walkers).toHaveLength(3);

  for (const w of walkers) {
    const p = pose(w, 0, false);
    expect(at(p)).toEqual(w.door);
  }
  expect(Math.max(...walkers.map((w) => w.enterAt! + WALK_MS))).toBe(ENTRANCE_MS);
  for (const w of walkers) {
    const p = pose(w, ENTRANCE_MS, false);
    expect(at(p)).toEqual(w.state === 'running' ? w.spots[0] : w.front);
  }
});

it('reduced_motion', () => {
  const r1 = read([instance([working('s1')])]);
  const [walker] = first(r1, 0, true);
  expect(walker!.enterAt).toBeNull();

  const p0 = pose(walker!, 0, true);
  const p1 = pose(walker!, 20_000, true);
  for (const p of [p0, p1]) {
    expect(at(p)).toEqual(walker!.spots[0]);
    expect(p.pose).not.toBe('walk');
  }

  const r2 = read([instance([working()])], r1);
  const next = cast([walker!], r2.world, r2.placed, r2.geometry, 30_000, true);
  expect(next.find((w) => w.key === walker!.key)).toBeUndefined();
});

describe('coverage', () => {
  it('stands at the door before its entrance', () => {
    const r = read([instance([working('s1', 's2')])]);
    const walkers = first(r, 1_000);
    const late = walkers[1]!;
    expect(late.enterAt).toBe(1_000 + ENTRANCE_MS - WALK_MS);
    const p = pose(late, 1_500, false);
    expect(at(p)).toEqual(late.door);
    expect(p.pose).toBe('stand');
    expect(p.gone).toBe(false);
  });

  it('a single character enters at once on a first draw', () => {
    const r = read([instance([working('s1')])]);
    expect(first(r, 5_000)[0]!.enterAt).toBe(5_000);
  });

  it('walks from the door mid-entrance', () => {
    const r = read([instance([working('s1')])]);
    const [w] = first(r);
    const p = pose(w!, WALK_MS / 2, false);
    expect(p.pose).toBe('walk');
    expect(p.x).toBeCloseTo((w!.door.x + w!.spots[0].x) / 2);
    expect(p.z).toBeCloseTo((w!.door.z + w!.spots[0].z) / 2);
  });

  it('a new character at a later read walks out from the door', () => {
    const r1 = read([instance([working('s1')])]);
    const walkers1 = first(r1);
    const r2 = read([instance([working('s1', 's2')])], r1);
    const walkers2 = cast(walkers1, r2.world, r2.placed, r2.geometry, 30_000, false);
    const added = walkers2.find((w) => !walkers1.some((o) => o.key === w.key))!;
    expect(added.enterAt).toBe(30_000);
    expect(added.leaveAt).toBeNull();
    expect(at(pose(added, 30_000, false))).toEqual(added.door);

    const reduced = cast(walkers1, r2.world, r2.placed, r2.geometry, 30_000, true);
    expect(reduced.find((w) => w.key === added.key)!.enterAt).toBeNull();
  });

  it('a key kept across reads keeps its entrance', () => {
    const r1 = read([instance([working('s1')])]);
    const walkers1 = first(r1, 100);
    const r2 = read([instance([working('s1')])], r1);
    const walkers2 = cast(walkers1, r2.world, r2.placed, r2.geometry, 30_000, false);
    expect(walkers2).toHaveLength(1);
    expect(walkers2[0]!.enterAt).toBe(100);
    expect(walkers2[0]!.leaveAt).toBeNull();
  });

  it('a running key that parks under the same key waves at once', () => {
    const r1 = read([instance([working('review')])]);
    const walkers1 = first(r1);
    const waitingRun = run('r1', 'p1', {
      initiative_id: 'i1',
      status: 'needs_you',
      park: park({ step_path: 'review' }),
    });
    const r2 = read([instance([waitingRun])], r1);
    const walkers2 = cast(walkers1, r2.world, r2.placed, r2.geometry, 30_000, false);
    expect(walkers2).toHaveLength(1);
    expect(walkers2[0]!.key).toBe(walkers1[0]!.key);
    expect(walkers2[0]!.state).toBe('waiting');
    expect(pose(walkers2[0]!, 30_000, false).pose).toBe('wave');
  });

  it('a key that returns while leaving is present again', () => {
    const r1 = read([instance([working('s1')])]);
    const walkers1 = first(r1);
    const r2 = read([instance([working()])], r1);
    const walkers2 = cast(walkers1, r2.world, r2.placed, r2.geometry, 30_000, false);
    const r3 = read([instance([working('s1')])], r2);
    const walkers3 = cast(walkers2, r3.world, r3.placed, r3.geometry, 60_000, false);
    expect(walkers3).toHaveLength(1);
    expect(walkers3[0]!.leaveAt).toBeNull();
    expect(walkers3[0]!.enterAt).toBe(60_000);
  });

  it('a leaving walker mid-walk is between its last place and the door', () => {
    const r1 = read([instance([working('s1')])]);
    const walkers1 = first(r1);
    const r2 = read([instance([working()])], r1);
    const [leaving] = cast(walkers1, r2.world, r2.placed, r2.geometry, 30_000, false);
    const from = pose({ ...leaving!, leaveAt: null }, 30_000, false);
    const p = pose(leaving!, 30_000 + WALK_MS / 2, false);
    expect(p.pose).toBe('walk');
    expect(p.gone).toBe(false);
    expect(p.x).toBeCloseTo((from.x + leaving!.door.x) / 2);
    expect(p.z).toBeCloseTo((from.z + leaving!.door.z) / 2);
    expect(pose(leaving!, 29_000, false).gone).toBe(false);
    expect(pose(leaving!, 30_001, true).gone).toBe(true);
  });

  it('walks a chord between two spots after working', () => {
    const r = read([instance([working('s1')])]);
    const [w] = first(r);
    const arrival = w!.enterAt! + WALK_MS;
    const p = pose(w!, arrival + WORK_MS + STEP_MS / 2, false);
    expect(p.pose).toBe('walk');
    expect(p.x).toBeCloseTo((w!.spots[0].x + w!.spots[1].x) / 2);
    const working_ = pose(w!, arrival + WORK_MS / 2, false);
    expect(working_.pose).toBe('work');
    expect(working_.lean).toBeGreaterThan(0);
  });

  it('a running walker under reduced motion stands at its first spot facing the plant', () => {
    const r = read([instance([working('s1')])]);
    const [w] = first(r, 0, true);
    const p = pose(w!, 1_000, true);
    expect(p.pose).toBe('stand');
    expect(p.arm).toBe(0);
    expect(p.lean).toBe(0);
    expect(p.facing).toBeCloseTo(Math.atan2(w!.centre.x - p.x, w!.centre.z - p.z));
    const free = pose(w!, 1_000, false);
    expect(free.pose).toBe('work');
    expect(w!.spots.some((s) => s.x === free.x && s.z === free.z)).toBe(true);
  });

  it('two characters on one plot keep apart and inside it', () => {
    const r = read([instance([working('s1', 's2')])]);
    const [a, b] = first(r);
    const plot = plotOf(r.geometry, a!.plot);
    for (let k = 0; k < 3; k += 1) {
      expect(distance(a!.spots[k]!, b!.spots[k]!)).toBeGreaterThanOrEqual(CHARACTER_STEP * 0.9);
    }
    expect(distance(a!.front, b!.front)).toBeGreaterThanOrEqual(CHARACTER_STEP * 0.9);
    for (const s of [...a!.spots, ...b!.spots, a!.front, b!.front]) {
      expect(Math.abs(s.x - plot.x)).toBeLessThanOrEqual(PLOT_SIZE / 2);
      expect(Math.abs(s.z - plot.z)).toBeLessThanOrEqual(PLOT_SIZE / 2);
    }
  });

  it('places the door, the work spots and the front spot', () => {
    expect(doorOf({ x: 10, z: 4 })).toEqual({ x: 9.5, z: 5.4 });
    const spots = workSpots({ x: 0, z: 0 }, 0);
    expect(spots).toHaveLength(3);
    for (const s of spots) expect(Math.hypot(s.x, s.z)).toBeCloseTo(SPOT_RADIUS);
    expect(spots[0].x).toBeCloseTo(SPOT_RADIUS * Math.sin(Math.PI / 3));
    expect(spots[0].z).toBeCloseTo(SPOT_RADIUS * Math.cos(Math.PI / 3));
    expect(frontSpot({ x: 1, z: 2 }, 0)).toEqual({ x: 1, z: 2 + SPOT_RADIUS });
    const shifted = frontSpot({ x: 0, z: 0 }, SPOT_RADIUS * (Math.PI / 2));
    expect(shifted.x).toBeCloseTo(SPOT_RADIUS);
    expect(shifted.z).toBeCloseTo(0);
  });

  it('skips nothing in an empty world', () => {
    const r = read([]);
    expect(first(r)).toEqual([]);
  });
});

describe('a leaving walker between publishes (senior decision 2026-12-22)', () => {
  function islandB(): InstanceView {
    return view(
      'b',
      'connected',
      overview({
        projects: [project('p9', 'nine')],
        initiatives: [initiative('i9', 'p9')],
        runs: [run('r9', 'p9', { initiative_id: 'i9', steps: [step('t9')] })],
      }),
    );
  }

  function leavingFromA() {
    const r1 = read([instance([working('s1')]), islandB()]);
    const walkers1 = first(r1);
    const r2 = read([instance([working()]), islandB()], r1);
    const walkers2 = cast(walkers1, r2.world, r2.placed, r2.geometry, 30_000, false);
    const gone = walkers1.find((w) => w.island === 'a')!;
    const leaving = walkers2.find((w) => w.key === gone.key)!;
    expect(leaving.leaveAt).toBe(30_000);
    expect(walkers2.find((w) => w.island === 'b')!.leaveAt).toBeNull();
    return { r2, walkers2, leaving };
  }

  it('records the island and its last answer on each walker', () => {
    const walkers = first(read([instance([working('s1')]), islandB()]));
    expect(new Set(walkers.map((w) => w.island))).toEqual(new Set(['a', 'b']));
    expect(walkers.every((w) => w.seen === '2026-12-22T10:00:00Z')).toBe(true);
  });

  it("survives another island's read and the same world, and walks home", () => {
    const { r2, walkers2, leaving } = leavingFromA();
    const r3 = read([instance([working()]), answeredAt(islandB(), '2026-12-22T10:00:30Z')], r2);
    const walkers3 = cast(walkers2, r3.world, r3.placed, r3.geometry, 30_050, false);
    expect(walkers3.find((w) => w.key === leaving.key)).toEqual(leaving);
    const same = cast(walkers3, r3.world, r3.placed, r3.geometry, 30_100, false);
    expect(same.find((w) => w.key === leaving.key)).toEqual(leaving);

    const mid = pose(leaving, 30_000 + WALK_MS / 2, false);
    expect(mid.pose).toBe('walk');
    const from = pose(leaving, 29_999, false);
    expect(mid.x).toBeCloseTo((from.x + leaving.door.x) / 2);
    expect(mid.z).toBeCloseTo((from.z + leaving.door.z) / 2);
  });

  it("is dropped at its own island's next read, before reaching the door (AC-8, 1 s poll)", () => {
    const { r2, walkers2, leaving } = leavingFromA();
    const r3 = read([answeredAt(instance([working()]), '2026-12-22T10:00:31Z'), islandB()], r2);
    const walkers3 = cast(walkers2, r3.world, r3.placed, r3.geometry, 30_500, false);
    expect(walkers3.find((w) => w.key === leaving.key)).toBeUndefined();
    expect(walkers3.filter((w) => w.island === 'b')).toHaveLength(1);
  });

  it('is dropped once it reaches the door, with nothing changed', () => {
    const { r2, walkers2, leaving } = leavingFromA();
    const just = cast(walkers2, r2.world, r2.placed, r2.geometry, 30_000 + WALK_MS - 1, false);
    expect(just.find((w) => w.key === leaving.key)).toBeDefined();
    const door = cast(walkers2, r2.world, r2.placed, r2.geometry, 30_000 + WALK_MS, false);
    expect(door.find((w) => w.key === leaving.key)).toBeUndefined();
  });

  it('is dropped at the door when its island is gone from the registry', () => {
    const { r2, walkers2, leaving } = leavingFromA();
    const r3 = read([islandB()], r2);
    const soon = cast(walkers2, r3.world, r3.placed, r3.geometry, 30_100, false);
    expect(soon.find((w) => w.key === leaving.key)).toEqual(leaving);
    const late = cast(soon, r3.world, r3.placed, r3.geometry, 30_000 + WALK_MS, false);
    expect(late.find((w) => w.key === leaving.key)).toBeUndefined();
  });
});
