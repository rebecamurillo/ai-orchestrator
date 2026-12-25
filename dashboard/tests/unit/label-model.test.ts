/**
 * The label model (story 3.5, SPEC CAP-3): `src/lib/labels.ts` lists one label per island,
 * district, initiative plant, empty lot and character, depth-first, with its anchor, its
 * near/far mode, the character button's accessible name and the focus hand-off order.
 */
import { describe, expect, it } from 'vitest';

import { placeWorld, type Geometry } from '../../src/lib/geometry';
import {
  CHARACTER_LABEL_Y,
  DISTRICT_LABEL_Y,
  GROUND_LABEL_Y,
  LABEL_FLOOR_PX,
  LABEL_PX,
  type Label,
  characterName,
  labelMode,
  labelsOf,
  nextFocus,
} from '../../src/lib/labels';
import { layout } from '../../src/lib/layout';
import { buildWorld, type Character, type World } from '../../src/lib/world';
import type { InstanceView } from '../../src/stores/instances';
import { epic, initiative, overview, park, project, run, step, view } from './world-fixtures';

function placed(views: InstanceView[]): { world: World; geometry: Geometry } {
  const world = buildWorld(views);
  return { world, geometry: placeWorld(world, layout(null, world), null) };
}

function twoIslands(): InstanceView[] {
  return [
    view(
      'a',
      'connected',
      overview({
        projects: [project('p1', 'alpha'), project('p2', 'beta')],
        initiatives: [
          initiative('i1', 'p1', { epics: [epic('E1', 1, 3)] }),
          initiative('i2', 'p1', { epics: [epic('E1', 2, 2), epic('E2', 0, 4)] }),
        ],
        runs: [
          run('r1', 'p1', {
            initiative_id: 'i1',
            steps: [step('build', { label: 'Build', story_id: '1.2' })],
          }),
          run('r2', 'p1', { initiative_id: 'i1', status: 'needs_you', park: park() }),
          run('r3', 'p1', { steps: [step('loose')] }),
        ],
      }),
    ),
    view('b', 'reading'),
  ];
}

describe('labelsOf', () => {
  it('lists labels depth-first with their anchors', () => {
    const { world, geometry } = placed(twoIslands());
    const labels = labelsOf(world, geometry);

    expect(labels.map((l) => [l.kind, l.key])).toEqual([
      ['island', 'a'],
      ['district', JSON.stringify(['a', 'p1'])],
      ['plant', JSON.stringify(['a', 'i1'])],
      ['character', JSON.stringify(['a', 'r1', 'build'])],
      ['character', JSON.stringify(['a', 'r2', 'review'])],
      ['plant', JSON.stringify(['a', 'i2'])],
      ['character', JSON.stringify(['a', 'r3', 'loose'])],
      ['district', JSON.stringify(['a', 'p2'])],
      ['lot', JSON.stringify([JSON.stringify(['a', 'p2']), 'lot'])],
      ['island', 'b'],
    ]);
    expect(labels.every((l) => l.island === (l.key === 'b' ? 'b' : 'a'))).toBe(true);

    const island = geometry.islands[0]!;
    const d1 = island.districts[0]!;
    const d2 = island.districts[1]!;
    const plot1 = d1.plots[0]!;
    const [isl, dist, plant, ch, , , , , lot, reading] = labels as Label[];
    expect(isl).toMatchObject({ text: 'name a · 1.0.0-beta.14' });
    expect(isl!.anchor).toEqual({
      x: island.cx,
      y: GROUND_LABEL_Y,
      z: island.cz + island.rz + 0.6,
    });
    expect(dist).toMatchObject({
      name: 'alpha',
      where: 'on name a',
      counts: { running: 2, waiting: 1 },
    });
    expect(dist!.anchor).toEqual({ x: d1.house.x, y: DISTRICT_LABEL_Y, z: d1.house.z });
    expect(plant).toMatchObject({
      name: 'initiative i1',
      plantKind: 'flower',
      stories: '1/3 stories',
      title: 'initiative i1 — 1/3 stories',
    });
    expect(plant!.anchor).toEqual({ x: plot1.x, y: GROUND_LABEL_Y, z: plot1.z + 2.3 });
    expect(ch).toMatchObject({
      state: 'running',
      glyph: '▶',
      word: 'running',
      text: 'Build 1.2',
      name: 'Build · story 1.2 · running — alpha — show details',
      project: 'alpha',
    });
    expect(ch!.anchor).toEqual({ x: plot1.x, y: CHARACTER_LABEL_Y, z: plot1.z });
    expect(labels[4]).toMatchObject({ state: 'waiting', glyph: '◆', text: 'waiting on you' });
    expect(labels[5]).toMatchObject({ plantKind: 'tree', stories: '2/6 stories' });
    expect(lot).toMatchObject({ text: 'beta · nothing growing' });
    expect(lot!.anchor).toEqual({ x: d2.x, y: GROUND_LABEL_Y, z: d2.z });
    expect(reading).toMatchObject({ text: 'name b · reading' });
  });

  it('names a missing version and anchors a shapeless district at its island centre', () => {
    const v = view(
      'a',
      'connected',
      overview({ projects: [project('p1', 'alpha')], initiatives: [initiative('i1', 'p1')] }),
    );
    v.version = null;
    const { world, geometry } = placed([v]);
    const island = geometry.islands[0]!;
    const bare: Geometry = {
      ...geometry,
      islands: [{ ...island, districts: [] }],
    };
    const labels = labelsOf(world, bare);
    const centre = { x: island.cx, z: island.cz };

    expect(labels[0]).toMatchObject({ text: 'name a · not recorded' });
    expect(labels[1]!.anchor).toEqual({ ...centre, y: DISTRICT_LABEL_Y });
    expect(labels[2]!.anchor).toEqual({ ...centre, y: GROUND_LABEL_Y });

    const empty: Geometry = { ...geometry, islands: [] };
    expect(labelsOf(world, empty)[0]!.anchor).toEqual({ x: 0, y: GROUND_LABEL_Y, z: 0 });
  });

  it('anchors a shapeless plot and its characters at the district', () => {
    const v = view(
      'a',
      'connected',
      overview({
        projects: [project('p1', 'alpha')],
        initiatives: [initiative('i1', 'p1')],
        runs: [run('r1', 'p1', { initiative_id: 'i1', steps: [step('s')] })],
      }),
    );
    const { world, geometry } = placed([v]);
    const island = geometry.islands[0]!;
    const district = island.districts[0]!;
    const bare: Geometry = {
      ...geometry,
      islands: [{ ...island, districts: [{ ...district, plots: [] }] }],
    };
    const labels = labelsOf(world, bare);

    expect(labels[2]!.anchor).toEqual({ x: island.cx, y: GROUND_LABEL_Y, z: island.cz });
    expect(labels[3]!.anchor).toEqual({ x: island.cx, y: CHARACTER_LABEL_Y, z: island.cz });
  });
});

describe('labelMode', () => {
  const { world, geometry } = placed(twoIslands());
  const labels = labelsOf(world, geometry);
  const of = (kind: string, state?: string) =>
    labels.find(
      (l) => l.kind === kind && (!state || (l.kind === 'character' && l.state === state)),
    )!;

  it.each([
    ['island', undefined, 'full', 'full'],
    ['district', undefined, 'full', 'counts'],
    ['plant', undefined, 'full', 'hidden'],
    ['lot', undefined, 'full', 'hidden'],
    ['character', 'running', 'full', 'mark'],
    ['character', 'waiting', 'full', 'full'],
  ])('%s %s: near %s, far %s', (kind, state, near, far) => {
    expect(labelMode(of(kind, state), false)).toBe(near);
    expect(labelMode(of(kind, state), true)).toBe(far);
  });
});

describe('characterName', () => {
  const base = { key: 'k', run_id: 'r', run_label: 'Run one', cost_usd: null };

  it('names the four forms', () => {
    const running = (story_id: string | null): Character => ({
      ...base,
      step_path: 'build',
      step_label: 'Build',
      story_id,
      story_title: null,
      model: null,
      started_at: null,
      state: 'running',
    });
    const waiting = (step_label: string): Character => ({
      ...base,
      step_path: null,
      step_label,
      since: null,
      reason: null,
      state: 'waiting',
    });

    expect(characterName(running('2.1'), 'alpha')).toBe(
      'Build · story 2.1 · running — alpha — show details',
    );
    expect(characterName(running(null), 'alpha')).toBe('Build · running — alpha — show details');
    expect(characterName(waiting('Review'), 'alpha')).toBe(
      'Review · waiting on you — alpha — show details',
    );
    expect(characterName(waiting('Run one'), 'alpha')).toBe(
      'Run one · waiting on you — alpha — show details',
    );
  });
});

describe('nextFocus', () => {
  it('picks the next present key, else the previous, else null', () => {
    const previous = ['a', 'b', 'c', 'd'];
    expect(nextFocus(previous, new Set(['a', 'd']), 'b')).toBe('d');
    expect(nextFocus(previous, new Set(['a', 'b']), 'd')).toBe('b');
    expect(nextFocus(previous, new Set(['a']), 'c')).toBe('a');
    expect(nextFocus(previous, new Set(), 'c')).toBeNull();
    expect(nextFocus(previous, new Set(['a']), 'x')).toBeNull();
  });
});

it('keeps every label size at or above the floor', () => {
  expect(LABEL_FLOOR_PX).toBe(11);
  for (const px of Object.values(LABEL_PX)) expect(px).toBeGreaterThanOrEqual(LABEL_FLOOR_PX);
});
