// @vitest-environment jsdom
/**
 * The run page island (orchestrator-ui-rebuild 2-1, AC4; ARCHITECTURE.md § 5 "Opened marks"):
 * only host `page` sends `opened=true`, on the first detail read of a navigation; both hosts
 * re-read on the one `$poll` loop.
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

import RunPage from '../../src/islands/RunPage';
import type { RunDetailOut } from '../../src/lib/run/detail';
import { forceTick, stopPolling } from '../../src/stores/poll';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

type Reply = { data?: unknown; error?: unknown; response: { status: number } };

let detail: RunDetailOut;
let detailReply: () => Reply;

const METRICS = {
  items: [
    {
      attempt_n: null,
      carried_from: null,
      method_id: 'cost.gateway@1',
      metric_id: 'cost.gateway',
      missing: null,
      model: null,
      origin: null,
      partial_m: null,
      partial_n: null,
      repository: null,
      role: null,
      scope_key: RUN_ID,
      scope_label: null,
      scope_type: 'run',
      source: null,
      unit: 'USD',
      value_num: '7.250000',
    },
  ],
  latest: 1,
  run_id: RUN_ID,
  values_so_far: true,
  version: 1,
};

function route(path: string): Promise<Reply> {
  if (path === '/runs/{run_id}/detail') return Promise.resolve(detailReply());
  if (path === '/runs/{run_id}/metrics/versions') {
    return Promise.resolve({ data: { items: [] }, response: { status: 200 } });
  }
  if (path === '/runs/{run_id}/metrics') {
    return Promise.resolve({ data: METRICS, response: { status: 200 } });
  }
  return Promise.resolve({ response: { status: 404 } });
}

beforeEach(() => {
  startTracking.mockReset();
  stopTracking.mockReset();
  GET.mockReset();
  POST.mockReset();
  GET.mockImplementation(route);
  detail = runDetail([]);
  detailReply = () => ({ data: detail, response: { status: 200 } });
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
});

const detailCalls = () => GET.mock.calls.filter(([path]) => path === '/runs/{run_id}/detail');
const metricsCalls = () => GET.mock.calls.filter(([path]) => path === '/runs/{run_id}/metrics');

async function mount(host: 'page' | 'workspace') {
  render(createElement(RunPage, { runId: RUN_ID, host }));
  await screen.findByTestId('run-page');
}

async function tick() {
  await act(async () => {
    forceTick();
  });
}

describe('the run page island', () => {
  it('AC4: host workspace never sends opened=true', async () => {
    await mount('workspace');
    await tick();
    await tick();
    expect(detailCalls().length).toBe(3);
    for (const [, init] of detailCalls()) expect(init.params.query?.opened).toBeUndefined();
  });

  it('AC4: host page sends opened=true on exactly the first detail read', async () => {
    await mount('page');
    await tick();
    await tick();
    const calls = detailCalls();
    expect(calls.length).toBe(3);
    expect(calls[0]![1].params.query).toEqual({ opened: true });
    expect(calls.slice(1).map(([, init]) => init.params.query)).toEqual([undefined, undefined]);
  });

  it('shows the gateway figure and re-reads metrics on each tick only while running', async () => {
    await mount('page');
    expect((await screen.findByTestId('figure-cost')).textContent).toContain('$7.25');
    expect(metricsCalls().length).toBe(1);
    await tick();
    expect(metricsCalls().length).toBe(2);
    detail = runDetail([], { run: { status: 'done' } });
    await tick();
    expect(metricsCalls().length).toBe(3);
    await tick();
    expect(metricsCalls().length).toBe(3);
  });

  it('carries the stop it answers on a retry', async () => {
    detail = runDetail([], {
      run: { status: 'failed', park_seq: 4 },
      admitted_signals: ['retry', 'cancel'],
    });
    POST.mockResolvedValue({ data: {}, response: { status: 202 } });
    await mount('page');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry step' }));
    });
    expect(POST.mock.calls[0]![1].body).toEqual({ kind: 'retry', stop: 4 });
  });

  it('names a refused signal and re-reads the run on a 409', async () => {
    detail = runDetail([], { admitted_signals: ['pause'] });
    POST.mockResolvedValue({
      error: { status: 409, title: 'conflict', detail: 'pause already requested' },
      response: { status: 409 },
    });
    await mount('page');
    const before = detailCalls().length;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'The signal was not recorded: pause already requested.',
    );
    expect(detailCalls().length).toBe(before + 1);
  });

  it('names the request when a signal cannot be sent', async () => {
    detail = runDetail([], { admitted_signals: ['pause'] });
    POST.mockRejectedValue(new Error('offline'));
    await mount('page');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    });
    expect(screen.getByRole('alert').textContent).toBe(
      `POST /api/runs/${RUN_ID}/signals → network error`,
    );
  });

  it('renders the failed-read readout for the frame and retries on request', async () => {
    detailReply = () => ({ error: { status: 500 }, response: { status: 500 } });
    render(createElement(RunPage, { runId: RUN_ID, host: 'page' }));
    expect((await screen.findByTestId('fetch-failed')).textContent).toContain(
      `/api/runs/${RUN_ID}/detail`,
    );
    detailReply = () => ({ data: detail, response: { status: 200 } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('fetch-retry'));
    });
    expect(screen.getByTestId('run-page')).toBeTruthy();
  });

  it('renders the failed-read readout when the detail read throws', async () => {
    GET.mockImplementation((path: string) =>
      path === '/runs/{run_id}/detail' ? Promise.reject(new Error('offline')) : route(path),
    );
    render(createElement(RunPage, { runId: RUN_ID, host: 'workspace' }));
    expect(await screen.findByTestId('fetch-failed')).toBeTruthy();
  });

  // Revised: orchestrator-ui-rebuild 2-2, 2026-12-13 (Operator answer, park 4) — the island
  // renders its own Now (`#now`), so the stand-in is gone and focus must land on the island's.
  it('Answer focuses Now when the page has one', async () => {
    detail = runDetail([], { run: { status: 'needs_you' }, admitted_signals: ['answer'] });
    // jsdom lays nothing out and has no `scrollIntoView`
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await mount('page');
    const now = screen.getByTestId('run-page').querySelector<HTMLElement>('#now')!;
    expect(now).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    expect(document.activeElement).toBe(now);
    expect(scroll).toHaveBeenCalled();
    // with another tab open the page has no Now, and Answer still does not throw
    fireEvent.click(screen.getByRole('tab', { name: 'Steps' }));
    expect(document.getElementById('now')).toBeNull();
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Answer' }))).not.toThrow();
  });

  // story 2-7, 2026-12-14 (BR-5, Operator ruling (5)): the old page's activity tracking moves here
  it('host page starts activity tracking for the run and stops it on unmount', async () => {
    render(createElement(RunPage, { runId: RUN_ID, host: 'page' }));
    await screen.findByTestId('run-page');
    expect(startTracking).toHaveBeenCalledWith(RUN_ID);
    expect(stopTracking).not.toHaveBeenCalled();
    cleanup();
    expect(stopTracking).toHaveBeenCalledTimes(1);
  });

  it('host workspace does not track activity', async () => {
    await mount('workspace');
    cleanup();
    expect(startTracking).not.toHaveBeenCalled();
    expect(stopTracking).not.toHaveBeenCalled();
  });
});
