/**
 * Every metrics link and every old metrics address leads to the run metrics page
 * (orchestrator-ui-rebuild 5-3, 2026-12-15; SPEC CAP-3, AC-2.2, AC-5.1; ARCHITECTURE.md UI-4).
 */
import { describe, expect, it } from 'vitest';

import type { components } from '../../src/api/schema';
import { workflowRuns } from '../../src/lib/initiative/workflow-runs';
import { headerView, recalcHref } from '../../src/lib/metrics/compare';
import { runRowView } from '../../src/lib/metrics/home';
import { metricsHref } from '../../src/lib/run/headline-figures';
import { metricsAddress } from '../../src/lib/run/left-address';
import { metricsContext } from '../../src/lib/run/metrics-glance';
import { missingVersionLine } from '../../src/lib/run/metrics-page';
import { isMetricsSearch, metricsRedirect, runRedirect } from '../../src/lib/run/old-address';
import { runBarView } from '../../src/lib/workspace/map';
import { detail, workflow } from './initiative-fixtures';
import { A, header } from './metrics-compare-fixtures';
import { version } from './metrics-fixtures';
import { detailOf, glanceOf } from './run-metrics-fixtures';

type Run = components['schemas']['DetailRunOut'];
type MetricsRun = components['schemas']['MetricsRunOut'];

const ID = '0193a000-0000-7000-8000-0000000000c4';
const PAGE = `/runs/${ID}/metrics`;

describe('the one address of the metrics page', () => {
  it('is /runs/{id}/metrics', () => {
    expect(metricsAddress(ID)).toBe(PAGE);
  });

  it('is where every link builder points', () => {
    expect(metricsHref(ID)).toBe(PAGE);
    expect(recalcHref(A)).toBe(`/runs/${A}/metrics?recalculate=1`);
    expect(headerView(header(A)).href).toBe(`/runs/${A}/metrics`);
    const row = { id: ID, status: 'done', selectable: true } as unknown as MetricsRun;
    expect(runRowView(row).href).toBe(PAGE);
  });

  it('is the run bar metrics link', () => {
    const run = {
      id: ID,
      workflow: 1,
      position: 0,
      round: 1,
      created_at: '2026-11-20T10:00:00Z',
      status: 'done',
      template_name: 't',
      template_version: 1,
      cost_usd: null,
      cost_partial_n: null,
      cost_partial_m: null,
      wall_clock_seconds: null,
    } as Run;
    const d = detail({
      workflows: [workflow('spec', 1, { run_id: ID, status: 'done' })],
      runs: [run],
    });
    expect(runBarView(d, workflowRuns(d), { position: 1, runId: null }).metricsHref).toBe(PAGE);
  });
});

describe('the old metrics addresses', () => {
  it('recognises tab=metrics only', () => {
    expect(isMetricsSearch('?tab=metrics&v=2')).toBe(true);
    expect(isMetricsSearch('?x=1&tab=metrics')).toBe(true);
    expect(isMetricsSearch('?tab=steps')).toBe(false);
    expect(isMetricsSearch('')).toBe(false);
  });

  it('drops tab and keeps every other parameter in order', () => {
    expect(metricsRedirect(ID, '?tab=metrics&view=chart&metrics=all&v=2')).toBe(
      `${PAGE}?view=chart&metrics=all&v=2`,
    );
    expect(metricsRedirect(ID, '?tab=metrics&recalculate=1')).toBe(`${PAGE}?recalculate=1`);
    expect(metricsRedirect(ID, '?x=1&tab=metrics&v=9')).toBe(`${PAGE}?x=1&v=9`);
    expect(metricsRedirect(ID, '?tab=metrics')).toBe(PAGE);
  });

  it('sends /workflows/{id}?tab=metrics to the page in one hop, other tabs to the run page', () => {
    expect(runRedirect(ID, '?tab=metrics&view=chart&metrics=all&v=2')).toBe(
      `${PAGE}?view=chart&metrics=all&v=2`,
    );
    expect(runRedirect(ID, '?x=1&tab=metrics&v=9')).toBe(`${PAGE}?x=1&v=9`);
    expect(runRedirect(ID, '?tab=steps')).toBe(`/runs/${ID}?tab=steps`);
  });
});

describe('missingVersionLine', () => {
  const versions = [version(1), version(2), version(3)];

  it('names a calculation the run does not have', () => {
    expect(missingVersionLine(9, versions, true)).toBe('calculation 9 does not exist');
  });

  it('says nothing for a calculation it has, before the read, or with no v asked', () => {
    expect(missingVersionLine(2, versions, true)).toBeNull();
    expect(missingVersionLine(9, versions, false)).toBeNull();
    expect(missingVersionLine(null, versions, true)).toBeNull();
  });
});

describe('metricsContext', () => {
  it('builds the target context from the detail and the metrics read', () => {
    const glance = glanceOf({ selected: 1 });
    expect(metricsContext(detailOf(), glance, true)).toEqual({
      runLabel: 'my run',
      versions: glance.versions,
      selected: 1,
      latest: 1,
      projectName: 'familio',
      items: [],
      subscription: true,
    });
  });

  it('falls back to the branch and to no latest before the read', () => {
    const d = detailOf();
    const ctx = metricsContext(
      { ...d, run: { ...d.run, label: undefined } },
      glanceOf({ metrics: null }),
      false,
    );
    expect(ctx.runLabel).toBe('chore/x');
    expect(ctx.latest).toBeNull();
    expect(ctx.items).toEqual([]);
  });
});
