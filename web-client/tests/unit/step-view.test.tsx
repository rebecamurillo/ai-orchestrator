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

  // Revised: story 2-7, 2026-12-14 (Operator answer, park 7: tabs by step kind) — a shell step
  // has no Result tab; its command and exit lead its Log, and an address asking Result opens Log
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
    expect(selected()).toBe('Log');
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

  // Revised: story 2-7, 2026-12-14 (Operator answer, park 7: Attempts in run order with seq,
  // n, started, duration, exit, cost) — attempt 1 is now the first row
  it('Attempts selects an attempt, and the drawer read and the head follow (seq, n)', async () => {
    await mount('attempts');
    const rows = within(screen.getByRole('tabpanel')).getAllByRole('button');
    expect(rows).toHaveLength(2);
    const first = screen.getByTestId('rp-attempt-1');
    expect(first.textContent).toContain('1');
    expect(first.textContent).toContain('failed');
    expect(first.textContent).toContain('$0.40');
    expect(first.textContent).toContain('61s');
    await act(async () => {
      fireEvent.click(rows[0]!);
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

// Operator answer, story 2-7 park 7 (2026-12-14): the step view takes over the old drawer and
// step page — attempts in run order, the retry prompt under its attempt, reach agent, tabs by
// step kind and the run's trace link
describe('StepView places of the old drawer and step page (story 2-7)', () => {
  it('Attempts lists seq, n, started, duration, exit and cost in run order', async () => {
    reply = {
      data: stepDetail({
        attempts: [
          attempt(2, { started_at: '2026-12-14T09:10:00Z', exit_code: 0, seconds: 125 }),
          attempt(1, { started_at: '2026-12-14T09:00:00Z', exit_code: 1, cost_usd: null }),
        ],
      }),
      response: { status: 200 },
    };
    await mount('attempts');
    const table = screen.getByTestId('rp-step-attempts');
    expect([...table.querySelectorAll('th')].map((th) => th.textContent)).toEqual([
      'seq',
      'n',
      'started',
      'duration',
      'exit',
      'cost',
    ]);
    const cells = (n: number) =>
      [...screen.getByTestId(`rp-attempt-${n}`).querySelectorAll('td')].map((td) => td.textContent);
    expect(cells(1)[0]).toBe('13');
    expect(cells(1).slice(2)).toEqual(['2026-12-14 09:00Z', '61s', '1', '—']);
    expect(cells(2).slice(2)).toEqual(['2026-12-14 09:10Z', '125s', '0', '$0.40']);
    const order = [...table.querySelectorAll('tr[data-testid^="rp-attempt-"]')].map((tr) =>
      tr.getAttribute('data-testid'),
    );
    expect(order).toEqual(['rp-attempt-1', 'rp-attempt-2']);
  });

  it('shows the retry prompt under the attempt it started, and none without one', async () => {
    await mount('attempts');
    expect(screen.getByTestId('rp-attempt-2-retry-prompt').textContent).toContain('again');
    expect(screen.queryByTestId('rp-attempt-1-retry-prompt')).toBeNull();
  });

  it('offers Reach agent when the attempt has a resume command, and copies it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    reply = {
      data: stepDetail({
        attempts: [attempt(1, { resume_command: 'opencode run --session s1' })],
      }),
      response: { status: 200 },
    };
    await mount('reach');
    expect(selected()).toBe('Reach agent');
    expect(screen.getByTestId('rp-step-reach').textContent).toContain('opencode run --session s1');
    fireEvent.click(screen.getByRole('button', { name: 'copy resume command' }));
    expect(writeText).toHaveBeenCalledWith('opencode run --session s1');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('has no Reach agent without a resume command; asking for it opens Log', async () => {
    await mount('reach');
    expect(screen.queryByRole('tab', { name: 'Reach agent' })).toBeNull();
    expect(selected()).toBe('Log');
  });

  it('a shell step has no Prompt, Result or Reach agent tab', async () => {
    reply = {
      data: stepDetail({
        kind: 'shell',
        attempts: [attempt(1, { command: 'make lint', resume_command: 'x' })],
      }),
      response: { status: 200 },
    };
    await mount();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Log',
      'Files read / written',
      'Attempts',
    ]);
  });

  it('a not-run step says why', async () => {
    reply = {
      data: stepDetail({
        status: 'skipped',
        token: 'SKP',
        reason: 'skipped · no command',
        attempts: [],
      }),
      response: { status: 200 },
    };
    await mount();
    expect(screen.getByRole('tabpanel').textContent).toBe('not run · skipped · no command');
    fireEvent.click(screen.getByRole('tab', { name: 'Files read / written' }));
    expect(screen.getByRole('tabpanel').textContent).toBe('not run · skipped · no command');
  });

  it('links the run trace in Langfuse when the run has one', async () => {
    await act(async () => {
      render(
        createElement(StepView, {
          runId: RUN_ID,
          detail: runDetail([], {
            cost: { ...runDetail([]).cost, trace_url: 'https://langfuse.example/trace/1' },
          }),
          path: BUILD,
          paneControls: null,
        }),
      );
    });
    expect(screen.getByTestId('wf-trace').getAttribute('href')).toBe(
      'https://langfuse.example/trace/1',
    );
    cleanup();
    await mount();
    expect(screen.queryByTestId('wf-trace')).toBeNull();
  });
});
