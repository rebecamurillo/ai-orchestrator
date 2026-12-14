// @vitest-environment jsdom
/**
 * The live log in Now (orchestrator-ui-rebuild 2-3, AC1 AC2 AC3 AC5 AC8): one log read per
 * `$poll` tick with the last cursor while the step runs and Now is shown, none otherwise; the
 * attempt id from one drawer read per `(seq, n)`; following and its pause; a failed read said
 * in Now with Read again, and the freed-worktree sentence for an old ended run.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));
vi.mock('../../src/components/run/SessionPanel', () => ({ default: () => null }));

import type { components } from '../../src/api/schema';
import NowLog from '../../src/components/run-page/NowLog';
import PanelNow, { type PanelNowProps } from '../../src/components/run-page/PanelNow';
import RunPanel from '../../src/components/run-page/RunPanel';
import type { RunDetailOut } from '../../src/lib/run/detail';
import { $nowLog, resetNowLog } from '../../src/stores/now-log';
import { forceTick, stopPolling } from '../../src/stores/poll';
import { $panelTab, $panes } from '../../src/stores/prefs';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { agentDrawer } from '../fixtures/step-drawer';

type StepRowOut = components['schemas']['StepRowOut'];

const DRAWER = '/runs/{run_id}/steps/{seq}/attempts/{n}/drawer';
const LOG = '/runs/{run_id}/attempts/{attempt_id}/log';
const BUILD = 'epics[0].stories[0].build';

function step(over: Partial<StepRowOut> = {}, n = 1): StepRowOut {
  return {
    seq: 13,
    path: BUILD,
    label: 'build',
    kind: 'agent',
    gate: 'liveness',
    status: 'running',
    token: 'RUN',
    reason: null,
    attempts: n,
    latest: {
      n,
      started_at: '2026-12-13T10:00:00Z',
      ended_at: null,
      seconds: null,
      harness: 'claude',
      model: 'claude-opus-4',
      exit_code: null,
      cost_usd: null,
      log_tail: [],
    },
    ...over,
  };
}

function running(n = 1): RunDetailOut {
  return runDetail([step({}, n)], { admitted_signals: ['pause', 'cancel'] });
}

function props(detail: RunDetailOut): PanelNowProps {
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
  };
}

/** Log pages answered in order; each page carries two lines and the next cursor. */
let cursorNext = 0;
let attemptFor: Record<number, string> = {};
let logReply: ((cursor: number) => unknown) | null = null;

function route(
  path: string,
  init: { params: { path: { n?: number }; query?: { cursor: number } } },
) {
  if (path === DRAWER) {
    const id = attemptFor[init.params.path.n!] ?? 'a1';
    return Promise.resolve({
      data: agentDrawer({
        log: { attempt_id: id, state: 'text', reason: null, removed_at: null },
      }),
      response: { status: 200 },
    });
  }
  if (path === LOG) {
    const cursor = init.params.query!.cursor;
    if (logReply) return Promise.resolve(logReply(cursor));
    cursorNext = cursor + 2;
    return Promise.resolve({
      data: {
        lines: [`line ${cursor}`, `line ${cursor + 1}`],
        next_cursor: cursorNext,
        eof: false,
        state: 'text',
      },
      response: { status: 200 },
    });
  }
  return Promise.resolve({ response: { status: 404 } });
}

const logCalls = () => GET.mock.calls.filter(([p]) => p === LOG);
const drawerCalls = () => GET.mock.calls.filter(([p]) => p === DRAWER);

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function tick() {
  await act(async () => {
    forceTick();
  });
  await flush();
}

beforeEach(() => {
  GET.mockReset();
  GET.mockImplementation(route);
  attemptFor = {};
  logReply = null;
  resetNowLog();
  $panes.set('both');
  $panelTab.set('now');
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  resetNowLog();
  $panes.set('both');
  stopPolling();
});

describe('Now log reads', () => {
  it('AC1: three ticks make three log reads, each with the cursor before it, appended in order', async () => {
    render(createElement(PanelNow, props(running())));
    await flush();
    expect(logCalls()).toHaveLength(1);
    expect(logCalls()[0]![1].params.query).toEqual({ cursor: 0 });

    await tick();
    await tick();
    await tick();

    const cursors = logCalls().map(([, init]) => init.params.query.cursor);
    expect(cursors).toEqual([0, 2, 4, 6]);
    expect(logCalls()[1]![1].params.path).toEqual({ run_id: RUN_ID, attempt_id: 'a1' });
    const log = screen.getByRole('log', { name: `Log of ${BUILD}` });
    expect(Array.from(log.querySelectorAll('.rp-log-line')).map((l) => l.textContent)).toEqual(
      Array.from({ length: 8 }, (_, i) => `line ${i}`),
    );
  });

  it('AC2: no read while another tab is selected', async () => {
    const detail = running();
    render(
      createElement(RunPanel, {
        runId: RUN_ID,
        detail,
        now: createElement(PanelNow, props(detail)),
        paneControls: null,
      }),
    );
    await flush();
    const before = logCalls().length;
    fireEvent.click(screen.getByRole('tab', { name: 'Steps' }));
    await tick();
    await tick();
    expect(logCalls()).toHaveLength(before);
  });

  it('AC2: no read while the panes are left (panel hidden)', async () => {
    render(createElement(PanelNow, props(running())));
    await flush();
    $panes.set('left');
    await tick();
    await tick();
    expect(logCalls()).toHaveLength(1);
    $panes.set('both');
    await tick();
    expect(logCalls()).toHaveLength(2);
  });

  it('attempt id from the drawer read', async () => {
    attemptFor = { 1: 'a1', 2: 'a2' };
    const view = render(createElement(PanelNow, props(running(1))));
    await flush();
    view.rerender(createElement(PanelNow, props(running(1))));
    await tick();
    view.rerender(createElement(PanelNow, props(running(1))));
    await tick();

    expect(drawerCalls()).toHaveLength(1);
    expect(drawerCalls()[0]![1].params.path).toEqual({ run_id: RUN_ID, seq: 13, n: 1 });
    expect(logCalls().every(([, init]) => init.params.path.attempt_id === 'a1')).toBe(true);

    view.rerender(createElement(PanelNow, props(running(2))));
    await flush();
    expect(drawerCalls()).toHaveLength(2);
    expect(drawerCalls()[1]![1].params.path).toEqual({ run_id: RUN_ID, seq: 13, n: 2 });
    const last = logCalls().at(-1)![1].params;
    expect(last).toEqual({ path: { run_id: RUN_ID, attempt_id: 'a2' }, query: { cursor: 0 } });
    expect($nowLog.get().lines).toEqual(['line 0', 'line 1']);
  });

  it('a failed step reads its first page only, and offers the raw download while not eof', async () => {
    const failedStep = step({ status: 'error' });
    render(
      createElement(NowLog, {
        runId: RUN_ID,
        detail: runDetail([failedStep], { run: { status: 'failed' } }),
        step: failedStep,
        live: false,
        jump: 0,
      }),
    );
    await flush();
    await tick();
    expect(logCalls()).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'download raw' }).getAttribute('href')).toBe(
      `/api/runs/${RUN_ID}/attempts/a1/log?download=true`,
    );
  });

  it('a page with no text shows its words', async () => {
    logReply = () => ({
      data: { lines: [], next_cursor: 0, eof: true, state: 'no_output', reason: null },
      response: { status: 200 },
    });
    render(createElement(PanelNow, props(running())));
    await flush();
    expect(screen.getByRole('log').textContent).toContain('no output');
  });
});

describe('Now log following', () => {
  function metrics(el: HTMLElement, top: number, height = 1000, client = 200) {
    let scrollTop = top;
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: height });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: client });
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (v: number) => {
        scrollTop = v;
      },
    });
  }

  it('AC3: scrolling up pauses following; jump to latest and the end resume it', async () => {
    render(createElement(PanelNow, props(running())));
    await flush();
    const log = screen.getByRole('log');
    expect(screen.queryByRole('button', { name: 'following paused — jump to latest' })).toBeNull();

    metrics(log, 100);
    fireEvent.scroll(log);
    const jump = screen.getByRole('button', { name: 'following paused — jump to latest' });

    await tick();
    expect(log.scrollTop).toBe(100);

    fireEvent.click(jump);
    expect(log.scrollTop).toBe(1000);
    expect(screen.queryByRole('button', { name: /following paused/ })).toBeNull();

    log.scrollTop = 50;
    fireEvent.scroll(log);
    expect(screen.getByRole('button', { name: /following paused/ })).not.toBeNull();
    log.scrollTop = 800;
    fireEvent.scroll(log);
    expect(screen.queryByRole('button', { name: /following paused/ })).toBeNull();

    await tick();
    expect(log.scrollTop).toBe(1000);
  });
});

describe('Now log read failures', () => {
  it('AC8: a 500 is said in #now only, and Read again re-reads the same cursor', async () => {
    render(createElement(PanelNow, props(running())));
    await flush();
    logReply = () => ({ error: { status: 500 }, response: { status: 500 } });
    await tick();

    const now = document.getElementById('now')!;
    const text = screen.getByText(/Log could not be read\./);
    expect(now.contains(text)).toBe(true);
    expect(text.textContent).toMatch(
      /^Log could not be read\. The orchestrator answered 500 at \d{4}-\d{2}-\d{2} \d{2}:\d{2}Z\. The run itself is not affected\.$/,
    );

    const before = logCalls().length;
    logReply = null;
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    await flush();
    expect(logCalls()).toHaveLength(before + 1);
    expect(logCalls().at(-1)![1].params.query).toEqual({ cursor: 2 });
    expect(screen.queryByText(/Log could not be read/)).toBeNull();
  });

  it('a failed drawer read is said too, and Read again reads the drawer again', async () => {
    GET.mockImplementation((path: string, init: never) =>
      path === DRAWER
        ? Promise.resolve({ error: { status: 503 }, response: { status: 503 } })
        : route(path, init),
    );
    render(createElement(PanelNow, props(running())));
    await flush();
    expect(screen.getByText(/answered 503/)).not.toBeNull();
    GET.mockImplementation(route);
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    await flush();
    expect(drawerCalls()).toHaveLength(2);
    expect(logCalls()).toHaveLength(1);
  });

  it('AC8: a 404 for a run ended more than 7 days ago shows the freed-worktree sentence', async () => {
    logReply = () => ({ error: { status: 404 }, response: { status: 404 } });
    const failedStep = step({ status: 'error' });
    const detail = runDetail([failedStep], {
      run: { status: 'failed', branch: 'epics/4' },
      gate_record: [
        {
          id: 'g9',
          at: '2026-01-01T00:00:00Z',
          path: BUILD,
          event: 'failed',
          actor: 'machine',
          text: 'pnpm test exited 1',
          attempt_n: 1,
        },
      ],
      admitted_signals: ['retry', 'cancel'],
    });
    render(createElement(PanelNow, props(detail)));
    await flush();
    expect(document.getElementById('now')!.textContent).toContain(
      `This log is no longer kept on the instance: run ${RUN_ID} ended on 2026-01-01`,
    );
    expect(screen.queryByText(/Log could not be read/)).toBeNull();
  });
});
