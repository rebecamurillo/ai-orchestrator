// @vitest-environment jsdom
/**
 * The metrics page's first screen (orchestrator-ui-rebuild 5-1, 2026-12-15; AC1, AC2, AC3,
 * AC5): the four boxes list the catalogue's headline entries, "To review in the change" puts
 * the signals above zero first with their evidence, the harness figure says "differs · why?"
 * only at a cent's difference, and a running run reads the during-run sentences.
 */
import { createElement } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import HeadlineBoxes from '../../src/components/metrics-page/HeadlineBoxes';
import ReviewBlock from '../../src/components/metrics-page/ReviewBlock';
import { CHANGE_DURING, DURING_RUN, FAILED_LINE } from '../../src/lib/run/metrics-page';
import type { TargetContext } from '../../src/lib/run/metrics-glance';
import { $catalogue, resetCatalogue } from '../../src/stores/catalogue';
import { entry, value, version, type Entry, type MetricValue } from './metrics-fixtures';
import { seedCatalogue } from './run-metrics-fixtures';
import { DUP, SECRETS, SUPP, analysis, code } from './static-fixtures';

afterEach(() => {
  cleanup();
  resetCatalogue();
});

const RUN = '0190aaaa-0000-7000-8000-000000000001';

function setCatalogue(list: Entry[]): void {
  $catalogue.set({ status: 'ready', entries: Object.fromEntries(list.map((e) => [e.id, e])) });
}

function ctx(items: MetricValue[]): TargetContext {
  return {
    runLabel: 'my run',
    versions: [version(1)],
    selected: null,
    latest: 1,
    items,
    subscription: false,
  };
}

const money = (id: string, num: string | null) =>
  value({ metric_id: id, method_id: `${id}@1`, value_num: num });

function boxRows(title: string): string[] {
  const box = screen.getByRole('region', { name: title });
  return within(box)
    .queryAllByTestId(/^mp-box-row-/)
    .map((row) => row.getAttribute('data-testid')!.slice('mp-box-row-'.length));
}

describe('headline boxes (AC1)', () => {
  it('What it cost lists exactly the catalogue headline run-scope entries of its groups', () => {
    setCatalogue([
      entry('cost.gateway'),
      entry('budget.used', { group: 'budget' }),
      entry('tokens.output', { group: 'tokens', unit: 'count' }),
      entry('cost.retries', { level: 'A' }),
      entry('spend.month', { group: 'spend', scopes: ['project'] }),
    ]);
    const items = [money('cost.gateway', '1.00')];
    render(createElement(HeadlineBoxes, { status: 'done', items, ctx: ctx(items) }));

    expect(boxRows('What it cost')).toEqual(['cost.gateway', 'budget.used', 'tokens.output']);
    const cost = screen.getByTestId('mp-box-row-cost.gateway');
    expect(cost.textContent).toContain('label of cost.gateway');
    expect(cost.textContent).toContain('$1.00');
    expect(screen.getByTestId('mp-box-row-budget.used').textContent).toContain('not recorded');
    expect(boxRows('How long it took')).toEqual([]);
    const all = within(screen.getByRole('region', { name: 'What it cost' })).getByRole('link', {
      name: 'all ›',
    });
    expect(all.getAttribute('href')).toBe('#all-metrics');
  });

  it('the boxes follow the catalogue, not a list in the client', () => {
    seedCatalogue([entry('time.active', { group: 'time', unit: 'seconds' })]);
    render(createElement(HeadlineBoxes, { status: 'done', items: [], ctx: ctx([]) }));
    expect(boxRows('How long it took')).toEqual(['time.active']);
  });
});

describe('to review in the change (AC2)', () => {
  it('lists 3, then 1, then 0, each with its evidence link', () => {
    setCatalogue([
      entry(SECRETS, { group: 'code', unit: 'count' }),
      entry(DUP, { group: 'code', unit: 'count' }),
      entry(SUPP, { group: 'code', unit: 'count' }),
      entry('code.findings_security', { group: 'code', unit: 'count', level: 'A' }),
    ]);
    const items = [
      code(SECRETS, { value_num: '0' }),
      code(DUP, { value_num: '3' }),
      code(SUPP, { value_num: '1' }),
    ];
    render(
      createElement(ReviewBlock, {
        runId: RUN,
        status: 'done',
        items,
        analyses: [analysis({ sarif_tools: ['jscpd'] })],
        ctx: ctx(items),
      }),
    );

    expect(screen.getByRole('heading', { name: 'To review in the change' })).toBeTruthy();
    expect(screen.getByTestId('mp-review').textContent).toContain(
      'findings are possible, leads to review · no single score',
    );
    const rows = screen.getAllByTestId(/^mp-review-row-/);
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      `mp-review-row-${DUP}`,
      `mp-review-row-${SUPP}`,
      `mp-review-row-${SECRETS}`,
    ]);
    const hrefs = rows.map((r) => within(r).getByRole('link').getAttribute('href'));
    expect(hrefs).toEqual(['#findings', `#metric-${SUPP}`, '#findings']);
    expect(rows[0]!.textContent).toContain('3');
    expect(rows[2]!.textContent).toContain('0');
  });

  it('a signal with no value reads its missing word, never 0', () => {
    setCatalogue([
      entry(SECRETS, { group: 'code', unit: 'count' }),
      entry(DUP, { group: 'code', unit: 'count' }),
    ]);
    const items = [code(DUP, { value_num: null, missing: 'not run in v1' })];
    render(
      createElement(ReviewBlock, {
        runId: RUN,
        status: 'cancelled',
        items,
        analyses: [],
        ctx: ctx(items),
      }),
    );
    expect(screen.getByTestId(`mp-review-row-${DUP}`).textContent).toContain('not run in v1');
    const secrets = screen.getByTestId(`mp-review-row-${SECRETS}`).textContent ?? '';
    expect(secrets).toContain('not recorded');
    expect(secrets).not.toMatch(/\b0\b/);
  });
});

describe('the harness figure (AC3)', () => {
  const costEntries = () => [
    entry('cost.gateway'),
    entry('cost.harness'),
    entry('cost.figure_gap', {
      level: 'A',
      methods: [{ description: 'the harness counts its result events', n: 1, parameters: {} }],
    }),
  ];

  it('no "differs" at the same cent; "differs · why?" a cent apart, with how each is counted', () => {
    setCatalogue(costEntries());
    const same = [money('cost.gateway', '1.00'), money('cost.harness', '1.004')];
    const view = render(
      createElement(HeadlineBoxes, { status: 'done', items: same, ctx: ctx(same) }),
    );
    expect(screen.queryByText('differs · why?')).toBeNull();
    view.unmount();

    const apart = [money('cost.gateway', '1.00'), money('cost.harness', '1.02')];
    render(createElement(HeadlineBoxes, { status: 'done', items: apart, ctx: ctx(apart) }));
    const row = screen.getByTestId('mp-box-row-cost.harness');
    expect(within(row).getByText('differs · why?')).toBeTruthy();
    expect(row.textContent).toContain('the harness counts its result events');
  });
});

describe('during and after a run (AC5)', () => {
  it('a running run shows the during-run sentence and The change box "Measured when the run ends."', () => {
    setCatalogue([entry(DUP, { group: 'code', unit: 'count' }), entry('cost.gateway')]);
    const items = [code(DUP, { value_num: '3' })];
    render(
      createElement(ReviewBlock, {
        runId: RUN,
        status: 'running',
        items,
        analyses: [],
        ctx: ctx(items),
      }),
    );
    render(createElement(HeadlineBoxes, { status: 'running', items, ctx: ctx(items) }));

    expect(screen.getByTestId('mp-review').textContent).toBe(DURING_RUN);
    expect(screen.queryByText('To review in the change')).toBeNull();
    const change = screen.getByRole('region', { name: 'The change' });
    expect(change.textContent).toContain(CHANGE_DURING);
    expect(within(change).queryAllByTestId(/^mp-box-row-/)).toHaveLength(0);
  });

  it('a failed run adds "or with ⋯ › Recalculate"', () => {
    setCatalogue([entry(DUP, { group: 'code', unit: 'count' })]);
    render(
      createElement(ReviewBlock, {
        runId: RUN,
        status: 'failed',
        items: [],
        analyses: [],
        ctx: ctx([]),
      }),
    );
    render(createElement(HeadlineBoxes, { status: 'failed', items: [], ctx: ctx([]) }));
    expect(screen.getByTestId('mp-review').textContent).toBe(FAILED_LINE);
    expect(screen.getByRole('region', { name: 'The change' }).textContent).toContain(
      'Measured when the run ends, or with ⋯ › Recalculate.',
    );
  });
});
