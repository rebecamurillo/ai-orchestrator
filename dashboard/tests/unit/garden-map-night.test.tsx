// @vitest-environment jsdom
/**
 * The map follows the computer's colour scheme (story 3.9, AC4; SPEC CAP-6): `GardenMap` over
 * the scene double (G-8) hands the scene the view and its night lights, and a change of
 * `prefers-color-scheme` switches them without remounting the scene or reloading the page.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import GardenMap from '../../src/islands/GardenMap';
import { $instances, resetInstances, startInstances } from '../../src/stores/instances';
import { sceneDouble } from './support/scene-double';
import { initiative, overview, project, run, step, view } from './world-fixtures';

vi.mock('../../src/islands/scene/Scene', () => import('./support/scene-double'));

vi.mock('../../src/stores/instances', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/stores/instances')>();
  return { ...actual, startInstances: vi.fn(() => () => {}) };
});

type Listener = (e: { matches: boolean }) => void;

/** A `matchMedia` whose colour-scheme list can fire `change`; every other query is unmatched. */
function scheme(dark: boolean) {
  const listeners = new Set<Listener>();
  const list = {
    matches: dark,
    addEventListener: (_: 'change', l: Listener) => void listeners.add(l),
    removeEventListener: (_: 'change', l: Listener) => void listeners.delete(l),
  };
  const matchMedia = vi.fn((query: string) =>
    query === '(prefers-color-scheme: dark)'
      ? list
      : { matches: false, addEventListener() {}, removeEventListener() {} },
  );
  return {
    matchMedia,
    listeners,
    fire(next: boolean) {
      list.matches = next;
      for (const l of [...listeners]) l({ matches: next });
    },
  };
}

function read(running: boolean) {
  return view(
    'a',
    'connected',
    overview({
      projects: [project('p1', 'one')],
      initiatives: [initiative('i1', 'p1')],
      runs: running ? [run('r1', 'p1', { initiative_id: 'i1', steps: [step('build')] })] : [],
    }),
  );
}

beforeEach(() => {
  $instances.set([read(true)]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetInstances();
  sceneDouble.reset();
  vi.mocked(startInstances).mockClear();
});

it('switches_without_reload', async () => {
  const media = scheme(false);
  vi.stubGlobal('matchMedia', media.matchMedia);
  const href = window.location.href;
  const { unmount } = render(<GardenMap pollSeconds={30} />);
  const node = await screen.findByTestId('scene');

  expect(sceneDouble.props!.view).toBe('day');
  expect(sceneDouble.props!.lights).toEqual([]);
  expect(media.listeners.size).toBe(1);

  act(() => media.fire(true));

  expect(sceneDouble.props!.view).toBe('night');
  expect(sceneDouble.props!.lights.length).toBeGreaterThan(0);
  expect(screen.getByTestId('scene')).toBe(node);
  expect(sceneDouble.api.fitAll).toHaveBeenCalledTimes(1);
  expect(sceneDouble.api.zoomBy).not.toHaveBeenCalled();
  expect(sceneDouble.api.panBy).not.toHaveBeenCalled();
  expect(sceneDouble.api.flyTo).not.toHaveBeenCalled();
  expect(window.location.href).toBe(href);

  act(() => media.fire(false));
  expect(sceneDouble.props!.view).toBe('day');
  expect(sceneDouble.props!.lights).toEqual([]);

  unmount();
  expect(media.listeners.size).toBe(0);
});

it('night_lights_reach_the_scene', async () => {
  vi.stubGlobal('matchMedia', scheme(true).matchMedia);
  render(<GardenMap pollSeconds={30} />);
  await screen.findByTestId('scene');

  expect(sceneDouble.props!.view).toBe('night');
  expect(sceneDouble.props!.lights.filter((l) => l.kind === 'glow')).toHaveLength(1);
  expect(sceneDouble.props!.lights.some((l) => l.kind === 'lamp')).toBe(true);

  act(() => $instances.set([read(false)]));
  expect(sceneDouble.props!.lights.filter((l) => l.kind === 'glow')).toHaveLength(0);
  expect(sceneDouble.props!.lights.some((l) => l.kind === 'window')).toBe(true);
});

it('opens in the day view where the browser has no matchMedia', async () => {
  vi.stubGlobal('matchMedia', undefined);
  render(<GardenMap pollSeconds={30} />);
  await screen.findByTestId('scene');

  expect(sceneDouble.props!.view).toBe('day');
  expect(sceneDouble.props!.lights).toEqual([]);
});
