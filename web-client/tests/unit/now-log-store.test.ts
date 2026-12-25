/**
 * The Now tab's log store (orchestrator-ui-rebuild 2-3): the attempt id read once per
 * `(seq, n)`, incremental pages by cursor, a failed read that keeps the cursor, a late reply
 * for an old attempt dropped.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import {
  $nowLog,
  readAgain,
  readNextPage,
  resetNowLog,
  resolveAttempt,
} from '../../src/stores/now-log';
import { agentDrawer } from '../fixtures/step-drawer';

const RUN = 'run-1';
const DRAWER = '/runs/{run_id}/steps/{seq}/attempts/{n}/drawer';
const LOG = '/runs/{run_id}/attempts/{attempt_id}/log';

function drawerReply(attemptId: string | null) {
  return {
    data: agentDrawer({
      log: { attempt_id: attemptId, state: 'text', reason: null, removed_at: null },
    }),
    response: { status: 200 },
  };
}

function page(lines: string[], next: number, extra = {}) {
  return {
    data: { lines, next_cursor: next, eof: false, state: 'text', ...extra },
    response: { status: 200 },
  };
}

function calls(path: string) {
  return GET.mock.calls.filter(([p]) => p === path);
}

beforeEach(() => {
  GET.mockReset();
  resetNowLog();
});

afterEach(() => resetNowLog());

describe('resolveAttempt', () => {
  it('reads the drawer once per (seq, n), then the first page', async () => {
    GET.mockResolvedValueOnce(drawerReply('a1')).mockResolvedValueOnce(page(['l1'], 1));
    await resolveAttempt(RUN, 13, 1);
    await resolveAttempt(RUN, 13, 1);

    expect(calls(DRAWER)).toHaveLength(1);
    expect(calls(DRAWER)[0]![1]).toEqual({ params: { path: { run_id: RUN, seq: 13, n: 1 } } });
    expect(calls(LOG)[0]![1]).toEqual({
      params: { path: { run_id: RUN, attempt_id: 'a1' }, query: { cursor: 0 } },
    });
    expect($nowLog.get()).toMatchObject({ attemptId: 'a1', lines: ['l1'], cursor: 1 });
  });

  it('a new n resets the lines and reads again', async () => {
    GET.mockResolvedValueOnce(drawerReply('a1')).mockResolvedValueOnce(page(['old'], 4));
    await resolveAttempt(RUN, 13, 1);
    GET.mockResolvedValueOnce(drawerReply('a2')).mockResolvedValueOnce(page(['new'], 1));
    await resolveAttempt(RUN, 13, 2);

    expect(calls(DRAWER)).toHaveLength(2);
    expect(calls(LOG)[1]![1].params).toEqual({
      path: { run_id: RUN, attempt_id: 'a2' },
      query: { cursor: 0 },
    });
    expect($nowLog.get()).toMatchObject({ key: '13/2', lines: ['new'], cursor: 1 });
  });

  it('a failed drawer read or a null attempt id is an error, and Read again redoes it', async () => {
    GET.mockResolvedValueOnce({ error: { status: 500 }, response: { status: 500 } });
    await resolveAttempt(RUN, 13, 1);
    expect($nowLog.get().error?.code).toBe(500);

    GET.mockRejectedValueOnce(new Error('offline'));
    await readAgain(RUN, 13, 1);
    expect($nowLog.get().error?.code).toBeNull();

    GET.mockResolvedValueOnce(drawerReply(null));
    await readAgain(RUN, 13, 1);
    expect($nowLog.get().error?.code).toBe(200);
    expect(calls(DRAWER)).toHaveLength(3);
  });

  it('drops a drawer reply for an attempt no longer current', async () => {
    let release: (v: unknown) => void = () => {};
    GET.mockReturnValueOnce(new Promise((r) => (release = r)));
    const first = resolveAttempt(RUN, 13, 1);
    GET.mockResolvedValueOnce(drawerReply('a2')).mockResolvedValueOnce(page(['two'], 1));
    await resolveAttempt(RUN, 13, 2);
    release(drawerReply('a1'));
    await first;
    expect($nowLog.get()).toMatchObject({ key: '13/2', attemptId: 'a2', lines: ['two'] });
  });
});

describe('readNextPage', () => {
  async function ready() {
    GET.mockResolvedValueOnce(drawerReply('a1')).mockResolvedValueOnce(page(['l1'], 1));
    await resolveAttempt(RUN, 13, 1);
  }

  it('appends with the last cursor', async () => {
    await ready();
    GET.mockResolvedValueOnce(page(['l2', 'l3'], 3, { eof: true }));
    await readNextPage(RUN);
    expect(calls(LOG)[1]![1].params.query).toEqual({ cursor: 1 });
    expect($nowLog.get()).toMatchObject({ lines: ['l1', 'l2', 'l3'], cursor: 3, eof: true });
  });

  it('does nothing without an attempt, for another run, while reading, or after eof when ended', async () => {
    await readNextPage(RUN);
    expect(GET).not.toHaveBeenCalled();

    await ready();
    await readNextPage('other');
    expect(calls(LOG)).toHaveLength(1);

    let release: (v: unknown) => void = () => {};
    GET.mockReturnValueOnce(new Promise((r) => (release = r)));
    const pending = readNextPage(RUN);
    await readNextPage(RUN);
    expect(calls(LOG)).toHaveLength(2);
    release(page([], 1, { eof: true }));
    await pending;

    await readNextPage(RUN, true);
    expect(calls(LOG)).toHaveLength(2);
  });

  it('an error keeps the cursor; Read again re-reads it; success clears the error', async () => {
    await ready();
    GET.mockResolvedValueOnce({ error: { status: 500 }, response: { status: 500 } });
    await readNextPage(RUN);
    expect($nowLog.get()).toMatchObject({ cursor: 1, error: { code: 500 } });

    GET.mockRejectedValueOnce(new Error('offline'));
    await readNextPage(RUN);
    expect($nowLog.get().error?.code).toBeNull();

    GET.mockResolvedValueOnce(page(['l2'], 2));
    await readAgain(RUN, 13, 1);
    expect(calls(LOG).at(-1)![1].params.query).toEqual({ cursor: 1 });
    expect($nowLog.get()).toMatchObject({ lines: ['l1', 'l2'], cursor: 2, error: null });
  });

  it('keeps the reason and removal day of a page that has no text', async () => {
    GET.mockResolvedValueOnce(drawerReply('a1')).mockResolvedValueOnce(
      page([], 0, { state: 'removed', reason: null, removed_at: '2026-12-01T00:00:00Z' }),
    );
    await resolveAttempt(RUN, 13, 1);
    expect($nowLog.get()).toMatchObject({
      state: 'removed',
      reason: null,
      removedAt: '2026-12-01T00:00:00Z',
    });
  });

  it('drops a page that arrives after the attempt changed', async () => {
    await ready();
    let release: (v: unknown) => void = () => {};
    GET.mockReturnValueOnce(new Promise((r) => (release = r)));
    const late = readNextPage(RUN);
    resetNowLog();
    release(page(['late'], 9));
    await late;
    expect($nowLog.get()).toMatchObject({ lines: [], cursor: 0, attemptId: null });
  });
});
