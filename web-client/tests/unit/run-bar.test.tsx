// @vitest-environment jsdom
/** The run bar (orchestrator-ui-rebuild 3-3; EXPERIENCE § 5 Run bar). */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { components } from '../../src/api/schema';
import RunBar from '../../src/components/workspace/RunBar';
import { workflowRuns } from '../../src/lib/initiative/workflow-runs';
import { runBarView, type RunBarView } from '../../src/lib/workspace/map';
import { detail, workflow } from './initiative-fixtures';

type Run = components['schemas']['DetailRunOut'];

const RUN_A = '0193a000-0000-7000-8000-00000000000a';
const RUN_B = '0193a000-0000-7000-8000-00000000000b';
const RUN_C = '0193a000-0000-7000-8000-00000000000c';

const run = (id: string, over: Partial<Run> = {}): Run => ({
  id,
  workflow: 2,
  position: 1,
  round: 1,
  created_at: '2026-11-20T10:00:00Z',
  status: 'failed',
  template_name: 't',
  template_version: 1,
  cost_usd: '1.00',
  cost_partial_n: null,
  cost_partial_m: null,
  wall_clock_seconds: 90,
  ...over,
});

function buildView(): RunBarView {
  const d = detail({
    workflows: [
      workflow('spec', 1, { status: 'done' }),
      workflow('build', 2, { type: 'auto', run_id: RUN_C, status: 'running' }),
    ],
    runs: [
      run(RUN_A),
      run(RUN_B, { created_at: '2026-11-21T10:00:00Z' }),
      run(RUN_C, {
        round: 2,
        status: 'running',
        cost_usd: '12.5',
        cost_partial_n: 3,
        cost_partial_m: 4,
      }),
    ],
  });
  return runBarView(d, workflowRuns(d), { position: 2, runId: null });
}

afterEach(cleanup);

describe('RunBar', () => {
  it('AC3: earlier runs list the other runs and each opens its run', () => {
    const onOpenRun = vi.fn();
    render(createElement(RunBar, { view: buildView(), onOpenRun }));
    const bar = screen.getByTestId('ws-runbar');
    expect(bar.textContent).toContain('Workflow 2 · auto');
    expect(bar.textContent).toContain('build');
    expect(bar.textContent).toContain('run 0193a000');
    expect(bar.querySelector('[title]')?.getAttribute('title')).toBe(RUN_C);
    expect(bar.textContent).toContain('$12.50 · 01m 30s · partial · 3 of 4 attempts');
    const toggle = screen.getByTestId('ws-earlier');
    expect(toggle.textContent).toBe('earlier runs (2) ›');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const items = screen.getByTestId('ws-earlier-list').querySelectorAll('button');
    expect([...items].map((b) => b.textContent)).toEqual([
      'run 0193a000 · round 1 · failed · $1.00',
      'run 0193a000 · round 1 · failed · $1.00',
    ]);
    fireEvent.click(items[0]!);
    expect(onOpenRun).toHaveBeenLastCalledWith(RUN_B);
    expect(screen.queryByTestId('ws-earlier-list')).toBeNull();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByTestId('ws-earlier-list').querySelectorAll('button')[1]!);
    expect(onOpenRun).toHaveBeenLastCalledWith(RUN_A);
  });

  it('metrics and Open run page link the run', () => {
    render(createElement(RunBar, { view: buildView(), onOpenRun: vi.fn() }));
    // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
    expect(screen.getByRole('link', { name: 'metrics ›' }).getAttribute('href')).toBe(
      `/runs/${RUN_C}/metrics`,
    );
    expect(screen.getByTestId('ws-open-run').getAttribute('href')).toBe(`/runs/${RUN_C}`);
    expect(screen.getByTestId('ws-open-run').textContent).toBe('Open run page ↗');
  });

  it('Escape closes the list and returns focus to the toggle', () => {
    render(createElement(RunBar, { view: buildView(), onOpenRun: vi.fn() }));
    const toggle = screen.getByTestId('ws-earlier');
    fireEvent.click(toggle);
    fireEvent.keyDown(screen.getByTestId('ws-earlier-list'), { key: 'Escape' });
    expect(screen.queryByTestId('ws-earlier-list')).toBeNull();
    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle);
    fireEvent.keyDown(screen.getByTestId('ws-earlier-list'), { key: 'Enter' });
    expect(screen.getByTestId('ws-earlier-list')).toBeTruthy();
  });

  it('to come with no run: no figures, no links, no earlier runs', () => {
    const view: RunBarView = {
      label: 'Workflow 2 · auto',
      name: 'build',
      run: null,
      toCome: true,
      earlier: [],
      metricsHref: null,
      pageHref: null,
    };
    render(createElement(RunBar, { view, onOpenRun: vi.fn() }));
    const bar = screen.getByTestId('ws-runbar');
    expect(bar.textContent).toBe('Workflow 2 · autobuildto come');
    expect(bar.querySelector('[data-state="to-come"]')).not.toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByTestId('ws-earlier')).toBeNull();
  });

  it('a run with no figures shows no state and an unknown earlier state as a dash', () => {
    const view: RunBarView = {
      label: 'Workflow 1 · interactive',
      name: 'spec',
      run: {
        id: RUN_A,
        short: '0193a000',
        shown: null,
        cost: 'not recorded',
        partial: null,
        duration: '—',
      },
      toCome: false,
      earlier: [{ id: RUN_B, short: '0193a000', round: 1, shown: null, cost: 'not recorded' }],
      // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
      metricsHref: `/runs/${RUN_A}/metrics`,
      pageHref: `/runs/${RUN_A}`,
    };
    render(createElement(RunBar, { view, onOpenRun: vi.fn() }));
    expect(screen.getByTestId('ws-runbar').querySelector('[data-state]')).toBeNull();
    expect(screen.getByTestId('ws-runbar').textContent).toContain('not recorded · —');
    fireEvent.click(screen.getByTestId('ws-earlier'));
    expect(screen.getByTestId('ws-earlier-list').textContent).toBe(
      'run 0193a000 · round 1 · — · not recorded',
    );
  });
});
