// @vitest-environment jsdom
/**
 * Map states and the not-connected signs (story 3.8; SPEC CAP-5; PRD FR-4, FR-5, AC-5, AC-6;
 * EXPERIENCE § 6): `GardenMap` over the scene double (G-8) says plainly when the map is reading,
 * empty or quiet, and closes an instance that cannot be read behind a sign whose every fact comes
 * from the store — never a stale garden.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import GardenMap from '../../src/islands/GardenMap';
import LabelLayer from '../../src/islands/LabelLayer';
import type { ScreenPoint, WorldPoint } from '../../src/lib/camera';
import { placeWorld } from '../../src/lib/geometry';
import { emptyTrack, instanceView, record, type Track } from '../../src/lib/instance-state';
import { layout } from '../../src/lib/layout';
import type { Failure, ReadResult } from '../../src/lib/read-result';
import { buildWorld, characterKey } from '../../src/lib/world';
import {
  $instances,
  $registryRead,
  resetInstances,
  startInstances,
} from '../../src/stores/instances';
import type { InstanceView } from '../../src/stores/instances';
import { sceneDouble } from './support/scene-double';
import { initiative, overview, park, project, run, step, view } from './world-fixtures';

vi.mock('../../src/islands/scene/Scene', () => import('./support/scene-double'));

vi.mock('../../src/stores/instances', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/stores/instances')>();
  return { ...actual, startInstances: vi.fn(() => () => {}) };
});

const NOW = 1_000_000;

let frames: FrameRequestCallback[] = [];

function project3(p: WorldPoint): ScreenPoint {
  return { x: p.x * 10, y: p.z * 10, visible: true };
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
  resetInstances();
  $registryRead.set(false);
  sceneDouble.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(startInstances).mockClear();
});

function busyOverview(prefix: string) {
  return overview({
    projects: [project(`${prefix}p1`, `alpha ${prefix}`)],
    initiatives: [initiative(`${prefix}i1`, `${prefix}p1`, { name: `Checkout ${prefix}` })],
    runs: [
      run(`${prefix}r1`, `${prefix}p1`, {
        initiative_id: `${prefix}i1`,
        steps: [step('build', { label: 'Build' })],
      }),
      run(`${prefix}r2`, `${prefix}p1`, {
        initiative_id: `${prefix}i1`,
        status: 'needs_you',
        park: park({ step_path: 'review', step_label: 'Review' }),
      }),
    ],
  });
}

function busy(id: string): InstanceView {
  return view(id, 'connected', busyOverview(id));
}

function closed(id: string, state: 'down' | 'token_refused' | 'too_old', failure: Failure) {
  return { ...view(id, state), failure } satisfies InstanceView;
}

async function mounted(instances: InstanceView[]) {
  $instances.set(instances);
  await act(async () => {
    render(<GardenMap pollSeconds={30} />);
  });
  await act(async () => {});
  const region = screen.getByRole('region', { name: 'Garden map' });
  const layer = within(region).getByTestId('labels');
  return { region, layer, banner: screen.getByRole('banner') };
}

function kinds(layer: HTMLElement, kind: string): HTMLElement[] {
  return [...layer.querySelectorAll<HTMLElement>(`[data-kind="${kind}"]`)];
}

function text(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function signs(region: HTMLElement): HTMLElement[] {
  return within(region).queryAllByRole('note');
}

function expectSign(note: HTMLElement, parts: string[]) {
  for (const part of parts) expect(text(note)).toContain(part);
}

it('empty', async () => {
  $registryRead.set(true);
  $instances.set([]);
  await act(async () => {
    render(<GardenMap pollSeconds={30} />);
  });

  expect(screen.getByRole('heading', { name: 'No instance registered' })).toBeTruthy();
  expect(
    screen.getByText(
      'Garden draws one garden per project from the orchestrator instances it can read. Register an instance with its addresses and a read-only token to see its gardens.',
    ),
  ).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Add an instance' }).getAttribute('href')).toBe(
    '/instances',
  );
  expect(screen.queryByRole('region', { name: 'Garden map' })).toBeNull();
  expect(screen.queryByTestId('scene')).toBeNull();
  expect(screen.getByRole('banner')).toBeTruthy();

  // a later registration mounts a new scene that opens on Fit all again
  act(() => $instances.set([view('a')]));
  await act(async () => {});
  expect(screen.getByRole('region', { name: 'Garden map' })).toBeTruthy();
  expect(sceneDouble.api.fitAll).toHaveBeenCalledTimes(1);
});

it('first_read', async () => {
  const { region, layer } = await mounted([view('a', 'reading'), view('b', 'reading')]);

  expect(
    within(region).getByText('Reading 2 instances — the map fills in as each one answers.'),
  ).toBeTruthy();
  expect(kinds(layer, 'island').map(text)).toEqual(['name a · reading', 'name b · reading']);
  expect(signs(region)).toHaveLength(0);
  expect(sceneDouble.props!.geometry.islands.map((i) => i.state)).toEqual(['reading', 'reading']);

  act(() => $instances.set([busy('a'), view('b', 'reading')]));
  expect(kinds(layer, 'district').length).toBeGreaterThan(0);
  expect(within(region).getByText(/^Reading 2 instances/)).toBeTruthy();

  act(() => $instances.set([busy('a'), busy('b')]));
  expect(within(region).queryByText(/^Reading /)).toBeNull();
});

it('nothing_running', async () => {
  const quiet = view(
    'a',
    'connected',
    overview({
      projects: [project('p1', 'alpha')],
      initiatives: [initiative('i1', 'p1', { name: 'Checkout' })],
    }),
  );
  const { region, layer, banner } = await mounted([quiet]);

  expect(kinds(layer, 'plant').map(text)).toEqual([expect.stringContaining('Checkout')]);
  expect(kinds(layer, 'character')).toHaveLength(0);
  expect(sceneDouble.props!.gardeners).toHaveLength(0);
  const readout = banner.querySelector('.readout')!.cloneNode(true) as HTMLElement;
  readout.querySelector('[data-testid="announce"]')?.remove();
  expect(text(readout)).toBe('Nothing running · nothing waiting on you');
  expect(signs(region)).toHaveLength(0);
});

it('down', async () => {
  const down = {
    ...closed('d', 'down', { call: 'healthz', kind: 'timeout', status: null }),
    last_answer_at: null,
  };
  const { region } = await mounted([busy('a'), down]);

  const notes = signs(region);
  expect(notes).toHaveLength(1);
  expect(notes[0]!.getAttribute('aria-label')).toBe('name d');
  expectSign(notes[0]!, [
    'name d is not answering',
    'No answer since this page opened',
    'Two reads missed.',
    'Its gardens come back when it answers; the other instances are unaffected.',
    'Check the instance on its host.',
    'GET http://d.test:8000/healthz — no answer in 5 s',
  ]);
  expect(notes[0]!.querySelector('[aria-hidden="true"]')!.textContent).toBe('✕');
});

it('token_refused', async () => {
  const refused = closed('t', 'token_refused', { call: 'overview', kind: 'status', status: 401 });
  const { region } = await mounted([busy('a'), refused]);

  const notes = signs(region);
  expect(notes).toHaveLength(1);
  expectSign(notes[0]!, [
    "name t refused Garden's token",
    'The instance answers, but not to the read-only token saved for it, so Garden shows none of its gardens.',
    'Create a new read-only token on the instance and paste it in',
    'GET http://t.test:8000/api/v1/overview — 401',
  ]);
  const link = within(notes[0]!).getByRole('link', { name: 'Instances › name t' });
  expect(link.getAttribute('href')).toBe('/instances');
});

it('too_old', async () => {
  const old = closed('o', 'too_old', { call: 'overview', kind: 'status', status: 404 });
  const { region } = await mounted([busy('a'), old]);

  const notes = signs(region);
  expect(notes).toHaveLength(1);
  expectSign(notes[0]!, [
    'name o · version too old, upgrade to connect',
    'This instance runs 1.0.0-beta.14.',
    'Garden reads instances from the release that brings read-only access; until it is upgraded, Garden shows no garden for it.',
    'Upgrade the instance on its host; Garden connects at the next read.',
    'GET http://o.test:8000/api/v1/overview — 404',
  ]);
  expect(notes[0]!.querySelector('[aria-hidden="true"]')!.textContent).toBe('△');
});

function result(
  outcome: ReadResult['outcome'],
  checked_at: string,
  failure: Failure | null = null,
): ReadResult {
  return {
    instance_id: 'a',
    outcome,
    version: outcome === 'connected' ? '1.0.0-beta.14' : null,
    overview: outcome === 'connected' ? busyOverview('a') : null,
    checked_at,
    failure,
  };
}

function viewOf(track: Track): InstanceView {
  const state = instanceView(track);
  return {
    registry: view('a').registry,
    ...state,
    served_name: state.state === 'connected' ? (state.overview?.instance.name ?? null) : null,
  };
}

function ofIsland(key: string | undefined, island: string): boolean {
  if (!key) return false;
  const parts = JSON.parse(key) as string[];
  // a lot's key nests its district's key
  return parts[0] === island || (parts[1] === 'lot' && JSON.parse(parts[0]!)[0] === island);
}

it('down_and_back', async () => {
  const miss: Failure = { call: 'healthz', kind: 'timeout', status: null };
  let track = record(emptyTrack(), result('connected', '2026-12-22T10:00:00Z'));
  const { region, layer } = await mounted([viewOf(track), busy('b')]);
  const districtsOf = (island: string) =>
    kinds(layer, 'district').filter((e) => ofIsland(e.dataset.labelKey, island));
  const shape = (island: string) =>
    sceneDouble.props!.geometry.islands.find((i) => i.key === island)!;
  expect(districtsOf('a')).toHaveLength(1);

  track = record(track, result('not_answering', '2026-12-22T10:00:30Z', miss));
  act(() => $instances.set([viewOf(track), busy('b')]));
  expect(districtsOf('a')).toHaveLength(1);
  expect(shape('a').districts).toHaveLength(1);
  expect(signs(region)).toHaveLength(0);

  track = record(track, result('not_answering', '2026-12-22T10:01:00Z', miss));
  act(() => $instances.set([viewOf(track), busy('b')]));
  const notes = signs(region);
  expect(notes).toHaveLength(1);
  expect(text(notes[0]!)).toContain('name a is not answering');
  expect(districtsOf('a')).toHaveLength(0);
  expect(shape('a').districts).toEqual([]);
  expect(districtsOf('b')).toHaveLength(1);
  expect(shape('b').districts).toHaveLength(1);
  expect(sceneDouble.props!.gardeners.some((g) => g.island === 'a')).toBe(false);

  vi.mocked(performance.now).mockReturnValue(NOW + 90_000);
  track = record(track, result('connected', '2026-12-22T10:01:30Z'));
  act(() => $instances.set([viewOf(track), busy('b')]));
  expect(signs(region)).toHaveLength(0);
  expect(districtsOf('a')).toHaveLength(1);
  expect(shape('a').districts).toHaveLength(1);
  const back = sceneDouble.props!.gardeners.filter((g) => g.island === 'a');
  expect(back.map((g) => g.key).sort()).toEqual(
    [characterKey('a', 'ar1', 'build'), characterKey('a', 'ar2', 'review')].sort(),
  );
  for (const g of back) expect(g.enterAt).toBe(NOW + 90_000);
});

it('no_stale_garden', async () => {
  for (const state of ['down', 'token_refused'] as const) {
    const { region, layer } = await mounted([busy('a'), busy('b')]);
    const build = characterKey('a', 'ar1', 'build');
    const label = [...layer.children].find(
      (e) => (e as HTMLElement).dataset.labelKey === build,
    ) as HTMLElement;
    fireEvent.click(label.querySelector('button')!);
    expect(screen.getByRole('dialog', { name: /^Details of / })).toBeTruthy();

    const failure: Failure =
      state === 'down'
        ? { call: 'healthz', kind: 'no_answer', status: null }
        : { call: 'overview', kind: 'status', status: 403 };
    act(() => $instances.set([closed('a', state, failure), busy('b')]));

    const props = sceneDouble.props!;
    const a = props.geometry.islands.find((i) => i.key === 'a')!;
    expect(a.districts).toEqual([]);
    expect(Object.keys(props.plants).some((key) => ofIsland(key, 'a'))).toBe(false);
    expect(Object.keys(props.plants).some((key) => ofIsland(key, 'b'))).toBe(true);
    expect(props.gardeners.some((g) => g.island === 'a')).toBe(false);
    for (const kind of ['district', 'plant', 'lot', 'character']) {
      expect(kinds(layer, kind).some((e) => ofIsland(e.dataset.labelKey, 'a'))).toBe(false);
    }
    expect(kinds(layer, 'district').some((e) => ofIsland(e.dataset.labelKey, 'b'))).toBe(true);
    expect(screen.queryByRole('dialog', { name: /^Details of / })).toBeNull();
    expect(signs(region)).toHaveLength(1);
    cleanup();
    resetInstances();
    sceneDouble.reset();
    sceneDouble.api.project = vi.fn(project3);
  }
});

it('sign_facts', () => {
  const instances: InstanceView[] = [
    closed('r3', 'token_refused', { call: 'overview', kind: 'status', status: 403 }),
    closed('r1', 'token_refused', { call: 'overview', kind: 'status', status: 401 }),
    {
      ...closed('d1', 'down', { call: 'healthz', kind: 'timeout', status: null }),
      last_answer_at: '2026-12-22T10:00:00Z',
    },
    {
      ...closed('d0', 'down', { call: 'healthz', kind: 'timeout', status: null }),
      last_answer_at: null,
    },
    closed('g', 'down', { call: 'garden', kind: 'no_answer', status: null }),
  ];
  const world = buildWorld(instances);
  const geometry = placeWorld(world, layout(null, world));
  render(
    <LabelLayer
      world={world}
      geometry={geometry}
      gardeners={[]}
      reducedMotion={false}
      api={null}
      openKey={null}
      onOpen={() => {}}
      onFocusLost={() => {}}
      timeZone="UTC"
    />,
  );
  const sign = (name: string) => text(screen.getByRole('note', { name }));

  expect(sign('name r3')).toContain('GET http://r3.test:8000/api/v1/overview — 403');
  expect(sign('name r1')).toContain('GET http://r1.test:8000/api/v1/overview — 401');
  expect(sign('name d1')).toContain('GET http://d1.test:8000/healthz — no answer in 5 s');
  expect(sign('name d1')).toContain('Last answer 10:00:00');
  expect(sign('name d0')).toContain('GET http://d0.test:8000/healthz — no answer in 5 s');
  expect(sign('name d0')).toContain('No answer since this page opened');
  expect(sign('name g')).toContain('Garden could not read this instance');
  expect(sign('name g')).toContain('Check Garden.');
  expect(sign('name g')).toContain('Garden’s own read of this instance got no answer');
  expect(sign('name g')).not.toContain('name g is not answering');
});

it('far_keeps_the_action_and_hides_the_cause', async () => {
  const old = closed('o', 'too_old', { call: 'overview', kind: 'status', status: 404 });
  const { region } = await mounted([busy('a'), old]);
  const note = signs(region)[0]!;
  const element = note as HTMLElement;
  expect(text(note)).toContain('— 404');

  vi.mocked(sceneDouble.api.isFar).mockImplementation((key: string) => key === 'o');
  act(() => frames.at(-1)!(NOW));

  expect(text(note)).not.toContain('— 404');
  expect(text(note)).toContain(
    'Upgrade the instance on its host; Garden connects at the next read.',
  );
  const shape = sceneDouble.props!.geometry.islands.find((i) => i.key === 'o')!;
  const x = Math.round((shape.cx + shape.rx + 0.8) * 10);
  const y = Math.round(shape.cz * 10);
  expect(element.style.transform).toBe(`translate(${x}px, ${y}px) translate(0, -50%)`);
  expect(element.dataset.offscreen).toBe('false');
});
