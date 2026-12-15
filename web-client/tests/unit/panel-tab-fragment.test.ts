// @vitest-environment jsdom
/**
 * A `#step-{seq}` address opens Steps for that visit (orchestrator-ui-rebuild 2-5, AC4;
 * ARCHITECTURE.md UI-4): before the `needs_you` rule, and without writing `orch.panel-tab`.
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST: vi.fn() } }));

import RunPanel from '../../src/components/run-page/RunPanel';
import { openingTab } from '../../src/lib/run/panel-tab';
import { $panelTab, PANEL_TAB_KEY, startPrefs } from '../../src/stores/prefs';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { step } from '../fixtures/run-graph';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

describe('openingTab with a step fragment', () => {
  it('answers Steps before the needs_you rule', () => {
    expect(
      openingTab({ stored: 'history', status: 'needs_you', queryTab: null, stepFragment: true }),
    ).toBe('steps');
    expect(
      openingTab({ stored: 'now', status: 'running', queryTab: 'metrics', stepFragment: true }),
    ).toBe('steps');
  });

  it('leaves every other answer as it was', () => {
    for (const stepFragment of [false, undefined]) {
      expect(
        openingTab({ stored: 'history', status: 'needs_you', queryTab: null, stepFragment }),
      ).toBe('now');
      // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
      expect(openingTab({ stored: 'now', status: 'done', queryTab: 'metrics', stepFragment })).toBe(
        'now',
      );
      expect(
        openingTab({ stored: 'history', status: 'running', queryTab: null, stepFragment }),
      ).toBe('history');
    }
  });
});

describe('RunPanel on a #step- address', () => {
  const STEPS = [
    step('plan', { seq: 1, status: 'done' }),
    step('build', { seq: 2, status: 'running' }),
  ];

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(PANEL_TAB_KEY, 'history');
    startPrefs();
    GET.mockResolvedValue({ response: { status: 404 } });
    window.history.replaceState(null, '', '/runs/x#step-2');
  });

  afterEach(() => {
    cleanup();
    startPrefs()();
    resetRunMetrics();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  const selected = () =>
    screen.getAllByRole('tab').find((el) => el.getAttribute('aria-selected') === 'true')!
      .textContent;

  it('selects Steps, marks the row and keeps the stored tab', () => {
    expect($panelTab.get()).toBe('history');
    render(
      createElement(RunPanel, {
        runId: RUN_ID,
        detail: runDetail(STEPS, { stories: [], run: { status: 'needs_you' } }),
        now: null,
        paneControls: null,
      }),
    );
    expect(selected()).toBe('Steps');
    expect(document.querySelector('tr[data-marked="true"]')!.textContent).toContain('build');
    expect(localStorage.getItem(PANEL_TAB_KEY)).toBe('history');
  });

  it('marks nothing after another tab is chosen and Steps comes back', () => {
    render(
      createElement(RunPanel, {
        runId: RUN_ID,
        detail: runDetail(STEPS, { stories: [] }),
        now: null,
        paneControls: null,
      }),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Now' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Steps' }));
    expect(selected()).toBe('Steps');
    expect(document.querySelector('tr[data-marked="true"]')).toBeNull();
  });
});
