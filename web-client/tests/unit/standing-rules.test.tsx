// @vitest-environment jsdom
/**
 * Standing rules (issue #99): the lib that reads them and builds the two bodies, the list with
 * its Revoke buttons in the Now tab, and the request's "keep as a standing rule" box.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));
vi.mock('../../src/components/run/SessionPanel', () => ({ default: () => null }));

import PanelNow, { type PanelNowProps } from '../../src/components/run-page/PanelNow';
import StandingRules from '../../src/components/run-page/StandingRules';
import { answerBody } from '../../src/lib/run/answer';
import type { RunDetailOut } from '../../src/lib/run/detail';
import { choiceBody } from '../../src/lib/run/request';
import {
  canRevoke,
  KEEP_STANDING_LABEL,
  revokeRuleBody,
  standingRules,
  STANDING_HEADING,
  withStanding,
  type StandingRuleOut,
} from '../../src/lib/run/standing';
import { resetRequestDraft } from '../../src/stores/request-draft';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

const BUILD = 'epics[0].stories[0].build';
const RULE: StandingRuleOut = {
  id: '01a06887-79ab-759b-97a0-71c32ad939c2',
  text: 'Adding registry rows for new files is allowed, add only.',
  path: BUILD,
  at: '2026-12-24T10:00:00Z',
};

function blocked(over: Partial<RunDetailOut['run']> = {}, admitted = ['answer', 'cancel']) {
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
        latest: null,
      },
    ],
    {
      run: { status: 'needs_you', park_seq: 3, ...over },
      alert: {
        token: 'BLK',
        reason: 'May I add a registry row?',
        park_kind: 'blocked',
        attribution: { harness: 'claude', model: 'claude-opus-4', ended_at: null },
      },
      stories: [{ epic_index: 0, story_id: '1-1', state: 'current' }],
      admitted_signals: admitted as RunDetailOut['admitted_signals'],
    },
  );
}

function props(detail: RunDetailOut): PanelNowProps {
  return {
    runId: RUN_ID,
    detail,
    session: null,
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

describe('the standing lib', () => {
  it('reads the rules, and an older response as none', () => {
    expect(standingRules(blocked({ standing_rules: [RULE] }))).toEqual([RULE]);
    expect(standingRules(blocked())).toEqual([]);
  });

  it('lets the server decide whether a revoke is offered', () => {
    expect(canRevoke(blocked({}, ['answer', 'cancel', 'revoke_rule']))).toBe(true);
    expect(canRevoke(blocked())).toBe(false);
  });

  it('builds the revoke body and marks only an answer standing', () => {
    expect(revokeRuleBody(RULE.id)).toEqual({ kind: 'revoke_rule', payload: { rule_id: RULE.id } });
    expect(withStanding(answerBody('add only'), true)).toEqual({
      kind: 'answer',
      payload: { text: 'add only', mode: 'restart', standing: true },
    });
    expect(withStanding(answerBody('add only'), false)).toEqual(answerBody('add only'));
    expect(withStanding({ kind: 'retry' }, true)).toEqual({ kind: 'retry' });
  });

  it('carries the box through the answer card only', () => {
    const input = { note: ' add only ', mode: 'restart', amount: '', standing: true };
    expect(choiceBody(blocked(), 'answer', input, 3)).toEqual({
      kind: 'answer',
      payload: { text: 'add only', mode: 'restart', standing: true },
      stop: 3,
    });
    expect(choiceBody(blocked(), 'cancel', input, 3)).toEqual({
      kind: 'cancel',
      payload: { confirm: true },
      stop: 3,
    });
  });
});

function list(over: Partial<Parameters<typeof StandingRules>[0]> = {}) {
  return createElement(StandingRules, {
    rules: [RULE],
    canRevoke: true,
    posting: false,
    onRevoke: vi.fn(),
    ...over,
  });
}

describe('StandingRules', () => {
  it('renders nothing for a run that holds no rule', () => {
    const { container } = render(list({ rules: [] }));
    expect(container.innerHTML).toBe('');
  });

  it('lists each rule with where it was given, and revokes by id', () => {
    const onRevoke = vi.fn();
    render(list({ onRevoke }));

    expect(screen.getByRole('region', { name: STANDING_HEADING }).textContent).toContain(RULE.text);
    expect(screen.getByText(`· given at ${BUILD}`, { exact: false })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `Revoke standing rule: ${RULE.text}` }));
    expect(onRevoke).toHaveBeenCalledWith(RULE.id);
  });

  it('offers no button the server did not admit, and none while a signal is posting', () => {
    const { rerender } = render(list({ canRevoke: false }));
    expect(screen.queryByRole('button')).toBeNull();
    rerender(list({ posting: true }));
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('PanelNow with standing rules', () => {
  it('posts revoke_rule through onSignal', () => {
    const p = props(blocked({ standing_rules: [RULE] }, ['answer', 'cancel', 'revoke_rule']));
    render(createElement(PanelNow, p));

    fireEvent.click(screen.getByRole('button', { name: `Revoke standing rule: ${RULE.text}` }));

    expect(p.onSignal).toHaveBeenCalledWith('revoke_rule', revokeRuleBody(RULE.id));
  });

  it('sends an answer marked standing when the box is ticked', async () => {
    const p = props(blocked());
    render(createElement(PanelNow, p));

    expect(screen.queryByLabelText(KEEP_STANDING_LABEL)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /^Answer/ }));
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'add only' } });
    fireEvent.click(screen.getByLabelText(KEEP_STANDING_LABEL));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    });

    expect(p.onAnswer).toHaveBeenCalledWith({
      kind: 'answer',
      payload: { text: 'add only', mode: 'restart', standing: true },
      stop: 3,
    });
  });
});
