// @vitest-environment jsdom
/**
 * The header (story 3.7; SPEC CAP-3; EXPERIENCE § 3, § 12, § 13): `GardenMap` over the scene
 * double (G-8) renders `src/islands/Header.tsx` above the "Garden map" region — the readout of
 * running and waiting characters, W to the next waiting one, the health chips and popover, the
 * once-per-page announcement of a new waiting run, and Esc closing popover, card and list.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import GardenMap from '../../src/islands/GardenMap';
import type Header from '../../src/islands/Header';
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
export type HeaderProps = Parameters<typeof Header>[0];

const NOW = 1_000_000;
const BUILD = characterKey('a', 'r1', 'build');
const REVIEW = characterKey('a', 'r2', 'review');
const NIGHTLY = characterKey('a', 'r3', 'park');

let frames: FrameRequestCallback[] = [];

function project3(p: WorldPoint): ScreenPoint {
  return { x: p.x * 10, y: p.z * 10, visible: true };
}

/** Island a: Build running, Review and Nightly sync waiting; island b: two running. */
function islandA(extra: ReturnType<typeof run>[] = []): InstanceView {
  return view(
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
        ...extra,
      ],
    }),
  );
}

function islandB(): InstanceView {
  return view(
    'b',
    'connected',
    overview({
      projects: [project('q1', 'beta')],
      runs: [
        run('s1', 'q1', { steps: [step('lint', { label: 'Lint' })] }),
        run('s2', 'q1', { steps: [step('test', { label: 'Test' })] }),
      ],
    }),
  );
}

function garden(): InstanceView[] {
  return [islandA(), islandB(), view('c', 'down')];
}

beforeEach(() => {
  frames = [];
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => frames.push(callback)),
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
  // faked before the first render so the header's clock and receipts share the fake Date
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(new Date('2031-05-07T08:00:00Z'));
  $instances.set(instances);
  await act(async () => {
    render(<GardenMap pollSeconds={30} />);
  });
  await act(async () => {});
  screen.getByTestId('scene');
  const region = screen.getByRole('region', { name: 'Garden map' });
  const layer = within(region).getByTestId('labels');
  const banner = screen.getByRole('banner');
  return { region, layer, banner };
}

function button(layer: HTMLElement, key: string): HTMLButtonElement {
  const found = [...layer.children].find((e) => (e as HTMLElement).dataset.labelKey === key);
  if (!found) throw new Error(`no label ${key}`);
  return found.querySelector('button')!;
}

function readoutText(banner: HTMLElement): string {
  const readout = banner.querySelector('.readout')!.cloneNode(true) as HTMLElement;
  readout.querySelector('[data-testid="announce"]')?.remove();
  return (readout.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function card(): HTMLElement {
  return screen.getByRole('dialog', { name: /^Details of / });
}

function title(): string {
  return card().querySelector('.title')!.textContent ?? '';
}

function link(): HTMLElement {
  return within(card()).getByRole('link', { name: 'Open in orchestrator' });
}

function groundOf(key: string, plot: string) {
  const p = characterPoint(
    { key, plot, island: 'a' },
    sceneDouble.props!.gardeners,
    sceneDouble.props!.geometry,
    NOW,
    false,
  )!;
  return { x: p.x, z: p.z };
}

it('readout', async () => {
  const { region, banner } = await mounted();

  expect(region.contains(banner)).toBe(false);
  expect(readoutText(banner)).toBe('▶ 3 running · ◆ 2 waiting on you');
  for (const mark of banner.querySelectorAll('.readout .mark')) {
    expect(mark.getAttribute('aria-hidden')).toBe('true');
  }
  const waiting = within(banner).getByRole('button', { name: '2 waiting on you' });
  expect(waiting.closest('.readout')).not.toBeNull();
  expect(within(banner).getByRole('link', { name: 'Gardens' }).getAttribute('href')).toBe('/');
  expect(within(banner).getByRole('link', { name: 'Instances' }).getAttribute('href')).toBe(
    '/instances',
  );
  expect(within(banner).getByRole('button', { name: 'Log out' })).toBeTruthy();

  act(() =>
    $instances.set([
      view('a', 'connected', overview({ projects: [project('p1', 'alpha')] })),
      view('c', 'down'),
    ]),
  );
  expect(readoutText(banner)).toBe('Nothing running · nothing waiting on you');
  expect(banner.querySelector('.readout button')).toBeNull();
});

it('w_cycles', async () => {
  const { banner } = await mounted();
  const reviewAt = groundOf(REVIEW, plotKey('a', 'i1'));
  const nightlyAt = groundOf(NIGHTLY, plotKey('a', 'r3'));

  fireEvent.keyDown(document, { key: 'w' });
  expect(card().dataset.pinned).toBe('true');
  expect(title()).toBe('Review');
  expect(sceneDouble.api.flyTo).toHaveBeenLastCalledWith(reviewAt);
  expect(document.activeElement).toBe(link());

  fireEvent.keyDown(document, { key: 'W' });
  expect(title()).toBe('Nightly sync');
  expect(card().dataset.pinned).toBe('true');
  expect(sceneDouble.api.flyTo).toHaveBeenLastCalledWith(nightlyAt);

  fireEvent.keyDown(document, { key: 'w' });
  expect(title()).toBe('Review');

  fireEvent.click(within(banner).getByRole('button', { name: '2 waiting on you' }));
  expect(title()).toBe('Nightly sync');
  expect(card().dataset.pinned).toBe('true');
  expect(document.activeElement).toBe(link());
  expect(sceneDouble.api.flyTo).toHaveBeenCalledTimes(4);

  const input = document.createElement('input');
  document.body.appendChild(input);
  input.focus();
  fireEvent.keyDown(input, { key: 'w' });
  expect(title()).toBe('Nightly sync');
  expect(sceneDouble.api.flyTo).toHaveBeenCalledTimes(4);
  // a modified W is the browser's, not the map's
  fireEvent.keyDown(document, { key: 'w', ctrlKey: true });
  expect(title()).toBe('Nightly sync');
  input.remove();
});

it('w does nothing when nothing waits', async () => {
  await mounted([islandB()]);
  fireEvent.keyDown(document, { key: 'w' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(sceneDouble.api.flyTo).not.toHaveBeenCalled();
});

it('esc', async () => {
  const { layer, banner } = await mounted();

  fireEvent.click(button(layer, BUILD));
  expect(card().dataset.pinned).toBe('true');
  expect(document.activeElement).toBe(link());

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(button(layer, BUILD));

  fireEvent.keyDown(document, { key: 'l' });
  expect(screen.getByRole('navigation', { name: 'Agents on the map' })).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('navigation', { name: 'Agents on the map' })).toBeNull();

  const chip = within(banner).getByRole('button', { name: 'name c not answering' });
  fireEvent.click(chip);
  expect(screen.getByRole('dialog', { name: 'Instance health' })).toBeTruthy();
  expect(chip.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Instance health' })).toBeNull();
  expect(document.activeElement).toBe(chip);
  expect(chip.getAttribute('aria-expanded')).toBe('false');
});

it('esc closes the popover before the card', async () => {
  const { banner } = await mounted();

  fireEvent.keyDown(document, { key: 'w' });
  const chip = within(banner).getByRole('button', { name: /instances connected/ });
  fireEvent.click(chip);
  expect(screen.getAllByRole('dialog')).toHaveLength(2);

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Instance health' })).toBeNull();
  expect(card()).toBeTruthy();
  expect(document.activeElement).toBe(chip);

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('esc on a card whose label is gone puts focus on Zoom in', async () => {
  await mounted();

  fireEvent.keyDown(document, { key: 'w' });
  act(() =>
    $instances.set([
      view(
        'a',
        'connected',
        overview({
          projects: [project('p1', 'alpha')],
          initiatives: [initiative('i1', 'p1', { name: 'Checkout' })],
        }),
      ),
    ]),
  );
  expect(card().textContent).toContain('this step ended');

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Zoom in' }));
});

it('announces_once', async () => {
  const W2 = run('r4', 'p1', {
    status: 'needs_you',
    park: park({ step_path: 'deploy', step_label: 'Deploy' }),
  });
  await mounted([
    view(
      'a',
      'connected',
      overview({
        projects: [project('p1', 'alpha')],
        runs: [run('r2', 'p1', { park: park({ step_path: 'review', step_label: 'Review' }) })],
      }),
    ),
  ]);
  const live = screen.getByTestId('announce');
  expect(live.getAttribute('role')).toBe('status');
  expect(live.getAttribute('aria-live')).toBe('polite');
  expect(live.textContent).toBe('');

  const read = (withW2: boolean, at: string) =>
    view(
      'a',
      'connected',
      overview({
        read_at: at,
        projects: [project('p1', 'alpha')],
        runs: [
          run('r2', 'p1', { park: park({ step_path: 'review', step_label: 'Review' }) }),
          ...(withW2 ? [W2] : []),
        ],
      }),
    );

  act(() => $instances.set([read(true, '2026-12-22T10:00:30Z')]));
  expect(live.textContent).toBe('Waiting on you: Deploy — alpha on name a.');

  const observer = new MutationObserver(() => {});
  observer.observe(live, { childList: true, characterData: true, subtree: true });
  act(() => $instances.set([read(true, '2026-12-22T10:01:00Z')]));
  act(() => $instances.set([read(false, '2026-12-22T10:01:30Z')]));
  act(() => $instances.set([read(true, '2026-12-22T10:02:00Z')]));
  expect(observer.takeRecords()).toHaveLength(0);
  observer.disconnect();
  expect(live.textContent).toBe('Waiting on you: Deploy — alpha on name a.');
});

it('health_popover', async () => {
  const north = view(
    'n',
    'connected',
    overview({ instance: { name: 'north-prod' } } as Parameters<typeof overview>[0]),
  );
  north.registry = { ...north.registry, name: 'north' };
  const down = { ...view('d', 'down'), version: null };
  const refused = view('t', 'token_refused');
  const { banner } = await mounted([north, down, refused]);

  const summary = within(banner).getByRole('button', { name: /instances connected/ });
  expect(summary.textContent).toContain('1 of 3 instances connected');
  expect(summary.querySelector('.chip-read')!.textContent).toBe(' · read 0 s ago');
  expect(within(banner).getByRole('button', { name: 'name t token refused' })).toBeTruthy();

  fireEvent.click(within(banner).getByRole('button', { name: 'name d not answering' }));
  const pop = screen.getByRole('dialog', { name: 'Instance health' });
  expect(banner.contains(pop)).toBe(true);
  const rows = [...pop.querySelectorAll('tbody tr')].map((r) => r.textContent ?? '');
  expect(rows).toHaveLength(3);

  expect(rows[0]).toContain('●');
  expect(rows[0]).toContain('north (serves “north-prod”)');
  expect(rows[0]).toContain('1.0.0-beta.14');
  expect(rows[0]).toContain('connected');
  expect(rows[0]).toContain('read 0 s ago');

  expect(rows[1]).toContain('✕');
  expect(rows[1]).toContain('name d');
  expect(rows[1]).not.toContain('serves');
  expect(rows[1]).toContain('not recorded');
  expect(rows[1]).toContain('not answering');

  expect(rows[2]).toContain('✕');
  expect(rows[2]).not.toContain('serves');
  expect(rows[2]).toContain('1.0.0-beta.14');
  expect(rows[2]).toContain('token refused');

  for (const mark of pop.querySelectorAll('.mark')) {
    expect(mark.getAttribute('aria-hidden')).toBe('true');
  }

  act(() => vi.advanceTimersByTime(5_000));
  const later = [...pop.querySelectorAll('tbody tr')].map((r) => r.textContent ?? '');
  expect(later[0]).toContain('read 5 s ago');
  expect(later[1]).toContain('read 5 s ago');

  const instancesLink = within(pop).getByRole('link', { name: 'Instances ›' });
  expect(instancesLink.getAttribute('href')).toBe('/instances');
  expect(pop.textContent).toContain('Each instance is read every 30 s.');
});
