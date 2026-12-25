/**
 * The Now tab's log (ARCHITECTURE.md UI-7): the attempt id from the step's drawer read, made
 * once per `(seq, n)`, and the log read page by page with the cursor last received. Held in a
 * store so lines and cursor survive a tab switch (RunPanel unmounts Now). Nothing here owns a
 * timer: `NowLog` calls `readNextPage` once per `$poll` tick.
 */
import { atom } from 'nanostores';

import { api } from '../api/client';
import type { components } from '../api/schema';

type LogPageOut = components['schemas']['LogPageOut'];

export interface NowLogState {
  runId: string;
  /** `{seq}/{n}` of the attempt whose log this is. */
  key: string | null;
  attemptId: string | null;
  lines: string[];
  cursor: number;
  eof: boolean;
  state: LogPageOut['state'] | null;
  reason: string | null;
  removedAt: string | null;
  error: { code: number | null; at: string } | null;
  reading: boolean;
}

function empty(runId: string, key: string | null = null): NowLogState {
  return {
    runId,
    key,
    attemptId: null,
    lines: [],
    cursor: 0,
    eof: false,
    state: null,
    reason: null,
    removedAt: null,
    error: null,
    reading: false,
  };
}

export const $nowLog = atom<NowLogState>(empty(''));

function patch(next: Partial<NowLogState>): void {
  $nowLog.set({ ...$nowLog.get(), ...next });
}

function failure(code: number | null): NowLogState['error'] {
  return { code, at: new Date().toISOString() };
}

function isCurrent(runId: string, key: string | null, attemptId: string | null): boolean {
  const s = $nowLog.get();
  return s.runId === runId && s.key === key && s.attemptId === attemptId;
}

export async function resolveAttempt(runId: string, seq: number, n: number): Promise<void> {
  const key = `${seq}/${n}`;
  const current = $nowLog.get();
  if (current.runId === runId && current.key === key) return;
  $nowLog.set(empty(runId, key));
  let attemptId: string | null = null;
  let code: number | null = null;
  try {
    const { data, response } = await api.GET('/runs/{run_id}/steps/{seq}/attempts/{n}/drawer', {
      params: { path: { run_id: runId, seq, n } },
    });
    attemptId = data?.log.attempt_id ?? null;
    code = response.status;
  } catch {
    // a request that never reached the API: no status to name
  }
  if (!isCurrent(runId, key, null)) return;
  if (attemptId === null) {
    patch({ error: failure(code) });
    return;
  }
  patch({ attemptId });
  await readNextPage(runId);
}

/** One page from the last cursor. `ended`: the step no longer runs, so an `eof` page is final. */
export async function readNextPage(runId: string, ended = false): Promise<void> {
  const s = $nowLog.get();
  if (s.runId !== runId || s.attemptId === null || s.reading) return;
  if (ended && s.eof) return;
  const { key, attemptId, cursor } = s;
  patch({ reading: true });
  let page: LogPageOut | undefined;
  let code: number | null = null;
  try {
    const { data, response } = await api.GET('/runs/{run_id}/attempts/{attempt_id}/log', {
      params: { path: { run_id: runId, attempt_id: attemptId }, query: { cursor } },
    });
    page = data;
    code = response.status;
  } catch {
    // a request that never reached the API: no status to name
  }
  if (!isCurrent(runId, key, attemptId)) return;
  if (page === undefined) {
    patch({ reading: false, error: failure(code) });
    return;
  }
  patch({
    reading: false,
    lines: [...$nowLog.get().lines, ...page.lines],
    cursor: page.next_cursor,
    eof: page.eof,
    state: page.state ?? null,
    reason: page.reason ?? null,
    removedAt: page.removed_at ?? null,
    error: null,
  });
}

/** "Read again": the same cursor when the attempt is known, else the drawer read once more. */
export async function readAgain(runId: string, seq: number, n: number): Promise<void> {
  if ($nowLog.get().attemptId !== null) {
    await readNextPage(runId);
    return;
  }
  patch({ key: null });
  await resolveAttempt(runId, seq, n);
}

export function resetNowLog(): void {
  $nowLog.set(empty(''));
}
