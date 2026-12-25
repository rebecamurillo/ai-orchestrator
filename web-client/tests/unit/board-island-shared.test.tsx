// @vitest-environment jsdom
/**
 * The unfiltered Board takes its board from the shell's read (orchestrator-ui-rebuild 1-4,
 * Operator ruling 2026-12-13, ARCHITECTURE UI-7): one `GET /runs?view=board` per tick for the
 * page, so the island issues none of its own.
 */
import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import Board from '../../src/islands/Board';
import { clearBoard } from '../../src/stores/board';
import { stopPolling } from '../../src/stores/poll';
import { $shell, $shellBoard, resetShell } from '../../src/stores/shell';

const EMPTY = { queued: [], running: [], needs_you: [], done: [], failed: [] };
const CARD = {
  id: 'r1',
  token: 'RUN',
  status: 'running',
  park_kind: null,
  branch: 'epics/1',
  project_name: 'demo',
  repository_slug: 'orchestrator',
  current_step_label: 'epic 1 · story 3-2 · build',
  harness: null,
  template: 'initiative',
  version: 1,
  progress: { epics_done: 1, epics_total: 2, stories_done: 5, stories_total: 8, links: 1 },
  kind_label: null,
  age_seconds: 60,
  needs_you_since: null,
};

function shareBoard(columns = EMPTY, counts = { running: 0, queued: 0, needs_you: 0 }): void {
  const board = { columns, counts, generated_at: '2026-12-13T14:00:00Z' };
  act(() => {
    $shellBoard.set(board as never);
    $shell.set({ ...$shell.get(), board: { counts, generated_at: board.generated_at } });
  });
}

beforeEach(() => {
  GET.mockReset();
  resetShell();
  clearBoard();
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetShell();
});

it('issues no read of its own and renders the shared board', () => {
  render(createElement(Board, { initialProjectId: null }));
  shareBoard({ ...EMPTY, running: [CARD] } as never, { running: 1, queued: 0, needs_you: 0 });

  expect(screen.getByTestId('board-card-r1')).toBeTruthy();
  expect(GET).not.toHaveBeenCalled();
});

it('reads NOTHING RUNNING from an empty shared board', () => {
  render(createElement(Board, { initialProjectId: null }));
  shareBoard();

  expect(screen.getByTestId('board-empty').textContent).toContain('NOTHING RUNNING');
  expect(GET).not.toHaveBeenCalled();
});

it('swaps in the failed-fetch readout when the shared read fails', () => {
  render(createElement(Board, { initialProjectId: null }));
  act(() => {
    $shell.set({ ...$shell.get(), boardError: { status: 502, at: Date.now() } });
  });

  expect(document.body.textContent).toContain('/api/runs?view=board');
  expect(document.body.textContent).toContain('502');
  expect(GET).not.toHaveBeenCalled();
});

it('a filtered Board still reads its own project', () => {
  GET.mockResolvedValue({ data: undefined, error: {}, response: { status: 500 } });
  render(createElement(Board, { initialProjectId: 'p1' }));

  expect(GET).toHaveBeenCalledWith('/runs', {
    params: { query: { view: 'board', project_id: 'p1' } },
  });
});
