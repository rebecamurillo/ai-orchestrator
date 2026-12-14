// @vitest-environment jsdom
/**
 * The run panel's Metrics tab, arrived at with its query (orchestrator-ui-rebuild story 2-7,
 * AC3, AC13; ARCHITECTURE.md UI-4, UI-9). Replaces `run-detail-metrics-url.test.ts` with the
 * island it tested (story 2-7, 2026-12-14): `?v=` read on arrival, a `?v=` naming the latest or
 * a missing version settling on "follow latest", `view` and `metrics` honoured, and the
 * Recalculate control the old header held, opened by `recalculate=1`.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import PanelMetrics from '../../src/components/run-page/PanelMetrics';
import { $metricsTab } from '../../src/stores/metrics-tab';
import { $poll, forceTick, stopPolling } from '../../src/stores/poll';
import { $runMetrics, loadRunMetrics, resetRunMetrics } from '../../src/stores/run-metrics';
import { resetCatalogue } from '../../src/stores/catalogue';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { value, version } from './metrics-fixtures';

type RunStatus = NonNullable<NonNullable<Parameters<typeof runDetail>[1]>['run']>['status'];

let calcState = 'running';

const calc = (state: string) => ({
  state,
  target_n: 3,
  queued_at: '2026-12-14T10:00:00Z',
  started_at: '2026-12-14T10:00:01Z',
  ended_at: null,
  output: '',
});

function serve(versions: number[], items: unknown[] = []): void {
  GET.mockImplementation((path: string, init?: { params?: { query?: { v?: number } } }) => {
    if (path === '/runs/{run_id}/metrics/versions') {
      return Promise.resolve({ data: { items: versions.map((n) => version(n)) }, response: {} });
    }
    if (path === '/runs/{run_id}/metrics') {
      const latest = versions.length ? Math.max(...versions) : null;
      const v = init?.params?.query?.v ?? latest;
      return Promise.resolve({
        data: { items, latest, run_id: RUN_ID, values_so_far: false, version: v },
        response: {},
      });
    }
    if (path === '/runs/{run_id}/metrics/calculations/{n}') {
      return Promise.resolve({ data: calc(calcState), response: {} });
    }
    return Promise.resolve({ data: { entries: {}, items: [] }, response: {} });
  });
}

function arrive(search: string): void {
  window.history.replaceState(null, '', `/runs/${RUN_ID}${search}`);
}

const metricsQueries = (): (number | undefined)[] =>
  GET.mock.calls
    .filter(([p]) => p === '/runs/{run_id}/metrics')
    .map(([, init]) => init?.params?.query?.v);

async function mount(status: RunStatus) {
  await loadRunMetrics(RUN_ID);
  return render(
    createElement(PanelMetrics, { runId: RUN_ID, detail: runDetail([], { run: { status } }) }),
  );
}

beforeEach(() => {
  calcState = 'running';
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

describe('PanelMetrics arrival', () => {
  it('honours view=chart, metrics=all and v=2', async () => {
    serve([1, 2, 3]);
    arrive('?tab=metrics&view=chart&metrics=all&v=2');
    await mount('done');

    expect($metricsTab.get()).toMatchObject({ runId: RUN_ID, view: 'chart', set: 'all' });
    await waitFor(() => expect($runMetrics.get().selected).toBe(2));
    expect(metricsQueries().at(-1)).toBe(2);
    expect(screen.getByRole('button', { name: 'CHART' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'ALL METRICS' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('reads ?v=1 and shows that version, the URL left as it arrived', async () => {
    serve([1, 2]);
    arrive('?tab=metrics&v=1&keep=yes');
    await mount('done');

    await waitFor(() =>
      expect(screen.getByTestId('wf-metrics-head').textContent).toContain(
        'showing v1 of 2 · latest is v2',
      ),
    );
    expect(window.location.search).toBe('?tab=metrics&v=1&keep=yes');
  });

  it('settles a ?v= naming the latest version on following the latest', async () => {
    serve([1, 2]);
    arrive('?tab=metrics&v=2');
    await mount('done');

    await waitFor(() => expect($runMetrics.get().versions.length).toBe(2));
    await waitFor(() => expect($runMetrics.get().selected).toBeNull());
  });

  it('settles a ?v= the run does not have on following the latest', async () => {
    serve([1, 2]);
    arrive('?tab=metrics&v=99');
    await mount('done');

    await waitFor(() => expect($runMetrics.get().selected).toBeNull());
    await act(async () => {});
    expect(metricsQueries().at(-1)).toBeUndefined();
  });

  it('a second mount for the same run keeps the view the operator chose', async () => {
    serve([1]);
    arrive('?tab=metrics&view=chart');
    const first = await mount('done');
    fireEvent.click(screen.getByRole('button', { name: 'TABLE' }));
    first.unmount();
    render(
      createElement(PanelMetrics, {
        runId: RUN_ID,
        detail: runDetail([], { run: { status: 'done' } }),
      }),
    );

    expect($metricsTab.get().view).toBe('table');
  });
});

describe('PanelMetrics Recalculate', () => {
  it('?recalculate=1 on an ended run opens the confirmation', async () => {
    serve([1]);
    arrive('?tab=metrics&recalculate=1');
    await mount('done');

    expect(screen.getByTestId('wf-confirm-recalculate-line')).toBeTruthy();
  });

  it('without recalculate=1 shows the closed control; a running run shows none', async () => {
    serve([1]);
    arrive('?tab=metrics');
    const view = await mount('done');
    expect(screen.queryByTestId('wf-confirm-recalculate-line')).toBeNull();
    expect(screen.getByTestId('wf-signal-recalculate')).toBeTruthy();
    view.unmount();

    await mount('running');
    expect(screen.queryByTestId('wf-signal-recalculate')).toBeNull();
  });

  it('confirming posts the calculation and ticks the poll; the island polls it', async () => {
    serve([1, 2]);
    POST.mockResolvedValue({ data: calc('queued'), response: {} });
    arrive('?tab=metrics&recalculate=1');
    await mount('done');
    const before = $poll.get();

    fireEvent.click(screen.getByTestId('wf-confirm-recalculate-yes'));

    await waitFor(() =>
      expect(POST).toHaveBeenCalledWith('/runs/{run_id}/metrics/calculate', {
        params: { path: { run_id: RUN_ID } },
      }),
    );
    await waitFor(() => expect($poll.get()).toBeGreaterThan(before));
    expect($runMetrics.get().calc?.state).toBe('queued');
    // polling lives in RunPage so it runs whatever tab is open (run-page-island.test.tsx)
    await act(async () => forceTick());
    expect(GET.mock.calls.some(([p]) => p === '/runs/{run_id}/metrics/calculations/{n}')).toBe(
      false,
    );
  });
});

// Operator answer, story 2-7 park 7 (2026-12-14): the old cost block's glance and figures-differ
// card go in the panel's Metrics tab (BR-6 interim, until the metrics page)
describe('PanelMetrics cost glance (story 2-7)', () => {
  const run = (metric: string, num: string) =>
    value({ metric_id: metric, method_id: `${metric}@1`, value_num: num, scope_key: RUN_ID });

  it('shows both figures and the figures-differ card when they differ at cent precision', async () => {
    serve([1], [run('cost.gateway', '15.35'), run('cost.harness', '16.01')]);
    arrive('?tab=metrics');
    await mount('done');

    expect(screen.getByTestId('wf-glance').textContent).toContain('GATEWAY');
    expect(screen.getByTestId('wf-figures-differ').textContent).toContain(
      'gateway $15.35 · harness $16.01 · harness is $0.66 higher (4.3 %)',
    );
  });

  it('shows no card when the figures agree at cent precision', async () => {
    serve([1], [run('cost.gateway', '15.351'), run('cost.harness', '15.349')]);
    arrive('?tab=metrics');
    await mount('done');

    expect(screen.getByTestId('wf-glance')).toBeTruthy();
    expect(screen.queryByTestId('wf-figures-differ')).toBeNull();
  });
});
