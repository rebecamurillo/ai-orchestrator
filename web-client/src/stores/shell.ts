/**
 * The shell's counts (ARCHITECTURE UI-7): `GET /runs?view=board` and `GET /initiatives`, read
 * once at start and once per `$poll` tick, shared by every subscriber of the page. The
 * unfiltered Board island takes its board from `$shellBoard` rather than reading it again.
 *
 * A failed read never calls `stopPolling`: the rail failing must not stop other regions
 * refreshing. Known edge: when a page island's own failure stops the loop, the shell stops
 * reading with it until that island's Retry.
 */
import { atom } from 'nanostores';

import type { components } from '../api/schema';
import { api } from '../api/client';
import { emptyView, type ReadError, type ShellView } from '../lib/shell/readout';
import { $poll, ensurePolling } from './poll';

export const $shell = atom<ShellView>(emptyView(Date.now()));

/** The last good unfiltered board, whole, for the Board island on `/` with no project. */
export const $shellBoard = atom<components['schemas']['BoardOut'] | null>(null);

type Read<T> = { ok: true; value: T } | { ok: false; error: ReadError };
type BoardOut = components['schemas']['BoardOut'];

let seq = 0;
// the newest read applied so far: a read older than it is dropped, but a read is never dropped
// only because a newer one is still in flight — reads slower than the tick would never land
let applied = 0;
let unbind: (() => void) | null = null;

async function readBoard(): Promise<Read<BoardOut>> {
  try {
    const { data, error, response } = await api.GET('/runs', {
      params: { query: { view: 'board' } },
    });
    // `GET /runs` answers a union; only the board shape has `columns`
    if (error || !data || !('columns' in data)) {
      return { ok: false, error: { status: response.status, at: Date.now() } };
    }
    return { ok: true, value: data };
  } catch {
    return { ok: false, error: { status: null, at: Date.now() } };
  }
}

async function readInitiatives(): Promise<Read<NonNullable<ShellView['initiatives']>>> {
  try {
    const { data, error, response } = await api.GET('/initiatives', {});
    if (error || !data) return { ok: false, error: { status: response.status, at: Date.now() } };
    return { ok: true, value: data.counts };
  } catch {
    return { ok: false, error: { status: null, at: Date.now() } };
  }
}

export async function readShell(): Promise<void> {
  const mine = ++seq;
  const [board, initiatives] = await Promise.all([readBoard(), readInitiatives()]);
  if (mine < applied) return;
  applied = mine;

  const next = { ...$shell.get() };
  if (board.ok) {
    next.board = { counts: board.value.counts, generated_at: board.value.generated_at };
    next.boardError = null;
    next.lastOkAt = Date.now();
  } else {
    next.boardError = board.error;
  }
  if (initiatives.ok) {
    next.initiatives = initiatives.value;
    next.initiativesError = null;
  } else {
    next.initiativesError = initiatives.error;
  }
  if (board.ok) $shellBoard.set(board.value);
  $shell.set(next);
  ensurePolling((next.board?.counts.running ?? 0) > 0);
}

export function startShell(): () => void {
  if (unbind) return unbind;
  $shell.set({ ...$shell.get(), startedAt: Date.now() });
  void readShell();
  const unlisten = $poll.listen(() => {
    void readShell();
  });
  unbind = () => {
    unlisten();
    unbind = null;
  };
  return unbind;
}

export function resetShell(): void {
  unbind?.();
  seq += 1;
  applied = seq;
  $shellBoard.set(null);
  $shell.set(emptyView(Date.now()));
}
