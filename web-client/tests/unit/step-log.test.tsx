// @vitest-environment jsdom
/**
 * The step view's log (orchestrator-ui-rebuild 2-6): its own cursor, the first page on mount,
 * one page per `$poll` tick while the attempt runs and none otherwise; jump to first error;
 * download raw; a failed read with Read again; the freed-worktree sentence for an old run.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import type { components } from '../../src/api/schema';
import StepLog from '../../src/components/run-page/StepLog';
import { $nowLog, resetNowLog } from '../../src/stores/now-log';
import { forceTick } from '../../src/stores/poll';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

type LogPageOut = components['schemas']['LogPageOut'];
type GateRecordOut = components['schemas']['GateRecordOut'];

const LOG = '/runs/{run_id}/attempts/{attempt_id}/log';

function page(lines: string[], next: number, over: Partial<LogPageOut> = {}) {
  return {
    data: { lines, next_cursor: next, eof: false, state: 'text', ...over },
    response: { status: 200 },
  };
}

const logCalls = () => GET.mock.calls.filter(([path]) => path === LOG);
const cursors = () => logCalls().map(([, opts]) => opts.params.query.cursor);

async function mount(live: boolean, detail = runDetail([])) {
  await act(async () => {
    render(createElement(StepLog, { runId: RUN_ID, detail, attemptId: 'att-1', live }));
  });
}

async function tick() {
  await act(async () => {
    forceTick();
  });
}

beforeEach(() => {
  GET.mockReset();
  resetNowLog();
});

afterEach(() => cleanup());

describe('StepLog', () => {
  it('reads the first page, then one page per tick while live, with the last cursor', async () => {
    GET.mockResolvedValueOnce(page(['one', 'two'], 2)).mockResolvedValue(page(['three'], 3));
    await mount(true);
    expect(screen.getByText('two')).not.toBeNull();
    await tick();
    await tick();
    expect(cursors()).toEqual([0, 2, 3]);
    expect(screen.getByRole('log').textContent).toContain('three');
    expect($nowLog.get().runId).toBe('');
  });

  it('reads nothing on a tick when not live', async () => {
    GET.mockResolvedValue(page(['one'], 1));
    await mount(false);
    await tick();
    expect(cursors()).toEqual([0]);
  });

  it('keeps reading on each tick while live even when a page reached the end so far', async () => {
    GET.mockResolvedValueOnce(page(['one'], 1, { eof: true })).mockResolvedValue(
      page(['two'], 2, { eof: true }),
    );
    await mount(true);
    await tick();
    expect(cursors()).toEqual([0, 1]);
    expect(screen.getByRole('log').textContent).toContain('two');
  });

  it('reads once more when the attempt ends, taking the lines written since the last tick', async () => {
    GET.mockResolvedValueOnce(page(['one'], 1, { eof: true })).mockResolvedValue(
      page(['last'], 2, { eof: true }),
    );
    const props = { runId: RUN_ID, detail: runDetail([]), attemptId: 'att-1' };
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(createElement(StepLog, { ...props, live: true }));
    });
    await act(async () => {
      view.rerender(createElement(StepLog, { ...props, live: false }));
    });
    expect(cursors()).toEqual([0, 1]);
    expect(screen.getByRole('log').textContent).toContain('last');
    await tick();
    expect(cursors()).toEqual([0, 1]);
  });

  it('reads on past a full page and stops at a short one', async () => {
    const full = Array.from({ length: 200 }, (_, i) => `line ${i}`);
    GET.mockResolvedValueOnce(page(full, 200)).mockResolvedValue(page(['tail'], 205));
    await mount(false);
    expect(cursors()).toEqual([0, 200]);
    expect(logCalls()[0]![1].params.query.limit).toBe(200);
    expect(screen.getByRole('log').textContent).toContain('tail');
  });

  it('jump to first error marks the line and pauses following', async () => {
    GET.mockResolvedValue(page(['ok', 'Error: boom', 'later error'], 3));
    await mount(false);
    fireEvent.click(screen.getByRole('button', { name: 'jump to first error' }));
    const marked = document.querySelector('[data-first-error]')!;
    expect(marked.textContent).toBe('Error: boom');
    expect(screen.getByRole('button', { name: 'following paused — jump to latest' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'following paused — jump to latest' }));
    expect(screen.queryByRole('button', { name: /following paused/ })).toBeNull();
  });

  it('offers no jump when no line reads as an error', async () => {
    GET.mockResolvedValue(page(['ok'], 1));
    await mount(false);
    expect(screen.queryByRole('button', { name: 'jump to first error' })).toBeNull();
  });

  it('pauses following when scrolled away from the end', async () => {
    GET.mockResolvedValue(page(['a', 'b'], 2));
    await mount(false);
    const box = screen.getByRole('log');
    Object.defineProperty(box, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(box, 'clientHeight', { value: 100, configurable: true });
    box.scrollTop = 10;
    fireEvent.scroll(box);
    expect(screen.getByRole('button', { name: /following paused/ })).toBeTruthy();
  });

  it('links the raw download through the proxy', async () => {
    GET.mockResolvedValue(page(['a'], 1));
    await mount(false);
    expect(screen.getByRole('link', { name: 'download raw' }).getAttribute('href')).toBe(
      `/api/runs/${RUN_ID}/attempts/att-1/log?download=true`,
    );
  });

  it('a page with no output says so', async () => {
    GET.mockResolvedValue(page([], 0, { state: 'no_output', reason: null, eof: true }));
    await mount(false);
    expect(screen.getByRole('log').textContent).toBe(
      'no output · the command ran and printed nothing',
    );
  });

  it('a failed read says so and reads the same cursor again', async () => {
    GET.mockResolvedValueOnce(page(['a'], 1))
      .mockResolvedValueOnce({ response: { status: 502 } })
      .mockResolvedValue(page(['b'], 2));
    await mount(true);
    await tick();
    expect(screen.getByRole('alert').textContent).toContain(
      'Log could not be read. The orchestrator answered 502',
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    });
    expect(cursors()).toEqual([0, 1, 1]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('log').textContent).toContain('b');
  });

  it('a request that never reached the API names nothing', async () => {
    GET.mockRejectedValue(new Error('offline'));
    await mount(false);
    expect(screen.getByRole('alert').textContent).toContain('answered nothing');
  });

  it('a 404 for a run ended more than 7 days ago shows the freed-worktree sentence', async () => {
    const ended: GateRecordOut = {
      id: 'g9',
      at: '2026-01-02T00:00:00Z',
      path: null,
      event: 'failed',
      actor: 'machine',
      text: '',
      attempt_n: null,
    };
    const detail = runDetail([], { run: { status: 'failed' }, gate_record: [ended] });
    GET.mockResolvedValue({ response: { status: 404 } });
    await mount(false, detail);
    expect(screen.getByText(/This log is no longer kept on the instance/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Read again' })).toBeNull();
  });
});
