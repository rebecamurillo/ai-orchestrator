/**
 * Growth stages (story 3.1 AC3; AC-7, BR-5; DESIGN.md § Shapes › Plants): a flower for one
 * epic, a tree for two or more, a sprout with none.
 */
import { describe, expect, it } from 'vitest';

import { growth } from '../../src/lib/growth';
import { epic } from './world-fixtures';

describe('growth', () => {
  it('one epic at 2/5 is a flower at stage 2 with a bud and no bloom', () => {
    const g = growth([epic('e1', 2, 5)]);
    expect(g).toEqual({
      kind: 'flower',
      sprout: false,
      stage: 2,
      leaves: 2,
      bud: true,
      bloom: false,
      done: 2,
      total: 5,
      label: '2/5 stories',
    });
  });

  it('one epic at 5/5 blooms and has no bud', () => {
    const g = growth([epic('e1', 5, 5)]);
    expect(g).toMatchObject({ kind: 'flower', stage: 5, bud: false, bloom: true });
  });

  it('one epic with no stories neither buds nor blooms', () => {
    expect(growth([epic('e1', 0, 0)])).toMatchObject({
      kind: 'flower',
      sprout: false,
      bud: false,
      bloom: false,
      label: '0/0 stories',
    });
  });

  it('caps the leaves drawn at 10', () => {
    expect(growth([epic('e1', 14, 20)])).toMatchObject({ stage: 14, leaves: 10 });
  });

  it('no epic yet is a sprout', () => {
    expect(growth([])).toEqual({
      kind: 'flower',
      sprout: true,
      stage: 0,
      leaves: 0,
      bud: false,
      bloom: false,
      done: 0,
      total: 0,
      label: '0/0 stories',
    });
  });

  it('two epics with the second at 0 done is a tree whose second branch is pale', () => {
    const g = growth([epic('e1', 3, 4, 'First'), epic('e2', 0, 4)]);
    expect(g).toEqual({
      kind: 'tree',
      trunk: 3 / 8,
      branches: [
        { frame: 'e1', title: 'First', pale: false, clusters: 3, blossom: false },
        { frame: 'e2', title: null, pale: true, clusters: 0, blossom: false },
      ],
      done: 3,
      total: 8,
      label: '3/8 stories',
    });
  });

  it('blossoms a branch whose epic is done and caps clusters at 8', () => {
    const g = growth([epic('e1', 12, 12), epic('e2', 1, 3), epic('e3', 0, 0)]);
    if (g.kind !== 'tree') throw new Error('expected a tree');
    expect(g.branches.map((b) => [b.clusters, b.blossom, b.pale])).toEqual([
      [8, true, false],
      [1, false, false],
      [0, false, true],
    ]);
    expect(g.trunk).toBe(13 / 15);
    expect(g.label).toBe('13/15 stories');
  });

  it('a tree with no stories at all has a zero trunk', () => {
    const g = growth([epic('e1', 0, 0), epic('e2', 0, 0)]);
    expect(g).toMatchObject({ kind: 'tree', trunk: 0, label: '0/0 stories' });
  });
});
