// @vitest-environment jsdom
/**
 * The run panel (orchestrator-ui-rebuild 2-2): five tabs in order, the roving tab stop,
 * Now · Steps · History · Files stored and Metrics not (Files since 4-4), a *Files* click on the diagram opening
 * Files, Steps drawn through the state component, and no poll re-selecting a tab.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST: vi.fn() } }));

import RunPanel from '../../src/components/run-page/RunPanel';
import type { RunDetailOut } from '../../src/lib/run/detail';
import { $filesFocus, focusFiles } from '../../src/stores/files-focus';
import { $panelTab, PANEL_TAB_KEY, startPrefs } from '../../src/stores/prefs';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

const STEPS = [
  {
    seq: 1,
    path: 'plan',
    label: 'plan',
    kind: 'plan.check',
    gate: 'deterministic',
    status: 'done',
    token: 'DON',
    reason: null,
    attempts: 1,
    latest: null,
  },
  {
    seq: 2,
    path: 'build',
    label: 'build',
    kind: 'agent',
    gate: 'agent',
    status: 'running',
    token: 'RUN',
    reason: null,
    attempts: 1,
    latest: null,
  },
];

function mount(detail: RunDetailOut = runDetail(STEPS)) {
  return render(
    createElement(RunPanel, {
      runId: RUN_ID,
      detail,
      now: createElement('p', null, 'now body'),
      paneControls: createElement('span', { 'data-testid': 'ctl' }),
    }),
  );
}

const tab = (name: string) => screen.getByRole('tab', { name });
const selected = () =>
  screen.getAllByRole('tab').find((el) => el.getAttribute('aria-selected') === 'true')!.textContent;

beforeEach(() => {
  localStorage.clear();
  $panelTab.set('now');
  GET.mockResolvedValue({ response: { status: 404 } });
});

afterEach(() => {
  cleanup();
  startPrefs()();
  resetRunMetrics();
  $filesFocus.set(null);
  localStorage.clear();
});

describe('RunPanel', () => {
  // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
  it('lists the four tabs in order, with the pane controls after them', () => {
    mount();
    expect(screen.getByRole('tablist', { name: 'Run panel' })).toBeTruthy();
    expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual([
      'Now',
      'Steps',
      'History',
      'Files',
    ]);
    expect(screen.getByTestId('ctl')).toBeTruthy();
    expect(selected()).toBe('Now');
    expect(screen.getByRole('tabpanel').textContent).toBe('now body');
  });

  // Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 — Files is F1 and is stored (AC5); the
  // fixture run is in no initiative, so the tab holds the § 6.5 sentence.
  // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1): no Metrics tab
  it('stores Steps, History and Files', () => {
    mount();
    fireEvent.click(tab('Steps'));
    expect(localStorage.getItem(PANEL_TAB_KEY)).toBe('steps');
    fireEvent.click(tab('Files'));
    expect(selected()).toBe('Files');
    expect(screen.getByTestId('files-solo')).toBeTruthy();
    expect(localStorage.getItem(PANEL_TAB_KEY)).toBe('files');
    expect(screen.queryByRole('tab', { name: 'Metrics' })).toBeNull();
    fireEvent.click(tab('History'));
    expect(localStorage.getItem(PANEL_TAB_KEY)).toBe('history');
    expect(screen.getByTestId('wf-gate-record')).toBeTruthy();
  });

  it('moves selection and focus with ← →, one tab stop at a time', () => {
    mount();
    tab('Now').focus();
    fireEvent.keyDown(tab('Now'), { key: 'ArrowRight' });
    expect(selected()).toBe('Steps');
    expect(document.activeElement).toBe(tab('Steps'));
    expect(tab('Steps').tabIndex).toBe(0);
    expect(tab('Now').tabIndex).toBe(-1);

    fireEvent.keyDown(tab('Steps'), { key: 'ArrowLeft' });
    fireEvent.keyDown(tab('Now'), { key: 'ArrowLeft' });
    // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1): Files is the last tab
    expect(selected()).toBe('Files');
    expect(document.activeElement).toBe(tab('Files'));

    fireEvent.keyDown(tab('Files'), { key: 'Enter' });
    expect(selected()).toBe('Files');
  });

  it('opens Files on a diagram Files click, every time, without storing it', () => {
    mount();
    act(() => focusFiles('epics[0]'));
    expect(selected()).toBe('Files');
    fireEvent.click(tab('Now'));
    act(() => focusFiles('epics[0]'));
    expect(selected()).toBe('Files');
    expect(localStorage.getItem(PANEL_TAB_KEY)).toBe('now');
  });

  it('draws Steps through the state component, with no token text', () => {
    mount();
    fireEvent.click(tab('Steps'));
    const panel = screen.getByRole('tabpanel');
    expect(panel.querySelector('.state[data-state="done"]')).not.toBeNull();
    expect(panel.querySelector('.state[data-state="running"]')).not.toBeNull();
    expect(panel.querySelector('.wf-step-token')).toBeNull();
    expect(panel.textContent).not.toMatch(/\b(QUE|RUN|BLK|CHK|DON|ERR|CAN|SKP)\b/);
  });

  it('keeps the chosen tab when a new detail arrives', () => {
    const { rerender } = mount();
    fireEvent.click(tab('History'));
    rerender(
      createElement(RunPanel, {
        runId: RUN_ID,
        detail: runDetail(STEPS, { run: { status: 'needs_you' } }),
        now: null,
        paneControls: null,
      }),
    );
    expect(selected()).toBe('History');
  });

  // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
  it('ignores ?tab=metrics (the address redirects to the page)', () => {
    window.history.replaceState(null, '', '/runs/x?tab=metrics');
    mount(runDetail(STEPS, { run: { status: 'done' } }));
    expect(selected()).toBe('Now');
    expect(screen.queryByRole('tab', { name: 'Metrics' })).toBeNull();
    window.history.replaceState(null, '', '/');
  });
});
