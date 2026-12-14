// @vitest-environment jsdom
/**
 * A metric recalculation is polled by the run page island on each `$poll` tick, whatever panel
 * tab is open, as the old run page did (orchestrator-ui-rebuild story 2-7, AC13, BR-5): a
 * calculation polled only while the Metrics tab is mounted would hold the fast poll for good.
 */
import { createElement } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));
vi.mock('../../src/stores/activity', () => ({ startTracking: vi.fn(), stopTracking: vi.fn() }));

import RunPage from '../../src/islands/RunPage';
import { forceTick, stopPolling } from '../../src/stores/poll';
import { $runMetrics, resetRunMetrics } from '../../src/stores/run-metrics';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

const CALCULATION = '/runs/{run_id}/metrics/calculations/{n}';
let calcState: 'running' | 'done' = 'running';

const calc = (state: 'queued' | 'running' | 'done' | 'failed') => ({
  id: '0193a000-0000-7000-8000-0000000000ca',
  run_id: RUN_ID,
  entry_point: ['manual' as const],
  state,
  target_n: 2,
  queued_at: '2026-12-14T10:00:00Z',
  started_at: '2026-12-14T10:00:01Z',
  ended_at: null,
  output: '',
});

function route(path: string): Promise<unknown> {
  if (path === '/runs/{run_id}/detail') {
    return Promise.resolve({
      data: runDetail([], { run: { status: 'done' } }),
      response: { status: 200 },
    });
  }
  if (path === CALCULATION) return Promise.resolve({ data: calc(calcState), response: {} });
  if (path === '/runs/{run_id}/metrics/versions') {
    return Promise.resolve({ data: { items: [] }, response: { status: 200 } });
  }
  return Promise.resolve({ response: { status: 404 } });
}

const calculationReads = () => GET.mock.calls.filter(([path]) => path === CALCULATION).length;

async function mount() {
  render(createElement(RunPage, { runId: RUN_ID, host: 'page' }));
  await screen.findByTestId('run-page');
}

async function tick() {
  await act(async () => {
    forceTick();
  });
}

beforeEach(() => {
  calcState = 'running';
  GET.mockReset();
  GET.mockImplementation(route);
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
});

describe('the run page island polls a recalculation', () => {
  it('on each tick while it runs, with the Metrics tab closed, until it is done', async () => {
    await mount();
    expect(screen.queryByTestId('wf-metrics')).toBeNull();
    $runMetrics.set({ ...$runMetrics.get(), calc: calc('running') });

    await tick();
    expect(calculationReads()).toBe(1);

    calcState = 'done';
    await tick();
    await waitFor(() => expect($runMetrics.get().calc).toBeNull());
    expect(calculationReads()).toBe(2);

    await tick();
    expect(calculationReads()).toBe(2);
  });

  it('reads no calculation on a tick when none is in flight', async () => {
    await mount();
    await tick();
    expect(calculationReads()).toBe(0);
  });
});
