/**
 * `src/lib/card.ts` (story 3.6; SPEC CAP-3, CAP-4; PRD BR-13): the hover card's model built from
 * the world and the store, the cost worded as the run page's headline, the character's point the
 * card follows, and where the card sits beside it.
 */
import { describe, expect, it } from 'vitest';

import {
  CARD_ANCHOR_Y,
  CARD_GAP,
  CARD_MARGIN,
  CARD_WIDTH,
  cardOf,
  characterPoint,
  formatCost,
  placeCard,
} from '../../src/lib/card';
import { frontSpot, pose, type Walker, workSpots } from '../../src/lib/gardener-motion';
import { placeWorld } from '../../src/lib/geometry';
import { layout } from '../../src/lib/layout';
import { buildWorld, characterKey, plotKey } from '../../src/lib/world';
import type { InstanceView } from '../../src/stores/instances';
import { initiative, overview, park, project, run, step, view } from './world-fixtures';

const READ_AT = '2026-12-22T10:12:00Z';

function instances(): InstanceView[] {
  return [
    view(
      'a',
      'connected',
      overview({
        read_at: READ_AT,
        projects: [project('p1', 'alpha')],
        initiatives: [initiative('i1', 'p1', { name: 'Checkout' })],
        runs: [
          run('r1', 'p1', {
            initiative_id: 'i1',
            cost_usd: '6.40',
            steps: [
              step('build', {
                label: 'Build',
                story_id: '1.2',
                story_title: 'Login form',
                model: 'model-a',
                started_at: '2026-12-22T10:00:00Z',
              }),
            ],
          }),
          run('r2', 'p1', {
            initiative_id: 'i1',
            status: 'needs_you',
            park: park({ reason: 'checkpoint: approve the plan' }),
          }),
          run('r3', 'p1', {
            label: 'Nightly sync',
            status: 'needs_you',
            park: park({ step_path: null, step_label: null, since: null, reason: 'dependency' }),
          }),
          run('r4', 'p1', { steps: [step('lint', { label: 'Lint' })] }),
        ],
      }),
    ),
    view('b', 'down'),
  ];
}

describe('formatCost', () => {
  it.each([
    ['6.40', '$6.40'],
    ['1234.50', '$1,234.50'],
    ['1234567.5', '$1,234,567.5'],
    ['0.30', '$0.30'],
    ['-12.00', '-$12.00'],
    ['999', '$999'],
    ['about 3', '$about 3'],
  ])('%s reads %s', (cost, text) => {
    expect(formatCost(cost)).toBe(text);
  });

  it('is null when no cost was received', () => {
    expect(formatCost(null)).toBeNull();
  });
});

describe('cardOf', () => {
  const world = buildWorld(instances());

  it('builds a running character on an initiative plot', () => {
    const card = cardOf(world, instances(), characterKey('a', 'r1', 'build'))!;
    expect(card).toEqual({
      key: characterKey('a', 'r1', 'build'),
      plot: plotKey('a', 'i1'),
      island: 'a',
      state: 'running',
      glyph: '▶',
      word: 'running',
      title: 'Build · story 1.2',
      storyTitle: 'Login form',
      reason: null,
      project: 'alpha',
      initiative: 'Checkout',
      step: 'Build',
      model: 'model-a',
      timeLabel: 'Running for',
      from: '2026-12-22T10:00:00Z',
      cost: '$6.40',
      instance: 'name a',
      href: 'http://a.test:4321/runs/r1',
      line: 'Opens the run on name a in a new tab; you log in there.',
      runId: 'r1',
      readAt: READ_AT,
    });
  });

  it('has no initiative for a dashed plot and no story suffix without a story id', () => {
    const card = cardOf(world, instances(), characterKey('a', 'r4', 'lint'))!;
    expect(card.initiative).toBeNull();
    expect(card.title).toBe('Lint');
    expect(card.cost).toBeNull();
  });

  it('builds a step park with its reason and the parked step address', () => {
    const card = cardOf(world, instances(), characterKey('a', 'r2', 'review'))!;
    expect(card.state).toBe('waiting');
    expect(card.glyph).toBe('◆');
    expect(card.word).toBe('waiting on you');
    expect(card.title).toBe('Review');
    expect(card.storyTitle).toBeNull();
    expect(card.reason).toBe('checkpoint: approve the plan');
    expect(card.model).toBeNull();
    expect(card.timeLabel).toBe('Waiting for');
    expect(card.from).toBe('2026-12-22T09:30:00Z');
    expect(card.href).toBe('http://a.test:4321/runs/r2/steps/review');
    expect(card.line).toBe('Opens the parked step on name a in a new tab; you log in there.');
  });

  it('builds a dependency park on its run', () => {
    const card = cardOf(world, instances(), characterKey('a', 'r3', 'park'))!;
    expect(card.title).toBe('Nightly sync');
    expect(card.step).toBe('Nightly sync');
    expect(card.from).toBeNull();
    expect(card.initiative).toBeNull();
    expect(card.href).toBe('http://a.test:4321/runs/r3');
    expect(card.line).toBe('Opens the run on name a in a new tab; you log in there.');
  });

  it('is null for a missing key, an island not connected or a missing instance view', () => {
    expect(cardOf(world, instances(), characterKey('a', 'r9', 'x'))).toBeNull();
    expect(cardOf(world, instances(), 'not json')).toBeNull();
    expect(cardOf(world, [], characterKey('a', 'r1', 'build'))).toBeNull();
    const stale = { islands: world.islands.map((i) => ({ ...i, state: 'down' as const })) };
    expect(cardOf(stale, instances(), characterKey('a', 'r1', 'build'))).toBeNull();
  });

  it('reads no read_at when the view holds no overview', () => {
    const views = instances();
    const card = cardOf(
      world,
      [{ ...views[0]!, overview: null }],
      characterKey('a', 'r1', 'build'),
    );
    expect(card!.readAt).toBeNull();
  });
});

describe('characterPoint', () => {
  const world = buildWorld(instances());
  const geometry = placeWorld(world, layout(null, world), null);
  const key = characterKey('a', 'r1', 'build');
  const model = { key, plot: plotKey('a', 'i1'), island: 'a' };

  it('follows the walker of the same key', () => {
    const centre = { x: 4, z: 2 };
    const walker: Walker = {
      key,
      plot: model.plot,
      island: 'a',
      seen: null,
      state: 'running',
      centre,
      door: { x: 0, z: 0 },
      spots: workSpots(centre, 0),
      front: frontSpot(centre, 0),
      enterAt: null,
      leaveAt: null,
    };
    const at = pose(walker, 5_000, false);
    expect(characterPoint(model, [walker], geometry, 5_000, false)).toEqual({
      x: at.x,
      y: CARD_ANCHOR_Y,
      z: at.z,
    });
  });

  it('falls back to the plot centre, then to nothing', () => {
    const plot = geometry.islands[0]!.districts[0]!.plots.find((p) => p.key === model.plot)!;
    expect(characterPoint(model, [], geometry, 0, false)).toEqual({
      x: plot.x,
      y: CARD_ANCHOR_Y,
      z: plot.z,
    });
    expect(characterPoint({ ...model, plot: 'gone' }, [], geometry, 0, false)).toBeNull();
  });
});

describe('placeCard', () => {
  const area = { width: 1200, height: 800 };

  it('sits right of the point, centred on it', () => {
    expect(placeCard({ x: 100, y: 300 }, 200, area)).toEqual({ left: 100 + CARD_GAP, top: 200 });
  });

  it('flips left near the right edge', () => {
    expect(placeCard({ x: 1000, y: 300 }, 200, area)).toEqual({
      left: 1000 - CARD_WIDTH - CARD_GAP,
      top: 200,
    });
  });

  it('stays on screen at the top, the bottom and the left', () => {
    expect(placeCard({ x: 100, y: 10 }, 200, area).top).toBe(CARD_MARGIN);
    expect(placeCard({ x: 100, y: 790 }, 200, area).top).toBe(800 - 200 - CARD_MARGIN);
    expect(placeCard({ x: -500, y: 300 }, 200, area).left).toBe(CARD_MARGIN);
  });

  it('pins to the margin in an area narrower or shorter than the card', () => {
    expect(placeCard({ x: 200, y: 50 }, 400, { width: 300, height: 200 })).toEqual({
      left: CARD_MARGIN,
      top: CARD_MARGIN,
    });
  });
});
