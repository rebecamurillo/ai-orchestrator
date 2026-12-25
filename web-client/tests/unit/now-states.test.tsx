// @vitest-environment jsdom
/**
 * What Now shows per run state (orchestrator-ui-rebuild 2-3, AC4 AC6 AC7): the failed step's
 * head, notice and Retry; the answer sent above the resumed step; the done line and the last
 * lines; the stopped step's last lines folded under today's stop zone; the step head's three
 * ways into the step drawer.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));
vi.mock('../../src/components/run/SessionPanel', () => ({ default: () => null }));

import type { components } from '../../src/api/schema';
import NowStepHead from '../../src/components/run-page/NowStepHead';
import PanelNow, { type PanelNowProps } from '../../src/components/run-page/PanelNow';
import type { RunDetailOut } from '../../src/lib/run/detail';
import { $leftHost, $leftView } from '../../src/stores/left-view';
import { resetNowLog } from '../../src/stores/now-log';
import { stopPolling } from '../../src/stores/poll';
import { $stepDrawer, closeStepDrawer } from '../../src/stores/step-drawer';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { agentDrawer } from '../fixtures/step-drawer';

type StepRowOut = components['schemas']['StepRowOut'];
type GateRecordOut = components['schemas']['GateRecordOut'];

const BUILD = 'epics[0].stories[0].build';
const VERIFY = 'epics[0].stories[0].verify';

function step(over: Partial<StepRowOut> = {}, latest: Partial<StepRowOut['latest']> = {}) {
  return {
    seq: 13,
    path: BUILD,
    label: 'build',
    kind: 'agent',
    gate: 'liveness',
    status: 'running',
    token: 'RUN',
    reason: null,
    attempts: 1,
    latest: {
      n: 1,
      started_at: '2026-12-13T10:00:00Z',
      ended_at: null,
      seconds: null,
      harness: 'claude',
      model: 'claude-opus-4',
      exit_code: null,
      cost_usd: '0.42',
      log_tail: ['tail one', 'tail two'],
      ...latest,
    },
    ...over,
  } as StepRowOut;
}

function record(over: Partial<GateRecordOut>): GateRecordOut {
  return {
    id: 'g2',
    at: '2026-12-13T09:59:00Z',
    path: BUILD,
    event: 'answer',
    actor: 'operator',
    text: '',
    attempt_n: 1,
    ...over,
  };
}

function props(detail: RunDetailOut, over: Partial<PanelNowProps> = {}): PanelNowProps {
  return {
    runId: RUN_ID,
    detail,
    session: null,
    posting: null,
    error: null,
    onSignal: vi.fn(() => Promise.resolve(null)),
    // Revised: orchestrator-ui-rebuild 2-4, 2026-12-14 — the stop zone replaced by the request
    // (EXPERIENCE § 4.5; ux-5): PanelNow takes onAnswer, the stop's own Cancel is gone.
    onAnswer: vi.fn(() => Promise.resolve(null)),
    onRefresh: vi.fn(() => Promise.resolve()),
    ...over,
  };
}

async function mount(p: PanelNowProps) {
  await act(async () => {
    render(createElement(PanelNow, p));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const now = () => document.getElementById('now')!;

beforeEach(() => {
  GET.mockReset();
  GET.mockImplementation((path: string) => {
    if (path.endsWith('/drawer')) {
      return Promise.resolve({ data: agentDrawer(), response: { status: 200 } });
    }
    if (path.endsWith('/log')) {
      return Promise.resolve({
        data: {
          lines: ['compiling', 'FAILED src/a.test.ts', 'Error: expected 1'],
          next_cursor: 3,
          eof: true,
          state: 'text',
        },
        response: { status: 200 },
      });
    }
    return Promise.resolve({ response: { status: 404 } });
  });
  resetNowLog();
});

afterEach(() => {
  cleanup();
  resetNowLog();
  closeStepDrawer();
  stopPolling();
});

function failedRun(): RunDetailOut {
  return runDetail([step({ status: 'error', token: 'ERR' }, { exit_code: 1, seconds: 42 })], {
    run: { status: 'failed', admitted_signals: ['retry', 'cancel'] },
    gate_record: [
      record({ event: 'failed', actor: 'machine', text: 'pnpm test exited 1: 3 failed' }),
    ],
    admitted_signals: ['retry', 'cancel'],
  });
}

describe('Now — failed', () => {
  it('AC4: head, notice with the command and exit, Jump to first error, Retry step', async () => {
    const p = props(failedRun());
    await mount(p);

    expect(now().querySelector('.rp-now-head')!.textContent).toContain('build');
    expect(now().querySelector('.rp-now-head')!.textContent).toContain('failed');
    const notice = now().querySelector('.rp-notice[data-state="failed"]')!;
    expect(notice.textContent).toContain('pnpm test exited 1: 3 failed');
    expect(notice.textContent).toContain('exit 1');
    expect(screen.queryByText('start a new run')).toBeNull();

    const retry = screen.getByRole('button', { name: `Retry step ${BUILD}` });
    expect(retry.textContent).toBe('Retry step');
    fireEvent.click(retry);
    expect(p.onSignal).toHaveBeenCalledWith('retry');

    fireEvent.click(screen.getByRole('button', { name: 'Jump to first error' }));
    const marked = now().querySelector('[data-first-error]')!;
    expect(marked.textContent).toBe('FAILED src/a.test.ts');
    expect(marked.getAttribute('aria-label')).toBe('first error: FAILED src/a.test.ts');
    expect(screen.getByRole('button', { name: /following paused/ })).not.toBeNull();
  });

  it('Retry step is disabled while a signal posts; absent without retry admitted or a failed step', async () => {
    await mount(props(failedRun(), { posting: 'cancel' }));
    const retry = screen.getByRole('button', { name: `Retry step ${BUILD}` }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    cleanup();
    const noRetry = runDetail([], { run: { status: 'failed' }, admitted_signals: ['cancel'] });
    await mount(props(noRetry));
    expect(screen.queryByRole('button', { name: 'Retry step' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Jump to first error' })).toBeNull();
    expect(now().textContent).toContain('The step failed.');
    cleanup();
    const noStep = runDetail([], { run: { status: 'failed' }, admitted_signals: ['retry'] });
    await mount(props(noStep));
    expect(screen.queryByRole('button', { name: /Retry step/ })).toBeNull();
  });

  it('a failed step with no attempt shows its head and Retry, and reads no log', async () => {
    const neverRan = { ...step({ status: 'error', token: 'ERR', attempts: 0 }), latest: null };
    const detail = runDetail([neverRan as StepRowOut], {
      run: { status: 'failed' },
      gate_record: [record({ event: 'failed', actor: 'machine', text: 'workspace not ready' })],
      admitted_signals: ['retry', 'cancel'],
    });
    await mount(props(detail));

    expect(now().querySelector('.rp-now-head')!.textContent).toContain('build');
    expect(now().textContent).toContain('workspace not ready');
    expect(screen.getByRole('button', { name: `Retry step ${BUILD}` })).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Jump to first error' })).toBeNull();
    expect(screen.queryByRole('log')).toBeNull();
    expect(GET).not.toHaveBeenCalled();
  });
});

describe('Now — running', () => {
  it('AC6: the answer sent shows above the running step head and log', async () => {
    const detail = runDetail([step()], {
      gate_record: [record({ event: 'answer' })],
      admitted_signals: ['pause', 'cancel'],
    });
    await mount(props(detail));

    const notice = screen.getByRole('status');
    expect(notice.textContent).toBe(
      'Answer sent 2026-12-13 09:59Z · answer. build runs as attempt 1. Your answer is in History.',
    );
    const head = now().querySelector('.rp-now-head')!;
    const log = screen.getByRole('log');
    expect(notice.compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(head.compareDocumentPosition(log) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('no running row: says so and reads nothing', async () => {
    await mount(props(runDetail([step({ status: 'done' })])));
    expect(now().textContent).toContain('No step is running at this moment.');
    expect(GET).not.toHaveBeenCalled();
  });
});

describe('Now — done and waiting', () => {
  it('AC7: the done line links to the change, then the last lines', async () => {
    const detail = runDetail([step({ status: 'done' }, { log_tail: ['pushed', 'opened #42'] })], {
      run: { status: 'done' },
      summary: { links: ['https://github.com/o/r/pull/42'] } as never,
    });
    await mount(props(detail));
    expect(now().textContent).toContain('Run done. Pull request #42 opened on orchestrator.');
    const link = screen.getByRole('link', { name: 'To review in the change ›' });
    // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
    expect(link.getAttribute('href')).toBe(`/runs/${RUN_ID}/metrics`);
    expect(now().querySelector('pre')!.textContent).toBe('pushed\nopened #42');
    expect(GET).not.toHaveBeenCalled();
  });

  // Revised: orchestrator-ui-rebuild 2-4, 2026-12-14 — the stop zone replaced by the request
  // (EXPERIENCE § 4.5; ux-5): the tail follows the request, not the answer box.
  it('AC7: a waiting run folds the stopped step’s last lines under the request', async () => {
    const detail = runDetail([step({ status: 'blocked', token: 'BLK' })], {
      run: { status: 'needs_you', park_seq: 2 },
      alert: { token: 'BLK', reason: 'Which channel?', park_kind: 'blocked', attribution: null },
      gate_record: [record({ event: 'blocked', actor: 'machine' })],
      admitted_signals: ['answer', 'cancel'],
    });
    await mount(props(detail));
    const box = document.getElementById('request')!;
    expect(now().contains(box)).toBe(true);
    const tail = now().querySelector('details.rp-now-tail') as HTMLDetailsElement;
    expect(tail.open).toBe(false);
    expect(tail.querySelector('summary')!.textContent).toBe(`Last lines of ${BUILD}`);
    expect(tail.querySelector('pre')!.textContent).toBe('tail one\ntail two');
    expect(box.compareDocumentPosition(tail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(GET.mock.calls.some(([p]) => String(p).endsWith('/log'))).toBe(false);
  });

  it('a waiting run with no attempt and a quiet run show no step content', async () => {
    const detail = runDetail([step({ path: VERIFY, status: 'blocked', latest: null })], {
      run: { status: 'needs_you', park_seq: 2 },
      alert: { token: 'BLK', reason: 'q', park_kind: 'blocked', attribution: null },
      gate_record: [record({ event: 'blocked', actor: 'machine', path: VERIFY })],
      admitted_signals: ['answer', 'cancel'],
    });
    await mount(props(detail));
    expect(now().querySelector('.rp-now-tail')).toBeNull();
    cleanup();
    await mount(props(runDetail([], { run: { status: 'queued' } })));
    expect(now().querySelector('.rp-notice, .rp-now-head')).toBeNull();
  });
});

describe('NowStepHead', () => {
  // Revised: orchestrator-ui-rebuild 2-6, 2026-12-14 — "attempts", "prompt" and "open step"
  // open the step view at its address in the left pane (story 3: "story 6 gives them the step
  // view address"), on the tab each names; no step drawer opens on the run page.
  it('opens the step view at its address from attempts, prompt and open step', () => {
    $leftHost.set(RUN_ID);
    render(
      createElement(NowStepHead, {
        step: step({}, { n: 2 }),
        now: new Date('2026-12-13T10:05:00Z'),
      }),
    );
    expect(screen.getByText('claude-opus-4 · attempt 2 · 5m · $0.42')).not.toBeNull();
    for (const [name, tab] of [
      ['attempts', 'attempts'],
      ['prompt', 'prompt'],
      ['open step', 'log'],
    ]) {
      history.replaceState(null, '', '/start');
      fireEvent.click(screen.getByRole('button', { name }));
      expect($leftView.get()).toEqual({ kind: 'step', path: BUILD, tab });
      expect(location.pathname).toBe(`/runs/${RUN_ID}/steps/${encodeURIComponent(BUILD)}`);
      expect($stepDrawer.get()).toBeNull();
    }
    $leftHost.set(null);
    $leftView.set({ kind: 'diagram' });
  });
});
