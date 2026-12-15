// @vitest-environment jsdom
/** The workspace's two read hooks (orchestrator-ui-rebuild 3-3): History count and map run. */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import useHistoryCount from '../../src/components/workspace/useHistoryCount';
import useMapRun from '../../src/components/workspace/useMapRun';
import { $poll } from '../../src/stores/poll';
import { runDetail } from '../fixtures/run-detail';
import { workflow, type Workflow } from './initiative-fixtures';

const ok = (data: unknown) => ({ data, response: { status: 200 } });
const tick = () => act(() => $poll.set($poll.get() + 1));
const calls = (path: string) => GET.mock.calls.filter((c) => c[0] === path);
const DETAIL = '/runs/{run_id}/detail';
const EPICS = '/runs/{run_id}/files-by-epic';

let visibility: DocumentVisibilityState = 'visible';
Object.defineProperty(document, 'visibilityState', { get: () => visibility });

beforeEach(() => {
  GET.mockReset();
  visibility = 'visible';
});
afterEach(cleanup);

describe('useHistoryCount', () => {
  it('reads limit=1 on mount and on each tick; a failed read keeps the last total', async () => {
    GET.mockResolvedValue(ok({ items: [], next_cursor: null, total: 7 }));
    const { result } = renderHook(() => useHistoryCount('ini-1'));
    await waitFor(() => expect(result.current).toBe(7));
    expect(GET).toHaveBeenCalledWith('/initiatives/{initiative_id}/history', {
      params: { path: { initiative_id: 'ini-1' }, query: { limit: 1 } },
    });
    GET.mockResolvedValueOnce({ error: {}, response: { status: 500 } });
    tick();
    await waitFor(() => expect(GET).toHaveBeenCalledTimes(2));
    GET.mockRejectedValueOnce(new Error('down'));
    tick();
    await waitFor(() => expect(GET).toHaveBeenCalledTimes(3));
    await act(async () => {});
    expect(result.current).toBe(7);
  });

  it('skips the read while the tab is hidden', async () => {
    visibility = 'hidden';
    GET.mockResolvedValue(ok({ items: [], next_cursor: null, total: 3 }));
    const { result } = renderHook(() => useHistoryCount('ini-1'));
    tick();
    await act(async () => {});
    expect(GET).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
    visibility = 'visible';
    tick();
    await waitFor(() => expect(result.current).toBe(3));
  });

  it('an answer after unmount is dropped', async () => {
    let resolve: (v: unknown) => void = () => {};
    GET.mockImplementation(() => new Promise((r) => (resolve = r)));
    const { result, unmount } = renderHook(() => useHistoryCount('ini-1'));
    unmount();
    await act(async () => resolve(ok({ total: 9 })));
    expect(result.current).toBeNull();
  });
});

describe('useMapRun', () => {
  const auto = (run_id: string | null): Workflow => workflow('build', 2, { type: 'auto', run_id });

  it('reads nothing for an interactive or run-less selection', async () => {
    const { result, rerender } = renderHook((w: Workflow | undefined) => useMapRun(w), {
      initialProps: workflow('spec', 1, { run_id: 'r1' }),
    });
    rerender(auto(null));
    rerender(undefined);
    tick();
    await act(async () => {});
    expect(GET).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it('no opened on the detail read; titles once per run id; re-read on tick', async () => {
    const detail = runDetail([], {
      run: { status: 'running' },
      stories: [{ story_id: '1.1', epic_index: 0, state: 'done' }],
    } as never);
    GET.mockImplementation(async (path: string) =>
      path === DETAIL
        ? ok(detail)
        : ok({ epics: [{ index: 0, title: 'Auth', files: [], folder: 'e', stories: [] }] }),
    );
    const { result, rerender } = renderHook((w: Workflow) => useMapRun(w), {
      initialProps: auto('r1'),
    });
    await waitFor(() => expect(result.current?.epics?.[0]?.title).toBe('Auth'));
    expect(result.current).toMatchObject({ status: 'running', stories: detail.stories });
    expect(calls(DETAIL)[0]![1]).toEqual({ params: { path: { run_id: 'r1' } } });
    tick();
    await waitFor(() => expect(calls(DETAIL)).toHaveLength(2));
    expect(calls(EPICS)).toHaveLength(1);

    GET.mockResolvedValueOnce({ error: {}, response: { status: 500 } });
    tick();
    await waitFor(() => expect(calls(DETAIL)).toHaveLength(3));
    await act(async () => {});
    expect(result.current?.status).toBe('running');

    GET.mockImplementation(async (path: string) => {
      if (path === EPICS) throw new Error('down');
      return ok(detail);
    });
    rerender(auto('r2'));
    await waitFor(() => expect(calls(EPICS)).toHaveLength(2));
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.epics).toBeNull();

    GET.mockImplementation(async (path: string) => {
      if (path === DETAIL) throw new Error('down');
      return ok(null);
    });
    rerender(auto('r3'));
    await waitFor(() => expect(calls(EPICS)).toHaveLength(3));
    await act(async () => {});
    expect(result.current).toBeNull();
  });

  it('answers after unmount are dropped', async () => {
    type Pending = { resolve: (v: unknown) => void; reject: (e: unknown) => void };
    const pending: Pending[] = [];
    GET.mockImplementation(
      () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    );
    const first = renderHook(() => useMapRun(auto('r1')));
    first.unmount();
    const second = renderHook(() => useMapRun(auto('r2')));
    second.unmount();
    await act(async () => {
      pending[0]!.resolve(ok(runDetail([])));
      pending[1]!.resolve(ok({ epics: [] }));
      pending[3]!.reject(new Error('down'));
    });
    expect(first.result.current).toBeNull();
    expect(second.result.current).toBeNull();
  });
});
