/**
 * The words and choices of the run page's Now tab (orchestrator-ui-rebuild 2-3), and the two
 * reads `state-block.ts` shares with it.
 */
import { describe, expect, it } from 'vitest';

import type { components } from '../../src/api/schema';
import {
  answeredNotice,
  atLogEnd,
  doneLine,
  failedNotice,
  firstErrorIndex,
  freedLogText,
  isFreedLog,
  logReadFailedText,
  nowView,
  stepHeadMeta,
} from '../../src/lib/run/now';
import { answerBehind, pullRequest } from '../../src/lib/run/state-block';
import { runDetail } from '../fixtures/run-detail';

type StepRowOut = components['schemas']['StepRowOut'];
type GateRecordOut = components['schemas']['GateRecordOut'];

const BUILD = 'epics[0].stories[0].build';
const VERIFY = 'epics[0].stories[0].verify';

function row(over: Partial<StepRowOut> = {}, latest: Partial<StepRowOut['latest']> = {}) {
  return {
    seq: 1,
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
      log_tail: ['one', 'two'],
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
    text: 'use the ops channel',
    attempt_n: 1,
    ...over,
  };
}

describe('nowView', () => {
  it('running: the running row, with the answer behind it', () => {
    const answer = record({});
    const detail = runDetail([row({ status: 'done', seq: 0, path: 'x' }), row()], {
      gate_record: [answer],
    });
    const view = nowView(detail);
    expect(view.kind).toBe('running');
    if (view.kind !== 'running') return;
    expect(view.step?.path).toBe(BUILD);
    expect(view.answered).toBe(
      'Answer sent 2026-12-13 09:59Z · answer. build runs as attempt 1. Your answer is in History.',
    );
  });

  it('running: no running row → no step, no answer', () => {
    const view = nowView(runDetail([row({ status: 'done' })]));
    expect(view).toEqual({ kind: 'running', step: null, answered: null });
  });

  it('running: no answer when the record is the machine start', () => {
    const view = nowView(runDetail([row()]));
    expect(view.kind === 'running' && view.answered).toBeNull();
  });

  it('waiting: the parked row', () => {
    const detail = runDetail([row({ status: 'blocked' })], {
      run: { status: 'needs_you' },
      alert: { token: 'BLK', reason: 'q', park_kind: 'blocked', attribution: null },
      gate_record: [record({ event: 'blocked', actor: 'machine' })],
    });
    const view = nowView(detail);
    expect(view.kind).toBe('waiting');
    expect(view.kind === 'waiting' && view.step?.path).toBe(BUILD);
  });

  it('failed: the failed record row, else the first error row, with the notice', () => {
    const failed = runDetail(
      [row({ status: 'error' }, { exit_code: 1 }), row({ path: VERIFY, status: 'error' })],
      {
        run: { status: 'failed' },
        gate_record: [record({ event: 'failed', actor: 'machine', text: 'pnpm test exited 1' })],
      },
    );
    const view = nowView(failed);
    expect(view.kind === 'failed' && view.step?.path).toBe(BUILD);
    expect(view.kind === 'failed' && view.notice).toBe('pnpm test exited 1 (exit 1)');

    const noRecord = runDetail([row({ status: 'done' }), row({ path: VERIFY, status: 'error' })], {
      run: { status: 'failed' },
    });
    const second = nowView(noRecord);
    expect(second.kind === 'failed' && second.step?.path).toBe(VERIFY);

    const none = nowView(runDetail([], { run: { status: 'failed' } }));
    expect(none.kind === 'failed' && none.step).toBeNull();
  });

  it('done: the done line and the last lines of the last row that ran', () => {
    const detail = runDetail(
      [
        row({ status: 'done' }, { log_tail: ['a', 'b'] }),
        row({ path: VERIFY, status: 'skipped', latest: null }),
      ],
      {
        run: { status: 'done' },
        summary: {
          links: ['https://github.com/o/r/pull/42'],
          progress: null,
        } as unknown as NonNullable<Parameters<typeof runDetail>[1]>['summary'],
      },
    );
    expect(nowView(detail)).toEqual({
      kind: 'done',
      line: 'Run done. Pull request #42 opened on orchestrator.',
      lines: ['a', 'b'],
    });
    const empty = nowView(runDetail([], { run: { status: 'done' } }));
    expect(empty).toEqual({ kind: 'done', line: 'Run done.', lines: [] });
  });

  it('queued and cancelled are quiet', () => {
    expect(nowView(runDetail([], { run: { status: 'queued' } }))).toEqual({ kind: 'quiet' });
    expect(nowView(runDetail([], { run: { status: 'cancelled' } }))).toEqual({ kind: 'quiet' });
  });
});

describe('answeredNotice', () => {
  it('names each choice and the attempt that resumes', () => {
    const step = row({}, { n: 2 });
    expect(answeredNotice(record({ event: 'budget_raise' }), step)).toBe(
      'Answer sent 2026-12-13 09:59Z · raise budget. build runs as attempt 2. Your answer is in History.',
    );
    expect(answeredNotice(record({ event: 'continue' }), step)).toContain('· continue.');
    expect(
      answeredNotice(record({ event: 'retry' }), row({ attempts: 3, latest: null })),
    ).toContain('· retry. build runs as attempt 3.');
    expect(answeredNotice(record({ event: 'cancel' }), step)).toContain('· cancel.');
  });
});

describe('failedNotice', () => {
  const failed = (records: GateRecordOut[], extra = {}) =>
    runDetail([], { run: { status: 'failed' }, gate_record: records, ...extra });

  it('the failed record text and the exit code', () => {
    const detail = failed([record({ event: 'failed', text: 'pnpm test exited 1: 3 failed' })]);
    expect(failedNotice(detail, row({}, { exit_code: 1 }))).toBe(
      'pnpm test exited 1: 3 failed (exit 1)',
    );
  });

  it('the step reason without an exit code', () => {
    expect(failedNotice(failed([]), row({ reason: 'timed out' }, { exit_code: null }))).toBe(
      'timed out',
    );
    expect(failedNotice(failed([]), null)).toBe('The step failed.');
    expect(failedNotice(failed([]), row({ latest: null }))).toBe('The step failed.');
  });

  it('the command and code an alert payload carries', () => {
    const detail = failed([], {
      alert: {
        token: 'BLK',
        reason: 'verify failed',
        park_kind: 'verify_failed',
        attribution: null,
        payload: { command: 'make test', code: 2 },
      },
    });
    expect(failedNotice(detail, row({}, { exit_code: 2 }))).toBe('make test exited 2');
    const half = failed([], {
      alert: {
        token: 'BLK',
        reason: null,
        park_kind: 'verify_failed',
        attribution: null,
        payload: { command: 'make test' },
      },
    });
    expect(failedNotice(half, row({ reason: 'r' }))).toBe('r');
  });
});

describe('doneLine', () => {
  it('with and without a pull request', () => {
    const withPr = runDetail([], {
      summary: { links: ['https://x/o/r/pull/7'] } as never,
    });
    expect(doneLine(withPr, 'repo')).toBe('Run done. Pull request #7 opened on repo.');
    expect(doneLine(runDetail([]), 'repo')).toBe('Run done.');
  });
});

describe('stepHeadMeta', () => {
  const now = new Date('2026-12-13T10:05:30Z');

  it('model · attempt · time running · cost', () => {
    expect(stepHeadMeta(row(), now)).toBe('claude-opus-4 · attempt 1 · 5m · $0.42');
  });

  it('the recorded seconds once ended, and null parts left out', () => {
    const ended = row({ status: 'error' }, { model: null, cost_usd: null, seconds: 42 });
    expect(stepHeadMeta(ended, now)).toBe('attempt 1 · 42s');
    const long = row({ status: 'done' }, { seconds: 3720 });
    expect(stepHeadMeta(long, now)).toBe('claude-opus-4 · attempt 1 · 1h 02m · $0.42');
    expect(stepHeadMeta(row({ attempts: 0, latest: null }), now)).toBe('attempt 0');
    const unstarted = row({}, { started_at: null, seconds: null, model: null, cost_usd: null });
    expect(stepHeadMeta(unstarted, now)).toBe('attempt 1');
  });
});

describe('firstErrorIndex', () => {
  it('the first error-like line, or null', () => {
    expect(firstErrorIndex(['ok', 'compiling', 'Error: boom', 'FAILED'])).toBe(2);
    expect(firstErrorIndex(['ok', 'pnpm test exited 1'])).toBe(1);
    expect(firstErrorIndex(['✗ one test'])).toBe(0);
    expect(firstErrorIndex(['all good', 'exited 0', 'terrorist'])).toBeNull();
  });
});

describe('atLogEnd', () => {
  it('within 8 px of the end', () => {
    expect(atLogEnd({ scrollTop: 800, scrollHeight: 1000, clientHeight: 200 })).toBe(true);
    expect(atLogEnd({ scrollTop: 792, scrollHeight: 1000, clientHeight: 200 })).toBe(true);
    expect(atLogEnd({ scrollTop: 791, scrollHeight: 1000, clientHeight: 200 })).toBe(false);
    expect(atLogEnd({ scrollTop: 0, scrollHeight: 100, clientHeight: 200 })).toBe(true);
  });
});

describe('logReadFailedText', () => {
  it('names the code and the time', () => {
    const at = new Date('2026-12-13T10:01:00Z');
    expect(logReadFailedText(500, at)).toBe(
      'Log could not be read. The orchestrator answered 500 at 2026-12-13 10:01Z. The run itself is not affected.',
    );
    expect(logReadFailedText(null, at)).toContain('answered nothing at');
  });
});

describe('isFreedLog and freedLogText', () => {
  const ended = (status: 'failed' | 'running', at: string) =>
    runDetail([], {
      run: { status },
      gate_record: [record({ event: status === 'failed' ? 'failed' : 'start', at })],
    });
  const nowMs = new Date('2026-12-13T12:00:00Z').getTime();

  it('only a 404 for a run ended more than 7 days ago', () => {
    expect(isFreedLog(ended('failed', '2026-12-07T12:00:00Z'), 404, nowMs)).toBe(false);
    expect(isFreedLog(ended('failed', '2026-12-05T12:00:00Z'), 404, nowMs)).toBe(true);
    expect(isFreedLog(ended('running', '2026-12-01T12:00:00Z'), 404, nowMs)).toBe(false);
    expect(isFreedLog(ended('failed', '2026-12-01T12:00:00Z'), 500, nowMs)).toBe(false);
    expect(isFreedLog(ended('failed', '2026-12-01T12:00:00Z'), null, nowMs)).toBe(false);
  });

  it('names the run, the day it ended and the branch', () => {
    const detail = ended('failed', '2026-12-05T12:00:00Z');
    expect(freedLogText(detail)).toBe(
      `This log is no longer kept on the instance: run ${detail.run.id} ended on 2026-12-05 and its working copy was freed after 7 days. The committed version is on branch epics/4.`,
    );
  });
});

describe('state-block exports', () => {
  it('pullRequest reads the first pull link', () => {
    expect(pullRequest(runDetail([]))).toBeNull();
    const detail = runDetail([], {
      summary: { links: ['https://x/compare/a...b', 'https://x/o/r/pull/9'] } as never,
    });
    expect(pullRequest(detail)).toEqual({ number: 9, url: 'https://x/o/r/pull/9' });
  });

  it('answerBehind: an operator answer no later than the attempt started', () => {
    const step = row();
    expect(answerBehind(runDetail([step], { gate_record: [record({})] }), step)).not.toBeNull();
    const later = record({ at: '2026-12-13T10:01:00Z' });
    expect(answerBehind(runDetail([step], { gate_record: [later] }), step)).toBeNull();
    expect(answerBehind(runDetail([step], { gate_record: [] }), step)).toBeNull();
  });
});
