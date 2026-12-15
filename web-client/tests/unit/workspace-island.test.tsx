// @vitest-environment jsdom
/**
 * The workspace island (orchestrator-ui-rebuild 3-2, AC8): `opened=true` only on the initiative
 * read until one answer lands, never on the run read; a failed run read keeps the page.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import Workspace from '../../src/islands/Workspace';
import { forceTick, stopPolling } from '../../src/stores/poll';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { detail, workflow, type Detail } from './initiative-fixtures';

const ok = (data: unknown) => ({ data, response: { status: 200 } });
const mount = (initialWorkflow: number | null = null) =>
  render(createElement(Workspace, { initiativeId: 'ini-1', initialWorkflow }));
const calls = (path: string) => GET.mock.calls.filter((c) => c[0] === path);
const INI = '/initiatives/{initiative_id}';
const RUN = '/runs/{run_id}/detail';

const withRun = (over: Partial<Detail> = {}) =>
  detail({
    status: 'waiting for her',
    attention: 'blocked',
    workflows: [
      workflow('spec', 1, { run_id: RUN_ID, status: 'needs_you' }),
      workflow('build', 2, { type: 'auto' }),
    ],
    ...over,
  });

// Revised: orchestrator-ui-rebuild 3-4, 2026-12-15 — the main area mounts the run body, whose
// other run reads (graph, metrics, session, …) are not what this suite asserts: they answer 404
// rather than the project a budget read is given.
function serve(d: Detail, run: unknown) {
  GET.mockImplementation(async (path: string) => {
    if (path === INI) return ok(d);
    if (path === RUN) return run;
    if (path.startsWith('/runs/')) return { response: { status: 404 } };
    return ok({ id: 'p1', default_budget_usd: null });
  });
}

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
});
afterEach(() => {
  stopPolling();
  cleanup();
});

describe('Workspace load and poll', () => {
  // Revised: orchestrator-ui-rebuild 3-4, 2026-12-15 — the main area mounts the run body, which
  // reads the run too: the island's state-block read and the body's, on mount and on the tick.
  it('AC8: opened=true on the first initiative read only, never on the run read', async () => {
    const run = runDetail([], { run: { status: 'needs_you' }, admitted_signals: ['answer'] });
    serve(withRun(), ok(run));
    mount();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Answer' })).toBeTruthy());
    expect(calls(INI)[0]![1]).toEqual({
      params: { path: { initiative_id: 'ini-1' }, query: { opened: true } },
    });
    act(() => forceTick());
    await waitFor(() => expect(calls(INI)).toHaveLength(2));
    await waitFor(() => expect(calls(RUN)).toHaveLength(4));
    expect(calls(INI)[1]![1]).toEqual({ params: { path: { initiative_id: 'ini-1' } } });
    for (const c of calls(RUN)) expect(c[1]).toEqual({ params: { path: { run_id: RUN_ID } } });
    expect(screen.getByTestId('initiative-page').className).toBe('ws-page');
    expect(screen.getByTestId('ws-state').textContent).toContain('workflow 1 of 2 · spec — ');
    expect(screen.getByLabelText('Totals across workflows')).toBeTruthy();
  });

  it('no run on the current workflow: no run read', async () => {
    serve(detail(), ok(null));
    mount();
    await waitFor(() => expect(screen.getByTestId('ws-state')).toBeTruthy());
    expect(calls(RUN)).toHaveLength(0);
    expect(screen.getByTestId('state-reason').textContent).toContain('ux · your turn');
  });

  it('a failed first read shows the failed fetch; Retry still sends opened', async () => {
    GET.mockResolvedValueOnce({ error: {}, response: { status: 500 } });
    mount();
    await waitFor(() => expect(screen.getByTestId('fetch-failed')).toBeTruthy());
    expect(document.body.textContent).toContain('/api/initiatives/ini-1');
    serve(detail(), ok(null));
    act(() => forceTick());
    await waitFor(() => expect(screen.getByTestId('ws-state')).toBeTruthy());
    expect(calls(INI)[1]![1]).toEqual({
      params: { path: { initiative_id: 'ini-1' }, query: { opened: true } },
    });
  });

  it('a thrown first read shows the failed fetch', async () => {
    GET.mockRejectedValueOnce(new Error('down'));
    mount();
    await waitFor(() => expect(screen.getByTestId('fetch-failed')).toBeTruthy());
  });

  it('a failed run read keeps the page and the last run answer', async () => {
    const run = runDetail([], { run: { status: 'needs_you' }, admitted_signals: ['answer'] });
    serve(withRun(), ok(run));
    mount();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Answer' })).toBeTruthy());
    serve(withRun(), { error: {}, response: { status: 500 } });
    act(() => forceTick());
    await waitFor(() => expect(calls(RUN).length).toBeGreaterThanOrEqual(1));
    await act(async () => {});
    expect(screen.getByRole('link', { name: 'Answer' })).toBeTruthy();
    GET.mockImplementation(async (path: string) => {
      if (path === RUN) throw new Error('down');
      return ok(withRun());
    });
    act(() => forceTick());
    await act(async () => {});
    expect(screen.getByTestId('ws-state')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Answer' })).toBeTruthy();
  });

  it('a first run read that fails leaves the block on the initiative facts', async () => {
    serve(withRun({ reason: 'verify failed' }), { error: {}, response: { status: 404 } });
    mount();
    await waitFor(() => expect(screen.getByTestId('ws-state')).toBeTruthy());
    await act(async () => {});
    expect(screen.getByTestId('state-reason').textContent).toContain('verify failed');
  });

  it('the previous workflow run lends nothing once the current workflow moves on', async () => {
    const run = runDetail([], { run: { status: 'needs_you' }, admitted_signals: ['answer'] });
    serve(withRun(), ok(run));
    mount();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Answer' })).toBeTruthy());
    const moved = withRun({
      current_position: 2,
      workflow: 'build',
      reason: '',
      workflows: [
        workflow('spec', 1, { run_id: RUN_ID, status: 'done' }),
        workflow('build', 2, { type: 'auto', run_id: 'run-2', status: 'needs_you' }),
      ],
    });
    GET.mockImplementation((path: string) =>
      path === RUN ? new Promise(() => {}) : Promise.resolve(ok(moved)),
    );
    act(() => forceTick());
    await waitFor(() =>
      expect(screen.getByTestId('state-reason').textContent).toContain('workflow 2 of 2 · build'),
    );
    expect(screen.queryByRole('link', { name: 'Answer' })).toBeNull();
  });

  it('?workflow selects the named workflow in the body', async () => {
    serve(detail(), ok(null));
    mount(2);
    await waitFor(() => expect(screen.getByTestId('ini-workflow-build')).toBeTruthy());
    expect(screen.getByTestId('ini-workflow-build').getAttribute('aria-pressed')).toBe('true');
  });

  it('ignores an older answer that arrives last', async () => {
    let resolveFirst: (v: unknown) => void = () => {};
    GET.mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)));
    mount();
    serve(detail(), ok(null));
    act(() => forceTick());
    await waitFor(() => expect(screen.getByTestId('ws-state')).toBeTruthy());
    await act(async () => resolveFirst(ok(detail({ workflow: 'stale' }))));
    expect(document.body.textContent).not.toContain('stale');
  });
});

describe('Workspace actions', () => {
  it('Pause posts the signal with no stop and re-reads; a refusal is said', async () => {
    const run = runDetail([], { run: { status: 'running' }, admitted_signals: ['pause'] });
    serve(withRun({ status: 'running' }), ok(run));
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy());
    POST.mockResolvedValueOnce({ error: { status: 409, title: 'conflict', detail: 'not now' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Pause' })));
    expect(POST).toHaveBeenCalledWith('/runs/{run_id}/signals', {
      params: { path: { run_id: RUN_ID } },
      body: { kind: 'pause' },
    });
    expect(screen.getByRole('alert').textContent).toBe('The signal was not recorded: not now.');
    POST.mockRejectedValueOnce(new Error('down'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Pause' })));
    expect(screen.getByRole('alert').textContent).toContain('network error');
    POST.mockResolvedValueOnce({ data: {} });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Pause' })));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Cancel initiative… opens the typed dialog; a poll keeps it open', async () => {
    serve(detail(), ok(null));
    mount();
    await waitFor(() => expect(screen.getByTestId('ini-cancel')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ini-cancel'));
    expect(screen.getByRole('dialog', { name: 'Cancel initiative' })).toBeTruthy();
    act(() => forceTick());
    await waitFor(() => expect(calls(INI)).toHaveLength(2));
    expect(screen.getByRole('dialog', { name: 'Cancel initiative' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Start now opens the forced-start modal', async () => {
    const d = detail();
    d.workflows[0].steps = d.workflows[0].steps.map((s) =>
      s.id === 'ux' ? { ...s, park_kind: 'conversation', park_seq: 7 } : s,
    );
    serve(d, ok(null));
    mount();
    await waitFor(() => expect(screen.getByTestId('ini-force-plan')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ini-force-plan'));
    expect(screen.getByRole('dialog', { name: 'START PLAN NOW' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('an advance stop puts reopen in the block; a stopped build puts it in the summary', async () => {
    serve(withRun({ reason: 'gate failed: 2 defects', workflows: detail().workflows }), ok(null));
    mount();
    await waitFor(() => expect(screen.getByTestId('ini-reopen')).toBeTruthy());
    expect(screen.getByTestId('ws-state').contains(screen.getByTestId('ini-reopen'))).toBe(true);
    fireEvent.click(screen.getByTestId('ini-reopen'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    cleanup();

    const build = detail({
      status: 'waiting for her',
      current_position: 2,
      current_step: null,
      reason: 'verify failed: make test exited 2',
      runs: [{ id: 'r-build', status: 'needs_you', created_at: '2026-11-22T10:00:00Z' }] as never,
      workflows: [
        workflow('spec', 1, { status: 'done' }),
        workflow('build', 2, { type: 'auto', run_id: 'r-build', status: 'needs_you' }),
      ],
    });
    serve(build, { error: {}, response: { status: 404 } });
    mount(2);
    await waitFor(() => expect(screen.getByTestId('ini-reopen')).toBeTruthy());
    expect(screen.getByTestId('ws-state').contains(screen.getByTestId('ini-reopen'))).toBe(false);
  });
});

describe('Workspace map and run bar (orchestrator-ui-rebuild 3-3)', () => {
  const EARLIER = '0193a000-0000-7000-8000-0000000000e1';
  const runOf = (id: string, wf: number, created_at: string) => ({
    id,
    workflow: wf,
    position: wf - 1,
    round: 1,
    created_at,
    status: 'done',
    template_name: 't',
    template_version: 1,
    cost_usd: '2.00',
    cost_partial_n: null,
    cost_partial_m: null,
    wall_clock_seconds: 60,
  });

  // Revised: orchestrator-ui-rebuild 3-4, 2026-12-15 — the interim conversation body is gone:
  // the fixture's spec workflow has no run, so the main area holds the not-started sentence.
  it('AC13: a map click presses the item, writes ?workflow= and Files links to the files address', async () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    serve(detail(), ok(null));
    mount();
    await waitFor(() => expect(screen.getByTestId('ini-workflow-build')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ini-workflow-build'));
    const build = screen.getByTestId('ini-workflow-build');
    expect(build.getAttribute('aria-pressed')).toBe('true');
    expect(build.getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId('ini-workflow-spec').getAttribute('aria-pressed')).toBe('false');
    expect(replace).toHaveBeenLastCalledWith(null, '', '?workflow=2');
    expect(window.location.search).toBe('?workflow=2');
    fireEvent.click(screen.getByTestId('ini-step-product'));
    expect(replace).toHaveBeenLastCalledWith(null, '', '?workflow=1');
    expect(screen.getByTestId('ws-main').contains(screen.getByTestId('ws-not-started'))).toBe(true);
    expect(screen.getByTestId('ini-step-product').getAttribute('data-selected')).toBe('true');
    // Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 — Files links to F1 at the initiative's
    // files address; the main area keeps its body.
    const files = screen.getByTestId('ws-map-files');
    expect(files.getAttribute('href')).toBe('/initiatives/ini-1/files');
    expect(files.hasAttribute('aria-pressed')).toBe(false);
    fireEvent.click(screen.getByTestId('ini-workflow-spec'));
    expect(screen.getByTestId('ini-workflow-spec').getAttribute('aria-pressed')).toBe('true');
    replace.mockRestore();
  });

  it("opening an earlier run sets the main area's run and the run bar", async () => {
    const d = detail({
      workflows: [
        workflow('spec', 1, { run_id: RUN_ID, status: 'needs_you' }),
        workflow('build', 2, { type: 'auto' }),
      ],
      runs: [
        runOf(RUN_ID, 1, '2026-11-22T10:00:00Z'),
        runOf(EARLIER, 1, '2026-11-20T10:00:00Z'),
      ] as never,
    });
    serve(d, { error: {}, response: { status: 404 } });
    mount();
    await waitFor(() => expect(screen.getByTestId('ws-earlier')).toBeTruthy());
    expect(screen.getByTestId('ws-main').getAttribute('data-run-id')).toBe(RUN_ID);
    fireEvent.click(screen.getByTestId('ws-earlier'));
    fireEvent.click(screen.getByTestId('ws-earlier-list').querySelector('button')!);
    expect(screen.getByTestId('ws-main').getAttribute('data-run-id')).toBe(EARLIER);
    expect(screen.getByTestId('ws-open-run').getAttribute('href')).toBe(`/runs/${EARLIER}`);
    expect(screen.getByTestId('ini-workflow-spec').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('ini-workflow-spec'));
    expect(screen.getByTestId('ws-main').getAttribute('data-run-id')).toBe(RUN_ID);
  });

  it('a History row opens its run in the main area', async () => {
    GET.mockImplementation(async (path: string) => {
      if (path === INI)
        return ok(
          detail({
            workflows: [
              workflow('spec', 1, { run_id: RUN_ID }),
              workflow('build', 2, { type: 'auto' }),
            ],
            runs: [runOf(RUN_ID, 1, '2026-11-22T10:00:00Z')] as never,
          }),
        );
      if (path === '/initiatives/{initiative_id}/history')
        return ok({
          items: [
            {
              id: 'h1',
              at: '2026-11-23T10:15:00Z',
              path: null,
              event: 'start',
              actor: 'operator',
              text: '',
              attempt_n: null,
              mode: null,
              run_id: 'ghost-run',
              round: 1,
              workflow: 1,
              workflow_name: 'spec',
            },
          ],
          next_cursor: null,
          total: 1,
        });
      if (path === RUN) return { error: {}, response: { status: 404 } };
      return ok({ id: 'p1', default_budget_usd: null });
    });
    mount();
    await waitFor(() =>
      expect(screen.getByTestId('ws-map-history').textContent).toBe('History (1)'),
    );
    fireEvent.click(screen.getByTestId('ws-map-history'));
    await waitFor(() => expect(screen.getByTestId('ws-history-run')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ws-history-run'));
    expect(screen.queryByTestId('ws-history')).toBeNull();
    expect(screen.getByTestId('ws-main').getAttribute('data-run-id')).toBe('ghost-run');
  });
});
