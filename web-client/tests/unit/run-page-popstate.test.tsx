// @vitest-environment jsdom
/**
 * The run page island and the browser's Back/Forward (orchestrator-ui-rebuild 2-6): `popstate`
 * sets the left view the address names and, for a step or file, asks for the left pane, so a
 * phone showing the panel switches to it; the host is cleared on unmount.
 */
import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));
vi.mock('../../src/components/run-page/LeftPane', () => ({
  default: () => createElement('div', { 'data-testid': 'left-pane' }),
}));

import RunPage from '../../src/islands/RunPage';
import { $leftHost, $leftRequest, $leftView } from '../../src/stores/left-view';
import { stopPolling } from '../../src/stores/poll';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { runDetail, RUN_ID } from '../fixtures/run-detail';

function route(path: string) {
  if (path === '/runs/{run_id}/detail') {
    return Promise.resolve({ data: runDetail([]), response: { status: 200 } });
  }
  return Promise.resolve({ response: { status: 404 } });
}

beforeEach(() => {
  GET.mockReset();
  GET.mockImplementation(route);
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
  $leftView.set({ kind: 'diagram' });
});

describe('RunPage and popstate', () => {
  it('Back to a step address shows the step and asks for the left pane; unmount clears the host', async () => {
    const view = render(createElement(RunPage, { runId: RUN_ID, host: 'page' }));
    await screen.findByTestId('run-page');
    expect($leftHost.get()).toBe(RUN_ID);

    history.pushState(null, '', `/runs/${RUN_ID}/steps/${encodeURIComponent('epics[0].build')}`);
    const before = $leftRequest.get();
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect($leftView.get()).toEqual({ kind: 'step', path: 'epics[0].build' });
    expect($leftRequest.get()).toBe(before + 1);

    history.pushState(null, '', `/runs/${RUN_ID}`);
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect($leftView.get()).toEqual({ kind: 'diagram' });
    expect($leftRequest.get()).toBe(before + 1);

    view.unmount();
    expect($leftHost.get()).toBeNull();
  });
});
