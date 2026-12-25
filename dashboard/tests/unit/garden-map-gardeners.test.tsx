// @vitest-environment jsdom
/**
 * The map hands the scene a gardener per character (story 3.4, AC7): `GardenMap` over the
 * scene double (G-8). A character gone from a read stays, leaving, until the next one.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import GardenMap from '../../src/islands/GardenMap';
import { ENTRANCE_MS, WALK_MS } from '../../src/lib/gardener-motion';
import { characterKey } from '../../src/lib/world';
import { $instances, resetInstances, startInstances } from '../../src/stores/instances';
import { sceneDouble } from './support/scene-double';
import { initiative, overview, park, project, run, step, view } from './world-fixtures';

vi.mock('../../src/islands/scene/Scene', () => import('./support/scene-double'));

vi.mock('../../src/stores/instances', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/stores/instances')>();
  return { ...actual, startInstances: vi.fn(() => () => {}) };
});

afterEach(() => {
  cleanup();
  resetInstances();
  sceneDouble.reset();
  vi.mocked(startInstances).mockClear();
});

function read(steps: string[]) {
  return view(
    'a',
    'connected',
    overview({
      projects: [project('p1', 'one')],
      initiatives: [initiative('i1', 'p1')],
      runs: [
        run('r1', 'p1', { initiative_id: 'i1', steps: steps.map((s) => step(s)) }),
        run('r2', 'p1', { initiative_id: 'i1', status: 'needs_you', park: park() }),
      ],
    }),
  );
}

it('staggers the entrance of the first read that holds characters, after an empty mount', async () => {
  render(<GardenMap pollSeconds={30} />);
  await screen.findByTestId('scene');
  expect(sceneDouble.props!.gardeners).toEqual([]);

  act(() => {
    $instances.set([read(['build'])]);
  });

  const entrances = sceneDouble.props!.gardeners.map((g) => g.enterAt as number);
  expect(entrances).toHaveLength(2);
  expect(Math.max(...entrances) - Math.min(...entrances)).toBeCloseTo(ENTRANCE_MS - WALK_MS);
});

it('hands the scene a gardener per character and keeps a leaving one', async () => {
  $instances.set([read(['build'])]);

  render(<GardenMap pollSeconds={30} />);
  await screen.findByTestId('scene');

  const running = characterKey('a', 'r1', 'build');
  const waiting = characterKey('a', 'r2', 'review');
  const before = sceneDouble.props!.gardeners;
  expect(before.map((g) => g.key).sort()).toEqual([running, waiting].sort());
  expect(before.every((g) => g.leaveAt === null)).toBe(true);

  act(() => {
    $instances.set([read([])]);
  });

  const after = sceneDouble.props!.gardeners;
  const leaving = after.find((g) => g.key === running);
  expect(leaving).toBeDefined();
  expect(typeof leaving!.leaveAt).toBe('number');
  expect(after.find((g) => g.key === waiting)!.leaveAt).toBeNull();
});
