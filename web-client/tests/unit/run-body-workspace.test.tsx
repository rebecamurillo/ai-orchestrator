// @vitest-environment jsdom
/**
 * The run body in the initiative workspace (orchestrator-ui-rebuild 3-4, AC9 AC10; ARCHITECTURE.md
 * § 5 "Run page body is one island tree used twice"): with host `workspace` a step or a file
 * replaces the left pane in place and pushes no address, the body never touches the one loop's
 * timer, and the run page's own header, state block and headline figures are not drawn.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));
const { startTracking, stopTracking } = vi.hoisted(() => ({
  startTracking: vi.fn(),
  stopTracking: vi.fn(),
}));
vi.mock('../../src/stores/activity', () => ({ startTracking, stopTracking }));
vi.mock('../../src/components/run/SessionPanel', () => ({ default: () => null }));

import type { components } from '../../src/api/schema';
import useLeftHost from '../../src/components/run-page/useLeftHost';
import RunPage from '../../src/islands/RunPage';
import { fileAddress } from '../../src/lib/run/file-path';
import { stepAddress } from '../../src/lib/run/left-address';
import {
  $leftHost,
  $leftInPlace,
  $leftView,
  backToDiagram,
  openFile,
  openStep,
} from '../../src/stores/left-view';
import * as poll from '../../src/stores/poll';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { $stepDrawer, closeStepDrawer } from '../../src/stores/step-drawer';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

type StepRowOut = components['schemas']['StepRowOut'];

const BUILD = 'epics[0].stories[0].build';
const OTHER = '0193a000-0000-7000-8000-0000000000f9';
const START = '/initiatives/ini-1';

const step = (): StepRowOut =>
  ({
    seq: 13,
    path: BUILD,
    label: 'build',
    kind: 'agent',
    gate: 'liveness',
    status: 'running',
    token: 'RUN',
    reason: null,
    attempts: 1,
    latest: {
      n: 1,
      started_at: '2026-12-13T10:00:00Z',
      ended_at: null,
      seconds: null,
      harness: 'claude',
      model: 'claude-opus-4',
      exit_code: null,
      cost_usd: '0.42',
      log_tail: ['tail one'],
    },
  }) as StepRowOut;

let detailReply: () => unknown;
const writeText = vi.fn(() => Promise.resolve());

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
  startTracking.mockReset();
  stopTracking.mockReset();
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  detailReply = () => ({
    data: runDetail([step()], { run: { status: 'running' } }),
    response: { status: 200 },
  });
  GET.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/runs/{run_id}/detail' ? detailReply() : { response: { status: 404 } },
    ),
  );
  history.replaceState(null, '', START);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  poll.stopPolling();
  resetRunMetrics();
  closeStepDrawer();
  history.replaceState(null, '', '/');
});

async function mount(runId = RUN_ID, host: 'page' | 'workspace' = 'workspace') {
  const view = render(createElement(RunPage, { runId, host }));
  await screen.findByTestId('run-page');
  return view;
}

describe('AC9: the left pane in place', () => {
  it('registers the run as an in-place host', async () => {
    await mount();
    expect($leftHost.get()).toBe(RUN_ID);
    expect($leftInPlace.get()).toBe(true);
    expect(screen.getByTestId('run-page').getAttribute('data-host')).toBe('workspace');
  });

  it("Now's open step shows the step view, pushes nothing, opens no drawer; copy link is run-scope", async () => {
    await mount();
    const before = history.length;
    fireEvent.click(screen.getByRole('button', { name: 'open step' }));
    expect($leftView.get()).toEqual({ kind: 'step', path: BUILD, tab: 'log' });
    expect(location.pathname).toBe(START);
    expect(history.length).toBe(before);
    expect($stepDrawer.get()).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'copy link' }));
    expect(writeText).toHaveBeenCalledWith(location.origin + stepAddress(RUN_ID, BUILD));
    fireEvent.click(screen.getByRole('button', { name: '‹ Diagram' }));
    expect($leftView.get()).toEqual({ kind: 'diagram' });
    expect(location.pathname).toBe(START);
    expect(history.length).toBe(before);
  });

  it('openStep and a file open in place; Esc returns to the diagram with no address change', async () => {
    await mount();
    act(() => openStep({ path: BUILD, seq: 13, n: 1, openerId: 'x' }));
    expect($leftView.get()).toEqual({ kind: 'step', path: BUILD });
    expect($stepDrawer.get()).toBeNull();
    act(() => {
      fireEvent.keyDown(document.body, { key: 'Escape' });
    });
    expect($leftView.get()).toEqual({ kind: 'diagram' });
    act(() => openFile('docs/SPEC.md', false));
    expect($leftView.get()).toEqual({ kind: 'file', path: 'docs/SPEC.md', diff: false });
    expect(location.pathname).toBe(START);
    fireEvent.click(await screen.findByRole('button', { name: 'copy link' }));
    expect(writeText).toHaveBeenCalledWith(
      location.origin + fileAddress(RUN_ID, 'docs/SPEC.md', false),
    );
    act(() => backToDiagram());
    expect(location.pathname).toBe(START);
  });

  it('a new run id returns the left pane to the diagram', async () => {
    const view = await mount();
    act(() => openStep({ path: BUILD, seq: 13, n: 1, openerId: 'x' }));
    expect($leftView.get().kind).toBe('step');
    await act(async () => {
      view.rerender(createElement(RunPage, { runId: OTHER, host: 'workspace' }));
    });
    expect($leftView.get()).toEqual({ kind: 'diagram' });
    expect($leftHost.get()).toBe(OTHER);
  });

  it('unmounting clears the host and the in-place flag', async () => {
    const view = await mount();
    view.unmount();
    expect($leftHost.get()).toBeNull();
    expect($leftInPlace.get()).toBe(false);
    expect($leftView.get()).toEqual({ kind: 'diagram' });
  });
});

describe('AC10: the workspace owns the loop and the frame', () => {
  it('never re-times or stops the loop, tracks nothing, draws no header, block or figures', async () => {
    const configure = vi.spyOn(poll, 'configurePolling');
    const stop = vi.spyOn(poll, 'stopPolling');
    const view = await mount();
    await act(async () => {
      poll.forceTick();
    });
    detailReply = () => ({ error: { status: 502 }, response: { status: 502 } });
    await act(async () => {
      poll.forceTick();
    });
    expect(screen.getByTestId('run-page')).toBeTruthy();
    await act(async () => {
      view.rerender(createElement(RunPage, { runId: OTHER, host: 'workspace' }));
    });
    expect(await screen.findByTestId('fetch-failed')).toBeTruthy();
    view.unmount();
    expect(configure).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(startTracking).not.toHaveBeenCalled();
  });

  it('a signal sent from the body ticks the loop so the workspace around it re-reads; host page does not', async () => {
    detailReply = () => ({
      data: runDetail([{ ...step(), status: 'error', token: 'ERR' } as StepRowOut], {
        run: { status: 'failed', park_seq: 4 },
        admitted_signals: ['retry'],
      }),
      response: { status: 200 },
    });
    POST.mockResolvedValue({ data: {}, response: { status: 202 } });
    const tick = vi.spyOn(poll, 'forceTick');
    await mount();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: `Retry step ${BUILD}` }));
    });
    expect(POST).toHaveBeenCalledTimes(1);
    expect(tick).toHaveBeenCalledTimes(1);
    cleanup();
    tick.mockClear();
    await mount(RUN_ID, 'page');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: `Retry step ${BUILD}` }));
    });
    expect(POST).toHaveBeenCalledTimes(2);
    expect(tick).not.toHaveBeenCalled();
  });

  it('a read in flight when the main area swaps to another run is dropped (keyed remount)', async () => {
    let release: (value: unknown) => void = () => undefined;
    const view = render(createElement(RunPage, { key: RUN_ID, runId: RUN_ID, host: 'workspace' }));
    await screen.findByTestId('run-page');
    GET.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await act(async () => {
      poll.forceTick();
    });
    await act(async () => {
      view.rerender(createElement(RunPage, { key: OTHER, runId: OTHER, host: 'workspace' }));
    });
    const before = GET.mock.calls.length;
    await act(async () => {
      release({ data: runDetail([], { run: { status: 'running' } }), response: { status: 200 } });
    });
    const reads = GET.mock.calls.slice(before) as [string, { params?: { path?: unknown } }][];
    expect(
      reads.some(([, opts]) => JSON.stringify(opts?.params?.path ?? {}).includes(RUN_ID)),
    ).toBe(false);
  });

  it('host workspace has no Cancel run…, state reason or cost figure; host page has all three', async () => {
    await mount();
    expect(screen.queryByRole('button', { name: 'Cancel run…' })).toBeNull();
    expect(screen.queryByTestId('state-reason')).toBeNull();
    expect(screen.queryByTestId('figure-cost')).toBeNull();
    cleanup();
    await mount(RUN_ID, 'page');
    expect(screen.getByRole('button', { name: 'Cancel run…' })).toBeTruthy();
    expect(screen.getByTestId('state-reason')).toBeTruthy();
    expect(await screen.findByTestId('figure-cost')).toBeTruthy();
    expect(screen.getByTestId('run-page').getAttribute('data-host')).toBe('page');
  });
});

describe('useLeftHost', () => {
  it('is the hook the body registers its left pane with', () => {
    expect(typeof useLeftHost).toBe('function');
  });
});
