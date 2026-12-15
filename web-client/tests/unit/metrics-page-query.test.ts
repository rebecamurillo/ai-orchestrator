// @vitest-environment jsdom
/**
 * The metrics page island arrived at with its query (orchestrator-ui-rebuild 5-1, 2026-12-15;
 * AC4): `recalculate=1` opens the Recalculate confirmation behind ⋯ on an ended run, and
 * `v=2&view=chart` reads version 2 and shows it in chart view, as the Metrics tab honours them.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import RunMetricsPage from '../../src/islands/RunMetricsPage';
import { $metricsTab } from '../../src/stores/metrics-tab';
import { $poll, forceTick, stopPolling } from '../../src/stores/poll';
import { $runMetrics, resetRunMetrics } from '../../src/stores/run-metrics';
import { resetCatalogue } from '../../src/stores/catalogue';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { version } from './metrics-fixtures';

type RunStatus = NonNullable<NonNullable<Parameters<typeof runDetail>[1]>['run']>['status'];

const CALC = {
  state: 'queued',
  target_n: 2,
  queued_at: '2026-12-15T10:00:00Z',
  started_at: null,
  ended_at: null,
  output: '',
};

let status: RunStatus = 'done';
let detailFails = false;

function serve(versions: number[]): void {
  GET.mockImplementation(
    (path: string, init?: { params?: { query?: { v?: number; opened?: boolean } } }) => {
      if (path === '/runs/{run_id}/detail') {
        if (detailFails)
          return Promise.resolve({ data: undefined, error: {}, response: { status: 500 } });
        return Promise.resolve({ data: runDetail([], { run: { status } }), response: {} });
      }
      if (path === '/runs/{run_id}/metrics/versions') {
        return Promise.resolve({ data: { items: versions.map((n) => version(n)) }, response: {} });
      }
      if (path === '/runs/{run_id}/metrics') {
        const latest = versions.length ? Math.max(...versions) : null;
        const v = init?.params?.query?.v ?? latest;
        return Promise.resolve({
          data: {
            items: [],
            latest,
            run_id: RUN_ID,
            values_so_far: status === 'running',
            version: v,
          },
          response: {},
        });
      }
      if (path === '/runs/{run_id}/metrics/calculations/{n}') {
        return Promise.resolve({ data: CALC, response: {} });
      }
      if (path === '/runs/{run_id}/analysis') {
        return Promise.resolve({ data: { items: [], step_entries: [] }, response: {} });
      }
      return Promise.resolve({ data: { items: [] }, response: {} });
    },
  );
}

function arrive(search: string): void {
  window.history.replaceState(null, '', `/runs/${RUN_ID}/metrics${search}`);
}

const calls = (p: string) => GET.mock.calls.filter(([path]) => path === p);

beforeEach(() => {
  status = 'done';
  detailFails = false;
  $metricsTab.set({ runId: '', view: 'table', set: 'headline', expanded: [] });
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
  resetCatalogue();
  GET.mockReset();
  POST.mockReset();
  window.history.replaceState(null, '', '/');
});

describe('RunMetricsPage arrival (AC4)', () => {
  it('?recalculate=1 on an ended run opens the Recalculate confirmation', async () => {
    serve([1]);
    arrive('?recalculate=1');
    render(createElement(RunMetricsPage, { runId: RUN_ID }));

    await waitFor(() =>
      expect(screen.getByTestId('wf-confirm-recalculate-line').textContent).toBe(
        'runs the calculation again; writes result version 2; earlier versions stay',
      ),
    );
    expect(screen.getByRole('button', { name: 'more' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('?v=2&view=chart reads version 2 and shows it in chart view', async () => {
    serve([1, 2, 3]);
    arrive('?v=2&view=chart&metrics=all');
    render(createElement(RunMetricsPage, { runId: RUN_ID }));

    await waitFor(() =>
      expect(calls('/runs/{run_id}/metrics').some(([, i]) => i?.params?.query?.v === 2)).toBe(true),
    );
    expect($metricsTab.get()).toMatchObject({ runId: RUN_ID, view: 'chart', set: 'all' });
    await waitFor(() => expect(screen.getByTestId('wf-metrics-charts')).toBeTruthy());
    expect($runMetrics.get().selected).toBe(2);
    await waitFor(() =>
      expect(calls('/runs/{run_id}/analysis').some(([, i]) => i?.params?.query?.v === 2)).toBe(
        true,
      ),
    );
    expect(screen.getByTestId('mp-head').textContent).toContain('calculation 2 ·');
    // only the run page records a visit
    expect(calls('/runs/{run_id}/detail').every(([, i]) => i?.params?.query === undefined)).toBe(
      true,
    );
  });

  it('without a query nothing opens; Export turns the lower level to chart view', async () => {
    serve([1]);
    arrive('');
    render(createElement(RunMetricsPage, { runId: RUN_ID }));

    await waitFor(() => expect(screen.getByTestId('metrics-page')).toBeTruthy());
    expect(screen.queryByTestId('wf-confirm-recalculate-line')).toBeNull();
    expect($metricsTab.get().view).toBe('table');
    fireEvent.click(screen.getByRole('button', { name: 'more' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect($metricsTab.get().view).toBe('chart');
  });

  it('confirming Recalculate posts the calculation and ticks the poll', async () => {
    serve([1]);
    POST.mockResolvedValue({ data: CALC, response: {} });
    arrive('?recalculate=1');
    render(createElement(RunMetricsPage, { runId: RUN_ID }));
    await waitFor(() => expect(screen.getByTestId('wf-confirm-recalculate-yes')).toBeTruthy());
    const before = $poll.get();

    fireEvent.click(screen.getByTestId('wf-confirm-recalculate-yes'));

    await waitFor(() =>
      expect(POST).toHaveBeenCalledWith('/runs/{run_id}/metrics/calculate', {
        params: { path: { run_id: RUN_ID } },
      }),
    );
    await waitFor(() => expect($poll.get()).toBeGreaterThan(before));
    await waitFor(() =>
      expect(calls('/runs/{run_id}/metrics/calculations/{n}').length).toBeGreaterThan(0),
    );
  });

  it('a running run re-reads detail and metrics on each tick and shows values so far', async () => {
    status = 'running';
    serve([]);
    arrive('');
    render(createElement(RunMetricsPage, { runId: RUN_ID }));
    await waitFor(() =>
      expect(screen.getByTestId('mp-head').textContent).toContain('values so far'),
    );
    const details = calls('/runs/{run_id}/detail').length;
    const metrics = calls('/runs/{run_id}/metrics').length;

    await act(async () => forceTick());

    await waitFor(() => expect(calls('/runs/{run_id}/detail').length).toBeGreaterThan(details));
    await waitFor(() => expect(calls('/runs/{run_id}/metrics').length).toBeGreaterThan(metrics));
    expect(screen.getByTestId('mp-review').textContent).toContain('measured when the run ends');
    expect(calls('/runs/{run_id}/analysis')).toHaveLength(0);
  });

  it('a failed detail read names its request', async () => {
    detailFails = true;
    serve([1]);
    arrive('');
    render(createElement(RunMetricsPage, { runId: RUN_ID }));
    await waitFor(() => expect(screen.getByText(/runs\/.*\/detail/)).toBeTruthy());
  });
});
