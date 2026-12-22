/**
 * Gardeners (SPEC CAP-2, EXPERIENCE § 4.3): one walker per character of the world, and its pose
 * at a given instant. Pure: no three, no clock (`now` is always a parameter).
 *
 * A walker absent from a read leaves at that read and is dropped at its own instance's next read
 * (a new `last_answer_at`) or once it reaches the door, whichever comes first. The store publishes
 * once per instance read and per registry answer, so "the next cast" is not "the next read"; this
 * keeps a gone character off the map within one read (AC-8) at any poll interval while it still
 * walks home between reads (senior decision 2026-12-22, story 3.4).
 */
import type { Geometry } from './geometry';
import type { Layout } from './layout';
import type { World } from './world';

export const WALK_MS = 2000;
export const ENTRANCE_MS = 4000;
export const WORK_MS = 2600;
export const STEP_MS = 900;
export const WAVE_MS = 1200;
/** Must stay under half a plot minus the figure's half-width, so every spot and chord stays inside. */
export const SPOT_RADIUS = 1.1;
export const ARM_RAISED = 2.6;

export type Vec = { x: number; z: number };

export type Walker = {
  key: string;
  plot: string;
  /** Key of the island the character was found under. */
  island: string;
  /** That island's `last_answer_at` at the cast that built or last refreshed the walker. */
  seen: string | null;
  state: 'running' | 'waiting';
  centre: Vec;
  door: Vec;
  spots: readonly [Vec, Vec, Vec];
  front: Vec;
  enterAt: number | null;
  leaveAt: number | null;
};

export type Pose = {
  x: number;
  z: number;
  /** Yaw in radians; 0 faces +z, the viewer. */
  facing: number;
  pose: 'walk' | 'work' | 'wave' | 'stand';
  arm: number;
  lean: number;
  bob: number;
  gone: boolean;
};

function onCircle(centre: Vec, angle: number): Vec {
  return {
    x: centre.x + SPOT_RADIUS * Math.sin(angle),
    z: centre.z + SPOT_RADIUS * Math.cos(angle),
  };
}

/** The layout offset is an arc length, so gardeners on one plot keep apart whatever their number. */
export function workSpots(centre: Vec, offset: number): [Vec, Vec, Vec] {
  const base = offset / SPOT_RADIUS + Math.PI / 3;
  const step = (2 * Math.PI) / 3;
  return [onCircle(centre, base), onCircle(centre, base + step), onCircle(centre, base + 2 * step)];
}

export function frontSpot(centre: Vec, offset: number): Vec {
  return onCircle(centre, offset / SPOT_RADIUS);
}

/** Just outside the door box `Scene.tsx`'s `House` draws. */
export function doorOf(house: Vec): Vec {
  return { x: house.x - 0.5, z: house.z + 1.4 };
}

type Present = Omit<Walker, 'enterAt' | 'leaveAt'>;

function present(world: World, layout: Layout, geometry: Geometry): Present[] {
  const plots = new Map<string, Vec>();
  const doors = new Map<string, Vec>();
  for (const island of geometry.islands) {
    for (const d of island.districts) {
      doors.set(d.key, doorOf(d.house));
      for (const p of d.plots) plots.set(p.key, { x: p.x, z: p.z });
    }
  }
  const result: Present[] = [];
  for (const island of world.islands) {
    for (const district of island.districts) {
      const door = doors.get(district.key);
      for (const plot of district.plots) {
        const centre = plots.get(plot.key);
        if (!door || !centre) continue;
        for (const c of plot.characters) {
          const offset = layout.characters[c.key]?.offset ?? 0;
          result.push({
            key: c.key,
            plot: plot.key,
            island: island.key,
            seen: island.last_answer_at,
            state: c.state,
            centre,
            door,
            spots: workSpots(centre, offset),
            front: frontSpot(centre, offset),
          });
        }
      }
    }
  }
  return result;
}

export function cast(
  previous: readonly Walker[] | null,
  world: World,
  layout: Layout,
  geometry: Geometry,
  now: number,
  reducedMotion: boolean,
): Walker[] {
  const here = present(world, layout, geometry);
  if (previous === null) {
    const n = here.length;
    return here.map((w, i) => ({
      ...w,
      enterAt: reducedMotion ? null : now + (n > 1 ? (i * (ENTRANCE_MS - WALK_MS)) / (n - 1) : 0),
      leaveAt: null,
    }));
  }
  const staying = new Map(previous.filter((w) => w.leaveAt === null).map((w) => [w.key, w]));
  const answered = new Map(world.islands.map((i) => [i.key, i.last_answer_at]));
  const walkers: Walker[] = here.map((w) => {
    const kept = staying.get(w.key);
    return {
      ...w,
      enterAt: kept ? kept.enterAt : reducedMotion ? null : now,
      leaveAt: null,
    };
  });
  if (reducedMotion) return walkers;
  const keys = new Set(here.map((w) => w.key));
  for (const w of previous) {
    if (keys.has(w.key)) continue;
    if (w.leaveAt === null) {
      walkers.push({ ...w, leaveAt: now });
      continue;
    }
    const readAgain = answered.has(w.island) && answered.get(w.island) !== w.seen;
    if (!readAgain && now < w.leaveAt + WALK_MS) walkers.push(w);
  }
  return walkers;
}

function heading(from: Vec, to: Vec): number {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

function between(from: Vec, to: Vec, p: number): Vec {
  return { x: from.x + (to.x - from.x) * p, z: from.z + (to.z - from.z) * p };
}

function still(at: Vec, facing: number, pose: Pose['pose'], extra: Partial<Pose> = {}): Pose {
  return { x: at.x, z: at.z, facing, pose, arm: 0, lean: 0, bob: 0, gone: false, ...extra };
}

function walking(from: Vec, to: Vec, p: number, t: number): Pose {
  return still(between(from, to, p), heading(from, to), 'walk', {
    bob: 0.06 * Math.abs(Math.sin((2 * Math.PI * t) / 500)),
  });
}

function settled(walker: Walker, t: number, reducedMotion: boolean): Pose {
  const { enterAt, centre, spots, front } = walker;
  const target = walker.state === 'running' ? spots[0] : front;
  if (enterAt !== null && t < enterAt)
    return still(walker.door, heading(walker.door, target), 'stand');
  if (enterAt !== null && t < enterAt + WALK_MS) {
    return walking(walker.door, target, (t - enterAt) / WALK_MS, t);
  }
  if (walker.state === 'waiting') {
    return still(front, 0, 'wave', {
      arm: reducedMotion ? ARM_RAISED : ARM_RAISED + 0.35 * Math.sin((2 * Math.PI * t) / WAVE_MS),
    });
  }
  if (reducedMotion) return still(spots[0], heading(spots[0], centre), 'stand');
  const segment = WORK_MS + STEP_MS;
  const period = 3 * segment;
  const c = (((t - (enterAt ?? 0) - WALK_MS) % period) + period) % period;
  const k = Math.floor(c / segment);
  const u = c - k * segment;
  const here = spots[k]!;
  if (u < WORK_MS) {
    return still(here, heading(here, centre), 'work', {
      lean: 0.25 * (0.5 - 0.5 * Math.cos((2 * Math.PI * u) / WORK_MS)),
    });
  }
  return walking(here, spots[(k + 1) % 3]!, (u - WORK_MS) / STEP_MS, t);
}

export function pose(walker: Walker, now: number, reducedMotion: boolean): Pose {
  const { leaveAt, door } = walker;
  if (leaveAt === null || now < leaveAt) return settled(walker, now, reducedMotion);
  const from = settled(walker, leaveAt, reducedMotion);
  const p = (now - leaveAt) / WALK_MS;
  if (reducedMotion || p >= 1) return still(door, from.facing, 'stand', { gone: true });
  return walking(from, door, p, now);
}
