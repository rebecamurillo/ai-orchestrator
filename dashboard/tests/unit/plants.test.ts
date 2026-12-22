/**
 * Plant geometry (story 3.3, SPEC CAP-2, DESIGN.md § Shapes › Plants): the parts a flower or a
 * tree is built from, their colour tokens, and the grow of new parts on a read (AC-7).
 */
import { describe, expect, it } from 'vitest';

import { growth } from '../../src/lib/growth';
import {
  GROW_MS,
  type Part,
  grow,
  growScale,
  plantParts,
  plantsOf,
} from '../../src/lib/plant-geometry';
import { buildWorld } from '../../src/lib/world';
import { epic, initiative, overview, project, run, view } from './world-fixtures';

const PLANT_COLOURS = [
  'plant-stem',
  'plant-leaf',
  'plant-trunk',
  'plant-twig',
  'plant-petal',
  'plant-bud',
];

function ofKind(parts: readonly Part[], kind: Part['kind']): Part[] {
  return parts.filter((p) => p.kind === kind);
}

function only(parts: readonly Part[], id: string): Part {
  const found = parts.filter((p) => p.id === id);
  expect(found).toHaveLength(1);
  return found[0]!;
}

it('flower', () => {
  const growing = plantParts(growth([epic('e', 3, 5)]));
  expect(ofKind(growing, 'leaf')).toHaveLength(3);
  expect(ofKind(growing, 'bud')).toHaveLength(1);
  expect(ofKind(growing, 'petal')).toHaveLength(0);

  const bloomed = plantParts(growth([epic('e', 12, 12)]));
  expect(ofKind(bloomed, 'leaf')).toHaveLength(10);
  expect(ofKind(bloomed, 'petal')).toHaveLength(6);
  expect(ofKind(bloomed, 'bud')).toHaveLength(0);
});

it('tree', () => {
  const parts = plantParts(growth([epic('A', 2, 4), epic('B', 0, 3)]));
  const branches = ofKind(parts, 'branch');
  expect(branches).toHaveLength(2);
  const a = only(parts, 'branch-A');
  const b = only(parts, 'branch-B');
  expect(a.epic).toBe('A');
  expect(b.epic).toBe('B');
  expect(a.colour).toBe('plant-trunk');
  expect(b.colour).toBe('plant-twig');
  expect(b.scale[0]).toBeLessThan(a.scale[0]);
  expect(b.scale[2]).toBeLessThan(a.scale[2]);
  const clusters = ofKind(parts, 'cluster');
  expect(clusters).toHaveLength(2);
  expect(clusters.every((c) => c.epic === 'A')).toBe(true);
  expect(ofKind(parts, 'blossom')).toHaveLength(0);

  const done = plantParts(growth([epic('A', 4, 4), epic('B', 1, 3)]));
  const blossoms = ofKind(done, 'blossom');
  expect(blossoms).toHaveLength(1);
  expect(blossoms[0]!.epic).toBe('A');
  expect(blossoms[0]!.id).toBe('blossom-A');
  // at the tip: farther from the trunk axis and higher than every cluster on A
  const reach = (p: Part) => Math.hypot(p.position[0], p.position[2]);
  const onA = ofKind(done, 'cluster').filter((c) => c.epic === 'A');
  expect(onA).toHaveLength(4);
  for (const c of onA) {
    expect(reach(blossoms[0]!)).toBeGreaterThan(reach(c));
    expect(blossoms[0]!.position[1]).toBeGreaterThan(c.position[1]);
  }
});

it('no_done_green', () => {
  const growths = [
    growth([]),
    growth([epic('e', 0, 3)]),
    growth([epic('e', 3, 5)]),
    growth([epic('e', 12, 12)]),
    growth([epic('A', 2, 4), epic('B', 0, 3)]),
    growth([epic('A', 4, 4), epic('B', 3, 3)]),
    growth([epic('A', 9, 9), epic('B', 0, 0)]),
  ];
  for (const g of growths) {
    const parts = plantParts(g);
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) {
      expect(p.colour).not.toBe('state-done');
      expect(PLANT_COLOURS).toContain(p.colour);
    }
  }
});

it('grow', () => {
  const before = plantParts(growth([epic('e', 3, 5)]));
  const after = plantParts(growth([epic('e', 4, 5)]));
  const newLeaf = ofKind(after, 'leaf').find((l) => !before.some((b) => b.id === l.id))!;

  expect(GROW_MS).toBe(600);
  expect(grow(before, after, false)).toEqual({ ids: [newLeaf.id], durationMs: 600 });
  expect(grow(before, after, true)).toEqual({ ids: [newLeaf.id], durationMs: 0 });
  expect(grow(null, after, false)).toEqual({ ids: [], durationMs: 0 });
  expect(grow(after, plantParts(growth([epic('e', 4, 5)])), false)).toEqual({
    ids: [],
    durationMs: 0,
  });

  expect(growScale(0, 600)).toBe(0);
  expect(growScale(600, 600)).toBe(1);
  expect(growScale(300, 600)).toBeCloseTo(0.5);
  expect(growScale(1200, 600)).toBe(1);
  expect(growScale(-5, 600)).toBe(0);
  expect(growScale(100, 0)).toBe(1);
});

describe('coverage', () => {
  it('a sprout is one sprout part', () => {
    const parts = plantParts(growth([]));
    expect(parts).toHaveLength(1);
    expect(parts[0]!.kind).toBe('sprout');
    expect(parts[0]!.colour).toBe('plant-stem');
  });

  it('a flower with nothing done has a bud and no leaf', () => {
    const parts = plantParts(growth([epic('e', 0, 3)]));
    expect(ofKind(parts, 'leaf')).toHaveLength(0);
    expect(ofKind(parts, 'bud')).toHaveLength(1);
    expect(ofKind(parts, 'stem')).toHaveLength(1);
  });

  it('a flower with no stories at all has a stem only', () => {
    const parts = plantParts(growth([epic('e', 0, 0)]));
    expect(parts.map((p) => p.kind)).toEqual(['stem']);
  });

  it('a bloom has a centre of kind blossom coloured plant-bud', () => {
    const centre = only(plantParts(growth([epic('e', 2, 2)])), 'bloom-centre');
    expect(centre.kind).toBe('blossom');
    expect(centre.colour).toBe('plant-bud');
  });

  it('caps leaves at 10 and clusters at 8', () => {
    expect(ofKind(plantParts(growth([epic('e', 30, 40)])), 'leaf')).toHaveLength(10);
    const tree = plantParts(growth([epic('A', 20, 30), epic('B', 1, 2)]));
    expect(ofKind(tree, 'cluster').filter((c) => c.epic === 'A')).toHaveLength(8);
  });

  it('the stem and the trunk rise with done', () => {
    const stem = (d: number) => only(plantParts(growth([epic('e', d, 6)])), 'stem').scale[1];
    expect(stem(4)).toBeGreaterThan(stem(1));
    const trunk = (d: number) =>
      only(plantParts(growth([epic('A', d, 6), epic('B', 0, 2)])), 'trunk').scale[1];
    expect(trunk(5)).toBeGreaterThan(trunk(2));
  });

  it('a tree with no stories has a trunk and pale branches', () => {
    const parts = plantParts(growth([epic('A', 0, 0), epic('B', 0, 0)]));
    expect(ofKind(parts, 'trunk')).toHaveLength(1);
    expect(ofKind(parts, 'branch').every((b) => b.colour === 'plant-twig')).toBe(true);
  });

  it('keeps every part inside the plot', () => {
    const many = Array.from({ length: 6 }, (_, n) => epic(`E${n}`, 9, 9));
    for (const g of [growth([epic('e', 12, 12)]), growth(many)]) {
      for (const p of plantParts(g)) {
        expect(Math.abs(p.position[0])).toBeLessThanOrEqual(1.5);
        expect(Math.abs(p.position[2])).toBeLessThanOrEqual(1.5);
      }
    }
  });

  it('ids are unique and stable between two builds', () => {
    const g = () => growth([epic('A', 3, 4), epic('B', 4, 4)]);
    const first = plantParts(g()).map((p) => p.id);
    expect(new Set(first).size).toBe(first.length);
    expect(plantParts(g()).map((p) => p.id)).toEqual(first);
  });

  it('a stage decrease grows nothing', () => {
    const more = plantParts(growth([epic('e', 4, 5)]));
    const less = plantParts(growth([epic('e', 3, 5)]));
    expect(grow(more, less, false)).toEqual({ ids: [], durationMs: 0 });
  });

  it('plantsOf maps initiative plots to their growth and skips dashed plots', () => {
    const world = buildWorld([
      view(
        'a',
        'connected',
        overview({
          projects: [project('p1', 'one')],
          initiatives: [initiative('i1', 'p1', { epics: [epic('e', 3, 5)] })],
          runs: [run('r1', 'p1')],
        }),
      ),
      view('b', 'down'),
    ]);
    const plants = plantsOf(world);
    const key = JSON.stringify(['a', 'i1']);
    expect(Object.keys(plants)).toEqual([key]);
    expect(plants[key]).toMatchObject({ kind: 'flower', stage: 3 });
    expect(plants[JSON.stringify(['a', 'r1'])]).toBeUndefined();
  });
});
