// @vitest-environment jsdom
/**
 * The workspace map (orchestrator-ui-rebuild 3-3; EXPERIENCE § 5 Map, ARCHITECTURE.md § 3 T-11,
 * § 4b): workflows in order with state, cost, runs and duration, their steps and epics, Files and
 * History; every workflow's runs come from `workflow-runs.ts` alone.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import type { components } from '../../src/api/schema';
import WorkspaceMap from '../../src/components/workspace/WorkspaceMap';
import {
  MAPPING_FIELDS,
  runsOf,
  workflowOfRun,
  workflowRuns,
} from '../../src/lib/initiative/workflow-runs';
import {
  epicRows,
  filesCount,
  mapItems,
  notStartedSentence,
  runBarView,
  workflowSelection,
} from '../../src/lib/workspace/map';
import Workspace from '../../src/islands/Workspace';
import { $poll, stopPolling } from '../../src/stores/poll';
import { detail, step, workflow, type Detail } from './initiative-fixtures';

type Run = components['schemas']['DetailRunOut'];
type Story = components['schemas']['StoryCellOut'];

const ok = (data: unknown) => ({ data, response: { status: 200 } });
const HISTORY = '/initiatives/{initiative_id}/history';

const run = (id: string, wf: number, over: Partial<Run> = {}): Run => ({
  id,
  workflow: wf,
  position: wf - 1,
  round: 1,
  created_at: '2026-11-20T10:00:00Z',
  status: 'done',
  template_name: 't',
  template_version: 1,
  cost_usd: null,
  cost_partial_n: null,
  cost_partial_m: null,
  wall_clock_seconds: null,
  ...over,
});

const share = (position: number, cost_usd: string | null, partial_runs = 0) => ({
  position,
  cost_usd,
  partial_runs,
});

function withTotals(d: Detail, shares: ReturnType<typeof share>[]): Detail {
  return { ...d, totals: { ...d.totals, by_workflow: shares } };
}

function threeWorkflows(): Detail {
  return withTotals(
    detail({
      workflows: [
        workflow('spec', 1, { status: 'done', run_id: 'run-a' }),
        workflow('build', 2, { type: 'auto', status: null }),
        workflow('ship', 3, { type: 'auto', status: 'running', run_id: 'run-c' }),
      ],
      runs: [
        run('run-a', 1, { round: 2, wall_clock_seconds: 3960 }),
        run('run-a0', 1),
        run('run-c', 3, { status: 'running', wall_clock_seconds: 125 }),
      ],
    }),
    [share(1, '18.40'), share(2, null), share(3, '0.5')],
  );
}

function mountMap(d: Detail, over: Record<string, unknown> = {}) {
  const props = {
    detail: d,
    groups: workflowRuns(d),
    selection: { position: 1, stepId: 'ux' },
    view: { kind: 'workflow' },
    epics: [],
    historyTotal: null,
    onSelectWorkflow: vi.fn(),
    onSelectStep: vi.fn(),
    onForce: vi.fn(),
    onOpen: vi.fn(),
    ...over,
  };
  render(createElement(WorkspaceMap, props as never));
  return props;
}

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
});
afterEach(() => {
  stopPolling();
  cleanup();
});

describe('the map items', () => {
  it('AC1: position order, state, number, name, cost and state line', () => {
    const d = threeWorkflows();
    const items = mapItems(d, workflowRuns(d), 1);
    expect(items.map((i) => i.position)).toEqual([1, 2, 3]);
    expect(items.map((i) => i.cost)).toEqual(['$18.40', 'not recorded', '$0.50']);
    expect(items.map((i) => i.line)).toEqual([
      'done · 2 runs · 1h 06m',
      'to come · 0 runs',
      'running · 1 run · 02m 05s',
    ]);
    expect(items.map((i) => i.shown)).toEqual(['done', 'to-come', 'running']);
    expect(items.map((i) => i.selected)).toEqual([true, false, false]);

    mountMap(d);
    const names = [...document.querySelectorAll('.ws-map-name')].map((n) => n.textContent);
    expect(names).toEqual(['1 spec', '2 build', '3 ship']);
    const build = screen.getByTestId('ini-workflow-build');
    expect(build.textContent).toContain('not recorded');
    expect(build.querySelector('[data-mark="to-come"]')?.getAttribute('aria-label')).toBe(
      'to come',
    );
    expect(document.body.textContent).toContain('running · 1 run · 02m 05s');
  });

  it('a partial share carries its words; a missing share is not recorded', () => {
    const d = withTotals(threeWorkflows(), [share(1, '2.00', 3)]);
    const items = mapItems(d, workflowRuns(d), null);
    expect(items.map((i) => i.cost)).toEqual([
      '$2.00 · 3 runs partial',
      'not recorded',
      'not recorded',
    ]);
  });

  it('AC5: step-shown entry does not shift costs or runs', () => {
    const d = withTotals(
      detail({
        workflows: [
          workflow('spec', 1, { status: 'done', run_id: 'r0' }),
          workflow('build', 2, { type: 'auto', status: 'running', run_id: 'r2' }),
        ],
        runs: [
          run('r0', 1, { position: 0 }),
          run('r1', 1, { position: 1, created_at: '2026-11-21T10:00:00Z' }),
          run('r2', 2, { position: 2, status: 'running' }),
        ],
      }),
      [share(1, '3.00'), share(2, '5.00')],
    );
    const [spec, build] = mapItems(d, workflowRuns(d), 1);
    expect(spec!.line).toBe('done · 2 runs · —');
    expect(spec!.cost).toBe('$3.00');
    expect(build!.line).toBe('running · 1 run · —');
    expect(build!.cost).toBe('$5.00');
  });

  it('steps carry their state and line; the selection rule', () => {
    const d = detail();
    const [spec] = mapItems(d, workflowRuns(d), 1);
    expect(spec!.steps[2]).toEqual({ id: 'ux', shown: 'running', line: 'your turn · 14 turns' });
    expect(workflowSelection(d, 1)).toEqual({ position: 1, stepId: 'ux' });
    expect(workflowSelection(d, 2)).toEqual({ position: 2, stepId: null });
    expect(workflowSelection(d, 9)).toEqual({ position: 9, stepId: null });
    const other = detail({ current_step: 'gone' });
    expect(workflowSelection(other, 1)).toEqual({ position: 1, stepId: null });
    const outside = detail({ current_position: 5 });
    expect(workflowSelection(outside, 5)).toEqual({ position: 5, stepId: null });
    expect(mapItems(d, [], null).map((i) => i.line)).toEqual([
      'to come · 0 runs',
      'to come · 0 runs',
    ]);
  });
});

describe('workflowRuns', () => {
  it('AC9: runs grouped by served workflow number', () => {
    const groups = workflowRuns({
      workflows: [
        { position: 1, run_id: 'a' },
        { position: 2, run_id: 'c' },
      ],
      runs: [
        { id: 'a', workflow: 1, round: 1, created_at: '2026-11-20T10:00:00Z', position: 2 },
        { id: 'b', workflow: 1, round: 1, created_at: '2026-11-21T10:00:00Z', position: 1 },
        { id: 'c', workflow: 2, round: 1, created_at: '2026-11-22T10:00:00Z', position: 0 },
      ] as never,
    });
    expect(groups[0]!.runs.map((r) => r.id)).toEqual(['b', 'a']);
    expect(groups[1]!.runs.map((r) => r.id)).toEqual(['c']);
    expect(runsOf(groups, 2)!.current!.id).toBe('c');
    expect(runsOf(groups, 7)).toBeNull();
    expect(workflowOfRun(groups, 'b')).toBe(1);
    expect(workflowOfRun(groups, 'nope')).toBeNull();
  });

  it('newest first: round before creation time; equal times keep order', () => {
    const [g] = workflowRuns({
      workflows: [{ position: 1, run_id: 'x' }],
      runs: [
        { id: 'x', workflow: 1, round: 2, created_at: '2026-11-20T10:00:00Z' },
        { id: 'y', workflow: 1, round: 1, created_at: '2026-11-25T10:00:00Z' },
        { id: 'z', workflow: 1, round: 1, created_at: '2026-11-25T10:00:00Z' },
      ],
    });
    expect(g!.runs.map((r) => r.id)).toEqual(['x', 'y', 'z']);
    expect(g!.earlier.map((r) => r.id)).toEqual(['y', 'z']);
  });

  it('AC10: mapping built from named fields', () => {
    const read = { runs: new Set<string>(), workflows: new Set<string>() };
    const spy = <T extends object>(o: T, into: Set<string>): T =>
      new Proxy(o, {
        get(target, key, receiver) {
          if (typeof key === 'string') into.add(key);
          return Reflect.get(target, key, receiver) as unknown;
        },
      });
    const d = threeWorkflows();
    workflowRuns({
      runs: d.runs.map((r) => spy(r, read.runs)),
      workflows: d.workflows.map((w) => spy(w, read.workflows)),
    });
    expect(read.runs.size).toBeGreaterThan(0);
    for (const key of read.runs) expect(MAPPING_FIELDS.runs).toContain(key);
    for (const key of read.workflows) expect(MAPPING_FIELDS.workflows).toContain(key);
    expect(MAPPING_FIELDS).toEqual({
      runs: ['workflow', 'id', 'round', 'created_at'],
      workflows: ['position', 'run_id'],
    });
  });

  it("AC11: step-shown run is not the workflow's current run", () => {
    const d = withTotals(
      detail({
        workflows: [
          workflow('spec', 1, { status: 'done', run_id: 'run-a' }),
          workflow('build', 2, { type: 'auto' }),
        ],
        runs: [
          run('run-a', 1, { wall_clock_seconds: 60 }),
          run('run-b', 1, { created_at: '2026-11-25T10:00:00Z', wall_clock_seconds: 7200 }),
        ],
      }),
      [share(1, '4.20'), share(2, null)],
    );
    const groups = workflowRuns(d);
    expect(groups[0]!.current!.id).toBe('run-a');
    expect(groups[0]!.earlier.map((r) => r.id)).toEqual(['run-b']);
    const [spec] = mapItems(d, groups, 1);
    expect(spec!.line).toBe('done · 2 runs · 01m 00s');
    expect(spec!.cost).toBe('$4.20');
    const bar = runBarView(d, groups, { position: 1, runId: null });
    expect(bar.run!.id).toBe('run-a');
    expect(bar.earlier.map((r) => r.id)).toEqual(['run-b']);
  });

  it('null run_id gives no current run even with step-shown runs in the group (pure)', () => {
    const [g] = workflowRuns({
      workflows: [{ position: 1, run_id: null }],
      runs: [{ id: 'q', workflow: 1, round: 1, created_at: '2026-11-20T10:00:00Z' }],
    });
    expect(g!.current).toBeNull();
    expect(g!.runs).toHaveLength(1);
    expect(g!.earlier).toEqual([]);
  });

  it('a run_id the runs do not carry gives no current run', () => {
    const [g] = workflowRuns({
      workflows: [{ position: 1, run_id: 'missing' }],
      runs: [{ id: 'q', workflow: 1, round: 1, created_at: '2026-11-20T10:00:00Z' }],
    });
    expect(g!.current).toBeNull();
    expect(g!.earlier.map((r) => r.id)).toEqual(['q']);
  });
});

describe('epics, files and the not-started sentence', () => {
  const cell = (story_id: string, epic_index: number, state: string): Story => ({
    story_id,
    epic_index,
    state,
  });
  const stories = [
    cell('1.1', 0, 'done'),
    cell('1.2', 0, 'skipped'),
    cell('1.3', 0, 'current'),
    cell('2.1', 1, 'future'),
    cell('2.2', 1, 'future'),
  ];
  const epics = [
    { index: 0, title: 'Auth', files: [], folder: 'e1', stories: [] },
    { index: 1, title: 'Board', files: [], folder: 'e2', stories: [] },
  ];

  it('AC2: epics with n/m and story marks', () => {
    const rows = epicRows(stories, 'running', epics);
    expect(rows.map((r) => [r.label, `${r.done}/${r.total}`])).toEqual([
      ['Epic 1 · Auth', '2/3'],
      ['Epic 2 · Board', '0/2'],
    ]);
    expect(rows[0]!.stories.map((s) => s.shown)).toEqual(['done', 'skipped', 'running']);
    expect(rows[1]!.stories.map((s) => s.shown)).toEqual(['to-come', 'to-come']);
    expect(epicRows(stories, 'running', null).map((r) => r.label)).toEqual(['Epic 1', 'Epic 2']);

    const d = detail({
      workflows: [workflow('spec', 1), workflow('build', 2, { type: 'auto', run_id: 'r' })],
    });
    mountMap(d, { selection: { position: 2, stepId: null }, epics: rows });
    const list = screen.getByTestId('ws-epics');
    expect(list.textContent).toContain('Epic 1 · Auth');
    expect(list.textContent).toContain('2/3');
    expect(list.textContent).toContain('Epic 2 · Board');
    expect(list.querySelectorAll('[data-mark="running"]')).toHaveLength(1);
    cleanup();
    mountMap(d, { selection: { position: 1, stepId: null }, epics: rows });
    expect(screen.queryByTestId('ws-epics')).toBeNull();
  });

  it('filesCount counts the rows the files view lists', () => {
    const d = detail({
      workflows: [
        workflow('spec', 1, {
          steps: [
            step('a', { files: [{ path: 'x' }, { path: 'y' }] } as never),
            step('b', { files: undefined } as never),
          ],
        }),
        workflow('build', 2, { type: 'auto', run_id: 'r', files: [{ path: 'z' }] as never }),
        workflow('ship', 3, { type: 'auto', run_id: 'r3', files: undefined }),
        workflow('later', 4, { type: 'auto', run_id: null, files: [{ path: 'w' }] as never }),
      ],
    });
    expect(filesCount(d)).toBe(3);
  });

  it('notStartedSentence names the previous workflow and its steps', () => {
    const d = detail();
    expect(notStartedSentence(d, 2)).toBe(
      'Starts when spec is done: product, arch, ux, plan, review, close.',
    );
    expect(notStartedSentence(d, 1)).toBe('Starts when the initiative starts.');
    const bare = detail({ workflows: [workflow('a', 1), workflow('b', 2)] });
    expect(notStartedSentence(bare, 2)).toBe('Starts when a is done.');
  });
});

describe('the run bar view', () => {
  it('reads the opened run, a partial figure and a run the runs do not carry', () => {
    const d = detail({
      workflows: [workflow('spec', 1, { run_id: 'r1', status: 'done' })],
      runs: [
        run('r1', 1, { cost_usd: '1.5', cost_partial_n: 2, cost_partial_m: 5 }),
        run('r0', 1, { cost_partial_n: 1, cost_partial_m: null, round: 0 }),
      ],
    });
    const groups = workflowRuns(d);
    const bar = runBarView(d, groups, { position: 1, runId: null });
    expect(bar.label).toBe('Workflow 1 · interactive');
    expect(bar.run).toEqual({
      id: 'r1',
      short: 'r1',
      shown: 'done',
      cost: '$1.50',
      partial: 'partial · 2 of 5 attempts',
      duration: '—',
    });
    // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
    expect(bar.metricsHref).toBe('/runs/r1/metrics');
    expect(bar.pageHref).toBe('/runs/r1');
    expect(bar.earlier).toEqual([
      { id: 'r0', short: 'r0', round: 0, shown: 'done', cost: 'not recorded' },
    ]);
    expect(runBarView(d, groups, { position: 1, runId: 'r0' }).run!.partial).toBe(
      'partial · 1 of — attempts',
    );
    const ghost = runBarView(d, groups, { position: 1, runId: 'ghost' });
    expect(ghost.run!.shown).toBeNull();
    expect(ghost.run!.cost).toBe('not recorded');
    const missing = runBarView(d, groups, { position: 9, runId: null });
    expect(missing).toMatchObject({ label: 'Workflow 9 · —', name: '', run: null, toCome: true });
    expect(missing.metricsHref).toBeNull();
    const stray = detail({
      workflows: [workflow('spec', 1, { run_id: 'r1' })],
      runs: [run('r1', 1), run('rx', 1)],
    });
    const strayGroups = workflowRuns({ ...stray, runs: [...stray.runs] });
    const strayBar = runBarView({ ...stray, runs: [stray.runs[0]!] }, strayGroups, {
      position: 1,
      runId: null,
    });
    expect(strayBar.earlier[0]).toMatchObject({ id: 'rx', shown: null });
  });
});

describe('map controls', () => {
  it('a workflow click selects it, with the current step on the current one; step click', () => {
    const props = mountMap(detail());
    fireEvent.click(screen.getByTestId('ini-workflow-build'));
    expect(props.onSelectWorkflow).toHaveBeenLastCalledWith({ position: 2, stepId: null });
    fireEvent.click(screen.getByTestId('ini-workflow-spec'));
    expect(props.onSelectWorkflow).toHaveBeenLastCalledWith({ position: 1, stepId: 'ux' });
    fireEvent.click(screen.getByTestId('ini-step-product'));
    expect(props.onSelectStep).toHaveBeenLastCalledWith({ position: 1, stepId: 'product' });
    expect(screen.getByTestId('ini-step-ux').getAttribute('aria-current')).toBe('step');
    expect(screen.getByTestId('ini-step-ux').getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId('ws-steps-1')).toBeTruthy();
    expect(screen.queryByTestId('ws-steps-2')).toBeNull();
    // Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 — Files is F1 at its own address, not a view.
    const files = screen.getByTestId('ws-map-files');
    expect(files.getAttribute('href')).toBe(`/initiatives/${detail().id}/files`);
    fireEvent.click(files);
    expect(props.onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('ws-map-history'));
    expect(props.onOpen).toHaveBeenLastCalledWith({ kind: 'history' });
    expect(screen.getByTestId('ws-map-history').textContent).toBe('History');
  });

  it('no current-step mark once the initiative is done', () => {
    mountMap(detail({ status: 'done' }));
    expect(screen.getByTestId('ini-step-ux').getAttribute('aria-current')).toBeNull();
  });

  it('Start now calls onForce on the current workflow only', () => {
    const d = detail();
    d.workflows[0]!.steps = d.workflows[0]!.steps.map((s) =>
      s.id === 'ux' ? { ...s, park_kind: 'conversation', park_seq: 7 } : s,
    );
    // Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 — no files view to press any more.
    const props = mountMap(d, { view: { kind: 'workflow' }, historyTotal: 4 });
    expect(document.querySelectorAll('[data-testid^="ini-force-"]')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('ini-force-plan'));
    expect(props.onForce).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ws-map-history').textContent).toBe('History (4)');
    cleanup();
    const moved = { ...d, current_position: 2 };
    mountMap(moved);
    expect(screen.queryByTestId('ini-force-plan')).toBeNull();
  });
});

describe('the map in the island', () => {
  const RUN = '/runs/{run_id}/detail';

  function serve(d: Detail, historyTotal = 120) {
    const items = Array.from({ length: historyTotal }, (_, i) => ({
      id: `h${String(i).padStart(3, '0')}`,
      at: '2026-11-23T10:15:00Z',
      path: null,
      event: 'start',
      actor: 'machine',
      text: '',
      attempt_n: null,
      mode: null,
      run_id: 'run-x',
      round: 1,
      workflow: 1,
      workflow_name: 'spec',
    }));
    GET.mockImplementation(async (path: string, init: { params: { query?: never } }) => {
      if (path === '/initiatives/{initiative_id}') return ok(d);
      if (path.startsWith('/runs/')) return { error: {}, response: { status: 404 } };
      if (path === HISTORY) {
        const q = (init.params.query ?? {}) as { limit: number; cursor?: string };
        const start = q.cursor ? Number(q.cursor) : 0;
        const end = start + q.limit;
        return ok({
          items: items.slice(start, end),
          next_cursor: end < items.length ? String(end) : null,
          total: items.length,
        });
      }
      return ok({ id: 'p1', default_budget_usd: null });
    });
  }
  const mount = (initialWorkflow: number | null = null) =>
    render(createElement(Workspace, { initiativeId: 'ini-1', initialWorkflow }));
  const calls = (path: string) => GET.mock.calls.filter((c) => c[0] === path);
  const historyCalls = () => calls(HISTORY);

  it('history count comes from its named read', async () => {
    serve(detail());
    mount();
    await waitFor(() =>
      expect(screen.getByTestId('ws-map-history').textContent).toBe('History (120)'),
    );
    expect(historyCalls()[0]![1]).toEqual({
      params: { path: { initiative_id: 'ini-1' }, query: { limit: 1 } },
    });
    const before = historyCalls().length;
    act(() => $poll.set($poll.get() + 1));
    await waitFor(() => expect(historyCalls().length).toBeGreaterThan(before));
    expect(historyCalls().at(-1)![1]).toEqual({
      params: { path: { initiative_id: 'ini-1' }, query: { limit: 1 } },
    });

    const runReads = () =>
      GET.mock.calls.filter((c) => typeof c[0] === 'string' && c[0].startsWith('/runs/')).length;
    const runsBefore = runReads();
    fireEvent.click(screen.getByTestId('ws-map-history'));
    await waitFor(() => expect(screen.getAllByTestId('ws-history-run')).toHaveLength(50));
    expect(screen.getByTestId('ws-history').textContent).toContain(
      'newest first · 50 shown of 120',
    );
    const rows = [...document.querySelectorAll('[data-row]')].map((r) =>
      r.getAttribute('data-row'),
    );
    expect(rows.slice(0, 2)).toEqual(['h000', 'h001']);
    fireEvent.click(screen.getByRole('button', { name: 'show all' }));
    await waitFor(() => expect(screen.getAllByTestId('ws-history-run')).toHaveLength(120));
    expect(screen.queryByRole('button', { name: 'show all' })).toBeNull();
    expect(runReads()).toBe(runsBefore);
    expect(calls(RUN)).toHaveLength(0);
  });

  it('AC4: a workflow not started reads to come in the map, the bar and the main area', async () => {
    serve(detail(), 0);
    mount(2);
    await waitFor(() => expect(screen.getByTestId('ws-runbar')).toBeTruthy());
    expect(
      screen.getByTestId('ini-workflow-build').querySelector('[aria-label="to come"]'),
    ).not.toBeNull();
    expect(screen.getByTestId('ws-runbar').textContent).toContain('to come');
    expect(screen.getByTestId('ws-not-started').textContent).toBe(
      'Starts when spec is done: product, arch, ux, plan, review, close.',
    );
  });

  it('null run_id gives no current run even with step-shown runs in the group', async () => {
    const d = detail({
      workflows: [
        workflow('spec', 1, { status: 'done', run_id: 'r1' }),
        workflow('build', 2, { type: 'auto' }),
      ],
      runs: [run('r1', 1), run('r2', 2, { status: 'running' }), run('r3', 2)],
    });
    serve(d, 0);
    mount();
    await waitFor(() => expect(screen.getByTestId('ws-runbar')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ini-workflow-build'));
    expect(
      screen.getByTestId('ini-workflow-build').querySelector('[aria-label="to come"]'),
    ).not.toBeNull();
    expect(screen.getByTestId('ws-runbar').textContent).toContain('to come');
    expect(screen.getByTestId('ws-not-started')).toBeTruthy();
    expect(screen.getByTestId('ws-main').hasAttribute('data-run-id')).toBe(false);
    expect(screen.queryByTestId('ws-earlier')).toBeNull();
    expect(screen.getByTestId('ws-runbar').textContent).toContain('Workflow 2 · auto');
  });
});

describe('the phone fold (orchestrator-ui-rebuild 3-4, AC5)', () => {
  it('one toggle line names the selected workflow and opens and closes the map', () => {
    mountMap(threeWorkflows(), { selection: { position: 3, stepId: null } });
    const toggle = screen.getByTestId('ws-map-toggle');
    const nav = screen.getByTestId('ini-workflows');
    expect(toggle.textContent).toBe('workflow 3 · ship ▾');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe('ws-map-body');
    expect(nav.getAttribute('data-open')).toBe('false');
    expect(
      document.getElementById('ws-map-body')?.contains(screen.getByTestId('ws-map-files')),
    ).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(nav.getAttribute('data-open')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('a workflow, a step, Files or History closes it', () => {
    const props = mountMap(threeWorkflows());
    const toggle = screen.getByTestId('ws-map-toggle');
    for (const id of ['ini-workflow-build', 'ws-map-files', 'ws-map-history']) {
      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(screen.getByTestId(id));
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
    }
    cleanup();
    mountMap(detail());
    const again = screen.getByTestId('ws-map-toggle');
    fireEvent.click(again);
    fireEvent.click(screen.getByTestId('ini-step-product'));
    expect(again.getAttribute('aria-expanded')).toBe('false');
    expect(props.onSelectWorkflow).toHaveBeenCalled();
  });

  it('Esc closes it and gives focus back to the toggle', () => {
    mountMap(threeWorkflows());
    const toggle = screen.getByTestId('ws-map-toggle');
    fireEvent.click(toggle);
    screen.getByTestId('ws-map-files').focus();
    fireEvent.keyDown(screen.getByTestId('ws-map-files'), { key: 'Escape' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
    fireEvent.keyDown(screen.getByTestId('ws-map-files'), { key: 'Enter' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });
});
