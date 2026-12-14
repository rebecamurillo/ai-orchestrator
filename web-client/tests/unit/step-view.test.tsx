// @vitest-environment jsdom
/**
 * The step view in the left pane (orchestrator-ui-rebuild 2-6, AC1 AC7): the head line, the
 * five tabs with Log selected or the tab asked for, Attempts selecting `n` and the drawer read
 * following `(seq, n)` (AD-40), Prompt, Result, Files read / written, the 404 and failed reads,
 * and a re-read per `$poll` tick only while the step runs.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import type { components } from '../../src/api/schema';
import StepView from '../../src/components/run-page/StepView';
import { STEP_TABS } from '../../src/components/run-page/StepViewTabs';
import type { StepTab } from '../../src/lib/run/left-address';
import { $leftHost, $leftView } from '../../src/stores/left-view';
import { forceTick } from '../../src/stores/poll';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { step } from '../fixtures/run-graph';
import { agentDrawer } from '../fixtures/step-drawer';

type StepDetailOut = components['schemas']['StepDetailOut'];
type AttemptDetailOut = components['schemas']['AttemptDetailOut'];

const BUILD = 'epics[0].stories[0].build';
const STEP = '/runs/{run_id}/steps/{step_path}';
const DRAWER = '/runs/{run_id}/steps/{seq}/attempts/{n}/drawer';
const LOG = '/runs/{run_id}/attempts/{attempt_id}/log';

function attempt(n: number, over: Partial<AttemptDetailOut> = {}): AttemptDetailOut {
  return {
    id: `att-${n}`,
    n,
    status: 'error',
    token: 'ERR',
    command: null,
    cost_provisional: false,
    cost_usd: '0.40',
    dispatch_prompt: `prompt ${n}`,
    retry_prompt: null,
    ended_at: null,
    exit_code: null,
    harness: 'claude',
    model: 'claude-opus-4',
    result: `result ${n}`,
    seconds: 61,
    session_id: null,
    started_at: null,
    tokens_in: null,
    tokens_out: null,
    ...over,
  };
}

function stepDetail(over: Partial<StepDetailOut> = {}): StepDetailOut {
  return {
    seq: 13,
    path: BUILD,
    label: 'story 1-1 · build',
    kind: 'agent',
    gate: 'liveness',
    status: 'running',
    token: 'RUN',
    reason: null,
    with_resolved: {},
    attempts: [attempt(2, { status: 'running', token: 'RUN', retry_prompt: 'again' }), attempt(1)],
    ...over,
  };
}

let reply: { data?: unknown; response: { status: number } } | Error;

function route(path: string) {
  if (path === STEP) return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
  if (path === DRAWER) return Promise.resolve({ data: agentDrawer(), response: { status: 200 } });
  if (path === LOG) {
    return Promise.resolve({
      data: { lines: ['line'], next_cursor: 1, eof: true, state: 'text' },
      response: { status: 200 },
    });
  }
  return Promise.resolve({ response: { status: 404 } });
}

beforeEach(() => {
  GET.mockReset();
  GET.mockImplementation(route);
  reply = { data: stepDetail(), response: { status: 200 } };
  $leftHost.set(RUN_ID);
});

afterEach(() => {
  cleanup();
  $leftHost.set(null);
  $leftView.set({ kind: 'diagram' });
});

async function mount(tab?: StepTab) {
  await act(async () => {
    render(
      createElement(StepView, {
        runId: RUN_ID,
        detail: runDetail([]),
        path: BUILD,
        tab,
        paneControls: createElement('span', null, 'controls'),
      }),
    );
  });
}

const calls = (path: string) => GET.mock.calls.filter(([p]) => p === path);
const selected = () => screen.getByRole('tab', { selected: true }).textContent;

describe('StepView', () => {
  it('reads the step by its encoded path and shows the head line', async () => {
    await mount();
    expect(calls(STEP)[0]![1]).toEqual({
      params: { path: { run_id: RUN_ID, step_path: encodeURIComponent(BUILD) } },
    });
    const head = screen.getByTestId('rp-step-view').querySelector('.rp-left-head')!;
    expect(within(head as HTMLElement).getByRole('button', { name: '‹ Diagram' })).toBeTruthy();
    expect(head.textContent).toContain('story 1-1 · build');
    expect(head.querySelector('[data-state="running"]')).not.toBeNull();
    expect(head.textContent).toContain('claude-opus-4 · attempt 2 of 2');
    expect(head.textContent).toContain('controls');
    expect(screen.getByText(`/runs/${RUN_ID}/steps/${encodeURIComponent(BUILD)}`)).toBeTruthy();
  });

  it('has five tabs, Log selected, and honours the tab asked for', async () => {
    await mount();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Log',
      'Prompt',
      'Files read / written',
      'Result',
      'Attempts',
    ]);
    expect(STEP_TABS.map(([key]) => key)).toEqual(['log', 'prompt', 'files', 'result', 'attempts']);
    expect(selected()).toBe('Log');
    expect(calls(LOG)[0]![1].params.path.attempt_id).toBe('att-2');
    cleanup();
    await mount('prompt');
    expect(selected()).toBe('Prompt');
  });

  it('moves across the tabs with the arrow keys', async () => {
    await mount();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Log' }), { key: 'ArrowLeft' });
    expect(selected()).toBe('Attempts');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Attempts' }), { key: 'ArrowRight' });
    expect(selected()).toBe('Log');
  });

  it('Prompt shows the dispatch and retry prompts, or says none was recorded', async () => {
    await mount('prompt');
    const panel = screen.getByRole('tabpanel');
    expect(panel.textContent).toContain('prompt 2');
    expect(panel.textContent).toContain('Retry prompt');
    expect(panel.textContent).toContain('again');
    cleanup();
    reply = {
      data: stepDetail({ attempts: [attempt(1, { dispatch_prompt: null })] }),
      response: { status: 200 },
    };
    await mount('prompt');
    expect(screen.getByRole('tabpanel').textContent).toBe(
      'No prompt was recorded for this attempt.',
    );
  });

  it('Result shows the result, or the command and its exit', async () => {
    await mount('result');
    expect(screen.getByRole('tabpanel').textContent).toBe('result 2');
    cleanup();
    reply = {
      data: stepDetail({
        kind: 'shell',
        attempts: [attempt(1, { command: 'make test', exit_code: 2, result: null })],
      }),
      response: { status: 200 },
    };
    await mount('result');
    expect(screen.getByRole('tabpanel').textContent).toContain('make test');
    expect(screen.getByRole('tabpanel').textContent).toContain('exit 2');
  });

  it('Files read / written come from the drawer read of the selected attempt', async () => {
    await mount('files');
    const panel = screen.getByRole('tabpanel');
    expect(panel.textContent).toContain('src/b.ts');
    expect(panel.textContent).toContain('src/a.ts +3 −1');
    expect(calls(DRAWER).at(-1)![1]).toEqual({
      params: { path: { run_id: RUN_ID, seq: 13, n: 2 } },
    });
  });

  it('Attempts selects an attempt, and the drawer read and the head follow (seq, n)', async () => {
    await mount('attempts');
    const rows = within(screen.getByRole('tabpanel')).getAllByRole('button');
    expect(rows).toHaveLength(2);
    expect(rows[1]!.textContent).toContain('1');
    expect(rows[1]!.textContent).toContain('failed');
    expect(rows[1]!.textContent).toContain('$0.40');
    expect(rows[1]!.textContent).toContain('61s');
    await act(async () => {
      fireEvent.click(rows[1]!);
    });
    expect(calls(DRAWER).at(-1)![1]).toEqual({
      params: { path: { run_id: RUN_ID, seq: 13, n: 1 } },
    });
    expect(screen.getByTestId('rp-step-view').textContent).toContain('attempt 1 of 2');
    fireEvent.click(screen.getByRole('tab', { name: 'Result' }));
    expect(screen.getByRole('tabpanel').textContent).toBe('result 1');
  });

  it('a 404 says the run has no such step, with the way back', async () => {
    reply = { response: { status: 404 } };
    await mount();
    expect(screen.getByRole('status').textContent).toBe(`This run has no step ${BUILD}.`);
    fireEvent.click(screen.getByRole('button', { name: '‹ Diagram' }));
    expect($leftView.get()).toEqual({ kind: 'diagram' });
    expect(location.pathname).toBe(`/runs/${RUN_ID}`);
  });

  it('another refusal says the step could not be read, and reads again', async () => {
    reply = { response: { status: 502 } };
    await mount();
    expect(screen.getByRole('status').textContent).toContain(
      'Step could not be read. The orchestrator answered 502',
    );
    reply = { data: stepDetail(), response: { status: 200 } };
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    });
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    cleanup();
    reply = new Error('offline');
    await mount();
    expect(screen.getByRole('status').textContent).toContain('answered nothing');
  });

  it('re-reads the step and the drawer on a tick only while the step runs', async () => {
    await mount('files');
    const before = [calls(STEP).length, calls(DRAWER).length];
    await act(async () => {
      forceTick();
    });
    expect([calls(STEP).length, calls(DRAWER).length]).toEqual([before[0]! + 1, before[1]! + 1]);
    cleanup();
    GET.mockClear();
    reply = {
      data: stepDetail({ status: 'done', attempts: [attempt(1, { status: 'done' })] }),
      response: { status: 200 },
    };
    await mount('files');
    const settled = [calls(STEP).length, calls(DRAWER).length];
    await act(async () => {
      forceTick();
    });
    expect([calls(STEP).length, calls(DRAWER).length]).toEqual(settled);
  });

  it('a failed re-read keeps the step on screen and says so above it', async () => {
    await mount();
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    reply = { response: { status: 502 } };
    await act(async () => {
      forceTick();
    });
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    expect(screen.getByRole('status').textContent).toContain('answered 502');
    const before = calls(STEP).length;
    reply = { data: stepDetail(), response: { status: 200 } };
    await act(async () => {
      forceTick();
    });
    expect(calls(STEP).length).toBe(before + 1);
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });

  it('reads the step again when the run page sees its state change', async () => {
    reply = {
      data: stepDetail({ status: 'queued', attempts: [] }),
      response: { status: 200 },
    };
    const props = {
      runId: RUN_ID,
      path: BUILD,
      paneControls: createElement('span', null, 'controls'),
    };
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(
        createElement(StepView, {
          ...props,
          detail: runDetail([step(BUILD, { status: 'queued' })]),
        }),
      );
    });
    await act(async () => {
      forceTick();
    });
    expect(calls(STEP)).toHaveLength(1);
    reply = { data: stepDetail(), response: { status: 200 } };
    await act(async () => {
      view.rerender(
        createElement(StepView, {
          ...props,
          detail: runDetail([step(BUILD, { status: 'running' })]),
        }),
      );
    });
    expect(calls(STEP)).toHaveLength(2);
    expect(screen.getByText(/attempt 2 of 2/)).not.toBeNull();
  });

  it('copy link copies the step address', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'copy link' }));
    expect(writeText).toHaveBeenCalledWith(
      `${location.origin}/runs/${RUN_ID}/steps/${encodeURIComponent(BUILD)}`,
    );
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: 'copy link' }));
  });

  it('a step with no attempt yet says not run', async () => {
    reply = {
      data: stepDetail({ status: 'queued', token: 'QUE', attempts: [] }),
      response: { status: 200 },
    };
    await mount();
    expect(screen.getByRole('tabpanel').textContent).toBe('not run');
    expect(screen.getByTestId('rp-step-view').textContent).toContain('— · attempt 0 of 0');
  });
});
