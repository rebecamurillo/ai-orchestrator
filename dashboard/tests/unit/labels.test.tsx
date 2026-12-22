// @vitest-environment jsdom
/**
 * The label layer (story 3.5, SPEC CAP-3; PRD AC-9, BR-12): `GardenMap` over the scene double
 * (G-8) renders `src/islands/LabelLayer.tsx` — one HTML label per island, district, plant,
 * empty lot and character, depth-first, placed each frame from the camera's projection, with a
 * button per character in a fixed tab order and fixed pixel sizes at every zoom.
 */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import GardenMap from '../../src/islands/GardenMap';
import type LabelLayer from '../../src/islands/LabelLayer';
import type { ScreenPoint, WorldPoint } from '../../src/lib/camera';
import { pose } from '../../src/lib/gardener-motion';
import { CHARACTER_LABEL_Y, LABEL_FLOOR_PX } from '../../src/lib/labels';
import { characterKey, districtKey, plotKey } from '../../src/lib/world';
import { $instances, resetInstances, startInstances } from '../../src/stores/instances';
import { sceneDouble } from './support/scene-double';
import { initiative, overview, park, project, run, step, view } from './world-fixtures';

vi.mock('../../src/islands/scene/Scene', () => import('./support/scene-double'));

vi.mock('../../src/stores/instances', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/stores/instances')>();
  return { ...actual, startInstances: vi.fn(() => () => {}) };
});

// names the module for the test pairs; the component is rendered through GardenMap
export type LabelLayerProps = Parameters<typeof LabelLayer>[0];

let far = false;
let frames: FrameRequestCallback[] = [];

function project3(p: WorldPoint): ScreenPoint {
  return { x: p.x * 10, y: p.z * 10, visible: true };
}

function withProjection() {
  sceneDouble.api.project = vi.fn(project3);
  sceneDouble.api.isFar = vi.fn(() => far);
}

function flushFrame() {
  const queued = frames;
  frames = [];
  act(() => {
    for (const callback of queued) callback(performance.now());
  });
}

beforeEach(() => {
  far = false;
  frames = [];
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => frames.push(callback)),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  sceneDouble.reset();
  withProjection();
});

afterEach(() => {
  cleanup();
  resetInstances();
  sceneDouble.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(startInstances).mockClear();
});

async function mounted() {
  render(<GardenMap pollSeconds={30} />);
  await screen.findByTestId('scene');
  const region = screen.getByRole('region', { name: 'Garden map' });
  return within(region).getByTestId('labels');
}

function labelOf(layer: HTMLElement, key: string): HTMLElement {
  const found = [...layer.children].find((e) => (e as HTMLElement).dataset.labelKey === key);
  if (!found) throw new Error(`no label ${key}`);
  return found as HTMLElement;
}

function twoIslands() {
  return [
    view(
      'a',
      'connected',
      overview({
        projects: [project('p1', 'alpha'), project('p2', 'beta')],
        initiatives: [initiative('i1', 'p1'), initiative('i2', 'p1')],
        runs: [
          run('r1', 'p1', {
            initiative_id: 'i1',
            steps: [step('build', { label: 'Build', story_id: '1.2' })],
          }),
          run('r2', 'p1', { initiative_id: 'i1', status: 'needs_you', park: park() }),
        ],
      }),
    ),
    view(
      'b',
      'connected',
      overview({
        projects: [project('p3', 'gamma')],
        initiatives: [initiative('i3', 'p3')],
        runs: [run('r3', 'p3', { initiative_id: 'i3', steps: [step('test', { label: 'Test' })] })],
      }),
    ),
  ];
}

it('order', async () => {
  $instances.set(twoIslands());
  const layer = await mounted();

  const seen = [...layer.children].map((e) => [
    (e as HTMLElement).dataset.kind,
    (e as HTMLElement).dataset.labelKey,
  ]);
  expect(seen).toEqual([
    ['island', 'a'],
    ['district', districtKey('a', 'p1')],
    ['plant', plotKey('a', 'i1')],
    ['character', characterKey('a', 'r1', 'build')],
    ['character', characterKey('a', 'r2', 'review')],
    ['plant', plotKey('a', 'i2')],
    ['district', districtKey('a', 'p2')],
    ['lot', JSON.stringify([districtKey('a', 'p2'), 'lot'])],
    ['island', 'b'],
    ['district', districtKey('b', 'p3')],
    ['plant', plotKey('b', 'i3')],
    ['character', characterKey('b', 'r3', 'test')],
  ]);

  const focusable = layer.querySelectorAll('button, a, input, select, textarea, [tabindex]');
  expect(focusable).toHaveLength(3);
  for (const element of focusable) {
    expect(element.tagName).toBe('BUTTON');
    expect(element.closest('[data-kind]')!.getAttribute('data-kind')).toBe('character');
    expect(element.hasAttribute('tabindex')).toBe(false);
  }
  const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
  const last = focusable[focusable.length - 1]!;
  expect(last.compareDocumentPosition(zoomIn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    layer.closest('section')!.querySelector('[data-testid="scene"]')!.getAttribute('aria-hidden'),
  ).toBe('true');
});

it('zoom', async () => {
  $instances.set(twoIslands());
  const layer = await mounted();
  const running = labelOf(layer, characterKey('a', 'r1', 'build'));
  const waiting = labelOf(layer, characterKey('a', 'r2', 'review'));
  const plant = labelOf(layer, plotKey('a', 'i1'));
  const lot = labelOf(layer, JSON.stringify([districtKey('a', 'p2'), 'lot']));
  const district = labelOf(layer, districtKey('a', 'p1'));
  const island = labelOf(layer, 'a');
  const name = 'Build · story 1.2 · running — alpha — show details';

  flushFrame();
  expect(sceneDouble.api.isFar).toHaveBeenCalledWith('a');
  expect(sceneDouble.api.isFar).toHaveBeenCalledWith('b');
  expect(plant.hidden).toBe(false);
  expect(lot.hidden).toBe(false);
  expect(running.querySelector('.mark')!.textContent).toBe('▶');
  expect(running.querySelector('.step')!.textContent).toBe('Build 1.2');
  expect(district.querySelector('.counts')).toBeNull();
  const waitingText = waiting.textContent;
  const islandText = island.textContent;

  far = true;
  flushFrame();
  expect(plant.hidden).toBe(true);
  expect(lot.hidden).toBe(true);
  expect(running.querySelector('.step')).toBeNull();
  expect(running.querySelector('.mark')!.textContent).toBe('▶');
  expect(within(layer).getByRole('button', { name })).toBe(running.querySelector('button'));
  expect(waiting.textContent).toBe(waitingText);
  expect(waiting.hidden).toBe(false);
  expect(island.textContent).toBe(islandText);
  expect(island.hidden).toBe(false);
  expect(district.querySelector('.counts')!.textContent).toBe('▶ 1 ◆ 1');
  expect(labelOf(layer, districtKey('a', 'p2')).querySelector('.counts')!.textContent).toBe(
    '▶ 0 ◆ 0',
  );

  far = false;
  flushFrame();
  expect(plant.hidden).toBe(false);
  expect(running.querySelector('.step')!.textContent).toBe('Build 1.2');
});

it('names_and_marks', async () => {
  $instances.set([
    view(
      'a',
      'connected',
      overview({
        projects: [project('p1', 'alpha')],
        initiatives: [initiative('i1', 'p1')],
        runs: [
          run('r1', 'p1', {
            initiative_id: 'i1',
            steps: [
              step('build', { label: 'Build', story_id: '2.1' }),
              step('lint', { label: 'Lint', story_id: null }),
            ],
          }),
          run('r2', 'p1', { initiative_id: 'i1', status: 'needs_you', park: park() }),
          run('r3', 'p1', {
            initiative_id: 'i1',
            label: 'Run three',
            status: 'needs_you',
            park: park({ step_path: null, step_label: null, reason: 'dependency' }),
          }),
        ],
      }),
    ),
  ]);
  const layer = await mounted();

  expect(
    within(layer).getByRole('button', {
      name: 'Build · story 2.1 · running — alpha — show details',
    }),
  ).toBeTruthy();
  expect(
    within(layer).getByRole('button', { name: 'Lint · running — alpha — show details' }),
  ).toBeTruthy();
  const stepPark = within(layer).getByRole('button', {
    name: 'Review · waiting on you — alpha — show details',
  });
  const dependency = within(layer).getByRole('button', {
    name: 'Run three · waiting on you — alpha — show details',
  });
  for (const button of [stepPark, dependency]) {
    expect(button.textContent).toContain('◆');
    expect(button.textContent).toContain('waiting on you');
    expect(button.closest('[data-kind]')!.className).toContain('map-label--waiting');
  }
});

function threeRunning(steps: string[]) {
  return [
    view(
      'a',
      'connected',
      overview({
        projects: [project('p1', 'alpha')],
        initiatives: [initiative('i1', 'p1')],
        runs: [
          run('r1', 'p1', {
            initiative_id: 'i1',
            steps: steps.map((s) => step(s, { label: s })),
          }),
        ],
      }),
    ),
  ];
}

it('focus_handoff', async () => {
  $instances.set(threeRunning(['s1', 's2', 's3']));
  const layer = await mounted();
  const button = (s: string) =>
    labelOf(layer, characterKey('a', 'r1', s)).querySelector('button') as HTMLButtonElement;

  act(() => button('s2').focus());
  expect(document.activeElement).toBe(button('s2'));
  act(() => $instances.set(threeRunning(['s1', 's3'])));
  expect(document.activeElement).toBe(button('s3'));

  act(() => $instances.set(threeRunning(['s1'])));
  expect(document.activeElement).toBe(button('s1'));

  act(() => $instances.set(threeRunning([])));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Zoom in' }));
});

it('fixed_sizes', async () => {
  $instances.set(twoIslands());
  const layer = await mounted();
  const sizes = () => {
    const result = new Map<string, Map<string, string>>();
    for (const label of layer.children) {
      const own = new Map<string, string>();
      for (const element of [label, ...label.querySelectorAll('*')] as HTMLElement[]) {
        if (element.style.fontSize) own.set(element.className, element.style.fontSize);
      }
      result.set((label as HTMLElement).dataset.labelKey!, own);
    }
    return result;
  };

  flushFrame();
  const near = sizes();
  far = true;
  flushFrame();
  const farSizes = sizes();

  for (const map of [near, farSizes]) {
    for (const own of map.values()) {
      expect(own.size).toBeGreaterThan(0);
      for (const size of own.values()) {
        expect(size).toMatch(/^\d+(\.\d+)?px$/);
        expect(parseFloat(size)).toBeGreaterThanOrEqual(LABEL_FLOOR_PX);
      }
    }
  }
  expect([...farSizes.keys()]).toEqual([...near.keys()]);
  for (const [key, own] of farSizes) {
    const before = near.get(key)!;
    // the district counts line exists only far; every element present both ways keeps its size
    for (const [className, size] of own) {
      if (before.has(className)) expect(before.get(className)).toBe(size);
      else expect(className).toBe('counts');
    }
    expect(own.get('map-label map-label--district')).toBe(
      before.get('map-label map-label--district'),
    );
  }
  const district = farSizes.get(districtKey('a', 'p1'))!;
  expect(district.get('counts')).toBe('11.5px');
  expect(district.get('name')).toBe('15px');
});

it('places labels from the projection and characters from their walker', async () => {
  vi.spyOn(performance, 'now').mockReturnValue(1_000_000);
  $instances.set(twoIslands());
  const layer = await mounted();
  flushFrame();

  const island = labelOf(layer, 'a');
  const anchor = vi
    .mocked(sceneDouble.api.project!)
    .mock.calls.map(([p]) => p)
    .find((p) => p.y === 0.2)!;
  expect(island.style.transform).toContain('translate(-50%, 0)');
  expect(island.style.transform).toMatch(/^translate\(-?\d+px, -?\d+px\)/);
  expect(anchor).toBeDefined();

  const key = characterKey('a', 'r1', 'build');
  const walker = sceneDouble.props!.gardeners.find((g) => g.key === key)!;
  const at = pose(walker, 1_000_000, false);
  const label = labelOf(layer, key);
  expect(label.style.transform).toBe(
    `translate(${Math.round(at.x * 10)}px, ${Math.round(at.z * 10)}px) translate(-50%, -100%)`,
  );
  expect(sceneDouble.api.project).toHaveBeenCalledWith({ x: at.x, y: CHARACTER_LABEL_Y, z: at.z });
  expect(label.dataset.offscreen).toBe('false');
});

it('keeps an off-screen character focusable and flies to it on focus', async () => {
  $instances.set(twoIslands());
  const layer = await mounted();
  vi.mocked(sceneDouble.api.project!).mockImplementation((p) => ({
    ...project3(p),
    visible: false,
  }));
  flushFrame();

  const label = labelOf(layer, characterKey('a', 'r1', 'build'));
  const button = label.querySelector('button')!;
  expect(label.dataset.offscreen).toBe('true');
  expect(label.hidden).toBe(false);

  act(() => button.focus());
  expect(document.activeElement).toBe(button);
  expect(sceneDouble.api.flyTo).toHaveBeenCalledTimes(1);
  const [target] = vi.mocked(sceneDouble.api.flyTo).mock.calls[0]!;
  expect(Object.keys(target).sort()).toEqual(['x', 'z']);
  expect(label.className).toContain('is-open');
});

it('does not fly to an on-screen character and records the open one', async () => {
  $instances.set(twoIslands());
  const layer = await mounted();
  flushFrame();
  const label = labelOf(layer, characterKey('a', 'r2', 'review'));
  const other = labelOf(layer, characterKey('a', 'r1', 'build'));

  act(() => label.querySelector('button')!.focus());
  expect(sceneDouble.api.flyTo).not.toHaveBeenCalled();
  expect(label.className).toContain('is-open');
  expect(other.className).not.toContain('is-open');

  act(() => other.querySelector('button')!.focus());
  expect(other.className).toContain('is-open');
  expect(label.className).not.toContain('is-open');

  act(() => screen.getByRole('button', { name: 'Zoom in' }).focus());
  act(() => $instances.set(twoIslands().slice(1)));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Zoom in' }));
});

it('words islands, plants and empty lots', async () => {
  const unversioned = twoIslands()[0]!;
  unversioned.version = null;
  $instances.set([unversioned, view('b', 'reading')]);
  const layer = await mounted();

  expect(labelOf(layer, 'a').textContent).toBe('name a · not recorded');
  expect(labelOf(layer, 'b').textContent).toBe('name b · reading');
  const plant = labelOf(layer, plotKey('a', 'i1'));
  expect(plant.title).toBe('initiative i1 — 0/0 stories');
  expect(plant.tagName).toBe('DIV');
  expect(plant.querySelector('a')).toBeNull();
  expect(plant.querySelector('.ct')!.textContent).toBe('0/0 stories');
  expect(labelOf(layer, JSON.stringify([districtKey('a', 'p2'), 'lot'])).textContent).toBe(
    'beta · nothing growing',
  );
  const district = labelOf(layer, districtKey('a', 'p1'));
  expect(district.querySelector('.where')!.textContent).toBe('on name a');
});

it('renders labels unplaced without a projection', async () => {
  sceneDouble.reset();
  sceneDouble.api.isFar = vi.fn(() => far);
  $instances.set(twoIslands());
  const layer = await mounted();
  flushFrame();

  expect(layer.children.length).toBeGreaterThan(0);
  for (const label of layer.children) expect((label as HTMLElement).style.transform).toBe('');

  const button = labelOf(layer, characterKey('a', 'r1', 'build')).querySelector('button')!;
  act(() => button.focus());
  expect(sceneDouble.api.flyTo).not.toHaveBeenCalled();
});

it('stops its frame loop on unmount', async () => {
  $instances.set(twoIslands());
  await mounted();
  cleanup();
  expect(cancelAnimationFrame).toHaveBeenCalled();
});
