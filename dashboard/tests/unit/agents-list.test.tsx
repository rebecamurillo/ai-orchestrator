// @vitest-environment jsdom
/**
 * The Agents list (story 3.7; SPEC CAP-3; EXPERIENCE § 4.6, § 12): `GardenMap` over the scene
 * double (G-8) renders `src/islands/AgentsList.tsx` inside the "Garden map" region — closed by
 * default, opened and closed by L or the "Agents (L)" button, one row per character with the
 * waiting rows first; a row flies the camera and pins that character's card.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type AgentsList from '../../src/islands/AgentsList';
import GardenMap from '../../src/islands/GardenMap';
import type { ScreenPoint, WorldPoint } from '../../src/lib/camera';
import { characterPoint } from '../../src/lib/card';
import { characterKey, plotKey } from '../../src/lib/world';
import { $instances, resetInstances, startInstances } from '../../src/stores/instances';
import type { InstanceView } from '../../src/stores/instances';
import { sceneDouble } from './support/scene-double';
import { initiative, overview, park, project, run, step, view } from './world-fixtures';

vi.mock('../../src/islands/scene/Scene', () => import('./support/scene-double'));

vi.mock('../../src/stores/instances', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/stores/instances')>();
  return { ...actual, startInstances: vi.fn(() => () => {}) };
});

// names the module for the test pairs; the component is rendered through GardenMap
export type AgentsListProps = Parameters<typeof AgentsList>[0];

const NOW = 1_000_000;
const BUILD = characterKey('a', 'r1', 'build');
const REVIEW = characterKey('a', 'r2', 'review');
const NIGHTLY = characterKey('a', 'r3', 'park');
const LINT = characterKey('b', 's1', 'lint');

function project3(p: WorldPoint): ScreenPoint {
  return { x: p.x * 10, y: p.z * 10, visible: true };
}

function garden(): InstanceView[] {
  return [
    view(
      'a',
      'connected',
      overview({
        projects: [project('p1', 'alpha')],
        initiatives: [initiative('i1', 'p1', { name: 'Checkout' })],
        runs: [
          run('r1', 'p1', {
            initiative_id: 'i1',
            steps: [step('build', { label: 'Build', story_id: '1.2' })],
          }),
          run('r2', 'p1', {
            initiative_id: 'i1',
            status: 'needs_you',
            park: park({ step_path: 'review', step_label: 'Review' }),
          }),
          run('r3', 'p1', {
            label: 'Nightly sync',
            status: 'needs_you',
            park: park({ step_path: null, step_label: null, since: null, reason: 'dependency' }),
          }),
        ],
      }),
    ),
    view(
      'b',
      'connected',
      overview({
        projects: [project('q1', 'beta')],
        runs: [run('s1', 'q1', { steps: [step('lint', { label: 'Lint' })] })],
      }),
    ),
  ];
}

beforeEach(() => {
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 0),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(performance, 'now').mockReturnValue(NOW);
  sceneDouble.reset();
  sceneDouble.api.project = vi.fn(project3);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetInstances();
  sceneDouble.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(startInstances).mockClear();
});

async function mounted(instances: InstanceView[] = garden()) {
  $instances.set(instances);
  render(<GardenMap pollSeconds={30} />);
  await screen.findByTestId('scene');
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  const region = screen.getByRole('region', { name: 'Garden map' });
  const toggle = within(region).getByRole('button', { name: 'Agents (L)' });
  return { region, toggle };
}

function list(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Agents on the map' });
}

function noList(): boolean {
  return screen.queryByRole('navigation', { name: 'Agents on the map' }) === null;
}

function rowsOf(element: HTMLElement): HTMLButtonElement[] {
  return within(element).getAllByRole('button') as HTMLButtonElement[];
}

it('opens with L, waiting rows first, and a row pins the card', async () => {
  const { region, toggle } = await mounted();

  expect(noList()).toBe(true);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');

  fireEvent.keyDown(document, { key: 'l' });
  const nav = list();
  expect(region.contains(nav)).toBe(true);
  expect(within(region).getByTestId('labels').contains(nav)).toBe(false);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(nav.querySelector('h3')!.textContent).toBe('Agents on the map (4)');

  const rows = rowsOf(nav);
  expect(rows.map((r) => r.dataset.agentKey)).toEqual([REVIEW, NIGHTLY, BUILD, LINT]);
  const text = rows.map((r) => (r.textContent ?? '').replace(/\s+/g, ' ').trim());
  expect(text[0]).toBe('◆waiting on you · Reviewalpha · Checkout');
  expect(text[1]).toBe('◆waiting on you · Nightly syncalpha · Nightly sync');
  expect(text[2]).toBe('▶running · Build 1.2alpha · Checkout');
  expect(text[3]).toBe('▶running · Lintbeta · run s1');
  expect(rows[0]!.querySelector('.mark')!.getAttribute('aria-hidden')).toBe('true');
  expect(document.activeElement).toBe(rows[0]);

  fireEvent.click(rows[2]!);
  const c = screen.getByRole('dialog');
  expect(c.dataset.pinned).toBe('true');
  expect(c.querySelector('.title')!.textContent).toBe('Build · story 1.2');
  const at = characterPoint(
    { key: BUILD, plot: plotKey('a', 'i1'), island: 'a' },
    sceneDouble.props!.gardeners,
    sceneDouble.props!.geometry,
    NOW,
    false,
  )!;
  expect(sceneDouble.api.flyTo).toHaveBeenCalledWith({ x: at.x, z: at.z });
  expect(noList()).toBe(false);

  fireEvent.keyDown(document, { key: 'L' });
  expect(noList()).toBe(true);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');

  fireEvent.click(toggle);
  expect(noList()).toBe(false);
  fireEvent.click(toggle);
  expect(noList()).toBe(true);
});

it('ignores L in a text input or with a modifier', async () => {
  await mounted();
  const input = document.createElement('input');
  document.body.appendChild(input);
  input.focus();
  fireEvent.keyDown(input, { key: 'l' });
  expect(noList()).toBe(true);
  fireEvent.keyDown(document, { key: 'l', metaKey: true });
  expect(noList()).toBe(true);
  input.remove();
});

it('closing with L from a row puts focus on the Agents button', async () => {
  const { toggle } = await mounted();
  fireEvent.keyDown(document, { key: 'l' });
  const first = rowsOf(list())[0]!;
  expect(document.activeElement).toBe(first);

  fireEvent.keyDown(first, { key: 'l' });
  expect(noList()).toBe(true);
  expect(document.activeElement).toBe(toggle);
});

it('esc from a row closes the list and puts focus on the Agents button', async () => {
  const { toggle } = await mounted();
  fireEvent.keyDown(document, { key: 'l' });
  const first = rowsOf(list())[0]!;

  fireEvent.keyDown(first, { key: 'Escape' });
  expect(noList()).toBe(true);
  expect(document.activeElement).toBe(toggle);
});

it('says so when no character is on the map', async () => {
  await mounted([view('a', 'connected', overview({ projects: [project('p1', 'alpha')] }))]);
  fireEvent.keyDown(document, { key: 'l' });
  const nav = list();
  expect(within(nav).queryAllByRole('button')).toHaveLength(0);
  expect(nav.textContent).toContain('No step is running and nothing is waiting on you.');

  act(() => {
    fireEvent.keyDown(document, { key: 'l' });
  });
  expect(noList()).toBe(true);
});
