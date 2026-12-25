// @vitest-environment jsdom
/**
 * The metrics page's pure module and its header parts (orchestrator-ui-rebuild 5-1,
 * 2026-12-15): box membership and the review order come from the catalogue, the evidence
 * anchors, the header lines, the Recalculate line and the during-run / failed copy.
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import MetricsFigures from '../../src/components/metrics-page/MetricsFigures';
import MetricsPageHeader from '../../src/components/metrics-page/MetricsPageHeader';
import MoreMenu from '../../src/components/metrics-page/MoreMenu';
import {
  CHANGE_DURING,
  CHANGE_FAILED,
  DURING_RUN,
  FAILED_LINE,
  HARNESS_DIFFERS,
  METRIC_BOXES,
  REVIEW_HEAD,
  REVIEW_SUB,
  boxEntries,
  calcHeadLine,
  changeLine,
  evidenceHref,
  metricsTitle,
  recalcPageLine,
  reviewLine,
  reviewSignals,
} from '../../src/lib/run/metrics-page';
import { resetCatalogue } from '../../src/stores/catalogue';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { entry, version, type Entry } from './metrics-fixtures';
import { code } from './static-fixtures';

afterEach(() => {
  cleanup();
  resetCatalogue();
});

const byId = (list: Entry[]): Record<string, Entry> =>
  Object.fromEntries(list.map((e) => [e.id, e]));

describe('box membership', () => {
  it('lists the catalogue headline run-scope entries of the box groups, in catalogue order', () => {
    const entries = byId([
      entry('tokens.output', { group: 'tokens' }),
      entry('cost.gateway'),
      entry('cost.detail', { level: 'A' }),
      entry('spend.month', { group: 'spend', scopes: ['project'] }),
      entry('budget.used', { group: 'budget' }),
      entry('cost.project', { scopes: ['project'] }),
      entry('time.wall', { group: 'time', unit: 'seconds' }),
      entry('process.attempts', { group: 'process', unit: 'count' }),
      entry('activity.tools', { group: 'activity', unit: 'count' }),
      entry('code.lines', { group: 'code', unit: 'count' }),
    ]);
    const ids = (title: string) =>
      boxEntries(
        entries,
        METRIC_BOXES.find((b) => b.title === title)!,
      ).map((e) => e.id);
    expect(METRIC_BOXES.map((b) => b.title)).toEqual([
      'What it cost',
      'How long it took',
      'How the run went',
      'The change',
    ]);
    expect(ids('What it cost')).toEqual(['tokens.output', 'cost.gateway', 'budget.used']);
    expect(ids('How long it took')).toEqual(['time.wall']);
    expect(ids('How the run went')).toEqual(['process.attempts', 'activity.tools']);
    expect(ids('The change')).toEqual(['code.lines']);
  });
});

describe('review signals', () => {
  it('orders headline code counts by value, above zero first, missing last', () => {
    const entries = byId([
      entry('code.a', { group: 'code', unit: 'count' }),
      entry('code.b', { group: 'code', unit: 'count' }),
      entry('code.c', { group: 'code', unit: 'count' }),
      entry('code.d', { group: 'code', unit: 'count' }),
      entry('code.e', { group: 'code', unit: 'count' }),
      entry('code.rate', { group: 'code', unit: 'percent' }),
      entry('code.adv', { group: 'code', unit: 'count', level: 'A' }),
      entry('cost.gateway'),
    ]);
    const items = [
      code('code.a', { value_num: '0' }),
      code('code.b', { value_num: '3' }),
      code('code.c', { value_num: null, missing: 'not recorded' }),
      code('code.e', { value_num: '1' }),
      code('code.b', { value_num: '9', scope_type: 'repository', scope_key: 'x' }),
    ];
    const rows = reviewSignals(entries, items);
    expect(rows.map((r) => r.entry.id)).toEqual(['code.b', 'code.e', 'code.a', 'code.c', 'code.d']);
    expect(rows[0]!.value?.value_num).toBe('3');
    expect(rows[3]!.value?.missing).toBe('not recorded');
    expect(rows[4]!.value).toBeNull();
  });

  it('keeps catalogue order between equal values', () => {
    const entries = byId([
      entry('code.x', { group: 'code', unit: 'count' }),
      entry('code.y', { group: 'code', unit: 'count' }),
    ]);
    const items = [code('code.y', { value_num: '2' }), code('code.x', { value_num: '2' })];
    expect(reviewSignals(entries, items).map((r) => r.entry.id)).toEqual(['code.x', 'code.y']);
    const none = reviewSignals(entries, []);
    expect(none.map((r) => r.entry.id)).toEqual(['code.x', 'code.y']);
  });

  it('links finding metrics to the findings list and the rest to their metric', () => {
    expect(evidenceHref('code.findings_security')).toBe('#findings');
    expect(evidenceHref('code.possible_secrets')).toBe('#findings');
    expect(evidenceHref('code.suppressions_added')).toBe('#metric-code.suppressions_added');
  });
});

describe('copy and header lines', () => {
  it('states the review and change lines by status', () => {
    expect(REVIEW_HEAD).toBe('To review in the change');
    expect(REVIEW_SUB).toBe('findings are possible, leads to review · no single score');
    expect(DURING_RUN).toBe(
      'Code signals are measured when the run ends: a scratch clone of the pushed head against its base. Usage figures below are the values so far.',
    );
    expect(FAILED_LINE).toContain('or with ⋯ › Recalculate');
    expect(HARNESS_DIFFERS).toBe('differs · why?');
    expect(reviewLine('done')).toBeNull();
    expect(reviewLine('cancelled')).toBeNull();
    expect(reviewLine('failed')).toBe(FAILED_LINE);
    expect(reviewLine('running')).toBe(DURING_RUN);
    expect(reviewLine('queued')).toBe(DURING_RUN);
    expect(changeLine('done')).toBeNull();
    expect(changeLine('cancelled')).toBeNull();
    expect(changeLine('failed')).toBe(CHANGE_FAILED);
    expect(changeLine('needs_you')).toBe(CHANGE_DURING);
    expect(CHANGE_DURING).toBe('Measured when the run ends.');
  });

  it('builds the recalc line, the title and both header lines', () => {
    expect(recalcPageLine([])).toBe(
      'runs the calculation again; writes result version 1; earlier versions stay',
    );
    expect(recalcPageLine([version(1), version(2)])).toBe(
      'runs the calculation again; writes result version 3; earlier versions stay',
    );
    expect(metricsTitle(runDetail([]))).toBe(`Metrics · initiative run ${RUN_ID.slice(0, 8)}`);

    const versions = [version(1), version(2, { calculated_at: '2026-12-06T16:20:00Z' })];
    expect(
      calcHeadLine({ status: 'done', versions, shown: 2, readAt: null, now: new Date() }),
    ).toBe('calculation 2 · 2026-12-06 16:20Z');
    expect(
      calcHeadLine({ status: 'failed', versions, shown: null, readAt: null, now: new Date() }),
    ).toBe('calculation · not recorded');
    expect(
      calcHeadLine({ status: 'done', versions, shown: 7, readAt: null, now: new Date() }),
    ).toBe('calculation · not recorded');
    const readAt = new Date('2026-12-15T10:00:00Z');
    expect(
      calcHeadLine({
        status: 'running',
        versions: [],
        shown: null,
        readAt,
        now: new Date('2026-12-15T10:00:12.400Z'),
      }),
    ).toBe('values so far · updated 12 s ago');
    expect(
      calcHeadLine({ status: 'running', versions: [], shown: null, readAt, now: readAt }),
    ).toBe('values so far · updated 0 s ago');
    expect(
      calcHeadLine({ status: 'queued', versions: [], shown: null, readAt: null, now: readAt }),
    ).toBe('values so far');
  });
});

describe('header parts', () => {
  const menu = {
    status: 'done',
    versions: [version(1)],
    shown: 1,
    calc: null,
    calcError: null,
    opened: false,
    onRecalculate: vi.fn(),
    onSelectVersion: vi.fn(),
    onExport: vi.fn(),
  };

  it('the ⋯ menu opens, holds its three items, and closes on Escape and outside click', () => {
    const onExport = vi.fn();
    render(createElement(MoreMenu, { ...menu, onExport }));
    const button = screen.getByRole('button', { name: 'more' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('mp-menu')).toBeNull();

    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('wf-signal-recalculate')).toBeTruthy();
    expect(screen.getByTestId('mp-menu').textContent).toContain('Earlier calculations');
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('mp-menu')).toBeNull();

    fireEvent.click(button);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('mp-menu')).toBeNull();

    fireEvent.click(button);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('mp-menu')).toBeNull();
  });

  it('opened on mount shows the Recalculate confirmation; no versions, no Earlier calculations', () => {
    render(createElement(MoreMenu, { ...menu, versions: [], shown: null, opened: true }));
    expect(screen.getByTestId('wf-confirm-recalculate-line').textContent).toBe(
      'runs the calculation again; writes result version 1; earlier versions stay',
    );
    expect(screen.getByTestId('mp-menu').textContent).not.toContain('Earlier calculations');
  });

  it('a running run has no Recalculate in the menu', () => {
    render(createElement(MoreMenu, { ...menu, status: 'running', opened: true }));
    expect(screen.queryByTestId('wf-signal-recalculate')).toBeNull();
    expect(screen.queryByTestId('wf-confirm-recalculate-line')).toBeNull();
  });

  it('the header names the run, its state, the line, Compare and the figures', () => {
    const detail = runDetail([], { run: { status: 'done' } });
    render(
      createElement(MetricsPageHeader, {
        detail,
        items: [],
        line: 'calculation 1 · 2026-11-19 14:02Z',
        menu,
      }),
    );
    const crumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(crumb.textContent?.trim().endsWith('metrics')).toBe(true);
    expect(crumb.querySelector(`a[href="/runs/${RUN_ID}"]`)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      `Metrics · initiative run ${RUN_ID.slice(0, 8)}`,
    );
    expect(screen.getByTestId('mp-head').textContent).toContain('done');
    expect(screen.getByTestId('mp-head').textContent).toContain(
      'calculation 1 · 2026-11-19 14:02Z',
    );
    expect(
      screen.getByRole('link', { name: 'Compare with another run' }).getAttribute('href'),
    ).toBe(`/metrics/compare?runs=${RUN_ID}`);
    expect(screen.getByTestId('figure-cost').textContent).toContain('not recorded');
  });

  it('the figures are plain values, never links', () => {
    render(createElement(MetricsFigures, { detail: runDetail([]), items: null }));
    expect(screen.getByTestId('figure-cost').querySelector('a')).toBeNull();
    expect(screen.getByTestId('figure-cost').textContent).toContain('of $15.00 budget');
    expect(screen.queryByText('All metrics ›')).toBeNull();
    expect(screen.getByTestId('figure-progress').textContent).toContain('0 of 0');
    expect(screen.getByTestId('figure-waiting').textContent).toContain('0');
  });
});
