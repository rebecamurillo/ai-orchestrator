// @vitest-environment jsdom
/**
 * The run page's headline figures (orchestrator-ui-rebuild 2-1, AC6, AC11, AC12): cost is the
 * run-scope `cost.gateway` value and duration the run-scope `time.wall` value of
 * `GET /runs/{id}/metrics`, taken only through `src/lib/run/headline-figures.ts`.
 */
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { components } from '../../src/api/schema';
import HeadlineBoxes from '../../src/components/metrics-page/HeadlineBoxes';
import MetricsFigures from '../../src/components/metrics-page/MetricsFigures';
import HeadlineFigures from '../../src/components/run-page/HeadlineFigures';
import { compareMoney } from '../../src/lib/money';
import {
  harnessDiffers,
  headlineFigures,
  metricsHref,
  progressFigure,
  waitingCount,
} from '../../src/lib/run/headline-figures';
import { $catalogue, resetCatalogue } from '../../src/stores/catalogue';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { entry } from './metrics-fixtures';

type MetricValueOut = components['schemas']['MetricValueOut'];
type StepRowOut = components['schemas']['StepRowOut'];

afterEach(cleanup);

function value(
  metricId: string,
  over: Partial<MetricValueOut> = {},
  unit = metricId.startsWith('cost.') ? 'USD' : 'seconds',
): MetricValueOut {
  return {
    attempt_n: null,
    carried_from: null,
    method_id: `${metricId}@1`,
    metric_id: metricId,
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
    unit,
    value_num: null,
    ...over,
  };
}

function step(path: string, status: string): StepRowOut {
  return {
    attempts: 1,
    gate: 'none',
    kind: 'agent',
    label: path,
    latest: null,
    path,
    reason: null,
    seq: 1,
    status,
    token: 'RUN',
  };
}

describe('headline figures', () => {
  it('gateway figure through headline-figures, not recorded when missing', () => {
    // the detail's own spend and wall clock differ from the metrics: the metrics win
    const detail = runDetail([], {
      cost: {
        spent_usd: '99.99',
        budget_usd: '1000.00',
        tokens_in: 0,
        tokens_out: 0,
        wall_clock_seconds: 99_999,
        active_seconds: 0,
        provisional: false,
        trace_url: null,
      },
    });
    const items = [
      value('cost.gateway', { value_num: '12.345000' }),
      value('cost.gateway', { value_num: '1.00', scope_type: 'story', scope_key: 's1' }),
      value('cost.harness', { value_num: '50.00' }),
      value('time.wall', { value_num: '3720' }),
    ];
    const figures = headlineFigures(items, detail.run.budget_usd);
    expect(figures.cost.text).toBe('$12.35');
    expect(figures.cost.recorded).toBe(true);
    expect(figures.cost.partial).toBeNull();
    expect(figures.cost.cents).toBe(1235n);
    expect(figures.origin).toBe('measured at the gateway');
    expect(figures.duration).toBe('1h 02m');
    expect(figures.budgetText).toBe('of $15.00 budget');
    expect(headlineFigures(items, '1000').budgetText).toBe('of $1,000.00 budget');
    expect(figures.overBudget).toBe(false);

    for (const missing of [[], [value('cost.gateway', { missing: 'not reported' })]]) {
      const none = headlineFigures(missing, null);
      expect(none.cost.text).toBe('not recorded');
      expect(none.cost.recorded).toBe(false);
      expect(none.cost.cents).toBeNull();
      expect(none.budgetText).toBeNull();
      expect(none.duration).toBe('—');
    }

    const loading = headlineFigures(null, '15.00');
    expect(loading.cost.text).toBe('—');
    expect(loading.duration).toBe('—');

    render(createElement(HeadlineFigures, { runId: RUN_ID, detail, items }));
    const cost = screen.getByTestId('figure-cost');
    expect(cost.textContent).toContain('$12.35');
    expect(cost.textContent).not.toContain('99.99');
    expect(cost.textContent).toContain('of $15.00 budget');
    expect(cost.textContent).toContain('measured at the gateway');
    expect(screen.getByTestId('figure-duration').textContent).toContain('1h 02m');
    // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
    expect(screen.getByRole('link', { name: 'All metrics ›' }).getAttribute('href')).toBe(
      `/runs/${RUN_ID}/metrics`,
    );
    expect(metricsHref(RUN_ID)).toBe(`/runs/${RUN_ID}/metrics`);

    cleanup();
    render(createElement(HeadlineFigures, { runId: RUN_ID, detail, items: [] }));
    expect(screen.getByTestId('figure-cost').textContent).toContain('not recorded');
  });

  it('partial and differently formatted amounts', () => {
    const items = [
      value('cost.gateway', {
        value_num: '12.500000',
        missing: 'partial',
        partial_n: 3,
        partial_m: 4,
      }),
    ];
    const figures = headlineFigures(items, '12.50');
    expect(figures.cost.text).toBe('$12.50');
    expect(figures.cost.partial).toBe('3 of 4 attempts');
    expect(figures.cost.recorded).toBe(true);
    expect(compareMoney('12.500000', '12.50')).toBe(0);
    expect(figures.overBudget).toBe(false);
    expect(headlineFigures(items, '12.49').overBudget).toBe(true);

    const partialNoFigure = [value('cost.gateway', { missing: 'partial', partial_n: 0 })];
    expect(headlineFigures(partialNoFigure, null).cost.text).toBe('not recorded');

    render(createElement(HeadlineFigures, { runId: RUN_ID, detail: runDetail([]), items }));
    const cost = screen.getByTestId('figure-cost').textContent ?? '';
    expect(cost).toContain('$12.50');
    expect(cost).toContain('3 of 4 attempts');
    expect(cost).not.toContain('not recorded');
  });

  it('running duration may differ by read time', () => {
    // An ended run: time.wall is final and is what the headline shows.
    const ended = headlineFigures([value('time.wall', { value_num: '90' })], null);
    expect(ended.duration).toBe('0h 01m');
    // A running run: time.wall is a value so far, read on this tick. The detail's
    // wall_clock_seconds is a second read taken at another instant, so the two may differ by
    // the time between the two reads; the headline shows time.wall regardless.
    const detail = runDetail([], { run: { status: 'running' } });
    expect(detail.cost.wall_clock_seconds).toBe(90);
    const running = headlineFigures([value('time.wall', { value_num: '150' })], null);
    expect(running.duration).toBe('0h 02m');
    expect(headlineFigures([value('time.wall')], null).duration).toBe('—');
  });

  it('counts stories or steps done and steps waiting on you', () => {
    const steps = [
      step('a', 'done'),
      step('b', 'blocked'),
      step('c', 'checkpoint'),
      step('d', 'planned'),
    ];
    const noSummary = runDetail(steps);
    expect(progressFigure(noSummary)).toEqual({ text: '1 of 4', noun: 'steps done' });
    expect(waitingCount(noSummary)).toBe(2);
    const withProgress = runDetail(steps, {
      summary: {
        links: [],
        skipped: [],
        progress: {
          epics_done: null,
          epics_total: null,
          links: 0,
          stories_done: 3,
          stories_total: 5,
        },
      },
    });
    expect(progressFigure(withProgress)).toEqual({ text: '3 of 5', noun: 'stories done' });

    render(createElement(HeadlineFigures, { runId: RUN_ID, detail: withProgress, items: null }));
    expect(screen.getByTestId('figure-progress').textContent).toContain('3 of 5');
    expect(screen.getByTestId('figure-waiting').textContent).toContain('2');
  });
  // orchestrator-ui-rebuild 5-1, 2026-12-15 (AC6): the metrics page takes its figures from
  // the same module as the run page
  it('metrics page headline uses the same source', () => {
    const detail = runDetail([], {
      cost: {
        spent_usd: '99.99',
        budget_usd: '15.00',
        tokens_in: 0,
        tokens_out: 0,
        wall_clock_seconds: 99_999,
        active_seconds: 0,
        provisional: false,
        trace_url: null,
      },
    });
    const noGateway = [value('time.wall', { value_num: '3720' })];
    render(createElement(MetricsFigures, { detail, items: noGateway }));
    expect(screen.getByTestId('figure-cost').textContent).toContain('not recorded');
    expect(screen.getByTestId('figure-cost').textContent).not.toContain('99.99');
    cleanup();

    const items = [value('cost.gateway', { value_num: '12.345000' }), ...noGateway];
    const figures = headlineFigures(items, detail.run.budget_usd);
    render(createElement(MetricsFigures, { detail, items }));
    const cost = screen.getByTestId('figure-cost').textContent ?? '';
    expect(cost).toContain(figures.cost.text);
    expect(cost).toContain('$12.35');
    expect(cost).not.toContain('99.99');
    expect(cost).toContain(figures.budgetText!);
    expect(screen.getByTestId('figure-duration').textContent).toContain(figures.duration);
    expect(screen.getByTestId('figure-duration').textContent).toContain('1h 02m');
    cleanup();

    $catalogue.set({
      status: 'ready',
      entries: { 'cost.gateway': entry('cost.gateway'), 'cost.harness': entry('cost.harness') },
    });
    const ctx = {
      runLabel: 'r',
      versions: [],
      selected: null,
      latest: null,
      items,
      subscription: false,
    };
    render(createElement(HeadlineBoxes, { status: 'done', items, ctx }));
    expect(screen.queryByText('differs · why?')).toBeNull();
    expect(harnessDiffers(items)).toBe(false);
    expect(harnessDiffers([...items, value('cost.harness', { missing: 'not reported' })])).toBe(
      false,
    );
    expect(harnessDiffers([...items, value('cost.harness', { value_num: '12.35' })])).toBe(false);
    expect(harnessDiffers([...items, value('cost.harness', { value_num: '12.36' })])).toBe(true);
    resetCatalogue();
  });

  // orchestrator-ui-rebuild 5-1, 2026-12-15 (AC8): the 2-1 AC11 rule on the metrics page header
  it('metrics page partial gateway figure', () => {
    const items = [
      value('cost.gateway', {
        value_num: '12.500000',
        missing: 'partial',
        partial_n: 3,
        partial_m: 4,
      }),
    ];
    render(createElement(MetricsFigures, { detail: runDetail([]), items }));
    const cost = screen.getByTestId('figure-cost').textContent ?? '';
    expect(cost).toContain('$12.50');
    expect(cost).toContain('3 of 4 attempts');
    expect(cost).not.toContain('not recorded');
  });
});
