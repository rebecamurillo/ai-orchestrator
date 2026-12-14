/**
 * The request's pure half (orchestrator-ui-rebuild 2-4): the cards `admitted_signals` gives, the
 * attribution, the reference, the material, the body each card posts — always with the stop
 * it was chosen at (AD-24) — and the sentences around the send button.
 */
import { describe, expect, it } from 'vitest';

import type { components } from '../../src/api/schema';
import { acceptBody } from '../../src/lib/run/accept';
import { answerBody } from '../../src/lib/run/answer';
import { budgetRaiseBody } from '../../src/lib/run/budget';
import type { RunDetailOut } from '../../src/lib/run/detail';
import {
  afterLine,
  answerSentText,
  attributionLine,
  canSend,
  choiceBody,
  conversationAsked,
  material,
  refusalText,
  requestChoices,
  requestVars,
  sendLabel,
  STOP_CHANGED_NOTICE,
  whyReference,
} from '../../src/lib/run/request';
import { retryBody, signalBody } from '../../src/lib/run/signals';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

type StepRowOut = components['schemas']['StepRowOut'];
type AlertOut = components['schemas']['AlertOut'];
type SessionOut = components['schemas']['SessionOut'];

const BUILD = 'epics[1].stories[0].build';
const PARKED_AT = '2026-12-14T08:30:00Z';

function row(over: Partial<StepRowOut> = {}): StepRowOut {
  return {
    seq: 5,
    path: BUILD,
    label: 'build',
    kind: 'agent',
    gate: 'liveness',
    status: 'blocked',
    token: 'BLK',
    reason: null,
    attempts: 2,
    latest: {
      n: 2,
      started_at: null,
      ended_at: null,
      seconds: null,
      harness: 'claude',
      model: 'm',
      exit_code: 0,
      cost_usd: null,
      log_tail: [],
    },
    ...over,
  };
}

function parked(
  park: NonNullable<AlertOut['park_kind']>,
  admitted: RunDetailOut['admitted_signals'],
  alert: Partial<AlertOut> = {},
  steps: StepRowOut[] = [row()],
): RunDetailOut {
  return runDetail(steps, {
    run: { status: 'needs_you', park_seq: 7 },
    alert: { token: 'BLK', reason: 'why', park_kind: park, attribution: null, ...alert },
    stories: [{ epic_index: 1, story_id: '2-1', state: 'current' }],
    gate_record: [
      {
        id: 'g',
        at: PARKED_AT,
        path: BUILD,
        event: park,
        actor: 'machine',
        text: '',
        attempt_n: 2,
      },
    ],
    admitted_signals: admitted,
  });
}

describe('requestVars and requestChoices', () => {
  it('reads the parked row, the next attempt, the story and the epic', () => {
    expect(requestVars(parked('blocked', ['answer']))).toEqual({
      step: 'build',
      path: BUILD,
      attempt: 2,
      next: 3,
      story: '2-1',
      epic: 2,
    });
    const noRow = runDetail([], { run: { status: 'needs_you' }, admitted_signals: ['answer'] });
    expect(requestVars(noRow).step).toBe('the step');
  });

  it('offers admitted_signals as read, in display order, dropping non-request kinds', () => {
    const detail = parked('blocked', ['cancel', 'skip_story', 'pause', 'retry', 'answer']);
    const choices = requestChoices(detail, requestVars(detail));
    expect(choices.map((c) => c.kind)).toEqual(['answer', 'retry', 'skip_story', 'cancel']);
    expect(choices[1]).toEqual({
      kind: 'retry',
      label: 'Retry build',
      causes: 'build runs again as attempt 3; a note replaces the template’s retry prompt.',
      after: 'build runs again as attempt 3',
    });
  });

  it('offers no card on a conversation stop', () => {
    const detail = parked('conversation', ['answer', 'cancel']);
    expect(requestChoices(detail, requestVars(detail))).toEqual([]);
  });

  it('uses the default words when the alert names no park kind', () => {
    const detail = runDetail([], { run: { status: 'needs_you' }, admitted_signals: ['continue'] });
    expect(requestChoices(detail, requestVars(detail))[0]!.label).toBe('Continue');
  });
});

describe('attribution, reference and material', () => {
  it('attributes the request to the step, the attempt and the time it stopped', () => {
    expect(attributionLine(parked('blocked', ['answer']))).toBe(
      'Request · build · attempt 2 · 2026-12-14 08:30Z',
    );
  });

  it('names the command and its exit, the ambiguous files, or the done checkpoint', () => {
    expect(
      whyReference(
        parked('verify_failed', ['retry'], { payload: { command: 'make test', code: 2 } }),
      ),
    ).toBe('make test exited 2');
    expect(
      whyReference(
        parked('misconfigured', ['retry'], { reason: 'ambiguous story file: a.md, b.md' }),
      ),
    ).toBe('a.md, b.md');
    const done = parked('checkpoint', ['continue'], {
      row_kind: 'git.push',
      checkpoint_story: {
        story_id: '2-1',
        title: 'Login',
        attempts: 2,
        cost_usd: '1.20',
        verify: 'done',
      },
    } as Partial<AlertOut>);
    expect(whyReference(done)).toBe('story 2-1 · Login · 2 attempts · $1.20 · verify done');
    expect(whyReference(parked('blocked', ['answer']))).toBeNull();
    expect(
      whyReference(parked('verify_failed', ['retry'], { payload: { command: 'x' } })),
    ).toBeNull();
  });

  // Revised: orchestrator-ui-rebuild 2-6, 2026-12-14 — every material link is the file view's
  // address on the run page (story 4: "story 6 gives the address"), the diff only for a hit.
  it('lists the protected files with their diff, and the planned story file', () => {
    const hits = parked('protected_path', ['continue'], {
      payload: { hits: [{ path: 'tests/a.test.ts', kind: 'modified' }] },
    });
    expect(material(hits, RUN_ID, null)).toEqual([
      {
        label: 'tests/a.test.ts',
        path: 'tests/a.test.ts',
        href: `/runs/${RUN_ID}/files/tests/a.test.ts?diff=1`,
        diff: true,
      },
    ]);
    const spec = parked('checkpoint', ['continue', 'answer'], { row_kind: 'agent' });
    const file = { path: 'docs/initiative/stories/2-1-login.md', content: '# x', size: 3 };
    expect(material(spec, RUN_ID, file as never)).toEqual([
      {
        label: file.path,
        path: file.path,
        href: `/runs/${RUN_ID}/files/docs/initiative/stories/2-1-login.md`,
        diff: false,
        planned: true,
      },
    ]);
    expect(material(spec, RUN_ID, null)).toEqual([]);
    expect(material(parked('blocked', ['answer']), RUN_ID, file as never)).toEqual([]);
  });
});

describe('choiceBody', () => {
  const input = { note: '  use the ops channel ', mode: 'session', amount: ' 25.00 ' };

  it('carries the stop it was chosen at on every kind', () => {
    const blocked = parked('blocked', ['answer']);
    expect(choiceBody(blocked, 'answer', input, 3)).toEqual({
      ...answerBody('use the ops channel', 'session'),
      stop: 3,
    });
    expect(choiceBody(blocked, 'retry', input, 3)).toEqual({
      ...retryBody('session', '  use the ops channel '),
      stop: 3,
    });
    expect(choiceBody(blocked, 'continue', input, 3)).toEqual({ kind: 'continue', stop: 3 });
    expect(choiceBody(blocked, 'budget_raise', input, 3)).toEqual({
      ...budgetRaiseBody('25.00'),
      stop: 3,
    });
    expect(choiceBody(blocked, 'cancel', input, 3)).toEqual({
      kind: 'cancel',
      payload: { confirm: true },
      stop: 3,
    });
    for (const kind of ['skip_step', 'skip_story', 'skip_epic'] as const) {
      expect(choiceBody(blocked, kind, input, 3)).toEqual({ ...signalBody(kind), stop: 3 });
    }
  });

  it('rejects a planned story in restart mode, and accepts exactly the recorded files', () => {
    const spec = parked('checkpoint', ['answer'], { row_kind: 'agent' });
    expect(choiceBody(spec, 'answer', input, 1)).toEqual({
      ...answerBody('use the ops channel', 'restart'),
      stop: 1,
    });
    const hits = parked('protected_path', ['continue'], {
      payload: { hits: [{ path: 'a', kind: 'added' }, { path: 'b' }] },
    });
    expect(choiceBody(hits, 'continue', input, 9)).toEqual({ ...acceptBody(['a', 'b']), stop: 9 });
  });
});

describe('the send button and its sentences', () => {
  const base = { note: '', amount: '', posting: false };

  it('sends only with a choice, never while posting, never an empty answer or budget', () => {
    expect(canSend({ ...base, choice: null })).toBe(false);
    expect(canSend({ ...base, choice: 'retry' })).toBe(true);
    expect(canSend({ ...base, choice: 'retry', posting: true })).toBe(false);
    expect(canSend({ ...base, choice: 'answer', note: '  ' })).toBe(false);
    expect(canSend({ ...base, choice: 'answer', note: 'x' })).toBe(true);
    expect(canSend({ ...base, choice: 'budget_raise' })).toBe(false);
    expect(canSend({ ...base, choice: 'budget_raise', amount: '20' })).toBe(true);
  });

  it('says what sending does', () => {
    expect(sendLabel('cancel')).toBe('Send answer and stop the run');
    expect(sendLabel('retry')).toBe('Send answer');
    expect(sendLabel(null)).toBe('Send answer');
    expect(
      afterLine({ kind: 'retry', label: 'l', causes: 'c', after: 'build runs again' }, 3),
    ).toBe('After your answer: build runs again.');
    expect(afterLine(null, 3)).toBe('Choose one of the 3.');
  });

  it('words a refusal, a sent answer and a moved stop', () => {
    expect(
      refusalText({ status: 409, title: 'conflict', type: 'about:blank', detail: 'stale' }),
    ).toBe('The answer was not recorded: stale. The run still waits on you.');
    expect(refusalText({ status: 409, title: 'conflict', type: 'about:blank' })).toBe(
      'The answer was not recorded: conflict. The run still waits on you.',
    );
    expect(
      answerSentText(new Date(PARKED_AT), 'Retry build', 'build runs again as attempt 3'),
    ).toBe(
      'Answer sent 2026-12-14 08:30Z · Retry build. Build runs again as attempt 3. Your answer is in History.',
    );
    expect(STOP_CHANGED_NOTICE).toContain('another stop');
  });
});

describe('conversationAsked', () => {
  const turn = (reply: string) => ({
    attempt_id: 'a',
    cost_usd: null,
    ended_at: null,
    exit_code: 0,
    message: 'm',
    reply,
    started_at: null,
    status: 'done' as const,
    turn: 1,
  });
  const session = (turns: ReturnType<typeof turn>[]): SessionOut => ({
    active: true,
    anchor_edits: [],
    available: true,
    harness: null,
    model: null,
    scope: null,
    scopes: [],
    turn_running: false,
    turns,
  });

  it("asks the last turn's reply, else the alert's reason", () => {
    const detail = parked('conversation', ['cancel'], { reason: 'Reply in the conversation' });
    expect(conversationAsked(session([turn('first'), turn('Which users?')]), detail)).toBe(
      'Which users?',
    );
    expect(conversationAsked(session([turn('  ')]), detail)).toBe('Reply in the conversation');
    expect(conversationAsked(null, detail)).toBe('Reply in the conversation');
    expect(conversationAsked(null, runDetail([]))).toBe('');
  });
});
