// @vitest-environment jsdom
/**
 * The panel's opening tab (orchestrator-ui-rebuild 2-2, AC4, AC6; ARCHITECTURE.md UI-5 and
 * § 13): Now while the run waits on you, without writing storage; the stored tab otherwise;
 * Now for empty storage; Now, Steps, History and Files are stored (Files since
 * orchestrator-ui-rebuild 4-4). Since 5-3 (2026-12-15) there is no Metrics tab: `?tab=metrics`
 * answers 308 to the metrics page, and the panel falls back to the stored tab.
 */
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST: vi.fn() } }));

import RunPanel from '../../src/components/run-page/RunPanel';
import { openingTab, PANEL_VIEWS } from '../../src/lib/run/panel-tab';
import { $panelTab, loadPrefs, PANEL_TAB_KEY, startPrefs } from '../../src/stores/prefs';
import { runDetail } from '../fixtures/run-detail';

beforeEach(() => {
  localStorage.clear();
  $panelTab.set('now');
  GET.mockResolvedValue({ response: { status: 404 } });
});

afterEach(() => {
  cleanup();
  startPrefs()();
  localStorage.clear();
});

describe('openingTab', () => {
  it('AC4: opens Now for a run waiting on you, and storage still holds history', () => {
    localStorage.setItem(PANEL_TAB_KEY, 'history');
    loadPrefs();

    expect(openingTab({ stored: $panelTab.get(), status: 'needs_you', queryTab: null })).toBe(
      'now',
    );
    expect(localStorage.getItem(PANEL_TAB_KEY)).toBe('history');
  });

  it('AC4: a rendered panel of a waiting run selects Now and writes nothing', () => {
    localStorage.setItem(PANEL_TAB_KEY, 'history');
    render(
      createElement(RunPanel, {
        runId: 'r1',
        detail: runDetail([], { run: { status: 'needs_you' } }),
        now: createElement('p', null, 'now body'),
        paneControls: null,
      }),
    );

    expect(screen.getByRole('tab', { name: 'Now' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('now body')).toBeTruthy();
    expect(localStorage.getItem(PANEL_TAB_KEY)).toBe('history');
  });

  it('stored tab restored when nothing waits', () => {
    localStorage.setItem(PANEL_TAB_KEY, 'history');
    loadPrefs();
    expect(openingTab({ stored: $panelTab.get(), status: 'running', queryTab: null })).toBe(
      'history',
    );

    localStorage.clear();
    loadPrefs();
    expect(openingTab({ stored: $panelTab.get(), status: 'running', queryTab: null })).toBe('now');
  });

  // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
  it('falls back to the stored tab for ?tab=metrics unless the run waits on you, and ignores other values', () => {
    expect(openingTab({ stored: 'steps', status: 'done', queryTab: 'metrics' })).toBe('steps');
    expect(openingTab({ stored: 'steps', status: 'needs_you', queryTab: 'metrics' })).toBe('now');
    expect(openingTab({ stored: 'steps', status: 'done', queryTab: 'gate' })).toBe('steps');
  });

  it('story 2-7: ?tab=steps, history and now open that view for the visit, needs_you and a step fragment still win', () => {
    expect(openingTab({ stored: 'now', status: 'running', queryTab: 'steps' })).toBe('steps');
    expect(openingTab({ stored: 'now', status: 'done', queryTab: 'history' })).toBe('history');
    expect(openingTab({ stored: 'steps', status: 'failed', queryTab: 'now' })).toBe('now');
    expect(openingTab({ stored: 'steps', status: 'needs_you', queryTab: 'history' })).toBe('now');
    expect(
      openingTab({ stored: 'now', status: 'running', queryTab: 'history', stepFragment: true }),
    ).toBe('steps');
    expect(openingTab({ stored: 'history', status: 'running', queryTab: 'bogus' })).toBe('history');
  });

  it('story 2-7: a panel opened by ?tab=history writes nothing to storage', () => {
    localStorage.setItem(PANEL_TAB_KEY, 'steps');
    window.history.replaceState(null, '', '/runs/r1?tab=history');
    render(
      createElement(RunPanel, {
        runId: 'r1',
        detail: runDetail([], { run: { status: 'running' } }),
        now: createElement('p', null, 'now body'),
        paneControls: null,
      }),
    );

    expect(screen.getByRole('tab', { name: 'History' }).getAttribute('aria-selected')).toBe('true');
    expect(localStorage.getItem(PANEL_TAB_KEY)).toBe('steps');
    window.history.replaceState(null, '', '/');
  });
});

describe('PANEL_VIEWS', () => {
  // Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 — the Files tab is F1 and is stored (AC5).
  // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1): every panel view is stored
  it('every panel view is stored', () => {
    expect(PANEL_VIEWS.map((entry) => entry.view)).toEqual(['now', 'steps', 'history', 'files']);
    for (const { view } of PANEL_VIEWS) {
      localStorage.setItem(PANEL_TAB_KEY, view);
      loadPrefs();
      expect($panelTab.get()).toBe(view);
    }
  });

  // orchestrator-ui-rebuild 4-4, 2026-12-15 (AC5)
  it('files tab is stored', () => {
    localStorage.setItem(PANEL_TAB_KEY, 'files');
    loadPrefs();
    expect($panelTab.get()).toBe('files');
    expect(openingTab({ stored: $panelTab.get(), status: 'running', queryTab: null })).toBe(
      'files',
    );
    expect(openingTab({ stored: $panelTab.get(), status: 'needs_you', queryTab: null })).toBe(
      'now',
    );
    render(
      createElement(RunPanel, {
        runId: 'r1',
        detail: runDetail([], { run: { status: 'running' } }),
        now: createElement('p', null, 'now body'),
        paneControls: null,
      }),
    );
    expect(screen.getByRole('tab', { name: 'Files' }).getAttribute('aria-selected')).toBe('true');
  });

  // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
  it('labels the four tabs in display order, in sentence case', () => {
    expect(PANEL_VIEWS.map((entry) => entry.label)).toEqual(['Now', 'Steps', 'History', 'Files']);
  });
});
