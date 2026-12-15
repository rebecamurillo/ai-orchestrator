/**
 * The Board island (4.14, SPEC CAP-14, FR-22, FR-24): fetches `GET /runs?view=board`, writes
 * `$board`, drives `$poll`'s cadence off `counts.running`, and renders the five columns, the
 * two empty states, and the full-surface `FailedFetch` swap. `index.astro` mounts this
 * `client:load` only once at least one Project exists — the zero-project case stays the
 * existing static `EmptyState` (see that page's own module doc).
 *
 * **Staleness guard.** `requestSeqRef` is `NewWorkflow.tsx`'s own pattern: a poll response
 * only applies while it is still the most recent request in flight, so a slow poll N can
 * never overwrite poll N+1's result — the property the brief requires of the polling store.
 *
 * **Shared read.** With no project filter the island reads nothing itself: the shell already
 * reads the unfiltered board once per tick for the rail (ARCHITECTURE UI-7; Operator ruling
 * 2026-12-13), and the island renders `$shellBoard`. A filtered board is a different read.
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';

import type { components } from '../api/schema';
import { api } from '../api/client';
import BoardColumn from '../components/BoardColumn';
import FailedFetch from '../components/FailedFetch';
import RunListRow from '../components/RunListRow';
import {
  boardRequestPath,
  oldestWaitSeconds,
  surfaceReadoutText,
  totalCards,
} from '../lib/board/format';
import { $board, setBoard } from '../stores/board';
import { $poll, configurePolling, forceTick, stopPolling } from '../stores/poll';
import { $shell, $shellBoard } from '../stores/shell';
import '../styles/board.css';

type CardOut = components['schemas']['CardOut'];

interface Props {
  initialProjectId: string | null;
  initialView?: 'board' | 'list';
}

type Phase = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; status: number | null };

export default function Board({ initialProjectId, initialView }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [view, setView] = useState<'board' | 'list'>(initialView ?? 'board');
  const board = useStore($board);
  const pollTick = useStore($poll);
  const requestSeqRef = useRef(0);
  const mountedTickRef = useRef(pollTick);
  const shared = initialProjectId === null;
  const shell = useStore($shell);
  const sharedBoard = useStore($shellBoard);

  function switchView(v: 'board' | 'list'): void {
    const params = new URLSearchParams(window.location.search);
    if (v === 'list') {
      params.set('view', 'list');
    } else {
      params.delete('view');
    }
    const qs = params.toString();
    history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
    setView(v);
  }

  async function fetchBoard(): Promise<void> {
    const seq = ++requestSeqRef.current;
    try {
      const { data, error, response } = await api.GET('/runs', {
        params: {
          query: { view: 'board', ...(initialProjectId ? { project_id: initialProjectId } : {}) },
        },
      });
      if (seq !== requestSeqRef.current) return;
      // `GET /runs` is a union response (`Page<RunSummaryOut> | BoardOut`, one route serving
      // both the plain list and `?view=board`); `columns` only exists on the Board shape,
      // and this call always asks for it — the narrowing is a defensive runtime check, not
      // a real ambiguity.
      if (error || !data || !('columns' in data)) {
        stopPolling();
        setPhase({ kind: 'error', status: response.status });
        return;
      }
      setBoard(data);
      setPhase({ kind: 'ready' });
      configurePolling(data.counts.running > 0);
    } catch {
      if (seq !== requestSeqRef.current) return;
      stopPolling();
      setPhase({ kind: 'error', status: null });
    }
  }

  useEffect(() => {
    if (!shared) void fetchBoard();
    return () => stopPolling();
    // fires once on mount; every later fetch is driven by the `$poll` effect below
  }, []);

  useEffect(() => {
    if (shared || pollTick === mountedTickRef.current) return;
    void fetchBoard();
  }, [pollTick]);

  useEffect(() => {
    if (!shared) return;
    if (shell.boardError) {
      setPhase({ kind: 'error', status: shell.boardError.status });
      return;
    }
    if (!sharedBoard) return;
    setBoard(sharedBoard);
    setPhase({ kind: 'ready' });
    configurePolling(sharedBoard.counts.running > 0);
  }, [shell.boardError, sharedBoard]);

  if (phase.kind === 'error') {
    return (
      <FailedFetch
        method="GET"
        path={boardRequestPath(initialProjectId)}
        status={phase.status}
        onRetry={forceTick}
      />
    );
  }

  const total = board ? totalCards(board) : 0;

  if (phase.kind === 'ready' && total === 0) {
    return (
      <section className="board-empty" data-testid="board-empty">
        <p className="board-empty-headline">NOTHING RUNNING</p>
        <ul className="board-empty-lines">
          <li>No run is currently active.</li>
          <li>Nothing is queued.</li>
        </ul>
        <p className="board-empty-action">
          <a href="/workflows/new">new workflow</a>
        </p>
      </section>
    );
  }

  const needsYou = board?.counts.needs_you ?? 0;
  const allCards = board
    ? [
        ...board.columns.queued,
        ...board.columns.running,
        ...board.columns.needs_you,
        ...board.columns.done,
        ...board.columns.failed,
      ]
    : [];

  const listGroups: { label: string; cards: CardOut[] }[] = [
    { label: 'Waiting on you', cards: board?.columns.needs_you ?? [] },
    { label: 'Running', cards: board?.columns.running ?? [] },
    { label: 'Queued', cards: board?.columns.queued ?? [] },
    { label: 'Done', cards: board?.columns.done ?? [] },
    { label: 'Failed', cards: board?.columns.failed ?? [] },
  ].filter((g) => g.cards.length > 0);

  return (
    <div className="board" data-testid="board">
      <div className="board-toggle" data-testid="board-toggle-view">
        <button
          type="button"
          aria-current={view === 'board' ? 'true' : undefined}
          onClick={() => switchView('board')}
        >
          BOARD
        </button>
        <button
          type="button"
          data-testid="board-toggle-list"
          aria-current={view === 'list' ? 'true' : undefined}
          onClick={() => switchView('list')}
        >
          LIST
        </button>
      </div>
      <p className="board-readout" data-testid="board-readout">
        {surfaceReadoutText(total, needsYou, oldestWaitSeconds(allCards))}
      </p>
      <button
        type="button"
        className="board-refresh"
        data-testid="board-refresh"
        onClick={forceTick}
      >
        refresh
      </button>
      {view === 'list' ? (
        <div data-testid="board-list" className="board-list">
          {listGroups.map((group) => {
            const sorted = [...group.cards].sort((a, b) => a.age_seconds - b.age_seconds);
            return (
              <div key={group.label} className="board-list-group">
                <div className="board-list-group-head">{group.label}</div>
                {sorted.map((card) => (
                  <RunListRow key={card.id} card={card} />
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="board-columns">
          <BoardColumn status="queued" label="Queued" cards={board?.columns.queued ?? []} />
          <BoardColumn status="running" label="Running" cards={board?.columns.running ?? []} />
          <BoardColumn
            status="needs_you"
            label="Waiting on you"
            cards={board?.columns.needs_you ?? []}
          />
          <BoardColumn status="done" label="Done" cards={board?.columns.done ?? []} cap={20} />
          <BoardColumn
            status="failed"
            label="Failed"
            cards={board?.columns.failed ?? []}
            cap={20}
          />
        </div>
      )}
    </div>
  );
}
