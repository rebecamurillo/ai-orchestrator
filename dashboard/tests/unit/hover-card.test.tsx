// @vitest-environment jsdom
/**
 * The hover card (story 3.6; SPEC CAP-3, CAP-4; PRD AC-10, AC-11, BR-13; EXPERIENCE § 5):
 * `GardenMap` over the scene double (G-8) renders `src/islands/HoverCard.tsx` for the character
 * a label or a figure opens — what it is doing, for how long, at what cost, and one link to that
 * Run or parked step on its instance.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import GardenMap from '../../src/islands/GardenMap';
import type HoverCard from '../../src/islands/HoverCard';
import type { ScreenPoint, WorldPoint } from '../../src/lib/camera';
import { CARD_ANCHOR_Y, HOVER_CLOSE_MS, placeCard } from '../../src/lib/card';
import { pose } from '../../src/lib/gardener-motion';
import { characterKey } from '../../src/lib/world';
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
export type HoverCardProps = Parameters<typeof HoverCard>[0];

const NOW = 1_000_000;
const READ_AT = '2026-12-22T10:12:00Z';
const BUILD = characterKey('a', 'r1', 'build');
const REVIEW = characterKey('a', 'r2', 'review');
const NIGHTLY = characterKey('a', 'r3', 'park');

let frames: FrameRequestCallback[] = [];

function project3(p: WorldPoint): ScreenPoint {
  return { x: p.x * 10, y: p.z * 10, visible: true };
}

function flushFrame() {
  const queued = frames;
  frames = [];
  act(() => {
    for (const callback of queued) callback(performance.now());
  });
}

type RunOverrides = Parameters<typeof run>[2];

function garden(
  runs: { r1?: RunOverrides | null; r2?: RunOverrides | null; r3?: RunOverrides | null } = {},
): InstanceView[] {
  const r1 =
    runs.r1 === null
      ? []
      : [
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
            ...runs.r1,
          }),
        ];
  const r2 =
    runs.r2 === null
      ? []
      : [
          run('r2', 'p1', {
            initiative_id: 'i1',
            status: 'needs_you',
            park: park({ reason: 'checkpoint: approve the plan', since: '2026-12-22T09:30:00Z' }),
            ...runs.r2,
          }),
        ];
  const r3 =
    runs.r3 === null
      ? []
      : [
          run('r3', 'p1', {
            label: 'Nightly sync',
            status: 'needs_you',
            park: park({ step_path: null, step_label: null, since: null, reason: 'dependency' }),
            ...runs.r3,
          }),
        ];
  return [
    view(
      'a',
      'connected',
      overview({
        read_at: READ_AT,
        projects: [project('p1', 'alpha')],
        initiatives: [initiative('i1', 'p1', { name: 'Checkout' })],
        runs: [...r1, ...r2, ...r3],
      }),
    ),
  ];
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
  $instances.set(instances);
  render(<GardenMap pollSeconds={30} />);
  await screen.findByTestId('scene');
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(new Date('2031-05-07T08:00:00Z'));
  const region = screen.getByRole('region', { name: 'Garden map' });
  const layer = within(region).getByTestId('labels');
  return { region, layer };
}

function button(layer: HTMLElement, key: string): HTMLButtonElement {
  const found = [...layer.children].find((e) => (e as HTMLElement).dataset.labelKey === key);
  if (!found) throw new Error(`no label ${key}`);
  return found.querySelector('button')!;
}

function card(): HTMLElement {
  return screen.getByRole('dialog');
}

function rows(element: HTMLElement): [string, string][] {
  const dts = [...element.querySelectorAll('dt')].map((e) => e.textContent ?? '');
  const dds = [...element.querySelectorAll('dd')].map((e) => e.textContent ?? '');
  expect(dts).toHaveLength(dds.length);
  return dts.map((dt, n) => [dt, dds[n]!]);
}

function row(element: HTMLElement, name: string): string {
  const found = rows(element).find(([dt]) => dt === name);
  if (!found) throw new Error(`no row ${name}`);
  return found[1];
}

function link(): HTMLAnchorElement {
  return within(card()).getByRole('link', { name: 'Open in orchestrator' }) as HTMLAnchorElement;
}

it('running', async () => {
  const { layer, region } = await mounted();

  act(() => button(layer, BUILD).focus());

  const c = card();
  expect(region.contains(c)).toBe(true);
  expect(layer.contains(c)).toBe(false);
  const state = c.querySelector('.state')!;
  expect(state.textContent).toContain('▶');
  expect(state.textContent).toContain('running');
  expect(c.querySelector('.title')!.textContent).toContain('Build · story 1.2');
  expect(c.textContent).toContain('Login form');
  expect(rows(c)).toEqual([
    ['Project', 'alpha'],
    ['Initiative', 'Checkout'],
    ['Step', 'Build'],
    ['Model', 'model-a'],
    ['Running for', '12 min'],
    ['Run cost so far', '$6.40'],
    ['Instance', 'name a'],
  ]);
  expect(c.textContent).toContain('Opens the run on name a in a new tab; you log in there.');
  expect(c.querySelector('.foot')!.textContent).toBe('r1 · read 0 s ago');
  expect(c.dataset.pinned).toBe('false');
  // an unpinned card never takes focus from the label
  expect(document.activeElement).toBe(button(layer, BUILD));
});

it('not_recorded', async () => {
  const { layer } = await mounted(
    garden({
      r1: {
        initiative_id: 'i1',
        cost_usd: null,
        steps: [step('build', { label: 'Build', model: null, started_at: null })],
      },
    }),
  );

  act(() => button(layer, BUILD).focus());

  const c = card();
  expect(row(c, 'Model')).toBe('not recorded');
  expect(row(c, 'Run cost so far')).toBe('not recorded');
  expect(row(c, 'Running for')).toBe('not recorded');
  for (const [, value] of rows(c)) {
    expect(value.trim()).not.toBe('');
    expect(value).not.toBe('0');
    expect(value).not.toBe('$0');
  }
  expect(
    [...c.querySelectorAll('dd.nr')].map((e) => e.previousElementSibling!.textContent),
  ).toEqual(['Model', 'Running for', 'Run cost so far']);
});

it('waiting', async () => {
  const { layer } = await mounted();

  act(() => button(layer, REVIEW).focus());

  let c = card();
  expect(c.textContent).toContain('Why it stopped');
  expect(c.querySelector('.why')!.textContent).toContain('checkpoint: approve the plan');
  expect(c.querySelector('.state')!.textContent).toContain('◆');
  expect(c.querySelector('.state')!.textContent).toContain('waiting on you');
  expect(c.className).toContain('map-card--waiting');
  expect(rows(c).map(([dt]) => dt)).toEqual([
    'Project',
    'Initiative',
    'Step',
    'Model',
    'Waiting for',
    'Run cost so far',
    'Instance',
  ]);
  expect(row(c, 'Waiting for')).toBe('42 min');
  expect(row(c, 'Model')).toBe('not recorded');
  expect(c.textContent).toContain(
    'Opens the parked step on name a in a new tab; you log in there.',
  );

  act(() =>
    $instances.set(
      garden({
        r2: { initiative_id: 'i1', status: 'needs_you', park: park({ reason: null }) },
      }),
    ),
  );
  c = card();
  expect(c.querySelector('.why')!.textContent).toContain(
    'The instance gives no reason for this stop; it is on the step in the orchestrator.',
  );
});

it('step_ended', async () => {
  const { layer } = await mounted();

  fireEvent.click(button(layer, BUILD));
  expect(card().dataset.pinned).toBe('true');

  act(() => $instances.set(garden({ r1: null })));

  const c = card();
  expect(c.textContent).toContain('this step ended');
  expect(c.querySelector('.title')!.textContent).toContain('Build · story 1.2');
  const frozen = c.querySelector('.foot')!.textContent;
  act(() => vi.advanceTimersByTime(5_000));
  expect(card().querySelector('.foot')!.textContent).toBe(frozen);

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('dependency_park', async () => {
  const { layer } = await mounted();

  act(() => button(layer, NIGHTLY).focus());

  const c = card();
  expect(c.querySelector('.title')!.textContent).toContain('Nightly sync');
  expect(link().getAttribute('href')).toBe('http://a.test:4321/runs/r3');
  expect(c.textContent).toContain('Opens the run on name a in a new tab; you log in there.');
  expect(row(c, 'Waiting for')).toBe('not recorded');
  expect(row(c, 'Initiative')).toBe('outside any initiative');
});

it('cost_as_the_run_page', async () => {
  const { layer } = await mounted();
  act(() => button(layer, BUILD).focus());
  expect(row(card(), 'Run cost so far')).toBe('$6.40');

  act(() =>
    $instances.set(
      garden({
        r1: {
          initiative_id: 'i1',
          cost_usd: '1234.50',
          steps: [step('build', { label: 'Build', story_id: '1.2' })],
        },
      }),
    ),
  );
  expect(row(card(), 'Run cost so far')).toBe('$1,234.50');
});

it('opens on label hover and closes after the grace unless the pointer reaches the card', async () => {
  const { layer } = await mounted();
  const b = button(layer, BUILD);

  fireEvent.pointerEnter(b);
  expect(card().dataset.pinned).toBe('false');
  expect(b.getAttribute('aria-expanded')).toBe('true');

  fireEvent.pointerLeave(b);
  act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS - 1));
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.pointerEnter(card());
  act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS * 2));
  expect(screen.getByRole('dialog')).toBeTruthy();

  fireEvent.pointerLeave(card());
  act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(b.getAttribute('aria-expanded')).toBe('false');
});

it('opens and closes on figure hover reported by the scene', async () => {
  await mounted();

  act(() => sceneDouble.props!.onHover!(REVIEW));
  expect(card().querySelector('.title')!.textContent).toContain('Review');

  act(() => sceneDouble.props!.onHover!(null));
  act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('pins on a label click: flies once to the character and focuses the link', async () => {
  const { layer } = await mounted();
  const walker = sceneDouble.props!.gardeners.find((g) => g.key === BUILD)!;
  const at = pose(walker, NOW, false);

  fireEvent.click(button(layer, BUILD));

  expect(card().dataset.pinned).toBe('true');
  expect(sceneDouble.api.flyTo).toHaveBeenCalledTimes(1);
  expect(sceneDouble.api.flyTo).toHaveBeenCalledWith({ x: at.x, z: at.z });
  expect(document.activeElement).toBe(link());

  // hover elsewhere neither unpins nor replaces a pinned card, nor does its own label's focus
  act(() => button(layer, BUILD).focus());
  fireEvent.pointerEnter(button(layer, REVIEW));
  fireEvent.pointerLeave(button(layer, REVIEW));
  act(() => sceneDouble.props!.onHover!(NIGHTLY));
  act(() => sceneDouble.props!.onHover!(null));
  act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS * 2));
  expect(card().querySelector('.title')!.textContent).toContain('Build');
  expect(card().dataset.pinned).toBe('true');
});

it('keeps a pinned card when another label takes focus', async () => {
  const { layer } = await mounted();

  fireEvent.click(button(layer, BUILD));
  act(() => button(layer, REVIEW).focus());

  expect(card().querySelector('.title')!.textContent).toContain('Build');
  expect(card().dataset.pinned).toBe('true');
});

it('never shows the last card of one character under another key', async () => {
  const { layer } = await mounted();

  act(() => button(layer, BUILD).focus());
  fireEvent.keyDown(document, { key: 'Escape' });
  act(() => sceneDouble.props!.onHover!('gone-character'));

  expect(screen.queryByRole('dialog')).toBeNull();
});

it('pins on a figure click; another click replaces it; empty map and Esc close it', async () => {
  const { layer } = await mounted();

  act(() => sceneDouble.props!.onPick!(BUILD));
  expect(card().dataset.pinned).toBe('true');
  expect(document.activeElement).toBe(link());

  fireEvent.click(button(layer, REVIEW));
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(card().querySelector('.title')!.textContent).toContain('Review');
  expect(document.activeElement).toBe(link());

  act(() => sceneDouble.props!.onPick!(null));
  expect(screen.queryByRole('dialog')).toBeNull();

  act(() => sceneDouble.props!.onPick!(NIGHTLY));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(sceneDouble.api.flyTo).toHaveBeenCalledTimes(3);
});

it('links to the G-9 address in a new tab', async () => {
  const { layer } = await mounted();

  fireEvent.click(button(layer, BUILD));
  expect(link().getAttribute('href')).toBe('http://a.test:4321/runs/r1');
  expect(link().getAttribute('target')).toBe('_blank');
  expect(link().getAttribute('rel')).toBe('noopener noreferrer');

  fireEvent.click(button(layer, REVIEW));
  expect(link().getAttribute('href')).toBe('http://a.test:4321/runs/r2/steps/review');
});

it('advances the read age and the running time with local time since the read', async () => {
  const { layer } = await mounted();
  act(() => button(layer, BUILD).focus());

  act(() => vi.advanceTimersByTime(5_000));
  expect(card().querySelector('.foot')!.textContent).toBe('r1 · read 5 s ago');
  act(() => vi.advanceTimersByTime(55_000));
  expect(row(card(), 'Running for')).toBe('13 min');

  // a new read restarts the local count from its own read_at
  act(() => $instances.set(garden()));
  expect(card().querySelector('.foot')!.textContent).toBe('r1 · read 60 s ago');
  const next = garden();
  next[0]!.overview = { ...next[0]!.overview!, read_at: '2026-12-22T10:20:00Z' };
  act(() => $instances.set(next));
  expect(card().querySelector('.foot')!.textContent).toBe('r1 · read 0 s ago');
  expect(row(card(), 'Running for')).toBe('20 min');
});

it('places the card beside the projected character each frame', async () => {
  const { layer, region } = await mounted();
  Object.defineProperty(region, 'clientWidth', { configurable: true, value: 1200 });
  Object.defineProperty(region, 'clientHeight', { configurable: true, value: 800 });
  act(() => button(layer, BUILD).focus());

  flushFrame();

  const walker = sceneDouble.props!.gardeners.find((g) => g.key === BUILD)!;
  const at = pose(walker, NOW, false);
  const s = project3({ x: at.x, y: CARD_ANCHOR_Y, z: at.z });
  const { left, top } = placeCard(s, 0, { width: 1200, height: 800 });
  expect(card().style.left).toBe(`${left}px`);
  expect(card().style.top).toBe(`${top}px`);
  expect(sceneDouble.api.project).toHaveBeenCalledWith({ x: at.x, y: CARD_ANCHOR_Y, z: at.z });

  cleanup();
  expect(cancelAnimationFrame).toHaveBeenCalled();
});

it('closes when its island stops being connected', async () => {
  const { layer } = await mounted();
  fireEvent.click(button(layer, BUILD));

  act(() => $instances.set([view('a', 'down')]));

  expect(screen.queryByRole('dialog')).toBeNull();
});
