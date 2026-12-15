// @vitest-environment jsdom
/**
 * A `conversation` stop in Now (orchestrator-ui-rebuild story 2-7, AC13; BR-5, Operator ruling
 * (1) of 2026-12-14): the session's close control shows under the request as on the old page,
 * and the request's composer is the only one that sends.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import PanelNow, { type PanelNowProps } from '../../src/components/run-page/PanelNow';
import type { SessionOut } from '../../src/lib/run/session';
import { resetRequestDraft } from '../../src/stores/request-draft';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

const session = {
  active: true,
  anchor_edits: [],
  available: false,
  harness: null,
  model: null,
  scope: 'run',
  scopes: [],
  turn_running: false,
  turns: [
    {
      attempt_id: 'a',
      cost_usd: null,
      ended_at: null,
      exit_code: 0,
      message: 'm',
      reply: 'Which users does this cover?',
      started_at: null,
      status: 'done',
      turn: 1,
    },
  ],
} as SessionOut;

function props(admitted: PanelNowProps['detail']['admitted_signals']): PanelNowProps {
  return {
    runId: RUN_ID,
    detail: runDetail([], {
      run: { status: 'needs_you', park_seq: 8 },
      alert: { token: 'BLK', reason: 'reply', park_kind: 'conversation', attribution: null },
      admitted_signals: admitted,
    }),
    session,
    posting: null,
    error: null,
    onSignal: vi.fn(() => Promise.resolve(null)),
    onAnswer: vi.fn(() => Promise.resolve(null)),
    onRefresh: vi.fn(() => Promise.resolve()),
  };
}

beforeEach(() => {
  GET.mockReset();
  GET.mockResolvedValue({ response: { status: 404 } });
});

afterEach(() => {
  cleanup();
  resetRequestDraft(null);
});

describe('a conversation stop in Now', () => {
  it('shows the session close control and exactly one composer', async () => {
    const p = props(['cancel', 'session_end']);
    render(createElement(PanelNow, p));
    const now = document.getElementById('now')!;

    expect(now.querySelectorAll('textarea')).toHaveLength(1);
    expect(document.getElementById('request')!.contains(now.querySelector('textarea'))).toBe(true);
    expect(screen.queryByTestId('wf-session-message')).toBeNull();
    const close = screen.getByTestId('wf-session-close');
    expect(now.contains(close)).toBe(true);

    await act(async () => {
      fireEvent.click(close);
    });
    expect(p.onSignal).toHaveBeenCalledWith(
      'session_end',
      expect.objectContaining({ kind: 'session_end' }),
    );
  });

  it('shows no close control when no session is open', () => {
    render(createElement(PanelNow, { ...props(['cancel']), session: null }));
    expect(screen.queryByTestId('wf-session-close')).toBeNull();
  });
});
