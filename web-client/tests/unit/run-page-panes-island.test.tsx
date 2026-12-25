// @vitest-environment jsdom
/**
 * The run page island with its panes (orchestrator-ui-rebuild 2-2): the diagram in the left
 * pane, the five-tab panel in the right one, still one detail read per `$poll` tick (UI-7),
 * and "Open step" on a diagram card opening today's step drawer.
 *
 * React Flow measures a DOM jsdom does not lay out, so `FlowCanvas` is replaced by the real
 * agent cards of the layout it is given; everything around it is the real island.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

vi.mock('../../src/components/run/diagram/FlowCanvas', async () => {
  const { AgentCard } = await import('../../src/components/run/diagram/nodes');
  return {
    default: ({ layout }: { layout: import('../../src/lib/diagram/flow-layout').FlowLayout }) =>
      createElement(
        'div',
        { 'data-testid': 'wf-diagram' },
        layout.nodes.map((n) =>
          n.data.kind === 'card' && n.data.node.kind === 'agent'
            ? createElement(AgentCard, { key: n.id, node: n.data.node, runId: 'r' })
            : null,
        ),
      ),
  };
});

import RunPage from '../../src/islands/RunPage';
import { forceTick, stopPolling } from '../../src/stores/poll';
import { $panes, startPrefs } from '../../src/stores/prefs';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { closeStepDrawer } from '../../src/stores/step-drawer';
import { runDetail, RUN_ID } from '../fixtures/run-detail';
import { twoEpicGraph, twoEpicSteps } from '../fixtures/run-graph';

type Reply = { data?: unknown; error?: unknown; response: { status: number } };

function route(path: string): Promise<Reply> {
  if (path === '/runs/{run_id}/detail') {
    return Promise.resolve({ data: runDetail(twoEpicSteps()), response: { status: 200 } });
  }
  if (path === '/runs/{run_id}/graph') {
    return Promise.resolve({
      data: twoEpicGraph({ seq: 9, attempt_n: 1 }),
      response: { status: 200 },
    });
  }
  return Promise.resolve({ response: { status: 404 } });
}

beforeEach(() => {
  localStorage.clear();
  $panes.set('both');
  GET.mockReset();
  POST.mockReset();
  GET.mockImplementation(route);
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
  closeStepDrawer();
  startPrefs()();
  localStorage.clear();
});

const detailCalls = () => GET.mock.calls.filter(([path]) => path === '/runs/{run_id}/detail');

async function mount() {
  render(createElement(RunPage, { runId: RUN_ID, host: 'page' }));
  await screen.findByTestId('run-page');
  await screen.findByTestId('wf-diagram');
}

describe('the run page island with panes', () => {
  it('mounts the diagram in the left pane and the panel in the right one', async () => {
    await mount();

    const left = screen.getByRole('region', { name: 'Diagram' });
    const right = screen.getByRole('region', { name: 'Run panel' });
    expect(left.querySelector('[data-testid="wf-diagram"]')).not.toBeNull();
    expect(left.querySelector('[aria-label="left pane full width"]')).not.toBeNull();
    expect(right.querySelector('[role="tablist"]')).not.toBeNull();
    expect(right.querySelector('[aria-label="right pane full width"]')).not.toBeNull();
    expect(right.querySelector('#now')).not.toBeNull();
  });

  it('still makes exactly one detail read per poll tick', async () => {
    await mount();
    const before = detailCalls().length;
    await act(async () => {
      forceTick();
    });
    expect(detailCalls().length).toBe(before + 1);
  });

  // Revised: orchestrator-ui-rebuild 2-6, 2026-12-14 — "Open step" on a diagram node opens the
  // step view at its address in the left pane (story 6 scope), not the step drawer.
  it("opens the step view at its address from a diagram card's Open step", async () => {
    await mount();
    const open = screen.getAllByRole('button', { name: 'Open step' })[0]!;
    const path = open.id.replace('wf-open-step-', '');
    await act(async () => {
      fireEvent.click(open);
    });
    expect(await screen.findByTestId('rp-step-view')).not.toBeNull();
    const step = GET.mock.calls.find(([p]) => p === '/runs/{run_id}/steps/{step_path}');
    expect(step).toBeDefined();
    const stepPath = decodeURIComponent(step![1].params.path.step_path as string);
    expect(stepPath.replace(/\[(\d+)\]/g, '.$1')).toBe(path);
    expect(location.pathname).toBe(`/runs/${RUN_ID}/steps/${encodeURIComponent(stepPath)}`);
    expect(document.getElementById('wf-step-drawer-heading')).toBeNull();
    history.replaceState(null, '', '/');
  });

  // Revised: orchestrator-ui-rebuild 2-4, 2026-12-14 — the stop zone replaced by the request
  // (EXPERIENCE § 4.5; ux-5): the stop's Cancel is gone; "Stop the run" is a card its button
  // confirms, and the header's "Cancel run…" is still the one dialog.
  it("keeps the header's one cancel dialog, and stops the run from the request", async () => {
    GET.mockImplementation((path: string) =>
      path === '/runs/{run_id}/detail'
        ? Promise.resolve({
            data: runDetail([], {
              run: { status: 'needs_you', park_seq: 2 },
              alert: {
                token: 'BLK',
                reason: 'which channel?',
                park_kind: 'blocked',
                attribution: null,
              },
              admitted_signals: ['answer', 'cancel'],
            }),
            response: { status: 200 },
          })
        : route(path),
    );
    POST.mockResolvedValue({ data: {}, response: { status: 202 } });
    await mount();

    const now = document.getElementById('now')!;
    expect(now.querySelector('[data-testid="wf-cancel"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel run…' }));
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Cancel run' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Cancel run' })).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: /^Stop the run/ }));
    const send = screen.getByRole('button', { name: 'Send answer and stop the run' });
    expect(now.contains(send)).toBe(true);
    await act(async () => {
      fireEvent.click(send);
    });
    expect(POST).toHaveBeenCalledWith('/runs/{run_id}/signals', {
      params: { path: { run_id: RUN_ID } },
      body: { kind: 'cancel', payload: { confirm: true }, stop: 2 },
    });
  });
});
