// @vitest-environment jsdom
/**
 * Replaces `run-detail-island.test.ts` and `run-detail-step-drawer.test.ts` with the island
 * they tested (orchestrator-ui-rebuild story 2-7, 2026-12-14; UI-8): the run page island is the
 * function component `/runs/[id].astro` mounts with `client:load`; where the old island mounted
 * one `StepDrawer` and ided its STEPS tab, the run page hosts the step view in its left pane
 * (story 6) and ids its Steps tab, so a step opened from Steps opens at its own address.
 */
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));
vi.mock('../../src/stores/activity', () => ({ startTracking: vi.fn(), stopTracking: vi.fn() }));

import RunPage from '../../src/islands/RunPage';
import { $leftHost, $leftView, openStep } from '../../src/stores/left-view';
import { stopPolling } from '../../src/stores/poll';
import { $stepDrawer, closeStepDrawer } from '../../src/stores/step-drawer';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

beforeEach(() => {
  GET.mockReset();
  GET.mockImplementation((path: string) =>
    path === '/runs/{run_id}/detail'
      ? Promise.resolve({ data: runDetail([]), response: { status: 200 } })
      : Promise.resolve({ response: { status: 404 } }),
  );
  window.history.replaceState(null, '', `/runs/${RUN_ID}`);
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
  closeStepDrawer();
  window.history.replaceState(null, '', '/');
});

describe('the run page island at /runs/{id}', () => {
  it('is the function component the page mounts with client:load', () => {
    expect(typeof RunPage).toBe('function');
  });

  it('hosts steps in its left pane: a step opens at its address, never in the drawer', async () => {
    render(createElement(RunPage, { runId: RUN_ID, host: 'page' }));
    await screen.findByTestId('run-page');
    expect($leftHost.get()).toBe(RUN_ID);
    expect(document.getElementById('rp-tab-steps')).not.toBeNull();

    openStep({ path: 'epics[0].stories[0].build', seq: 3, n: 1, openerId: 'x' });

    expect($leftView.get()).toEqual({ kind: 'step', path: 'epics[0].stories[0].build' });
    expect(window.location.pathname).toBe(
      `/runs/${RUN_ID}/steps/${encodeURIComponent('epics[0].stories[0].build')}`,
    );
    expect($stepDrawer.get()).toBeNull();
  });
});
