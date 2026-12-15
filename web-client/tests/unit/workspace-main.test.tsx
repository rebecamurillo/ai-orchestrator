// @vitest-environment jsdom
/**
 * The workspace main area and its modals (orchestrator-ui-rebuild 3-3; EXPERIENCE § 5), and the
 * run body it mounts (3-4): the run the bar names, never marked opened, never swapped by a new
 * round (AC4, AC6).
 */
import { createElement, createRef } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));
vi.mock('../../src/components/run/SessionPanel', () => ({ default: () => null }));

import useMainRun from '../../src/components/workspace/useMainRun';
import WorkspaceMain from '../../src/components/workspace/WorkspaceMain';
import WorkspaceModals from '../../src/components/workspace/WorkspaceModals';
import Workspace from '../../src/islands/Workspace';
import { $poll, stopPolling } from '../../src/stores/poll';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { runDetail, runSummary } from '../fixtures/run-detail';
import { detail, workflow, type Detail } from './initiative-fixtures';

const ok = (data: unknown) => ({ data, response: { status: 200 } });
const INI = '/initiatives/{initiative_id}';
const RUN = '/runs/{run_id}/detail';

/** Every run read answers a run with the id it was asked for. */
function serve(initiative: () => Detail) {
  GET.mockImplementation(
    async (path: string, init?: { params?: { path?: { run_id?: string } } }) => {
      if (path === INI) return ok(initiative());
      if (path === RUN)
        return ok(
          runDetail([], { run: runSummary({ id: init!.params!.path!.run_id!, status: 'done' }) }),
        );
      return { response: { status: 404 } };
    },
  );
}

beforeEach(() => {
  GET.mockReset();
  GET.mockResolvedValue({ data: null, response: { status: 404 } });
});
afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
});

const main = (over: Record<string, unknown>) =>
  render(
    createElement(WorkspaceMain, {
      detail: detail(),
      selection: { position: 1, stepId: 'ux' },
      view: { kind: 'workflow' },
      runId: null,
      notStarted: 'Starts when the initiative starts.',
      newer: null,
      onOpenNewer: vi.fn(),
      onOpenRun: vi.fn(),
      ...over,
    } as never),
  );

describe('WorkspaceMain', () => {
  // Revised: orchestrator-ui-rebuild 3-4, 2026-12-15 — the interim body is replaced by the run
  // body (initiative page replaced by workspace C, EXPERIENCE § 5, 2026-12-12): with no run the
  // sentence stands alone.
  it('no run: the not-started sentence and no run body, no data-run-id', () => {
    main({});
    expect(screen.getByTestId('ws-not-started').textContent).toBe(
      'Starts when the initiative starts.',
    );
    expect(screen.getByTestId('ws-main').querySelector('[data-testid="run-page"]')).toBeNull();
    expect(screen.getByTestId('ws-main').hasAttribute('data-run-id')).toBe(false);
  });

  // Revised: orchestrator-ui-rebuild 3-4, 2026-12-15 — the main area holds the run body.
  it('a run: data-run-id and no sentence', async () => {
    serve(detail);
    main({ runId: 'r1', view: { kind: 'run', runId: 'r1' } });
    expect(screen.getByTestId('ws-main').getAttribute('data-run-id')).toBe('r1');
    expect(screen.queryByTestId('ws-not-started')).toBeNull();
    const body = await screen.findByTestId('run-page');
    expect(screen.getByTestId('ws-main').contains(body)).toBe(true);
    expect(body.getAttribute('data-host')).toBe('workspace');
  });

  it('a newer run is offered, not swapped; the reopen slot sits above the body', async () => {
    serve(detail);
    const onOpenNewer = vi.fn();
    main({
      runId: 'r1',
      newer: 'r2',
      onOpenNewer,
      reopen: createElement('button', { 'data-testid': 'ini-reopen' }, 'Reopen step …'),
    });
    const notice = screen.getByTestId('ws-newer-run').closest('[role="status"]')!;
    expect(notice.textContent).toBe('A newer run started: open it');
    fireEvent.click(screen.getByTestId('ws-newer-run'));
    expect(onOpenNewer).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ws-main').contains(screen.getByTestId('ini-reopen'))).toBe(true);
    await screen.findByTestId('run-page');
    cleanup();
    main({ runId: 'r1' });
    expect(screen.queryByTestId('ws-newer-run')).toBeNull();
    expect(screen.queryByTestId('ini-reopen')).toBeNull();
    await screen.findByTestId('run-page');
  });

  // Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 — the files view is gone (F1 at
  // `/initiatives/{id}/files`); the history view stays.
  it('history view', () => {
    main({ view: { kind: 'history' } });
    expect(screen.queryByTestId('ini-conversation')).toBeNull();
    expect(screen.getByTestId('ws-history')).toBeTruthy();
    expect(GET).toHaveBeenCalledWith('/initiatives/{initiative_id}/history', {
      params: { path: { initiative_id: 'ini-1' }, query: { limit: 50 } },
    });
  });
});

describe('useMainRun', () => {
  it('pins the current run on the first selection and on a selection change', () => {
    const { result, rerender } = renderHook(({ p, c }) => useMainRun(p, c), {
      initialProps: { p: 1 as number | null, c: 'A' as string | null },
    });
    expect(result.current).toMatchObject({ runId: 'A', newer: null });
    rerender({ p: 1, c: 'B' });
    expect(result.current).toMatchObject({ runId: 'A', newer: 'B' });
    rerender({ p: 2, c: 'C' });
    expect(result.current).toMatchObject({ runId: 'C', newer: null });
    rerender({ p: 1, c: 'B' });
    expect(result.current).toMatchObject({ runId: 'B', newer: null });
  });

  it('openNewer swaps to the current run; pinTo pins any run', () => {
    const { result, rerender } = renderHook(({ p, c }) => useMainRun(p, c), {
      initialProps: { p: 1 as number | null, c: 'A' as string | null },
    });
    rerender({ p: 1, c: 'B' });
    act(() => result.current.openNewer());
    expect(result.current).toMatchObject({ runId: 'B', newer: null });
    act(() => result.current.pinTo('Z'));
    expect(result.current).toMatchObject({ runId: 'Z', newer: 'B' });
    act(() => result.current.pinTo(null));
    expect(result.current).toMatchObject({ runId: 'B', newer: null });
  });

  it('no run yet: nothing pinned, the first run shows when it appears and is then kept', () => {
    const { result, rerender } = renderHook(({ p, c }) => useMainRun(p, c), {
      initialProps: { p: null as number | null, c: null as string | null },
    });
    expect(result.current).toMatchObject({ runId: null, newer: null });
    rerender({ p: 1, c: null });
    expect(result.current).toMatchObject({ runId: null, newer: null });
    rerender({ p: 1, c: 'A' });
    expect(result.current).toMatchObject({ runId: 'A', newer: null });
    rerender({ p: 1, c: 'B' });
    expect(result.current).toMatchObject({ runId: 'A', newer: 'B' });
  });
});

describe('the run body in the workspace island', () => {
  const three = () =>
    detail({
      workflows: [
        workflow('spec', 1, { run_id: 'run-a', status: 'done' }),
        workflow('build', 2, { type: 'auto', run_id: 'run-b', status: 'done' }),
        workflow('ship', 3, { type: 'auto', run_id: 'run-c', status: 'done' }),
      ],
    });

  it('browsing three workflows marks no run opened', async () => {
    serve(() => three());
    render(createElement(Workspace, { initiativeId: 'ini-1', initialWorkflow: null }));
    await screen.findByTestId('run-page');
    for (const [name, id] of [
      ['build', 'run-b'],
      ['ship', 'run-c'],
      ['spec', 'run-a'],
    ]) {
      fireEvent.click(screen.getByTestId(`ini-workflow-${name}`));
      await waitFor(() =>
        expect(screen.getByTestId('ws-main').getAttribute('data-run-id')).toBe(id),
      );
      await screen.findByTestId('run-page');
      await act(async () => $poll.set($poll.get() + 1));
    }
    const runReads = GET.mock.calls.filter((c) => String(c[0]).startsWith('/runs/'));
    const asked = new Set(runReads.map((c) => c[1]?.params?.path?.run_id));
    expect(asked).toEqual(new Set(['run-a', 'run-b', 'run-c']));
    for (const c of runReads) expect(c[1]?.params?.query?.opened).toBeUndefined();
    const ini = GET.mock.calls.filter((c) => c[0] === INI);
    expect(ini[0]![1].params.query).toEqual({ opened: true });
    for (const c of ini.slice(1)) expect(c[1].params.query).toBeUndefined();
  });

  it('new round does not swap the open run', async () => {
    let round = 'A';
    serve(() =>
      detail({
        workflows: [
          workflow('spec', 1, { run_id: round, status: 'done' }),
          workflow('build', 2, { type: 'auto' }),
        ],
      }),
    );
    render(createElement(Workspace, { initiativeId: 'ini-1', initialWorkflow: null }));
    await screen.findByTestId('run-page');
    expect(screen.getByTestId('ws-main').getAttribute('data-run-id')).toBe('A');
    round = 'B';
    await act(async () => $poll.set($poll.get() + 1));
    await screen.findByTestId('ws-newer-run');
    expect(screen.getByTestId('ws-main').getAttribute('data-run-id')).toBe('A');
    expect(screen.getByTestId('ws-open-run').getAttribute('href')).toBe('/runs/A');
    expect(screen.getByTestId('ws-newer-run').closest('[role="status"]')!.textContent).toBe(
      'A newer run started: open it',
    );
    fireEvent.click(screen.getByTestId('ws-newer-run'));
    expect(screen.getByTestId('ws-main').getAttribute('data-run-id')).toBe('B');
    expect(screen.getByTestId('ws-open-run').getAttribute('href')).toBe('/runs/B');
    expect(screen.queryByTestId('ws-newer-run')).toBeNull();
    await waitFor(() =>
      expect(GET.mock.calls.some((c) => c[0] === RUN && c[1].params.path.run_id === 'B')).toBe(
        true,
      ),
    );
  });
});

describe('WorkspaceModals', () => {
  const modals = (over: Record<string, unknown>) => {
    const onClose = vi.fn();
    render(
      createElement(WorkspaceModals, {
        detail: detail(),
        modal: null,
        force: null,
        reopen: null,
        cancelRef: createRef<HTMLButtonElement>(),
        onClose,
        onReopened: vi.fn(),
        ...over,
      } as never),
    );
    return onClose;
  };

  it('nothing open, or a kind without its values, renders nothing', () => {
    modals({});
    modals({ modal: 'force' });
    modals({ modal: 'reopen' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('each kind opens its own dialog', () => {
    const onClose = modals({
      modal: 'force',
      force: { current: 'ux', next: 'plan', parkSeq: 7, workflow: 'spec', nextWorkflow: null },
    });
    expect(screen.getByRole('dialog', { name: 'START PLAN NOW' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    cleanup();
    modals({ modal: 'cancel' });
    expect(screen.getByRole('dialog', { name: 'Cancel initiative' })).toBeTruthy();
    cleanup();
    modals({ modal: 'reopen', reopen: { origin: 'advance', runId: null } });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
