// @vitest-environment jsdom
/**
 * The old tab's static signals, asserted on the metrics page one level down
 * (orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page, AC-2.2, AC-5.1).
 * Replaces `run-metrics-tab-static`, `run-metrics-list`, `run-static-signals`, `run-static-tier2`
 * and `run-static-tier3`, deleted with `MetricsTab`, `MetricsList`, `StaticSignals` and
 * `StaticTierThree`. Tier heads are replaced by the question heads (BR-10, story 5-2); the
 * analysis read is the island's (`metrics-page-query.test.ts`), so these mount `MetricsDepth`
 * with the read already in. The stored "raw only" and "small change" words read as the page's
 * missing word, "not recorded" (story 5-2's `pageMissing`).
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import MetricsDepth from '../../src/components/metrics-page/MetricsDepth';
import { NotAvailable } from '../../src/components/run/StaticSignalsRows';
import { $catalogue, resetCatalogue } from '../../src/stores/catalogue';
import { $metricsTab } from '../../src/stores/metrics-tab';
import { $openHint, $originTarget, closeHint } from '../../src/stores/metric-ui';
import type { RunAnalysisState } from '../../src/stores/run-analysis';
import { type Entry, type MetricValue } from './metrics-fixtures';
import { detailOf, glanceOf } from './run-metrics-fixtures';
import { DUP, SECRETS, SUPP, analysis, code, codeEntries, type Analysis } from './static-fixtures';
import {
  BUG,
  COVERAGE,
  FIRST,
  HELDOUT,
  LIMITS,
  LINT,
  SECURITY,
  firstEntry,
  opengrepAnalysis,
  run,
  stepEntry,
  tierEntries,
} from './static-tier-fixtures';

const TIER = /tier\s*\d/i;
const repo = (key: string) => ({ scope_type: 'repository', scope_key: key });

function setCatalogue(list: Entry[]): void {
  $catalogue.set({ status: 'ready', entries: Object.fromEntries(list.map((e) => [e.id, e])) });
}

function mount(items: MetricValue[], analyses: Analysis[], stepEntries: Entry[] = []) {
  const state: RunAnalysisState = {
    runId: '1',
    version: 1,
    status: 'ready',
    items: analyses,
    stepEntries,
    failed: null,
  };
  return render(
    createElement(MetricsDepth, {
      detail: detailOf('done'),
      glance: glanceOf({
        metrics: { items, latest: 1, run_id: '1', values_so_far: false, version: 1 },
      }),
      analysis: state,
      failedAt: { metrics: null, analysis: null },
      onRetryMetrics: () => undefined,
      onRetryAnalysis: () => undefined,
    }),
  );
}

const valueButton = (row: HTMLElement) =>
  within(row)
    .getAllByRole('button')
    .find((b) => b.className.includes('metric-value-cell'))!;
const cells = (id: string) => [...screen.getByTestId(`mp-q-row-${id}`).querySelectorAll('td')];

const two = [
  analysis({ sarif_tools: ['gitleaks'] }),
  analysis({ analysis_id: 'an-2', repository_path: 'repos/app', commits_outside_run: 2 }),
];

beforeEach(() => {
  GET.mockResolvedValue({ data: { items: [] }, response: { status: 200 } });
  $metricsTab.set({ runId: '1', view: 'table', set: 'headline', expanded: [] });
});
afterEach(() => {
  cleanup();
  resetCatalogue();
  closeHint();
  $originTarget.set(null);
  GET.mockReset();
});

describe('static signals on the page (was run-static-signals)', () => {
  beforeEach(() => setCatalogue(codeEntries()));

  it('a run column and one per repository, the question heads, how they were measured', () => {
    mount([code(SECRETS, repo('.'))], two);
    const box = screen.getByRole('region', { name: 'Code health' });
    expect(
      within(box)
        .getAllByTestId(/^mp-q-col-/)
        .map((c) => c.textContent),
    ).toEqual(['all repositories', '.', 'repos/app']);
    expect(screen.getByRole('region', { name: 'Tests' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Dependencies' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Reports from workflow steps' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(TIER);
    const measured = screen.getByTestId('mp-measured').textContent!;
    expect(measured).toContain('tools: gitleaks 8.30.1 · jscpd 4.0.5 · lizard 1.17');
    expect(measured).toContain('vulnerability database 2026-11-12');
    expect(measured).toContain('registry lookup 2026-11-13');
    expect(measured).toContain('base bbbbbbb (merge base with main)');
    expect(measured).toContain('head holds 2 commits this Run did not make');
  });

  it('prints the raw value with its rate, and a small change beside its raw value', () => {
    mount(
      [
        code(SUPP, { source: 'production', value_num: '3' }),
        code(SUPP, { source: 'per_100', value_num: '1.5', unit: 'ratio' }),
        code(DUP, { source: 'production', value_num: '5' }),
        code(DUP, { source: 'small_change', value_num: null, missing: 'small change' }),
      ],
      two,
    );
    expect(cells(SUPP)[0]!.textContent).toContain('3');
    expect(cells(SUPP)[0]!.textContent).toContain('1.50 per 100');
    expect(cells(DUP)[0]!.textContent).toContain('5');
    expect(cells(DUP)[0]!.textContent).toContain('not recorded');
  });

  it('labels raw sources when a cell has more than one', () => {
    mount(
      [
        code(SUPP, { source: 'production', value_num: '3' }),
        code(SUPP, { source: 'test', value_num: '1' }),
      ],
      two,
    );
    expect(cells(SUPP)[0]!.textContent).toContain('production');
    expect(cells(SUPP)[0]!.textContent).toContain('test');
  });

  it('a version that measured nothing reads "not run in v1", never 0', () => {
    mount([code(DUP, { value_num: null, missing: 'not run · jscpd absent' })], []);
    expect(cells(DUP)[0]!.textContent).toBe('not run in v1');
    expect(screen.getByText('no SARIF report in this calculation')).toBeTruthy();
  });

  it('a secrets value opens the drawer with the findings of its repository', () => {
    mount([code(SECRETS, repo('.'))], two);
    fireEvent.click(valueButton(cells(SECRETS)[1]!));
    expect($originTarget.get()?.findings).toEqual([
      { runId: '1', analysisId: 'an-1', tool: 'gitleaks', repository: '.' },
    ]);
  });

  it('a run-column secrets value opens every repository that holds a report', () => {
    mount([code(SECRETS)], two);
    fireEvent.click(valueButton(cells(SECRETS)[0]!));
    expect($originTarget.get()?.findings).toHaveLength(1);
  });

  it('a value without a tool opens no findings', () => {
    mount([code(SUPP, { source: 'production' })], two);
    fireEvent.click(valueButton(cells(SUPP)[0]!));
    expect($originTarget.get()?.findings).toBeUndefined();
  });
});

describe('the opt-in signals on the page (was run-static-tier2)', () => {
  beforeEach(() => setCatalogue(tierEntries()));
  const partial = { missing: 'partial', partial_n: 1, partial_m: 2 };
  const pair = [analysis(), opengrepAnalysis()];

  it('the partial word on the run cell, "not declared" on a repository that did not opt in', () => {
    mount(
      [
        run(LINT, null, '3', partial),
        run(LINT, null, null, { ...repo('.'), missing: 'n/a — tier 2 not declared' }),
        run(LINT, null, '3', repo('repos/app')),
        run(COVERAGE, 'covered', '30', partial),
        run(COVERAGE, 'instrumented', '40', partial),
      ],
      pair,
    );
    expect(cells(LINT)[0]!.textContent).toContain('3');
    expect(cells(LINT)[0]!.textContent).toContain('partial · 1 of 2 repositories');
    expect(cells(LINT)[1]!.textContent).toBe('not declared');
    expect(cells(LINT)[2]!.textContent).not.toContain('partial');
    expect(cells(COVERAGE)[0]!.textContent).toContain('covered');
    expect(document.body.textContent).not.toMatch(TIER);
  });

  it('reads possible findings by severity with their states, list and SARIF', () => {
    mount(
      [
        run(SECURITY, 'high', '3'),
        run(SECURITY, 'medium', '0'),
        run(SECURITY, 'fixed', '1'),
        run(SECURITY, 'high', '3', repo('repos/app')),
      ],
      pair,
    );
    const text = cells(SECURITY)[0]!.textContent!;
    expect(text).toContain('3 possible high');
    expect(text).toContain('0 possible medium');
    expect(text).toContain('fixed 1');
    const app = cells(SECURITY)[2]!;
    expect(within(app).getByRole('link', { name: 'list ›' })).toBeTruthy();
    expect(within(app).getByRole('link', { name: 'SARIF ↓' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'opengrep · repos/app' })).toBeTruthy();
    expect(screen.getByTestId('mp-measured').textContent).toContain('rule pack: abcdef12');
  });

  it('opens the opengrep findings with their kind, security or bug', () => {
    mount([run(SECURITY, 'high', '3'), run(BUG, 'high', '1')], pair);
    fireEvent.click(valueButton(cells(SECURITY)[0]!));
    expect($originTarget.get()?.findings).toEqual([
      {
        runId: '1',
        analysisId: 'an-app',
        tool: 'opengrep',
        repository: 'repos/app',
        kind: 'security',
      },
    ]);
    fireEvent.click(valueButton(cells(BUG)[0]!));
    expect($originTarget.get()?.findings?.[0]?.kind).toBe('bug');
  });

  it('NotAvailable prints its head and one n/a row', () => {
    render(
      createElement(
        'table',
        null,
        createElement('tbody', null, createElement(NotAvailable, { head: 'Code health' })),
      ),
    );
    expect(screen.getByText('Code health')).toBeTruthy();
    expect(screen.getByText('n/a')).toBeTruthy();
  });
});

describe('test-first and step reports on the page (was run-static-tier3)', () => {
  beforeEach(() => setCatalogue([...tierEntries(), firstEntry()]));
  const first = [
    run(FIRST, 'test_first', '4', { unit: 'stories' }),
    run(FIRST, 'test_with_code', '2', { unit: 'stories' }),
    run(FIRST, 'not_readable', '2', { unit: 'stories' }),
    run(FIRST, 'readable', '6', { unit: 'stories' }),
    run(FIRST, 'stories', '8', { unit: 'stories' }),
  ];

  it('prints the test-first line from the stored counts, outcomes beside it, limits in its hint', () => {
    mount(first, [analysis()]);
    const row = screen.getByTestId(`mp-q-row-${FIRST}`);
    expect(row.textContent).toContain(
      'test-first order · method followed, not quality · 6 of 8 stories readable from the logs',
    );
    expect(row.textContent).toContain('test first');
    expect(row.textContent).toContain('test with code');
    expect(row.textContent).toContain('not readable');
    fireEvent.click(within(row).getAllByRole('button')[0]!);
    expect($openHint.get()).not.toBeNull();
    expect(screen.getByText(LIMITS)).toBeTruthy();
  });

  it('prints the plain test-first words when the counts are not stored', () => {
    mount(first.slice(0, 3), [analysis()]);
    expect(screen.getByTestId(`mp-q-row-${FIRST}`).textContent).toContain(
      'test-first order · method followed, not quality',
    );
  });

  it('a step-produced metric reads by its catalogue label and opens its origin', () => {
    const step = stepEntry();
    setCatalogue([...tierEntries(), step]);
    mount([run(HELDOUT, 'passed', '18'), run(HELDOUT, 'failed', '2')], [analysis()], [step]);
    const reports = screen.getByRole('region', { name: 'Reports from workflow steps' });
    const row = within(reports).getByTestId(`mp-q-row-${HELDOUT}`);
    expect(row.textContent).toContain('held-out tests');
    expect(row.textContent).toContain('passed 18');
    expect(row.textContent).toContain('failed 2');
    fireEvent.click(valueButton(row));
    expect($originTarget.get()?.value.metric_id).toBe(HELDOUT);
  });

  it('a step entry without values reads its missing word', () => {
    const step = stepEntry();
    setCatalogue([...tierEntries(), step]);
    mount([], [analysis()], [step]);
    expect(screen.getByTestId(`mp-q-row-${HELDOUT}`).querySelector('td')!.textContent).toBe(
      'not recorded',
    );
  });
});
