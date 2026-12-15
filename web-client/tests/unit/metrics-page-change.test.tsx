// @vitest-environment jsdom
/**
 * The change by question one level down (orchestrator-ui-rebuild 5-2, 2026-12-15; AC1-AC4):
 * one column per repository plus all repositories with the rate beside the raw value, no tier
 * number anywhere on the page, each finding count linked to its list and its SARIF, and a
 * figure not measured in the shown version reads "not run in v2", never 0.
 */
import { createElement } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import ChangeByQuestion from '../../src/components/metrics-page/ChangeByQuestion';
import MetricsDepth from '../../src/components/metrics-page/MetricsDepth';
import RunMetricsPage from '../../src/islands/RunMetricsPage';
import type { TargetContext } from '../../src/lib/run/metrics-glance';
import { $catalogue, resetCatalogue } from '../../src/stores/catalogue';
import { $metricsTab } from '../../src/stores/metrics-tab';
import type { RunAnalysisState } from '../../src/stores/run-analysis';
import { stopPolling } from '../../src/stores/poll';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { entry, version, type Entry, type MetricValue } from './metrics-fixtures';
import { detailOf, glanceOf } from './run-metrics-fixtures';
import { DUP, analysis, code } from './static-fixtures';
import { SECURITY, opengrepAnalysis, stepEntry } from './static-tier-fixtures';

const TIER = /tier\s*\d/i;
const APP = 'repos/app';
const API = 'repos/api';

const codeEntry = (id: string, over: Partial<Entry> = {}) =>
  entry(id, { group: 'code', unit: 'count', scopes: ['run', 'repository'], ...over });

function setCatalogue(list: Entry[]): void {
  $catalogue.set({ status: 'ready', entries: Object.fromEntries(list.map((e) => [e.id, e])) });
}

const atRepo = (id: string, repo: string, over: Partial<MetricValue> = {}) =>
  code(id, { scope_type: 'repository', scope_key: repo, ...over });

const ctx = (items: MetricValue[], selected: number | null = null): TargetContext => ({
  runLabel: 'my run',
  versions: [version(1), version(2)],
  selected,
  latest: 2,
  items,
  subscription: false,
});

const ready = (items: RunAnalysisState['items'], runId = '1', v = 1): RunAnalysisState => ({
  runId,
  version: v,
  status: 'ready',
  items,
  stepEntries: [],
  failed: null,
});

beforeEach(() => {
  $metricsTab.set({ runId: '1', view: 'table', set: 'headline', expanded: [] });
  GET.mockResolvedValue({ data: { runs: [] }, response: { status: 200 } });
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

describe('the change by question (AC1)', () => {
  it('every question with rows shows all repositories plus each repository, rates beside raws', () => {
    const step = stepEntry();
    setCatalogue([
      codeEntry('code.test_files'),
      codeEntry(DUP),
      codeEntry('code.deps_changed'),
      step,
      entry('cost.gateway'),
    ]);
    const items = [
      code('code.test_files', { value_num: '14' }),
      atRepo('code.test_files', APP, { value_num: '14' }),
      code(DUP, { value_num: '38' }),
      code(DUP, { source: 'per_100', value_num: '1.1', unit: 'ratio' }),
      atRepo(DUP, APP, { value_num: '30' }),
      atRepo(DUP, API, { value_num: '8' }),
      code('code.deps_changed', { value_num: '2' }),
      code(step.id, { value_num: '9', unit: 'tests' }),
    ];
    render(
      createElement(ChangeByQuestion, {
        runId: '1',
        items,
        analyses: [
          analysis({ repository_path: APP }),
          analysis({ repository_path: API, analysis_id: 'an-2' }),
        ],
        stepEntries: [step],
        ctx: ctx(items),
        shown: 1,
      }),
    );

    for (const title of ['Tests', 'Code health', 'Dependencies', 'Reports from workflow steps']) {
      const box = screen.getByRole('region', { name: title });
      const cols = within(box).getAllByTestId(/^mp-q-col-/);
      expect(cols.map((c) => c.textContent)).toEqual(['all repositories', APP, API]);
    }
    const dup = screen.getByTestId(`mp-q-row-${DUP}`);
    const runCell = dup.querySelectorAll('td')[0]!;
    expect(runCell.textContent).toContain('38');
    expect(runCell.textContent).toContain('1.10 per 100');
    expect(dup.querySelectorAll('td')[1]!.textContent).toContain('30');
    expect(dup.querySelectorAll('td')[2]!.textContent).toContain('8');
    expect(
      screen.getByTestId('mp-q-row-code.test_files').querySelectorAll('td')[2]!.textContent,
    ).toBe('not recorded');
    expect(document.body.textContent).not.toMatch(TIER);
  });

  it('the reports box with no step entry says none is declared', () => {
    setCatalogue([codeEntry(DUP)]);
    render(
      createElement(ChangeByQuestion, {
        runId: '1',
        items: [],
        analyses: [],
        stepEntries: [],
        ctx: ctx([]),
        shown: 1,
      }),
    );
    const reports = screen.getByRole('region', { name: 'Reports from workflow steps' });
    expect(reports.textContent).toContain('declares them under metrics:');
    expect(reports.textContent).toContain('not declared');
  });
});

describe('the whole page (AC2)', () => {
  it('no rendered text names a tier and a "tier 2 not declared" value reads "not declared"', async () => {
    const lint = 'code.linter_warnings_new';
    const catalogue = [
      codeEntry(DUP),
      codeEntry(lint),
      codeEntry(SECURITY, { level: 'A' }),
      entry('cost.gateway'),
    ];
    const items = [
      code(DUP, { value_num: '3' }),
      code(lint, { value_num: null, missing: 'n/a — tier 2 not declared' }),
      atRepo(lint, APP, { value_num: null, missing: 'n/a — tier 2 not declared' }),
    ];
    GET.mockImplementation((path: string) => {
      const ok = (data: unknown) => Promise.resolve({ data, response: { status: 200 } });
      if (path === '/runs/{run_id}/detail')
        return ok(runDetail([], { run: { id: RUN_ID, status: 'done' } }));
      if (path === '/runs/{run_id}/metrics/versions') return ok({ items: [version(1)] });
      if (path === '/runs/{run_id}/metrics')
        return ok({ items, latest: 1, run_id: RUN_ID, values_so_far: false, version: 1 });
      if (path === '/runs/{run_id}/analysis')
        return ok({
          items: [
            opengrepAnalysis(),
            analysis({ analysis_id: 'an-2', repository_path: API, rule_pack_hash: null }),
          ],
          step_entries: [],
        });
      if (path === '/metrics/catalogue') return ok({ items: catalogue });
      return ok({ runs: [] });
    });
    window.history.replaceState(null, '', `/runs/${RUN_ID}/metrics`);
    render(createElement(RunMetricsPage, { runId: RUN_ID }));

    await waitFor(() => expect(screen.getByTestId(`mp-q-row-${lint}`)).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('mp-measured')).toBeTruthy());
    expect(screen.getByTestId('mp-measured').textContent).toContain('rule pack: abcdef12');
    expect(document.body.textContent).not.toMatch(TIER);
    const row = screen.getByTestId(`mp-q-row-${lint}`);
    expect(row.querySelectorAll('td')[0]!.textContent).toBe('not declared');
    expect(row.querySelectorAll('td')[1]!.textContent).toBe('not declared');
    expect(screen.getByRole('link', { name: 'All 4 run metrics ›' }).getAttribute('href')).toBe(
      '#all-metrics',
    );
  });
});

describe('findings (AC3)', () => {
  it('a finding count links to its list on the page and to its SARIF download', async () => {
    setCatalogue([codeEntry(SECURITY)]);
    const items = [code(SECURITY, { value_num: '2' }), atRepo(SECURITY, APP, { value_num: '2' })];
    const view = render(
      createElement(MetricsDepth, {
        detail: detailOf('done'),
        glance: glanceOf({
          metrics: { items, latest: 1, run_id: '1', values_so_far: false, version: 1 },
        }),
        analysis: ready([opengrepAnalysis()]),
        failedAt: { metrics: null, analysis: null },
        onRetryMetrics: () => undefined,
        onRetryAnalysis: () => undefined,
      }),
    );

    const row = screen.getByTestId(`mp-q-row-${SECURITY}`);
    const list = within(row).getByRole('link', { name: 'list ›' });
    expect(list.getAttribute('href')).toBe('#findings-opengrep-repos-app');
    const sarif = within(row).getByRole('link', { name: 'SARIF ↓' });
    expect(sarif.getAttribute('href')).toBe('/api/runs/1/analysis/an-app/sarif/opengrep');
    const target = view.container.querySelector('#findings-opengrep-repos-app');
    expect(target).not.toBeNull();
    expect(target!.closest('#findings')).not.toBeNull();
    await waitFor(() => expect(GET).toHaveBeenCalled());
  });
});

describe('a figure not measured in the shown version (AC4)', () => {
  it('reads "not run in v2", never 0', () => {
    setCatalogue([codeEntry(DUP)]);
    const items = [code(DUP, { value_num: null, missing: 'not run · jscpd absent' })];
    render(
      createElement(MetricsDepth, {
        detail: detailOf('done'),
        glance: glanceOf({
          versions: [version(1), version(2)],
          selected: 2,
          metrics: { items, latest: 2, run_id: '1', values_so_far: false, version: 2 },
        }),
        analysis: ready([], '1', 2),
        failedAt: { metrics: null, analysis: null },
        onRetryMetrics: () => undefined,
        onRetryAnalysis: () => undefined,
      }),
    );
    const row = screen.getByTestId(`mp-q-row-${DUP}`);
    expect(row.textContent).toContain('not run in v2');
    expect(row.textContent).not.toMatch(/\b0\b/);
  });
});
