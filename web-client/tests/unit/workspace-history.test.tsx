// @vitest-environment jsdom
/**
 * The workspace History (orchestrator-ui-rebuild 3-3; EXPERIENCE § 5 History, ARCHITECTURE.md
 * § 4b): rows as served, "show all" follows `next_cursor`, a failed read offers Read again.
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import type { components } from '../../src/api/schema';
import WorkspaceHistory from '../../src/components/workspace/WorkspaceHistory';
import { gateRow, historyRows } from '../../src/lib/run/history-tab';
import { historyLine, historyRequest } from '../../src/lib/workspace/history';
import { runDetail } from '../fixtures/run-detail';

type Item = components['schemas']['InitiativeHistoryItemOut'];

const ok = (data: unknown) => ({ data, response: { status: 200 } });

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id,
  at: '2026-11-23T10:15:00Z',
  path: null,
  event: 'blocked',
  actor: 'machine',
  text: '',
  attempt_n: null,
  mode: null,
  run_id: `run-${id}`,
  round: 1,
  workflow: 1,
  workflow_name: 'spec',
  ...over,
});

beforeEach(() => {
  GET.mockReset();
});
afterEach(cleanup);

const mount = (onOpenRun = vi.fn()) => {
  render(createElement(WorkspaceHistory, { initiativeId: 'ini-1', onOpenRun }));
  return onOpenRun;
};

describe('WorkspaceHistory', () => {
  it('rows name workflow, round and run', async () => {
    GET.mockResolvedValue(
      ok({
        items: [
          item('a', {
            workflow: 2,
            workflow_name: 'build',
            round: 2,
            event: 'answer',
            actor: 'operator',
            path: 'steps[1]',
            text: 'go on',
          }),
          item('b', { workflow: 1, workflow_name: 'spec', round: 1, text: 'verify failed' }),
        ],
        next_cursor: null,
        total: 2,
      }),
    );
    const onOpenRun = mount();
    await waitFor(() => expect(screen.getAllByTestId('ws-history-run')).toHaveLength(2));
    const [first, second] = [...document.querySelectorAll('tbody tr')];
    const cells = (row: Element) => [...row.querySelectorAll('td')].map((c) => c.textContent);
    expect(cells(first!)).toEqual([
      '2026-11-23 10:15Z',
      'workflow 2 · build',
      'round 2',
      'you',
      'answer steps[1] — go on',
      'run ›',
    ]);
    expect(first!.querySelectorAll('td')[3]!.className).toBe('rp-you');
    expect(cells(second!)).toEqual([
      '2026-11-23 10:15Z',
      'workflow 1 · spec',
      '',
      'run',
      'blocked — verify failed',
      'run ›',
    ]);
    fireEvent.click(screen.getAllByTestId('ws-history-run')[1]!);
    expect(onOpenRun).toHaveBeenCalledWith('run-b');
    expect(screen.getByTestId('ws-history').textContent).toContain('newest first · 2 shown of 2');
    expect(screen.queryByRole('button', { name: 'show all' })).toBeNull();
    expect(GET).toHaveBeenCalledWith('/initiatives/{initiative_id}/history', {
      params: { path: { initiative_id: 'ini-1' }, query: { limit: 50 } },
    });
  });

  it('show all follows next_cursor across two pages, appending in served order', async () => {
    GET.mockImplementation(async (_p: string, init: { params: { query: { cursor?: string } } }) =>
      init.params.query.cursor === undefined
        ? ok({ items: [item('a')], next_cursor: 'c1', total: 3 })
        : init.params.query.cursor === 'c1'
          ? ok({ items: [item('b')], next_cursor: 'c2', total: 3 })
          : ok({ items: [item('c')], next_cursor: null, total: 3 }),
    );
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: 'show all' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'show all' }));
    await waitFor(() => expect(screen.getAllByTestId('ws-history-run')).toHaveLength(3));
    expect(
      [...document.querySelectorAll('[data-row]')].map((r) => r.getAttribute('data-row')),
    ).toEqual(['a', 'b', 'c']);
    expect(GET.mock.calls.map((c) => c[1].params.query)).toEqual([
      { limit: 50 },
      { limit: 50, cursor: 'c1' },
      { limit: 50, cursor: 'c2' },
    ]);
  });

  it('a failed read shows ReadFailed and Read again re-reads', async () => {
    GET.mockResolvedValueOnce({ error: {}, response: { status: 503 } });
    mount();
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('503'));
    expect(screen.getByRole('status').textContent).toContain('History could not be read.');
    GET.mockRejectedValueOnce(new Error('down'));
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('nothing'));
    GET.mockResolvedValueOnce(ok({ items: [item('a')], next_cursor: 'c1', total: 2 }));
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    await waitFor(() => expect(screen.getAllByTestId('ws-history-run')).toHaveLength(1));
    expect(screen.queryByRole('status')).toBeNull();
    GET.mockResolvedValueOnce({ error: {}, response: { status: 500 } });
    fireEvent.click(screen.getByRole('button', { name: 'show all' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('500'));
    expect(screen.getAllByTestId('ws-history-run')).toHaveLength(1);
  });

  it('a superseded show-all read that fails raises no banner', async () => {
    let failOld!: () => void;
    GET.mockResolvedValueOnce(ok({ items: [item('a')], next_cursor: 'c1', total: 3 }));
    GET.mockReturnValueOnce(
      new Promise((resolve) => {
        failOld = () => resolve({ error: {}, response: { status: 500 } });
      }),
    );
    const { unmount } = render(
      createElement(WorkspaceHistory, { initiativeId: 'ini-1', onOpenRun: vi.fn() }),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'show all' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'show all' }));
    GET.mockResolvedValueOnce(ok({ items: [item('b')], next_cursor: null, total: 2 }));
    fireEvent.click(screen.getByRole('button', { name: 'show all' }));
    await waitFor(() => expect(screen.getAllByTestId('ws-history-run')).toHaveLength(2));
    failOld();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getAllByTestId('ws-history-run')).toHaveLength(2);
    unmount();
  });

  it('an unmounted History reads no further page', async () => {
    GET.mockResolvedValueOnce(ok({ items: [item('a')], next_cursor: 'c1', total: 3 }));
    const { unmount } = render(
      createElement(WorkspaceHistory, { initiativeId: 'ini-1', onOpenRun: vi.fn() }),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'show all' })).toBeTruthy());
    GET.mockReset();
    let answer!: () => void;
    GET.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = () => resolve(ok({ items: [item('b')], next_cursor: 'c2', total: 3 }));
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'show all' }));
    unmount();
    answer();
    await new Promise((r) => setTimeout(r, 0));
    expect(GET).toHaveBeenCalledTimes(1);
  });

  it('gateRow text parity with the History tab', () => {
    const line = {
      id: 'g1',
      at: '2026-11-23T10:15:00Z',
      path: null,
      event: 'retry' as const,
      actor: 'operator' as const,
      text: 'once more',
      attempt_n: 2,
      mode: 'session',
    };
    const detail = runDetail([], { gate_record: [line] } as never);
    const [row] = historyRows(detail);
    expect(gateRow(line, null)).toEqual({ who: row!.who, you: row!.you, event: row!.event });
    expect(row!.event).toBe('retry — once more · attempt 2 · session');
    const served = historyLine(item('x', { ...line, run_id: 'r' }));
    expect(served).toMatchObject({ who: row!.who, event: row!.event, round: null, runId: 'r' });
    expect(historyRequest('i', 'c', 1)).toEqual({
      params: { path: { initiative_id: 'i' }, query: { limit: 1, cursor: 'c' } },
    });
  });
});
