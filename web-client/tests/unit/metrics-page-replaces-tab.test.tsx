// @vitest-environment jsdom
/**
 * The old Metrics tab's behaviours, asserted on the metrics page (orchestrator-ui-rebuild 5-3,
 * 2026-12-15: metrics on their own page, AC-2.2, AC-5.1). Replaces `panel-metrics.test.tsx` and
 * `run-metrics-tab.test.ts`, deleted with `PanelMetrics` and `MetricsTab`: the arrival query
 * (`view`, `metrics`, `v`, `recalculate=1`), a `v` the run lacks or the latest settling on the
 * latest, Recalculate behind ⋯, the harness figure that differs, the toggles, the scope table,
 * hint and drawer across a poll, and the live, queued, no-version and failed-read states.
 * Removed with the tab: its second-mount memory (a page is mounted once per visit).
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import MetricsDepth from '../../src/components/metrics-page/MetricsDepth';
import OriginDrawer from '../../src/components/metrics/OriginDrawer';
import RunMetricsPage from '../../src/islands/RunMetricsPage';
import { resetCatalogue } from '../../src/stores/catalogue';
import { $metricsTab, initMetricsTab } from '../../src/stores/metrics-tab';
import { $openHint, $originTarget, closeHint, closeOrigin } from '../../src/stores/metric-ui';
import { $poll, stopPolling } from '../../src/stores/poll';
import type { RunAnalysisState } from '../../src/stores/run-analysis';
import { $runMetrics, resetRunMetrics, type RunMetricsState } from '../../src/stores/run-metrics';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { entry, value, version, type MetricValue } from './metrics-fixtures';
import { detailOf, glanceOf, seedCatalogue } from './run-metrics-fixtures';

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

function serve(versions: number[], items: MetricValue[] = []): void {
  GET.mockImplementation((path: string, init?: { params?: { query?: { v?: number } } }) => {
    const ok = (data: unknown) => Promise.resolve({ data, response: { status: 200 } });
    if (path === '/runs/{run_id}/detail') return ok(runDetail([], { run: { status } }));
    if (path === '/runs/{run_id}/metrics/versions') {
      return ok({ items: versions.map((n) => version(n)) });
    }
    if (path === '/runs/{run_id}/metrics') {
      const latest = versions.length ? Math.max(...versions) : null;
      const v = init?.params?.query?.v ?? latest;
      return ok({ items, latest, run_id: RUN_ID, values_so_far: status === 'running', version: v });
    }
    if (path === '/metrics/catalogue') {
      return ok({ items: [entry('cost.gateway'), entry('cost.harness')] });
    }
    if (path === '/runs/{run_id}/analysis') return ok({ items: [], step_entries: [] });
    if (path === '/runs/{run_id}/metrics/calculations/{n}') return ok(CALC);
    return ok({ items: [] });
  });
}

const arrive = (search: string) =>
  window.history.replaceState(null, '', `/runs/${RUN_ID}/metrics${search}`);
const page = () => render(createElement(RunMetricsPage, { runId: RUN_ID }));
const metricsQueries = (): (number | undefined)[] =>
  GET.mock.calls
    .filter(([p]) => p === '/runs/{run_id}/metrics')
    .map(([, i]) => i?.params?.query?.v);
const head = () => screen.getByTestId('mp-head').textContent ?? '';
const more = () => fireEvent.click(screen.getByRole('button', { name: 'more' }));

beforeEach(() => {
  status = 'done';
  $metricsTab.set({ runId: '', view: 'table', set: 'headline', expanded: [] });
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
  resetCatalogue();
  closeHint();
  closeOrigin();
  GET.mockReset();
  POST.mockReset();
  window.history.replaceState(null, '', '/');
});

describe('arrival on the page', () => {
  it('honours view=chart, metrics=all and v=2', async () => {
    serve([1, 2, 3]);
    arrive('?view=chart&metrics=all&v=2');
    page();
    await waitFor(() => expect($runMetrics.get().selected).toBe(2));
    expect(metricsQueries()).toContain(2);
    expect($metricsTab.get()).toMatchObject({ runId: RUN_ID, view: 'chart', set: 'all' });
    expect(screen.getByRole('button', { name: 'CHART' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'ALL METRICS' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('reads ?v=1 and shows that calculation, the URL left as it arrived', async () => {
    serve([1, 2]);
    arrive('?v=1&keep=yes');
    page();
    await waitFor(() => expect(head()).toContain('calculation 1 ·'));
    expect(window.location.search).toBe('?v=1&keep=yes');
    expect(screen.queryByTestId('mp-missing-version')).toBeNull();
  });

  it('settles a ?v= naming the latest on following the latest', async () => {
    serve([1, 2]);
    arrive('?v=2');
    page();
    await waitFor(() => expect($runMetrics.get().versions.length).toBe(2));
    await waitFor(() => expect($runMetrics.get().selected).toBeNull());
  });

  it('settles a ?v= the run lacks on the latest and says it does not exist', async () => {
    serve([1, 2, 3]);
    arrive('?v=9');
    page();
    await waitFor(() => expect($runMetrics.get().selected).toBeNull());
    await act(async () => {});
    expect(metricsQueries().at(-1)).toBeUndefined();
    await waitFor(() => expect(head()).toContain('calculation 3 ·'));
    expect(screen.getByTestId('mp-missing-version').textContent).toBe(
      'calculation 9 does not exist',
    );
  });

  it('a ?v= on a run with no calculation reads the run and says it does not exist', async () => {
    serve([]);
    const served = GET.getMockImplementation()!;
    // the API answers 404 for a version it does not store
    GET.mockImplementation((path: string, init?: { params?: { query?: { v?: number } } }) =>
      path === '/runs/{run_id}/metrics' && init?.params?.query?.v !== undefined
        ? Promise.resolve({ data: undefined, response: { status: 404 } })
        : served(path, init),
    );
    arrive('?v=3');
    page();
    await waitFor(() => expect($runMetrics.get().selected).toBeNull());
    await waitFor(() => expect($runMetrics.get().status).toBe('ready'));
    expect(metricsQueries().at(-1)).toBeUndefined();
    expect(screen.getByTestId('mp-missing-version').textContent).toBe(
      'calculation 3 does not exist',
    );
  });

  it('an ended run with no calculation has no Earlier calculations', async () => {
    serve([]);
    arrive('');
    page();
    await waitFor(() => expect(head()).toContain('calculation · not recorded'));
    more();
    expect(screen.queryByText('Earlier calculations')).toBeNull();
  });

  it('Earlier calculations selects a version', async () => {
    serve([1, 2]);
    arrive('?v=1');
    page();
    await waitFor(() => expect(head()).toContain('calculation 1 ·'));
    more();
    fireEvent.click(screen.getByRole('button', { name: 'v2 latest' }));
    await waitFor(() => expect(head()).toContain('calculation 2 ·'));
  });
});

describe('Recalculate behind ⋯', () => {
  it('?recalculate=1 opens the confirmation once; ⋯ opened again shows it closed', async () => {
    serve([1]);
    arrive('?recalculate=1');
    const view = page();
    await waitFor(() => expect(screen.getByTestId('wf-confirm-recalculate-line')).toBeTruthy());
    view.rerender(createElement(RunMetricsPage, { runId: RUN_ID }));
    expect(screen.getByTestId('wf-confirm-recalculate-line')).toBeTruthy();
    more();
    more();
    expect(screen.queryByTestId('wf-confirm-recalculate-line')).toBeNull();
    expect(screen.getByTestId('wf-signal-recalculate')).toBeTruthy();
  });

  it('a running run offers no Recalculate', async () => {
    status = 'running';
    serve([]);
    arrive('');
    page();
    await waitFor(() => expect(head()).toContain('values so far'));
    more();
    expect(screen.queryByTestId('wf-signal-recalculate')).toBeNull();
  });

  it('confirming posts the calculation and ticks the poll', async () => {
    serve([1, 2]);
    POST.mockResolvedValue({ data: CALC, response: {} });
    arrive('?recalculate=1');
    page();
    await waitFor(() => expect(screen.getByTestId('wf-confirm-recalculate-yes')).toBeTruthy());
    const before = $poll.get();
    fireEvent.click(screen.getByTestId('wf-confirm-recalculate-yes'));
    await waitFor(() =>
      expect(POST).toHaveBeenCalledWith('/runs/{run_id}/metrics/calculate', {
        params: { path: { run_id: RUN_ID } },
      }),
    );
    await waitFor(() => expect($poll.get()).toBeGreaterThan(before));
    expect($runMetrics.get().calc?.state).toBe('queued');
  });
});

describe('the harness figure', () => {
  const run = (metric: string, num: string) =>
    value({ metric_id: metric, method_id: `${metric}@1`, value_num: num, scope_key: RUN_ID });

  it('shows both figures and "differs · why?" when they differ at cent precision', async () => {
    serve([1], [run('cost.gateway', '15.35'), run('cost.harness', '16.01')]);
    arrive('');
    page();
    await waitFor(() => expect(screen.getByText('differs · why?')).toBeTruthy());
    expect(screen.getByTestId('mp-box-row-cost.gateway').textContent).toContain('$15.35');
    expect(screen.getByTestId('mp-box-row-cost.harness').textContent).toContain('$16.01');
  });

  it('shows no chip when they agree at cent precision', async () => {
    serve([1], [run('cost.gateway', '15.351'), run('cost.harness', '15.349')]);
    arrive('');
    page();
    await waitFor(() => expect(screen.getByTestId('mp-box-row-cost.harness')).toBeTruthy());
    expect(screen.queryByText('differs · why?')).toBeNull();
  });
});

const v = (metric_id: string, over = {}) => value({ metric_id, value_num: '2', ...over });
const items = () => [
  v('cost.gateway'),
  v('cost.gateway', { scope_type: 'epic', scope_key: 'epics[0]' }),
  v('cost.gateway', { scope_type: 'story', scope_key: 'epics[0].stories[0]', scope_label: '1-1' }),
  v('tokens.input', { value_num: null, missing: 'not recorded', unit: 'tokens' }),
];
const IDLE: RunAnalysisState = {
  runId: '',
  version: null,
  status: 'idle',
  items: [],
  stepEntries: [],
  failed: null,
};

function depth(glance: RunMetricsState = glanceOf(), runStatus = 'done', failed = false) {
  const ui = (g: RunMetricsState) =>
    createElement(
      'div',
      null,
      createElement(MetricsDepth, {
        detail: detailOf(runStatus),
        glance: g,
        analysis: IDLE,
        failedAt: { metrics: failed ? new Date() : null, analysis: null },
        onRetryMetrics,
        onRetryAnalysis: () => undefined,
      }),
      createElement(OriginDrawer),
    );
  const out = render(ui(glance));
  return { again: (g: RunMetricsState) => out.rerender(ui(g)) };
}
const onRetryMetrics = vi.fn();
const withItems = (over: Partial<RunMetricsState['metrics'] & object> = {}) =>
  glanceOf({
    metrics: { items: items(), latest: 1, run_id: '1', values_so_far: false, version: 1, ...over },
  });

describe('the breakdowns one level down', () => {
  beforeEach(() => {
    seedCatalogue();
    initMetricsTab(String(Math.random()), { view: 'table', set: 'headline' });
  });

  it('shows the scope heads, a collapsed epic and the missing word', () => {
    depth(withItems());
    expect(screen.getByText('scope')).toBeTruthy();
    const caret = screen.getByRole('button', { name: 'expand epic 1' });
    expect(caret.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/story 1-1/)).toBeNull();
    expect(screen.getAllByText('not recorded').length).toBeGreaterThan(0);
    fireEvent.click(caret);
    expect(screen.getByText(/epic 1 · story 1-1/)).toBeTruthy();
  });

  it('keeps drawer, hint and expanded row across a poll', () => {
    const { again } = depth(withItems());
    fireEvent.click(screen.getByRole('button', { name: 'expand epic 1' }));
    fireEvent.click(screen.getAllByRole('button', { name: /^my run label of cost\.gateway/ })[0]!);
    const opened = $originTarget.get()?.value;
    expect(opened).toBeTruthy();
    fireEvent.click(
      screen.getAllByRole('button', { name: 'how label of tokens.input is calculated' })[0]!,
    );
    const hint = $openHint.get();
    expect(hint).not.toBeNull();
    again(withItems());
    expect($originTarget.get()?.value.scope_key).toBe(opened?.scope_key);
    expect($openHint.get()).toBe(hint);
    expect(
      screen.getByRole('button', { name: 'expand epic 1' }).getAttribute('aria-expanded'),
    ).toBe('true');
  });

  it('CHART draws the charts in place of the tables; TABLE brings them back', () => {
    depth(withItems());
    fireEvent.click(screen.getByRole('button', { name: 'CHART' }));
    expect(screen.getAllByRole('figure').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('wf-metrics-scope')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'TABLE' }));
    expect(screen.getByTestId('wf-metrics-scope')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ALL METRICS' }));
    expect($metricsTab.get().set).toBe('all');
  });

  it('states a live run', () => {
    depth(withItems({ latest: null, values_so_far: true, version: null }), 'running');
    expect(
      screen.getByText('Run running · values so far, stored as each attempt ends'),
    ).toBeTruthy();
  });

  it('states a queued run without a table', () => {
    depth(withItems(), 'queued');
    expect(screen.getByText('no attempts yet')).toBeTruthy();
    expect(screen.queryByTestId('wf-metrics-scope')).toBeNull();
  });

  it('names a failed metrics read and reads again on request', () => {
    depth(
      glanceOf({ status: 'failed', failed: { path: '/x', status: 500 }, metrics: null }),
      'done',
      true,
    );
    expect(screen.queryByTestId('wf-metrics-scope')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    expect(onRetryMetrics).toHaveBeenCalled();
  });

  it('lists every run metric by box with its source', () => {
    seedCatalogue([entry('tokens.input', { group: 'tokens', level: 'A', unit: 'tokens' })]);
    depth(
      glanceOf({
        metrics: {
          items: [v('tokens.input', { source: 'gateway', unit: 'tokens' })],
          latest: 1,
          run_id: '1',
          values_so_far: false,
          version: 1,
        },
      }),
    );
    const row = screen.getByTestId('mp-metric-tokens.input');
    expect(row.textContent).toContain('label of tokens.input');
    expect(row.textContent).toContain(' · gateway');
  });
});
