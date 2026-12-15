// @vitest-environment jsdom
/**
 * The pure module of the metrics page's lower level (orchestrator-ui-rebuild 5-2, 2026-12-15):
 * question membership, the change-by-question table, the three missing words, the anchors and
 * the measurement lines. Also renders each lower-level block once so every module is named.
 */
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import Breakdowns from '../../src/components/metrics-page/Breakdowns';
import EveryMetric from '../../src/components/metrics-page/EveryMetric';
import FindingsBlock from '../../src/components/metrics-page/FindingsBlock';
import HowMeasured from '../../src/components/metrics-page/HowMeasured';
import {
  QUESTIONS,
  allMetricsLink,
  changeByQuestion,
  everyMetric,
  findingAnchor,
  findingSources,
  measuredLines,
  pageMissing,
  questionOf,
  runMetricIds,
} from '../../src/lib/run/metrics-depth';
import type { TargetContext } from '../../src/lib/run/metrics-glance';
import { $catalogue, resetCatalogue } from '../../src/stores/catalogue';
import { $metricsTab } from '../../src/stores/metrics-tab';
import { entry, value, version, type Entry } from './metrics-fixtures';
import { detailOf, glanceOf } from './run-metrics-fixtures';
import { analysis, code } from './static-fixtures';
import { FIRST, HELDOUT, stepEntry } from './static-tier-fixtures';

afterEach(() => {
  cleanup();
  resetCatalogue();
  GET.mockReset();
});

const TIER = /tier\s*\d/i;
const record = (list: Entry[]) => Object.fromEntries(list.map((e) => [e.id, e]));
const codeEntry = (id: string, over: Partial<Entry> = {}) =>
  entry(id, { group: 'code', unit: 'count', scopes: ['run', 'repository'], ...over });

describe('questionOf', () => {
  it('sorts tests, dependencies, step reports and every other code entry into health', () => {
    const steps = [stepEntry()];
    expect(questionOf(codeEntry('code.test_files'), steps)).toBe('tests');
    expect(questionOf(codeEntry(FIRST), steps)).toBe('tests');
    expect(questionOf(codeEntry('code.deps_changed'), steps)).toBe('deps');
    expect(questionOf(stepEntry(), steps)).toBe('reports');
    expect(questionOf(codeEntry('code.linter_warnings_new'), steps)).toBe('health');
    expect(questionOf(codeEntry('code.a_new_catalogue_metric'), steps)).toBe('health');
    expect(questionOf(entry('cost.gateway'), steps)).toBeNull();
    expect(QUESTIONS.map((q) => q.title)).toEqual([
      'Tests',
      'Code health',
      'Dependencies',
      'Reports from workflow steps',
    ]);
  });
});

describe('changeByQuestion', () => {
  it('one column for all repositories and one per analysis; cells by scope', () => {
    const entries = record([
      codeEntry('code.test_files'),
      codeEntry('code.duplication_added'),
      codeEntry('code.project_only', { scopes: ['project'] }),
      codeEntry(FIRST),
      entry('cost.gateway'),
    ]);
    const items = [
      code('code.duplication_added', { value_num: '4' }),
      code('code.duplication_added', { source: 'per_100', value_num: '1.1' }),
      code('code.duplication_added', {
        scope_type: 'repository',
        scope_key: 'repos/app',
        value_num: '4',
      }),
      code(FIRST, { source: 'first', value_num: '13' }),
      code(FIRST, { source: 'readable', value_num: '16' }),
      code(FIRST, { source: 'stories', value_num: '17' }),
      code(HELDOUT, { value_num: '9' }),
    ];
    const analyses = [
      analysis({ repository_path: 'repos/app' }),
      analysis({ repository_path: 'repos/api', analysis_id: 'an-2' }),
    ];
    const qs = changeByQuestion(entries, [stepEntry()], items, analyses);

    expect(qs.map((q) => q.key)).toEqual(['tests', 'health', 'deps', 'reports']);
    const health = qs.find((q) => q.key === 'health')!;
    expect(health.columns.map((c) => c.key)).toEqual(['run', 'repos/app', 'repos/api']);
    expect(health.columns[0]!.name).toBe('all repositories');
    const dup = health.rows[0]!;
    expect(dup.metricId).toBe('code.duplication_added');
    expect(dup.cells.run!.map((c) => c.value_num)).toEqual(['4', '1.1']);
    expect(dup.cells['repos/app']!.map((c) => c.value_num)).toEqual(['4']);
    expect(dup.cells['repos/api']).toEqual([]);

    const tests = qs.find((q) => q.key === 'tests')!;
    expect(tests.rows.map((r) => r.metricId)).toEqual(['code.test_files', FIRST]);
    const first = tests.rows[1]!;
    expect(first.cells.run!.map((c) => c.source)).toEqual(['first']);
    expect(first.line).toContain('16 of 17 stories readable from the logs');

    expect(qs.find((q) => q.key === 'deps')!.rows).toEqual([]);
    const reports = qs.find((q) => q.key === 'reports')!;
    expect(reports.rows.map((r) => r.metricId)).toEqual([HELDOUT]);
    expect(Object.keys(reports.rows[0]!.cells)).toEqual(['run']);
  });
});

describe('pageMissing', () => {
  const missing = (word: string | null) => value({ value_num: null, missing: word });

  it('never prints a tier number, and words with a version get the shown one', () => {
    expect(pageMissing(null, 2)).toBe('not recorded');
    expect(pageMissing(missing('not recorded'), 2)).toBe('not recorded');
    expect(pageMissing(missing('not declared'), 2)).toBe('not declared');
    expect(pageMissing(missing('not run in v1'), 2)).toBe('not run in v1');
    expect(pageMissing(missing('n/a — tier 2 not declared'), 2)).toBe('not declared');
    expect(pageMissing(missing('not run · opengrep absent'), 2)).toBe('not run in v2');
    expect(pageMissing(missing('not run'), null)).toBe('not recorded');
    expect(pageMissing(missing('n/a'), 2)).toBe('not recorded');
    expect(pageMissing(missing(null), 2)).toBe('not recorded');
  });
});

describe('ids and anchors', () => {
  it('runMetricIds counts run-scope entries and step entries once', () => {
    const entries = record([
      entry('cost.gateway'),
      entry('spend.month', { group: 'spend', scopes: ['project'] }),
      stepEntry(),
    ]);
    expect(runMetricIds(entries, [stepEntry()])).toEqual(['cost.gateway', HELDOUT]);
    expect(allMetricsLink(2)).toBe('All 2 run metrics ›');
  });

  it('everyMetric groups non-code run-scope entries by box; others land in a last box', () => {
    const entries = record([
      entry('cost.gateway', { level: 'A' }),
      entry('time.wall', { group: 'time' }),
      entry('activity.tools', { group: 'activity' }),
      entry('spend.recorded', { group: 'spend', level: 'A' }),
      entry('spend.month', { group: 'spend', scopes: ['project'] }),
      codeEntry('code.test_files'),
      stepEntry(),
    ]);
    const boxes = everyMetric(entries, [HELDOUT]);
    expect(boxes.map((b) => [b.title, b.entries.map((e) => e.id)])).toEqual([
      ['What it cost', ['cost.gateway']],
      ['How long it took', ['time.wall']],
      ['How the run went', ['activity.tools']],
      ['Other run metrics', ['spend.recorded']],
    ]);
    expect(everyMetric(record([entry('cost.gateway')])).map((b) => b.title)).toEqual([
      'What it cost',
      'How long it took',
      'How the run went',
    ]);
  });

  it('finding anchors and sources, opengrep kinds when a finding metric asks', () => {
    expect(findingAnchor('opengrep', 'repos/My App')).toBe('findings-opengrep-repos-my-app');
    expect(findingAnchor('jscpd', '.')).toBe('findings-jscpd-root');
    const analyses = [
      analysis({ analysis_id: 'a1', repository_path: 'repos/app', sarif_tools: ['opengrep'] }),
      analysis({ analysis_id: 'a2', repository_path: '.', sarif_tools: ['jscpd', 'gitleaks'] }),
    ];
    expect(findingSources(analyses, 'r1')).toEqual([
      { runId: 'r1', analysisId: 'a1', tool: 'opengrep', repository: 'repos/app' },
      { runId: 'r1', analysisId: 'a2', tool: 'jscpd', repository: '.' },
      { runId: 'r1', analysisId: 'a2', tool: 'gitleaks', repository: '.' },
    ]);
    expect(findingSources(analyses, 'r1', 'code.findings_bug')).toEqual([
      { runId: 'r1', analysisId: 'a1', tool: 'opengrep', repository: 'repos/app', kind: 'bug' },
    ]);
  });
});

describe('measuredLines', () => {
  it('names repositories, tools, rule pack, dates, declaration and calculation', () => {
    const lines = measuredLines(
      [
        analysis({ repository_path: 'repos/app', rule_pack_hash: 'abcdef1234567890' }),
        analysis({ repository_path: 'repos/api', rule_pack_hash: null }),
      ],
      [version(1), version(2)],
      2,
    );
    expect(lines[0]).toMatch(/^repos\/app · Python, CSS · base bbbbbbb/);
    expect(lines[1]).toMatch(/^repos\/api · /);
    expect(lines).toContain('tools: gitleaks 8.30.1 · jscpd 4.0.5 · lizard 1.17 · osv-scanner 2.0');
    expect(lines).toContain('rule pack: abcdef12');
    expect(lines).toContain('vulnerability database 2026-11-12');
    expect(lines).toContain('registry lookup 2026-11-13');
    expect(lines).toContain('declaration orchestrator-analysis.yaml abcdef12');
    expect(lines.at(-1)).toBe('calculation 2 of 2');
    expect(lines.join('\n')).not.toMatch(TIER);
  });

  it('no rule pack reads "none", no version reads not recorded, no analysis says so', () => {
    const lines = measuredLines([analysis()], [], null);
    expect(lines).toContain('rule pack: none — no opengrep run');
    expect(lines.at(-1)).toBe('calculation · not recorded');
    expect(lines.join('\n')).not.toMatch(TIER);
    expect(measuredLines([], [version(1)], 1)).toEqual(['not recorded', 'calculation 1 of 1']);
  });
});

const ctx = (): TargetContext => ({
  runLabel: 'my run',
  versions: [version(1)],
  selected: null,
  latest: 1,
  items: [],
  subscription: false,
});

describe('lower-level blocks render', () => {
  it('HowMeasured prints each line under its head', () => {
    render(
      createElement(HowMeasured, { analyses: [analysis()], versions: [version(1)], shown: 1 }),
    );
    expect(screen.getByRole('heading', { name: 'How these were measured' })).toBeTruthy();
    expect(screen.getByText('calculation 1 of 1')).toBeTruthy();
  });

  it('FindingsBlock without a SARIF tool says so; with one, a box at its anchor', () => {
    GET.mockResolvedValue({ data: { runs: [] }, response: { status: 200 } });
    const view = render(
      createElement(FindingsBlock, { runId: 'r1', analyses: [analysis({ sarif_tools: [] })] }),
    );
    expect(view.container.querySelector('#findings')!.textContent).toContain(
      'no SARIF report in this calculation',
    );
    view.unmount();
    const next = render(
      createElement(FindingsBlock, {
        runId: 'r1',
        analyses: [analysis({ repository_path: 'repos/app', sarif_tools: ['jscpd'] })],
      }),
    );
    const box = next.container.querySelector('#findings-jscpd-repos-app')!;
    expect(box.textContent).toContain('jscpd · repos/app');
  });

  it('Breakdowns: tables in table view, a note while queued', () => {
    $metricsTab.set({ runId: '1', view: 'table', set: 'headline', expanded: [] });
    $catalogue.set({ status: 'ready', entries: record([entry('cost.gateway')]) });
    const view = render(
      createElement(Breakdowns, { detail: detailOf('done'), glance: glanceOf(), ctx: ctx() }),
    );
    expect(screen.getByRole('heading', { name: 'Breakdowns' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Most expensive steps' })).toBeTruthy();
    view.unmount();
    render(
      createElement(Breakdowns, { detail: detailOf('queued'), glance: glanceOf(), ctx: ctx() }),
    );
    expect(screen.getByText('no attempts yet')).toBeTruthy();
  });

  it('EveryMetric renders one row per run-scope entry', () => {
    $catalogue.set({ status: 'ready', entries: record([entry('cost.gateway')]) });
    render(createElement(EveryMetric, { items: [], ctx: ctx(), shown: 1, stepIds: [] }));
    expect(screen.getByTestId('mp-metric-cost.gateway').textContent).toContain('not recorded');
  });
});
