// @vitest-environment jsdom
/**
 * The map island (story 3.2, SPEC CAP-2): `GardenMap` over the scene double (G-8) — the map
 * region and its controls, the one module that imports three, the WebGL notice, the poll
 * interval and a camera that never moves on a refresh.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import GardenMap from '../../src/islands/GardenMap';
import { PAN_STEP_PX } from '../../src/lib/camera';
import { $instances, resetInstances, startInstances } from '../../src/stores/instances';
import { sceneDouble } from './support/scene-double';
import { initiative, overview, project, view } from './world-fixtures';

vi.mock('../../src/islands/scene/Scene', () => import('./support/scene-double'));

const stop = vi.fn();

vi.mock('../../src/stores/instances', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/stores/instances')>();
  return { ...actual, startInstances: vi.fn(() => stop) };
});

// jsdom replaces the global URL, which node's fileURLToPath refuses: resolve from the string
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const NOTICE = 'This browser cannot draw the 3D map.';

function connectedRead(initiatives = 1) {
  return view(
    'a',
    'connected',
    overview({
      projects: [project('p1', 'one')],
      initiatives: Array.from({ length: initiatives }, (_, n) => initiative(`i${n}`, 'p1')),
    }),
  );
}

function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

async function mounted(pollSeconds = 30) {
  const result = render(<GardenMap pollSeconds={pollSeconds} />);
  if (sceneDouble.webgl) await screen.findByTestId('scene');
  else await screen.findByText(NOTICE);
  return result;
}

beforeEach(() => {
  $instances.set([connectedRead()]);
});

afterEach(() => {
  cleanup();
  resetInstances();
  sceneDouble.reset();
  vi.mocked(startInstances).mockClear();
  stop.mockClear();
});

it('mounts', async () => {
  await mounted();
  const region = screen.getByRole('region', { name: 'Garden map' });

  expect(within(region).getByTestId('scene')).toBeTruthy();
  expect(within(region).getByRole('button', { name: 'Fit all' })).toBeTruthy();
  expect(within(region).getByRole('button', { name: 'Zoom in' }).textContent).toBe('+');
  expect(within(region).getByRole('button', { name: 'Zoom out' }).textContent).toBe('−');
  expect(within(region).getByTestId('labels')).toBeTruthy();
  expect(sceneDouble.props!.geometry.islands.map((i) => i.key)).toEqual(['a']);
  expect(sceneDouble.props!.geometry.islands[0]!.districts[0]!.plots).toHaveLength(1);
  expect(sceneDouble.props!.reducedMotion).toBe(false);

  const page = readFileSync(join(SRC, 'pages', 'index.astro'), 'utf8');
  expect(page).toMatch(/<GardenMap\s[^>]*client:only="react"/);
  expect(page).toMatch(/pollSeconds=\{GARDEN_POLL_SECONDS\}/);
  expect(page).toMatch(/import \{ GARDEN_POLL_SECONDS \} from 'astro:env\/server'/);
});

it('passes reduced motion to the scene', async () => {
  const matchMedia = vi.fn(() => ({ matches: true }));
  vi.stubGlobal('matchMedia', matchMedia);
  try {
    await mounted();
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    expect(sceneDouble.props!.reducedMotion).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('one_module_imports_three', () => {
  const THREE = /^(three(\/.*)?|@react-three\/fiber|@react-three\/drei)$/;
  const SPECIFIERS = [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
  ];
  const naming = walk(SRC)
    .filter((path) => /\.(ts|tsx|js|jsx|mjs|astro)$/.test(path))
    .filter((path) => {
      const text = readFileSync(path, 'utf8');
      return SPECIFIERS.some((pattern) =>
        [...text.matchAll(pattern)].some((match) => THREE.test(match[1]!)),
      );
    })
    .map((path) => relative(SRC, path));

  expect(naming).toEqual([join('islands', 'scene', 'Scene.tsx')]);
});

it('webgl_missing', async () => {
  sceneDouble.webgl = false;
  await mounted();
  const region = screen.getByRole('region', { name: 'Garden map' });
  const notice = within(region).getByText(NOTICE);

  expect(notice.textContent).toBe(NOTICE);
  expect(within(region).queryByTestId('scene')).toBeNull();
  expect(within(region).queryByRole('link')).toBeNull();
  expect(within(region).getByTestId('labels')).toBeTruthy();
  expect(region.querySelector('.map-controls')).not.toBeNull();
  expect(sceneDouble.api.fitAll).not.toHaveBeenCalled();
});

it('passes_the_poll_interval', async () => {
  const { unmount } = await mounted(12);

  expect(startInstances).toHaveBeenCalledTimes(1);
  expect(startInstances).toHaveBeenCalledWith(12);
  expect(stop).not.toHaveBeenCalled();
  unmount();
  expect(stop).toHaveBeenCalledTimes(1);
});

it('refresh_keeps_the_camera', async () => {
  await mounted();
  const api = sceneDouble.api;
  expect(api.fitAll).toHaveBeenCalledTimes(1);
  const counts = () => Object.values(api).map((spy) => vi.mocked(spy).mock.calls.length);
  const before = counts();

  act(() => $instances.set([connectedRead(3), view('b', 'down')]));
  act(() => $instances.set([connectedRead(2)]));

  expect(sceneDouble.props!.geometry.islands[0]!.districts[0]!.plots).toHaveLength(2);
  expect(counts()).toEqual(before);
});

it('keeps plots in place across reads', async () => {
  await mounted();
  const first = sceneDouble.props!.geometry.islands[0]!.districts[0]!.plots.map((p) => p.key);
  const earlier = initiative('i-early', 'p1', { created_at: '2026-11-01T00:00:00Z' });
  const grown = connectedRead();
  grown.overview!.initiatives.push(earlier);

  act(() => $instances.set([grown]));

  const keys = sceneDouble.props!.geometry.islands[0]!.districts[0]!.plots.map((p) => p.key);
  expect(keys.slice(0, 1)).toEqual(first);
  expect(keys[1]).toBe(JSON.stringify(['a', 'i-early']));
});

it('controls_drive_the_camera', async () => {
  await mounted();
  const api = sceneDouble.api;
  vi.mocked(api.fitAll).mockClear();

  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fit all' }));
  expect(api.zoomBy).toHaveBeenNthCalledWith(1, 1.25);
  expect(api.zoomBy).toHaveBeenNthCalledWith(2, 0.8);
  expect(api.fitAll).toHaveBeenCalledTimes(1);

  vi.mocked(api.zoomBy).mockClear();
  vi.mocked(api.fitAll).mockClear();
  for (const key of ['+', '=', '-', '0']) fireEvent.keyDown(document, { key });
  expect(vi.mocked(api.zoomBy).mock.calls).toEqual([[1.25], [1.25], [0.8]]);
  expect(api.fitAll).toHaveBeenCalledTimes(1);

  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    fireEvent.keyDown(document, { key });
  }
  expect(vi.mocked(api.panBy).mock.calls).toEqual([
    [PAN_STEP_PX, 0],
    [-PAN_STEP_PX, 0],
    [0, PAN_STEP_PX],
    [0, -PAN_STEP_PX],
  ]);

  vi.mocked(api.panBy).mockClear();
  vi.mocked(api.zoomBy).mockClear();
  vi.mocked(api.fitAll).mockClear();
  const input = document.createElement('input');
  const editable = document.createElement('div');
  editable.setAttribute('contenteditable', 'true');
  document.body.append(input, editable);
  fireEvent.keyDown(input, { key: 'ArrowLeft' });
  fireEvent.keyDown(editable, { key: '0' });
  fireEvent.keyDown(document, { key: '+', ctrlKey: true });
  fireEvent.keyDown(document, { key: '-', metaKey: true });
  fireEvent.keyDown(document, { key: '0', altKey: true });
  fireEvent.keyDown(document, { key: 'x' });
  input.remove();
  editable.remove();
  expect(api.panBy).not.toHaveBeenCalled();
  expect(api.zoomBy).not.toHaveBeenCalled();
  expect(api.fitAll).not.toHaveBeenCalled();
});

it('stops listening for keys on unmount', async () => {
  const { unmount } = await mounted();
  unmount();
  fireEvent.keyDown(document, { key: '0' });

  expect(sceneDouble.api.fitAll).toHaveBeenCalledTimes(1);
});

it('ignores keys before the scene is ready', async () => {
  sceneDouble.webgl = false;
  await mounted();
  fireEvent.keyDown(document, { key: '0' });
  fireEvent.click(screen.getByRole('button', { name: 'Fit all' }));

  expect(sceneDouble.api.fitAll).not.toHaveBeenCalled();
});

// Operator ruling 2026-12-22 (story 3.2 review): places never move on a read.
it('hands the scene the same coordinates for places already drawn', async () => {
  await mounted();
  const first = sceneDouble.props!.geometry.islands[0]!;
  const grown = connectedRead();
  grown.overview!.initiatives.push(
    initiative('i-late', 'p1', { created_at: '2026-12-20T00:00:00Z' }),
  );

  act(() => $instances.set([grown, view('b', 'down')]));

  const island = sceneDouble.props!.geometry.islands[0]!;
  expect(island.west).toBe(first.west);
  const before = first.districts[0]!.plots;
  const after = island.districts[0]!.plots;
  expect(after.slice(0, before.length).map((p) => [p.key, p.x, p.z])).toEqual(
    before.map((p) => [p.key, p.x, p.z]),
  );
  expect(after).toHaveLength(before.length + 1);
});
