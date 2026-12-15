// @vitest-environment jsdom
/**
 * Every run metric one level down (orchestrator-ui-rebuild 5-2, 2026-12-15; AC6): one
 * `#metric-{id}` per run-scope catalogue entry, each with its hint, each value opening its
 * origin, a missing value reading "not recorded"; a project-scope entry is not a run metric.
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import MetricsDepth from '../../src/components/metrics-page/MetricsDepth';
import { $catalogue, resetCatalogue } from '../../src/stores/catalogue';
import { $metricsTab } from '../../src/stores/metrics-tab';
import { $originTarget, closeOrigin } from '../../src/stores/metric-ui';
import { entry, value, type Entry } from './metrics-fixtures';
import { detailOf, glanceOf } from './run-metrics-fixtures';
import { code } from './static-fixtures';

afterEach(() => {
  cleanup();
  closeOrigin();
  resetCatalogue();
});

it('every metric reachable with hint and origin', () => {
  const runEntries: Entry[] = [
    entry('cost.gateway'),
    entry('budget.used', { group: 'budget', level: 'A' }),
    entry('tokens.output', { group: 'tokens', unit: 'count' }),
    entry('time.wall', { group: 'time', unit: 'seconds' }),
    entry('process.attempts', { group: 'process', unit: 'count', level: 'A' }),
    entry('activity.tool_calls', { group: 'activity', unit: 'count' }),
    entry('spend.recorded', { group: 'spend', level: 'A', scopes: ['run', 'story'] }),
    entry('code.duplication_added', { group: 'code', unit: 'count', scopes: ['run'] }),
    entry('code.deps_changed', { group: 'code', unit: 'count', scopes: ['run'], level: 'A' }),
  ];
  const project = entry('spend.month', { group: 'spend', scopes: ['project'] });
  $catalogue.set({
    status: 'ready',
    entries: Object.fromEntries([...runEntries, project].map((e) => [e.id, e])),
  });
  $metricsTab.set({ runId: '1', view: 'table', set: 'headline', expanded: [] });
  const without = 'time.wall';
  const notRun = 'process.attempts';
  const items = runEntries
    .filter((e) => e.id !== without)
    .map((e) =>
      e.group === 'code'
        ? code(e.id, { value_num: '2' })
        : value({
            metric_id: e.id,
            method_id: `${e.id}@1`,
            unit: e.unit,
            value_num: e.id === notRun ? null : '2',
            missing: e.id === notRun ? 'not run · no attempt log' : null,
          }),
    );

  const view = render(
    createElement(MetricsDepth, {
      detail: detailOf('done'),
      glance: glanceOf({
        metrics: { items, latest: 1, run_id: '1', values_so_far: false, version: 1 },
      }),
      analysis: {
        runId: '1',
        version: 1,
        status: 'ready',
        items: [],
        stepEntries: [],
        failed: null,
      },
      failedAt: { metrics: null, analysis: null },
      onRetryMetrics: () => undefined,
      onRetryAnalysis: () => undefined,
    }),
  );

  const anchors = [...view.container.querySelectorAll('[id^="metric-"]')];
  expect(anchors.map((a) => a.id).sort()).toEqual(runEntries.map((e) => `metric-${e.id}`).sort());
  expect(view.container.querySelector('#metric-spend\\.month')).toBeNull();

  for (const anchor of anchors) {
    const id = anchor.id.slice('metric-'.length);
    const label = `label of ${id}`;
    const hint = anchor.querySelector(`button[aria-label="how ${label} is calculated"]`);
    expect(hint, id).not.toBeNull();
    if (id === without) {
      expect(anchor.textContent).toContain('not recorded');
      expect(anchor.querySelector('.metric-value-cell')).toBeNull();
      continue;
    }
    const cell = anchor.querySelector<HTMLButtonElement>('.metric-value-cell');
    expect(cell, id).not.toBeNull();
    if (id === notRun) expect(cell!.textContent).toBe('not run in v1');
    fireEvent.click(cell!);
    expect($originTarget.get()?.value.metric_id).toBe(id);
  }
});
