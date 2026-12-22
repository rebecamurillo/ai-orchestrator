/**
 * Camera math (story 3.2, AC3, AC4, AC10): fixed angle, Fit all, clamped zoom around the
 * pointer, pan, the fly to a target and the click/drag threshold — pure, tested in node.
 */
import { describe, expect, it } from 'vitest';

import {
  CLICK_PX,
  FLY_MS,
  WORKING_DISTANCE,
  clampDistance,
  distanceForWidth,
  ease,
  fitAll,
  flyTo,
  isClick,
  isFar,
  panBy,
  step,
  visibleDepth,
  visibleWidth,
  zoomAt,
  zoomLimits,
  type View,
} from '../../src/lib/camera';
import { PLOT_SIZE, SIGN_ROOM, placeWorld } from '../../src/lib/geometry';
import { layout } from '../../src/lib/layout';
import { buildWorld } from '../../src/lib/world';
import { initiative, overview, project, view } from './world-fixtures';

const VIEWPORT = { width: 1200, height: 800 };

function geometryOf() {
  const busy = view(
    'a',
    'connected',
    overview({
      projects: [project('p1', 'one'), project('p2', 'two')],
      initiatives: [initiative('i1', 'p1'), initiative('i2', 'p1'), initiative('i3', 'p2')],
    }),
  );
  const world = buildWorld([busy, view('b', 'reading'), view('c', 'down')]);
  return placeWorld(world, layout(null, world));
}

describe('fit all', () => {
  it('fit_all_frames_every_island', () => {
    const geometry = geometryOf();
    const fitted = fitAll(geometry.bounds, VIEWPORT);
    const halfW = visibleWidth(fitted.distance, VIEWPORT) / 2;
    const halfD = visibleDepth(fitted.distance) / 2;
    const [connected, reading, down] = geometry.islands;

    expect(connected!.signRoom).toBe(0);
    expect(reading!.signRoom).toBe(0);
    expect(down!.signRoom).toBe(SIGN_ROOM);
    for (const island of geometry.islands) {
      expect(island.cx - island.r).toBeGreaterThanOrEqual(fitted.target.x - halfW);
      expect(island.cx + island.r + island.signRoom).toBeLessThanOrEqual(fitted.target.x + halfW);
      expect(island.cz - island.r).toBeGreaterThanOrEqual(fitted.target.z - halfD);
      expect(island.cz + island.r).toBeLessThanOrEqual(fitted.target.z + halfD);
    }
    const limits = zoomLimits(geometry, VIEWPORT);
    expect(fitted.distance).toBeGreaterThanOrEqual(limits.minDistance);
    expect(fitted.distance).toBeLessThanOrEqual(limits.maxDistance);
  });

  it('frames a tall world by its depth', () => {
    const fitted = fitAll({ x0: -1, x1: 1, z0: -50, z1: 50 }, VIEWPORT);

    expect(visibleDepth(fitted.distance)).toBeCloseTo(110);
    expect(visibleWidth(fitted.distance, VIEWPORT)).toBeGreaterThan(2);
    expect(fitted.target).toEqual({ x: 0, z: 0 });
  });
});

describe('zoom', () => {
  it('limits', () => {
    const geometry = geometryOf();
    const limits = zoomLimits(geometry, VIEWPORT);
    const widest = Math.max(...geometry.islands.map((i) => 2 * i.r));

    expect(visibleWidth(limits.minDistance, VIEWPORT)).toBeCloseTo(3 * PLOT_SIZE);
    expect(limits.maxDistance).toBeCloseTo(
      Math.max(distanceForWidth(2 * widest, VIEWPORT), fitAll(geometry.bounds, VIEWPORT).distance),
    );

    const lone = placeWorld(
      buildWorld([view('a', 'down')]),
      layout(null, buildWorld([view('a', 'down')])),
    );
    const loneLimits = zoomLimits(lone, VIEWPORT);
    expect(visibleWidth(loneLimits.maxDistance, VIEWPORT)).toBeGreaterThanOrEqual(
      4 * lone.islands[0]!.r - 1e-9,
    );
  });

  it('zoom_clamps', () => {
    const limits = { minDistance: 10, maxDistance: 200 };
    const start: View = { target: { x: 5, z: -3 }, distance: 50 };

    expect(zoomAt(start, 1e3, limits).distance).toBe(10);
    expect(zoomAt(start, 1e-3, limits).distance).toBe(200);
    expect(clampDistance(5, limits)).toBe(10);
    expect(clampDistance(500, limits)).toBe(200);
    expect(clampDistance(42, limits)).toBe(42);
    expect(zoomAt(start, 2, limits).target).toEqual(start.target);

    const ground = { x: 25, z: 7 };
    const zoomed = zoomAt(start, 2, limits, ground);
    expect(zoomed.distance).toBe(25);
    // the ground point keeps its offset from the target in screen terms (scaled by distance)
    const before = {
      x: (ground.x - start.target.x) / start.distance,
      z: (ground.z - start.target.z) / start.distance,
    };
    const after = {
      x: (ground.x - zoomed.target.x) / zoomed.distance,
      z: (ground.z - zoomed.target.z) / zoomed.distance,
    };
    expect(after.x).toBeCloseTo(before.x);
    expect(after.z).toBeCloseTo(before.z);
  });
});

describe('fly', () => {
  const far: View = { target: { x: 0, z: 0 }, distance: 120 };
  const near: View = { target: { x: 0, z: 0 }, distance: 20 };
  const target = { x: 40, z: 8 };

  it('reduced_motion_cuts', () => {
    const moving = flyTo(far, target, VIEWPORT, { reducedMotion: false });
    const cut = flyTo(far, target, VIEWPORT, { reducedMotion: true });

    expect(moving.durationMs).toBe(FLY_MS);
    expect(FLY_MS).toBe(650);
    expect(cut.durationMs).toBe(0);
    expect(cut.to).toEqual(moving.to);
    expect(cut.from).toEqual(far);
    expect(step(cut, 0)).toEqual(cut.to);
  });

  it('fly_to_working_distance', () => {
    const fromFar = flyTo(far, target, VIEWPORT, { reducedMotion: false });
    const fromNear = flyTo(near, target, VIEWPORT, { reducedMotion: false });

    expect(fromFar.to.distance).toBe(WORKING_DISTANCE);
    expect(fromNear.to.distance).toBe(20);
    // the target sits a little left of the middle: the view centre lies east of it
    const offset = fromFar.to.target.x - target.x;
    expect(offset).toBeGreaterThan(0);
    expect(offset).toBeLessThan(visibleWidth(WORKING_DISTANCE, VIEWPORT) / 4);
    expect(fromFar.to.target.z).toBe(target.z);
  });

  it('ease_and_step', () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5);
    expect(ease(0.25)).toBeLessThan(0.25);
    expect(ease(0.75)).toBeGreaterThan(0.75);

    const fly = flyTo(far, target, VIEWPORT, { reducedMotion: false });
    expect(step(fly, 0)).toEqual(far);
    expect(step(fly, FLY_MS)).toEqual(fly.to);
    expect(step(fly, FLY_MS * 3)).toEqual(fly.to);
    const half = step(fly, FLY_MS / 2);
    expect(half.distance).toBeCloseTo((far.distance + fly.to.distance) / 2);
    expect(half.target.x).toBeCloseTo((far.target.x + fly.to.target.x) / 2);
  });
});

it('pan', () => {
  const start: View = { target: { x: 0, z: 0 }, distance: 60 };
  const perPixel = visibleWidth(60, VIEWPORT) / VIEWPORT.width;
  const moved = panBy(start, 100, 0, VIEWPORT);

  expect(moved.distance).toBe(60);
  expect(moved.target.x).toBeCloseTo(-100 * perPixel);
  expect(moved.target.z).toBeCloseTo(0);
  const down = panBy(start, 0, 50, VIEWPORT);
  expect(down.target.x).toBeCloseTo(0);
  expect(down.target.z).toBeLessThan(0);
});

it('click_or_drag', () => {
  expect(CLICK_PX).toBe(4);
  expect(isClick(0, 0)).toBe(true);
  expect(isClick(3, 2.6)).toBe(true);
  expect(isClick(4, 0)).toBe(false);
  expect(isClick(3, 3)).toBe(false);
});

it('is_far', () => {
  const island = { r: 10 };
  const atWidth = (w: number): View => ({
    target: { x: 0, z: 0 },
    distance: distanceForWidth(w, VIEWPORT),
  });

  expect(isFar(atWidth(100), island, VIEWPORT)).toBe(true);
  expect(isFar(atWidth(40), island, VIEWPORT)).toBe(false);
  expect(isFar(atWidth(30), island, VIEWPORT)).toBe(false);
});
