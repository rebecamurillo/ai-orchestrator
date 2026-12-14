// @vitest-environment jsdom
/**
 * The panel's Now tab (orchestrator-ui-rebuild 2-2): today's stop zone inside `#now`, an
 * answer posted through the island's `onSignal` with the body `answerBody` builds, the
 * command block when a terminal is open, and a session message posted and re-read.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

type SessionProps = Parameters<typeof import('../../src/components/run/SessionPanel').default>[0];
const session: Partial<SessionProps> = {};
vi.mock('../../src/components/run/SessionPanel', () => ({
  default: (p: SessionProps) => {
    Object.assign(session, p);
    return null;
  },
}));

import PanelNow, { type PanelNowProps } from '../../src/components/run-page/PanelNow';
import { answerBody } from '../../src/lib/run/answer';
import type { RunDetailOut } from '../../src/lib/run/detail';
import { messageBody } from '../../src/lib/run/session';
import { resetRequestDraft } from '../../src/stores/request-draft';
import type { TerminalOut } from '../../src/lib/run/terminal';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

const BUILD = 'epics[0].stories[0].build';

function blocked(): RunDetailOut {
  return runDetail(
    [
      {
        seq: 1,
        path: BUILD,
        label: 'build',
        kind: 'agent',
        gate: 'liveness',
        status: 'blocked',
        token: 'BLK',
        reason: null,
        attempts: 1,
        latest: {
          n: 1,
          started_at: null,
          ended_at: null,
          seconds: null,
          harness: 'claude',
          model: 'claude-opus-4',
          exit_code: 0,
          cost_usd: null,
          log_tail: [],
        },
      },
    ],
    {
      run: { status: 'needs_you', park_seq: 3 },
      alert: {
        token: 'BLK',
        reason: '## Auto Run Result\n\nWhich channel should this post to?',
        park_kind: 'blocked',
        attribution: { harness: 'claude', model: 'claude-opus-4', ended_at: null },
      },
      stories: [{ epic_index: 0, story_id: '1-1', state: 'current' }],
      admitted_signals: ['answer', 'cancel'],
    },
  );
}

function props(over: Partial<PanelNowProps> = {}): PanelNowProps {
  return {
    runId: RUN_ID,
    detail: blocked(),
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

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
  GET.mockResolvedValue({ response: { status: 404 } });
});

afterEach(() => {
  cleanup();
  resetRequestDraft(null);
});

describe('PanelNow', () => {
  // Revised: orchestrator-ui-rebuild 2-4, 2026-12-14 — the stop zone replaced by the request
  // (EXPERIENCE § 4.5; ux-5): the answer is a card, a note and "Send answer" through onAnswer,
  // carrying the stop it was chosen at.
  it('renders the request inside #now and posts the answer through onAnswer', async () => {
    const p = props();
    render(createElement(PanelNow, p));

    const now = document.getElementById('now')!;
    expect(now.tabIndex).toBe(-1);
    const request = document.getElementById('request')!;
    expect(now.contains(request)).toBe(true);

    fireEvent.click(screen.getByRole('radio', { name: /^Answer/ }));
    fireEvent.change(screen.getByLabelText('Your answer'), {
      target: { value: 'the ops channel' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    });

    expect(p.onAnswer).toHaveBeenCalledWith({
      ...answerBody('the ops channel', 'restart'),
      stop: 3,
    });
    expect(p.onSignal).not.toHaveBeenCalled();
  });

  it('leaves Pause and Cancel to the state block and header when the run is at no stop', () => {
    render(
      createElement(
        PanelNow,
        props({ detail: runDetail([], { admitted_signals: ['pause', 'cancel'] }) }),
      ),
    );
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.queryByTestId('wf-cancel')).toBeNull();
    expect(document.getElementById('now')).not.toBeNull();
  });

  it('shows a refused signal in the stop', () => {
    render(
      createElement(
        PanelNow,
        props({
          error: { status: 409, title: 'conflict', type: 'about:blank', detail: 'stale stop' },
        }),
      ),
    );
    expect(document.getElementById('now')!.textContent).toContain('stale stop');
  });

  it('renders the command block when a terminal is open', () => {
    const terminal = {
      command: 'claude --resume s1',
      session_lifetime_ends_at: null,
      in_progress: false,
    } as TerminalOut;
    const detail = runDetail([], {
      run: { status: 'failed', terminal },
      admitted_signals: ['retry', 'cancel'],
    });
    const p = props({ detail });
    render(createElement(PanelNow, p));

    expect(document.getElementById('now')!.textContent).toContain('claude --resume s1');
  });

  it('reads the planned file of a spec checkpoint once per path', async () => {
    const detail = runDetail([], {
      run: { status: 'needs_you', park_seq: 1 },
      alert: {
        token: 'CHK',
        reason: 'spec ready',
        park_kind: 'checkpoint',
        row_kind: 'agent',
        attribution: null,
      },
      stories: [{ epic_index: 0, story_id: '1-1', state: 'current' }],
      admitted_signals: ['continue', 'cancel'],
    });
    GET.mockResolvedValue({
      data: { path: 'docs/initiative/stories/1-1-x.md', content: '# planned', size: 9 },
      response: { status: 200 },
    });
    await act(async () => {
      render(createElement(PanelNow, props({ detail })));
    });
    const files = GET.mock.calls.filter(([path]) => path === '/runs/{run_id}/files');
    expect(files).toHaveLength(1);
    expect(files[0]![1].params.query).toEqual({ path: 'docs/initiative/stories/1-1-*.md' });
  });

  it("never shows the previous checkpoint's planned file while the next one is read", async () => {
    const checkpoint = (story: string, seq: number) =>
      runDetail([], {
        run: { status: 'needs_you', park_seq: seq },
        alert: {
          token: 'CHK',
          reason: 'spec ready',
          park_kind: 'checkpoint',
          row_kind: 'agent',
          attribution: null,
        },
        stories: [{ epic_index: 0, story_id: story, state: 'current' }],
        admitted_signals: ['continue', 'cancel'],
      });
    GET.mockResolvedValueOnce({
      data: { path: 'docs/initiative/stories/1-1-x.md', content: 'PLANNED-ONE', size: 11 },
      response: { status: 200 },
    });
    let view: ReturnType<typeof render> | undefined;
    await act(async () => {
      view = render(createElement(PanelNow, props({ detail: checkpoint('1-1', 1) })));
    });
    expect(document.getElementById('now')!.textContent).toContain('PLANNED-ONE');

    GET.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => {
      view!.rerender(createElement(PanelNow, props({ detail: checkpoint('1-2', 2) })));
    });
    expect(document.getElementById('now')!.textContent).not.toContain('PLANNED-ONE');
  });
});

describe('PanelNow session messages', () => {
  it('posts a message and re-reads the run', async () => {
    const p = props();
    render(createElement(PanelNow, p));
    POST.mockResolvedValueOnce({ data: {}, response: { status: 202 } });

    let refused: unknown = 'unset';
    await act(async () => {
      refused = await session.onMessage!('look at the test');
    });

    expect(POST).toHaveBeenCalledWith('/runs/{run_id}/session/messages', {
      params: { path: { run_id: RUN_ID } },
      body: messageBody('look at the test'),
    });
    expect(refused).toBeNull();
    expect(p.onRefresh).toHaveBeenCalledTimes(1);
  });

  it('returns a refusal, shows it, and re-reads on a 409', async () => {
    const p = props();
    render(createElement(PanelNow, p));
    const problem = { status: 409, title: 'conflict', type: 'about:blank', detail: 'turn running' };
    POST.mockResolvedValueOnce({ error: problem, response: { status: 409 } });

    let refused: unknown = null;
    await act(async () => {
      refused = await session.onMessage!('again');
    });

    expect(refused).toEqual(problem);
    expect(p.onRefresh).toHaveBeenCalledTimes(1);
    expect(document.getElementById('now')!.textContent).toContain('turn running');
  });

  it('names the request when the message cannot be sent', async () => {
    render(createElement(PanelNow, props()));
    POST.mockRejectedValueOnce(new Error('offline'));

    let refused: { detail?: string } | null = null;
    await act(async () => {
      refused = (await session.onMessage!('x')) as { detail?: string } | null;
    });

    expect(refused!.detail).toBe(`POST /api/runs/${RUN_ID}/session/messages → network error`);
  });

  it('hands session start and end to onSignal', async () => {
    const p = props();
    render(createElement(PanelNow, p));
    await session.onStart!({ kind: 'session_start' });
    await session.onEnd!({ kind: 'session_end' });
    expect(p.onSignal).toHaveBeenCalledWith('session_start', { kind: 'session_start' });
    expect(p.onSignal).toHaveBeenCalledWith('session_end', { kind: 'session_end' });
  });
});
