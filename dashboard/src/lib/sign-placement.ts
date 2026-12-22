/**
 * Where a closed island's sign stands (SPEC CAP-5, story 3.8), in ground units: in the open
 * water east of its island, vertical centre level with the island's centre. Pure.
 *
 * Why it overlaps nothing: a closed island has no districts, so its slab is no wider than at its
 * first layout, and the next island's west anchor lies at least a slot away, which leaves
 * ≥ 18.8 units of water, wider than `SIGN_GAP + SIGN_WIDTH`. The rectangle also lies inside the
 * `SIGN_ROOM` that `placeWorld` adds to `bounds`, so Fit all frames it.
 */
import type { Geometry, IslandShape } from './geometry';

export const SIGN_GAP = 0.8;
export const SIGN_WIDTH = 12;
export const SIGN_DEPTH = 8;

export type Rect = { x0: number; x1: number; z0: number; z1: number };

export type SignPlace = { key: string; rect: Rect; anchor: { x: number; z: number } };

export function islandRect(shape: IslandShape): Rect {
  return {
    x0: shape.cx - shape.rx,
    x1: shape.cx + shape.rx,
    z0: shape.cz - shape.rz,
    z1: shape.cz + shape.rz,
  };
}

/** Strict: rectangles that only touch do not overlap. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
}

export function contains(rect: Rect, point: { x: number; z: number }): boolean {
  return point.x >= rect.x0 && point.x <= rect.x1 && point.z >= rect.z0 && point.z <= rect.z1;
}

export function signRect(shape: IslandShape): Rect | null {
  if (shape.signRoom === 0) return null;
  const x0 = shape.cx + shape.rx + SIGN_GAP;
  return {
    x0,
    x1: x0 + SIGN_WIDTH,
    z0: shape.cz - SIGN_DEPTH / 2,
    z1: shape.cz + SIGN_DEPTH / 2,
  };
}

export function signsOf(geometry: Geometry): SignPlace[] {
  return geometry.islands.flatMap((shape) => {
    const rect = signRect(shape);
    return rect ? [{ key: shape.key, rect, anchor: { x: rect.x0, z: shape.cz } }] : [];
  });
}
