/**
 * `src/stores/shell.ts` (orchestrator-ui-rebuild 1-4, ARCHITECTURE UI-7): one read of each
 * endpoint per `$poll` tick, shared by every subscriber; a failed read marks its own region
 * and never pauses the loop.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

const { ensurePolling, stopPolling } = vi.hoisted(() => ({
  ensurePolling: vi.fn(),
  stopPolling: vi.fn(),
}));
vi.mock('../../src/stores/poll', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/stores/poll')>()),
  ensurePolling,
  stopPolling,
}));

import { forceTick } from '../../src/stores/poll';
import { $shell, $shellBoard, readShell, resetShell, startShell } from '../../src/stores/shell';

const BOARD = {
  columns: { queued: [], running: [], needs_you: [], done: [], failed: [] },
  counts: { running: 3, queued: 1, needs_you: 2 },
  generated_at: '2026-12-13T14:00:00Z',
};
const LIST = {
  columns: [],
  counts: { ongoing: 4, need_you: 1, cancelled: 0, oldest_wait_at: null },
  items: [],
  next_cursor: null,
};

function answer(board: unknown = BOARD, list: unknown = LIST) {
  GET.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/runs'
        ? { data: board, response: { status: 200 } }
        : { data: list, response: { status: 200 } },
    ),
  );
}

const callsTo = (path: string) => GET.mock.calls.filter(([p]) => p === path);

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

beforeEach(() => {
  GET.mockReset();
  ensurePolling.mockReset();
  stopPolling.mockReset();
  resetShell();
});

afterEach(() => {
  resetShell();
});

it('reads the board with view=board only and the initiatives with no query', async () => {
  answer();
  startShell();
  await settle();

  expect(callsTo('/runs')).toEqual([['/runs', { params: { query: { view: 'board' } } }]]);
  expect(callsTo('/initiatives')).toEqual([['/initiatives', {}]]);
  expect($shell.get().board).toEqual({ counts: BOARD.counts, generated_at: BOARD.generated_at });
  expect($shell.get().initiatives).toEqual(LIST.counts);
});

it('reads each endpoint once more per tick, however many subscribe', async () => {
  answer();
  startShell();
  const off = [$shell.subscribe(() => {}), $shell.subscribe(() => {})];
  await settle();
  forceTick();
  await settle();

  expect(callsTo('/runs')).toHaveLength(2);
  expect(callsTo('/initiatives')).toHaveLength(2);
  off.forEach((unsubscribe) => unsubscribe());
});

it('starts once: a second startShell returns the first unbind and reads nothing', async () => {
  answer();
  const first = startShell();
  const second = startShell();
  await settle();

  expect(second).toBe(first);
  expect(GET).toHaveBeenCalledTimes(2);
  first();
  forceTick();
  await settle();
  expect(GET).toHaveBeenCalledTimes(2);
});

it('marks a failed initiatives read and keeps the board', async () => {
  GET.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/runs'
        ? { data: BOARD, response: { status: 200 } }
        : { error: { status: 502 }, response: { status: 502 } },
    ),
  );
  await readShell();

  expect($shell.get().initiativesError).toEqual({ status: 502, at: expect.any(Number) });
  expect($shell.get().initiatives).toBeNull();
  expect($shell.get().board?.counts).toEqual(BOARD.counts);
  expect($shell.get().boardError).toBeNull();
});

it('records a network error as status null, never stops the loop, and keeps polling', async () => {
  GET.mockRejectedValue(new Error('down'));
  await readShell();

  expect($shell.get().boardError).toEqual({ status: null, at: expect.any(Number) });
  expect($shell.get().initiativesError).toEqual({ status: null, at: expect.any(Number) });
  expect(stopPolling).not.toHaveBeenCalled();
  expect(ensurePolling).toHaveBeenCalledWith(false);
});

it('treats a board answer without columns as a failed read', async () => {
  answer({ items: [], next_cursor: null });
  await readShell();

  expect($shell.get().board).toBeNull();
  expect($shell.get().boardError).toEqual({ status: 200, at: expect.any(Number) });
});

it('keeps the last good figures after a failed read and polls at their cadence', async () => {
  answer();
  await readShell();
  GET.mockRejectedValue(new Error('down'));
  await readShell();

  expect($shell.get().board?.counts).toEqual(BOARD.counts);
  expect($shell.get().initiatives).toEqual(LIST.counts);
  expect(ensurePolling).toHaveBeenLastCalledWith(true);
});

it('a good read clears the region error', async () => {
  GET.mockRejectedValue(new Error('down'));
  await readShell();
  answer();
  await readShell();

  expect($shell.get().boardError).toBeNull();
  expect($shell.get().initiativesError).toBeNull();
});

it('never lets a slow read overwrite a newer one', async () => {
  let release: (value: unknown) => void = () => {};
  const slow = new Promise((resolve) => {
    release = resolve;
  });
  GET.mockImplementationOnce(() => slow).mockImplementationOnce(() =>
    Promise.resolve({ data: LIST, response: { status: 200 } }),
  );
  const first = readShell();
  answer({ ...BOARD, counts: { running: 0, queued: 0, needs_you: 0 } });
  await readShell();
  release({ data: BOARD, response: { status: 200 } });
  await first;

  expect($shell.get().board?.counts).toEqual({ running: 0, queued: 0, needs_you: 0 });
});

it('applies an older read that lands while a newer one is still in flight', async () => {
  let releaseNewer: (value: unknown) => void = () => {};
  const newer = new Promise((resolve) => {
    releaseNewer = resolve;
  });
  const quiet = { ...BOARD, counts: { running: 0, queued: 0, needs_you: 0 } };
  GET.mockImplementationOnce(() => Promise.resolve({ data: quiet, response: { status: 200 } }))
    .mockImplementationOnce(() => Promise.resolve({ data: LIST, response: { status: 200 } }))
    .mockImplementationOnce(() => newer)
    .mockImplementationOnce(() => Promise.resolve({ data: LIST, response: { status: 200 } }));

  const first = readShell();
  const second = readShell();
  await first;
  expect($shell.get().board?.counts).toEqual(quiet.counts);

  releaseNewer({ data: BOARD, response: { status: 200 } });
  await second;
  expect($shell.get().board?.counts).toEqual(BOARD.counts);
});

it('moves lastOkAt only on a good board read', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(1_000);
  GET.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/runs'
        ? { error: {}, response: { status: 500 } }
        : { data: LIST, response: { status: 200 } },
    ),
  );
  await readShell();
  expect($shell.get().lastOkAt).toBeNull();

  vi.spyOn(Date, 'now').mockReturnValue(2_000);
  answer();
  await readShell();
  expect($shell.get().lastOkAt).toBe(2_000);
  vi.restoreAllMocks();
});

it('stamps the start time when it starts', () => {
  answer();
  vi.spyOn(Date, 'now').mockReturnValue(5_000);
  startShell();
  expect($shell.get().startedAt).toBe(5_000);
  vi.restoreAllMocks();
});

it('shares the whole unfiltered board and keeps it across a failed read', async () => {
  answer();
  await readShell();
  expect($shellBoard.get()).toEqual(BOARD);

  GET.mockRejectedValue(new Error('down'));
  await readShell();
  expect($shellBoard.get()).toEqual(BOARD);

  resetShell();
  expect($shellBoard.get()).toBeNull();
});
