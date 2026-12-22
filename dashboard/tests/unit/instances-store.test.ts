// @vitest-environment jsdom
/**
 * The one poller (story 2.5 AC1, AC5–AC9; SPEC CAP-5; G-5; § 14 A-7, A-8, A-11, A-12): each
 * registered instance read on its own timer, never twice at once, following the registry, in
 * memory only, and ending at `/login` when the Garden session ends.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GardenCall, RegistryItem } from '../../src/lib/garden-api';
import type { Failure, OverviewOut, ReadResult } from '../../src/lib/read-result';
import {
  $instances,
  consecutiveMisses,
  refreshRegistry,
  resetInstances,
  startInstances,
} from '../../src/stores/instances';

// jsdom gives `import.meta.url` an http scheme; vitest runs from the package root
const STORE_SOURCE = join(process.cwd(), 'src/stores/instances.ts');

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function item(id: string): RegistryItem {
  return {
    id,
    name: `name-${id}`,
    api_url: `http://${id}.test:8000`,
    web_url: `http://${id}.test:4321`,
    has_token: true,
  };
}

function overview(name: string): OverviewOut {
  return {
    overview_contract: 1,
    instance: { name },
    initiatives: [],
    projects: [],
    runs: [],
    read_at: '2026-12-22T10:00:00Z',
  } as OverviewOut;
}

function read(id: string, outcome: ReadResult['outcome'], extra: Partial<ReadResult> = {}) {
  return {
    kind: 'ok',
    body: {
      instance_id: id,
      outcome,
      version: outcome === 'not_answering' ? null : '1.0.0-beta.14',
      overview: outcome === 'connected' ? overview(`served-${id}`) : null,
      checked_at: new Date().toISOString(),
      failure:
        outcome === 'connected'
          ? null
          : outcome === 'not_answering'
            ? { call: 'healthz', kind: 'no_answer', status: null }
            : { call: 'overview', kind: 'status', status: 403 },
      ...extra,
    },
  } satisfies GardenCall<ReadResult>;
}

/**
 * A scripted Garden: the registry is whatever `registry` holds; a read is answered at once by
 * `answer[id]` when set, otherwise it stays pending until `settle(id, call)`.
 */
function fakeGarden() {
  const reads: { id: string; at: number }[] = [];
  const lists: number[] = [];
  const pending = new Map<string, Deferred<GardenCall<ReadResult>>[]>();
  const answer: Record<string, () => GardenCall<ReadResult>> = {};
  let registry: RegistryItem[] = [];
  let listAnswer: (() => GardenCall<RegistryItem[]>) | null = null;
  const api = {
    readInstanceRoute: vi.fn(async (id: string) => {
      reads.push({ id, at: Date.now() });
      if (answer[id]) return answer[id]();
      const d = deferred<GardenCall<ReadResult>>();
      pending.set(id, [...(pending.get(id) ?? []), d]);
      return d.promise;
    }),
    listInstances: vi.fn(async (): Promise<GardenCall<RegistryItem[]>> => {
      lists.push(Date.now());
      return listAnswer ? listAnswer() : { kind: 'ok', body: registry };
    }),
  };
  return {
    api,
    reads,
    lists,
    answer,
    setRegistry(items: RegistryItem[]) {
      registry = items;
    },
    setListAnswer(fn: (() => GardenCall<RegistryItem[]>) | null) {
      listAnswer = fn;
    },
    readTimes(id: string) {
      return reads.filter((r) => r.id === id).map((r) => r.at);
    },
    async settle(id: string, call: GardenCall<ReadResult>) {
      const queue = pending.get(id) ?? [];
      const d = queue.shift();
      if (!d) throw new Error(`no pending read for ${id}`);
      d.resolve(call);
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

function view(id: string) {
  return $instances.get().find((v) => v.registry.id === id);
}

let stop: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  resetInstances();
});

afterEach(() => {
  stop?.();
  stop = null;
  resetInstances();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('instances store', () => {
  it('reads_independently (AC1)', async () => {
    const garden = fakeGarden();
    garden.setRegistry([item('a'), item('b')]);
    garden.answer.b = () => read('b', 'connected');
    stop = startInstances(30, { api: garden.api, navigate: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(garden.readTimes('b')).toEqual([0, 30_000, 60_000]);
    // the pending read of `a` is never started a second time
    expect(garden.readTimes('a')).toEqual([0]);

    await garden.settle('a', read('a', 'connected'));
    expect(view('a')?.state).toBe('connected');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(garden.readTimes('a')).toEqual([0, 90_000]);
  });

  it('reads each instance at 0, 30 and 60 s when both answer (AC1)', async () => {
    const garden = fakeGarden();
    garden.setRegistry([item('a'), item('b')]);
    garden.answer.a = () => read('a', 'connected');
    garden.answer.b = () => read('b', 'connected');
    stop = startInstances(30, { api: garden.api, navigate: vi.fn() });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(garden.readTimes('a')).toEqual([0, 30_000, 60_000]);
    expect(garden.readTimes('b')).toEqual([0, 30_000, 60_000]);
    expect(garden.lists).toEqual([0, 30_000, 60_000]);
  });

  it('poll_interval_from_env (AC8)', async () => {
    const garden = fakeGarden();
    garden.setRegistry([item('a')]);
    garden.answer.a = () => read('a', 'connected');
    stop = startInstances(10, { api: garden.api, navigate: vi.fn() });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(garden.readTimes('a')).toEqual([0, 10_000, 20_000]);

    stop();
    vi.setSystemTime(0);
    resetInstances();
    const other = fakeGarden();
    other.setRegistry([item('a')]);
    other.answer.a = () => read('a', 'connected');
    stop = startInstances(30, { api: other.api, navigate: vi.fn() });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(other.readTimes('a')).toEqual([0, 30_000, 60_000]);

    const source = readFileSync(STORE_SOURCE, 'utf8');
    expect(source).not.toMatch(/astro:env/);
    expect(source).not.toMatch(/import\.meta\.env/);
    expect(source).not.toMatch(/process\.env/);
  });

  it('a second start stops the first run', async () => {
    const first = fakeGarden();
    first.setRegistry([item('a')]);
    first.answer.a = () => read('a', 'connected');
    startInstances(30, { api: first.api, navigate: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    const second = fakeGarden();
    second.setRegistry([item('a')]);
    second.answer.a = () => read('a', 'connected');
    stop = startInstances(30, { api: second.api, navigate: vi.fn() });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(first.readTimes('a')).toEqual([0]);
    expect(first.lists).toEqual([0]);
    expect(second.readTimes('a')).toEqual([0, 30_000, 60_000]);
  });

  it('drops a read that returns after the run stopped', async () => {
    const garden = fakeGarden();
    garden.setRegistry([item('a')]);
    stop = startInstances(30, { api: garden.api, navigate: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    stop();
    stop = null;
    await garden.settle('a', read('a', 'connected'));
    expect(view('a')?.state).toBe('reading');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(garden.readTimes('a')).toEqual([0]);
  });

  it('follows_the_registry (AC6)', async () => {
    const garden = fakeGarden();
    garden.setRegistry([item('a'), item('b')]);
    stop = startInstances(30, { api: garden.api, navigate: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect($instances.get().map((v) => [v.registry.id, v.state])).toEqual([
      ['a', 'reading'],
      ['b', 'reading'],
    ]);

    // `b` is removed while its read is pending; `c` is added
    garden.setRegistry([item('a'), item('c')]);
    await refreshRegistry();
    expect($instances.get().map((v) => [v.registry.id, v.state])).toEqual([
      ['a', 'reading'],
      ['c', 'reading'],
    ]);
    expect(garden.readTimes('c')).toEqual([0]);

    await garden.settle('b', read('b', 'connected'));
    expect(view('b')).toBeUndefined();
    expect(consecutiveMisses('b')).toBeUndefined();

    // the removed id lost its timer too
    garden.answer.a = () => read('a', 'connected');
    garden.answer.c = () => read('c', 'connected');
    await garden.settle('a', read('a', 'connected'));
    await garden.settle('c', read('c', 'connected'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(garden.readTimes('b')).toEqual([0]);
    expect(garden.readTimes('a')).toEqual([0, 30_000]);

    // a kept id takes the registry's new fields
    garden.setRegistry([{ ...item('a'), name: 'renamed' }, item('c')]);
    await refreshRegistry();
    expect(view('a')?.registry).toEqual({
      id: 'a',
      name: 'renamed',
      api_url: 'http://a.test:8000',
      web_url: 'http://a.test:4321',
    });
    expect(view('a')?.state).toBe('connected');
  });

  it('drops a registry answer older than one already applied', async () => {
    const lists: Deferred<GardenCall<RegistryItem[]>>[] = [];
    const api = {
      readInstanceRoute: vi.fn(async (id: string) => read(id, 'connected')),
      listInstances: vi.fn(() => {
        const d = deferred<GardenCall<RegistryItem[]>>();
        lists.push(d);
        return d.promise;
      }),
    };
    stop = startInstances(30, { api, navigate: vi.fn() });
    lists[0].resolve({ kind: 'ok', body: [item('a'), item('x')] });
    await vi.advanceTimersByTimeAsync(0);

    // the periodic read starts while `x` is still registered; `x` is removed and the page
    // re-reads, and that answer comes back first
    await vi.advanceTimersByTimeAsync(30_000);
    const removal = refreshRegistry();
    lists[2].resolve({ kind: 'ok', body: [item('a')] });
    await removal;
    expect($instances.get().map((v) => v.registry.id)).toEqual(['a']);

    lists[1].resolve({ kind: 'ok', body: [item('a'), item('x')] });
    await vi.advanceTimersByTimeAsync(0);
    expect($instances.get().map((v) => v.registry.id)).toEqual(['a']);
    expect(api.readInstanceRoute.mock.calls.filter(([id]) => id === 'x')).toHaveLength(2);

    // a failed newer answer also outranks an older one
    await vi.advanceTimersByTimeAsync(30_000);
    const failing = refreshRegistry();
    lists[4].resolve({ kind: 'failed', failure: { call: 'garden', kind: 'status', status: 500 } });
    await failing;
    lists[3].resolve({ kind: 'ok', body: [item('a'), item('x')] });
    await vi.advanceTimersByTimeAsync(0);
    expect($instances.get().map((v) => v.registry.id)).toEqual(['a']);
  });

  it('keeps the current list when the registry read fails', async () => {
    const garden = fakeGarden();
    garden.setRegistry([item('a')]);
    garden.answer.a = () => read('a', 'connected');
    stop = startInstances(30, { api: garden.api, navigate: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    garden.setListAnswer(() => ({
      kind: 'failed',
      failure: { call: 'garden', kind: 'status', status: 500 },
    }));
    await refreshRegistry();
    expect($instances.get().map((v) => v.registry.id)).toEqual(['a']);
  });

  it('session_end_goes_to_login (AC7)', async () => {
    const garden = fakeGarden();
    garden.setRegistry([item('a')]);
    const navigate = vi.fn();
    stop = startInstances(30, { api: garden.api, navigate });
    await vi.advanceTimersByTimeAsync(0);
    await garden.settle('a', read('a', 'not_answering'));
    expect(consecutiveMisses('a')).toBe(1);

    await vi.advanceTimersByTimeAsync(30_000);
    await garden.settle('a', { kind: 'session_ended' });
    expect(navigate).toHaveBeenCalledWith('/login');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(consecutiveMisses('a')).toBe(1);
    expect(view('a')?.state).toBe('reading');
  });

  it('goes to login when the registry read finds the session ended', async () => {
    const garden = fakeGarden();
    garden.setListAnswer(() => ({ kind: 'session_ended' }));
    const navigate = vi.fn();
    stop = startInstances(30, { api: garden.api, navigate });
    await vi.advanceTimersByTimeAsync(0);
    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('counts a failed call to Garden as a miss with a garden failure', async () => {
    const garden = fakeGarden();
    garden.setRegistry([item('a')]);
    const failure: Failure = { call: 'garden', kind: 'status', status: 502 };
    garden.answer.a = () => ({ kind: 'failed', failure });
    stop = startInstances(30, {
      api: garden.api,
      navigate: vi.fn(),
      now: () => '2026-12-22T11:00:00Z',
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(consecutiveMisses('a')).toBe(2);
    expect(view('a')).toMatchObject({
      state: 'down',
      failure,
      version: null,
      overview: null,
      last_read_at: '2026-12-22T11:00:00Z',
      last_answer_at: null,
    });
  });

  it('exposes_what_the_signs_need (AC9)', async () => {
    const garden = fakeGarden();
    garden.setRegistry([item('c'), item('r'), item('o')]);
    stop = startInstances(30, { api: garden.api, navigate: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    await garden.settle('c', read('c', 'connected'));
    await garden.settle('r', read('r', 'token_refused'));
    await garden.settle(
      'o',
      read('o', 'too_old', {
        version: '1.0.0-beta.2',
        failure: { call: 'overview', kind: 'status', status: 404 },
      }),
    );
    const connectedAt = view('c')?.last_answer_at;
    expect(connectedAt).toBe(new Date(0).toISOString());
    expect(view('c')).toMatchObject({
      registry: { id: 'c', name: 'name-c', api_url: 'http://c.test:8000' },
      state: 'connected',
      served_name: 'served-c',
    });
    expect(view('c')?.registry).not.toHaveProperty('has_token');

    await vi.advanceTimersByTimeAsync(30_000);
    for (const id of ['c', 'r', 'o']) await garden.settle(id, read(id, 'not_answering'));

    expect(view('c')).toMatchObject({
      state: 'connected',
      failure: null,
      version: '1.0.0-beta.14',
      served_name: 'served-c',
      last_answer_at: connectedAt,
      last_read_at: new Date(30_000).toISOString(),
    });
    expect(view('c')?.overview?.instance.name).toBe('served-c');
    expect(view('r')).toMatchObject({
      state: 'token_refused',
      failure: { call: 'overview', kind: 'status', status: 403 },
      overview: null,
      served_name: null,
    });
    expect(view('o')).toMatchObject({ state: 'too_old', version: '1.0.0-beta.2' });

    const lastMiss: Failure = { call: 'healthz', kind: 'timeout', status: null };
    await vi.advanceTimersByTimeAsync(30_000);
    await garden.settle('c', read('c', 'not_answering', { failure: lastMiss }));
    expect(view('c')).toMatchObject({
      state: 'down',
      failure: lastMiss,
      version: '1.0.0-beta.14',
      overview: null,
      served_name: null,
    });
  });

  it('keeps_nothing_in_storage (AC5)', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const cookie = vi.spyOn(document, 'cookie', 'set');
    const open = vi.fn();
    vi.stubGlobal('indexedDB', { open });
    try {
      const garden = fakeGarden();
      garden.setRegistry([item('a'), item('b')]);
      garden.answer.a = () => read('a', 'connected');
      stop = startInstances(30, { api: garden.api, navigate: vi.fn() });
      await vi.advanceTimersByTimeAsync(0);
      await garden.settle('b', read('b', 'not_answering'));
      await vi.advanceTimersByTimeAsync(30_000);
      await garden.settle('b', read('b', 'not_answering'));
      garden.setRegistry([item('a'), item('c')]);
      await refreshRegistry();
      await vi.advanceTimersByTimeAsync(30_000);

      expect(setItem).not.toHaveBeenCalled();
      expect(cookie).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);
      expect(document.cookie).toBe('');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('refreshing the registry without a run does nothing', async () => {
    await refreshRegistry();
    expect($instances.get()).toEqual([]);
    expect(consecutiveMisses('a')).toBeUndefined();
  });
});
