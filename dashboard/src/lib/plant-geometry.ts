/**
 * The parts of an initiative's plant (DESIGN.md § Shapes › Plants, EXPERIENCE § 4.2): flowers
 * and trees from four flat-shaded primitives, each coloured by a `plant-*` token only, never a
 * state colour (BR-12). Pure: `Plant.tsx` maps the parts to meshes.
 *
 * Imports nothing from three, fiber or drei, types included: `Scene.tsx` is the only module
 * that may (G-8).
 */
import { ease } from './camera';
import type { Flower, Growth, Tree } from './growth';
import type { World } from './world';

export const GROW_MS = 600;

export type PlantColour =
  'plant-stem' | 'plant-leaf' | 'plant-trunk' | 'plant-twig' | 'plant-petal' | 'plant-bud';

export type PartKind =
  'sprout' | 'stem' | 'leaf' | 'bud' | 'petal' | 'trunk' | 'branch' | 'cluster' | 'blossom';

export type PartShape = 'cylinder' | 'cone' | 'dodecahedron' | 'icosahedron';

type Vec3 = [number, number, number];

export type Part = {
  id: string;
  kind: PartKind;
  shape: PartShape;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  colour: PlantColour;
  epic: string | null;
};

const NONE: Vec3 = [0, 0, 0];
const STEM_RADIUS = 0.06;
const LEAF_TURN = 2.4;
const TRUNK_RADIUS = 0.16;
const BRANCH_LENGTH = 1.1;
const BRANCH_TILT = Math.PI / 3;
const BRANCH_RADIUS = 0.08;
const TWIG_RADIUS = 0.04;

function part(
  id: string,
  kind: PartKind,
  shape: PartShape,
  colour: PlantColour,
  position: Vec3,
  scale: Vec3,
  rotation: Vec3 = NONE,
  epic: string | null = null,
): Part {
  return { id, kind, shape, position, rotation, scale, colour, epic };
}

function flowerParts(f: Flower): Part[] {
  if (f.sprout) {
    return [part('sprout', 'sprout', 'cone', 'plant-stem', [0, 0.15, 0], [0.12, 0.3, 0.12])];
  }
  const h = 0.5 + 1.7 * (f.total === 0 ? 0 : f.done / f.total);
  const parts = [
    part('stem', 'stem', 'cylinder', 'plant-stem', [0, h / 2, 0], [STEM_RADIUS, h, STEM_RADIUS]),
  ];
  for (let i = 0; i < f.leaves; i += 1) {
    const turn = i * LEAF_TURN;
    parts.push(
      part(
        `leaf-${i}`,
        'leaf',
        'dodecahedron',
        'plant-leaf',
        [Math.cos(turn) * 0.2, h * (0.12 + 0.075 * i), Math.sin(turn) * 0.2],
        [0.2, 0.06, 0.12],
        [0, -turn, 0.35],
      ),
    );
  }
  if (f.bud) {
    parts.push(
      part('bud', 'bud', 'icosahedron', 'plant-bud', [0, h + 0.08, 0], [0.12, 0.14, 0.12]),
    );
  }
  if (f.bloom) {
    for (let k = 0; k < 6; k += 1) {
      const turn = (k * Math.PI) / 3;
      parts.push(
        part(
          `petal-${k}`,
          'petal',
          'dodecahedron',
          'plant-petal',
          [Math.cos(turn) * 0.18, h + 0.05, Math.sin(turn) * 0.18],
          [0.16, 0.05, 0.1],
          [0, -turn, 0],
        ),
      );
    }
    parts.push(
      part(
        'bloom-centre',
        'blossom',
        'icosahedron',
        'plant-bud',
        [0, h + 0.08, 0],
        [0.09, 0.09, 0.09],
      ),
    );
  }
  return parts;
}

function treeParts(t: Tree): Part[] {
  const height = 0.8 + 2.2 * t.trunk;
  const parts = [
    part(
      'trunk',
      'trunk',
      'cylinder',
      'plant-trunk',
      [0, height / 2, 0],
      [TRUNK_RADIUS, height, TRUNK_RADIUS],
    ),
  ];
  const n = t.branches.length;
  t.branches.forEach((b, i) => {
    const azimuth = (2 * Math.PI * i) / n;
    const base: Vec3 = [0, height * (0.55 + (0.35 * i) / Math.max(1, n - 1)), 0];
    const dir: Vec3 = [
      Math.sin(BRANCH_TILT) * Math.cos(azimuth),
      Math.cos(BRANCH_TILT),
      Math.sin(BRANCH_TILT) * Math.sin(azimuth),
    ];
    const along = (f: number): Vec3 => [
      base[0] + dir[0] * BRANCH_LENGTH * f,
      base[1] + dir[1] * BRANCH_LENGTH * f,
      base[2] + dir[2] * BRANCH_LENGTH * f,
    ];
    const radius = b.pale ? TWIG_RADIUS : BRANCH_RADIUS;
    // Euler XYZ applies z then y: tilts the cylinder's y axis out by BRANCH_TILT, then turns it
    parts.push(
      part(
        `branch-${b.frame}`,
        'branch',
        'cylinder',
        b.pale ? 'plant-twig' : 'plant-trunk',
        along(0.5),
        [radius, BRANCH_LENGTH, radius],
        [0, -azimuth, -BRANCH_TILT],
        b.frame,
      ),
    );
    for (let k = 0; k < b.clusters; k += 1) {
      parts.push(
        part(
          `cluster-${b.frame}-${k}`,
          'cluster',
          'icosahedron',
          'plant-leaf',
          along(0.35 + 0.075 * k),
          [0.16, 0.16, 0.16],
          NONE,
          b.frame,
        ),
      );
    }
    if (b.blossom) {
      parts.push(
        part(
          `blossom-${b.frame}`,
          'blossom',
          'dodecahedron',
          'plant-petal',
          along(1),
          [0.14, 0.14, 0.14],
          NONE,
          b.frame,
        ),
      );
    }
  });
  return parts;
}

export function plantParts(growth: Growth): Part[] {
  return growth.kind === 'flower' ? flowerParts(growth) : treeParts(growth);
}

/** Only parts with new ids grow; a stem or trunk that gets taller snaps to its new height. */
export function grow(
  previous: readonly Part[] | null,
  next: readonly Part[],
  reducedMotion: boolean,
): { ids: string[]; durationMs: number } {
  if (previous === null) return { ids: [], durationMs: 0 };
  const known = new Set(previous.map((p) => p.id));
  const ids = next.filter((p) => !known.has(p.id)).map((p) => p.id);
  return { ids, durationMs: ids.length === 0 || reducedMotion ? 0 : GROW_MS };
}

export function growScale(elapsedMs: number, durationMs: number): number {
  if (durationMs <= 0) return 1;
  return ease(Math.min(1, Math.max(0, elapsedMs / durationMs)));
}

export function plantsOf(world: World): Record<string, Growth> {
  const plants: Record<string, Growth> = {};
  for (const island of world.islands) {
    for (const district of island.districts) {
      for (const plot of district.plots) {
        if (!plot.dashed) plants[plot.key] = plot.growth;
      }
    }
  }
  return plants;
}
