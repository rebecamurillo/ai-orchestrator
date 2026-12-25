// @vitest-environment jsdom
/**
 * The map hands the scene a plant per initiative plot (story 3.3, AC6): `GardenMap` over the
 * scene double (G-8).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import GardenMap from '../../src/islands/GardenMap';
import { $instances, resetInstances, startInstances } from '../../src/stores/instances';
import { sceneDouble } from './support/scene-double';
import { epic, initiative, overview, project, run, view } from './world-fixtures';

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

it('hands the scene a plant for each initiative plot', async () => {
  $instances.set([
    view(
      'a',
      'connected',
      overview({
        projects: [project('p1', 'one')],
        initiatives: [initiative('i1', 'p1', { epics: [epic('e', 3, 5)] })],
        runs: [run('r1', 'p1')],
      }),
    ),
  ]);

  render(<GardenMap pollSeconds={30} />);
  await screen.findByTestId('scene');

  const plants = sceneDouble.props!.plants;
  const key = JSON.stringify(['a', 'i1']);
  expect(Object.keys(plants)).toEqual([key]);
  expect(plants[key]).toMatchObject({ kind: 'flower', stage: 3, leaves: 3, bud: true });
  const plots = sceneDouble.props!.geometry.islands[0]!.districts[0]!.plots;
  expect(plots.some((p) => p.dashed && p.key === JSON.stringify(['a', 'r1']))).toBe(true);
  expect(plants[JSON.stringify(['a', 'r1'])]).toBeUndefined();
});
