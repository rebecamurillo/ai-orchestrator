/**
 * The Initiatives board island (story 10.1): fetches `GET /initiatives`, renders one column
 * per workflow the response names, then DONE. Placement, status, step line and progress all
 * come from the response — see `lib/initiatives/format.ts`.
 *
 * `requestSeqRef` and the `$poll` mounted-tick skip are `Board.tsx`'s own staleness guard.
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';

import type { components } from '../api/schema';
import { api } from '../api/client';
import FailedFetch from '../components/FailedFetch';
import InitiativeColumn from '../components/initiatives/InitiativeColumn';
import InitiativesTable from '../components/initiatives/InitiativesTable';
import {
  cancelledHiddenText,
  hasRunning,
  initiativesRequestPath,
  nothingWaitingText,
  placeItems,
  readoutText,
  type InitiativeFilter,
} from '../lib/initiatives/format';
import { $poll, configurePolling, forceTick, stopPolling } from '../stores/poll';
import { $shellBoard } from '../stores/shell';
import '../styles/initiatives.css';

type ListOut = components['schemas']['InitiativeListOut'];

interface Props {
  initialProjectId: string | null;
  initialFilter: InitiativeFilter;
  initialView?: 'board' | 'list';
}

type Phase = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; status: number | null };

const FILTERS: { value: InitiativeFilter; label: string }[] = [
  { value: 'ongoing', label: 'ONGOING' },
  { value: 'needs_you', label: 'Waiting on you' },
  { value: 'all', label: 'ALL' },
];

export default function Initiatives({ initialProjectId, initialFilter, initialView }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [filter, setFilter] = useState<InitiativeFilter>(initialFilter);
  const [data, setData] = useState<ListOut | null>(null);
  const [view, setView] = useState<'board' | 'list'>(initialView ?? 'board');
  const [showCancelled, setShowCancelled] = useState(false);
  const pollTick = useStore($poll);
  const shellBoard = useStore($shellBoard);
  const requestSeqRef = useRef(0);
  const mountedTickRef = useRef(pollTick);
  const filterRef = useRef(filter);
  filterRef.current = filter;

  async function fetchList(f: InitiativeFilter): Promise<void> {
    const seq = ++requestSeqRef.current;
    try {
      const {
        data: out,
        error,
        response,
      } = await api.GET('/initiatives', {
        params: {
          query: { filter: f, ...(initialProjectId ? { project_id: initialProjectId } : {}) },
        },
      });
      if (seq !== requestSeqRef.current) return;
      if (error || !out) {
        stopPolling();
        setPhase({ kind: 'error', status: response.status });
        return;
      }
      setData(out);
      setPhase({ kind: 'ready' });
      configurePolling(hasRunning(out.items));
    } catch {
      if (seq !== requestSeqRef.current) return;
      stopPolling();
      setPhase({ kind: 'error', status: null });
    }
  }

  function chooseFilter(f: InitiativeFilter): void {
    const params = new URLSearchParams(window.location.search);
    params.set('filter', f);
    history.replaceState(null, '', `?${params.toString()}`);
    setFilter(f);
    void fetchList(f);
  }

  function switchView(v: 'board' | 'list'): void {
    const params = new URLSearchParams(window.location.search);
    if (v === 'list') params.set('view', 'list');
    else params.delete('view');
    const qs = params.toString();
    history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
    setView(v);
  }

  useEffect(() => {
    void fetchList(filterRef.current);
    return () => stopPolling();
    // fires once on mount; later fetches come from the segments and the `$poll` effect
  }, []);

  useEffect(() => {
    if (pollTick === mountedTickRef.current) return;
    void fetchList(filterRef.current);
  }, [pollTick]);

  if (phase.kind === 'error') {
    return (
      <FailedFetch
        method="GET"
        path={initiativesRequestPath(filter, initialProjectId)}
        status={phase.status}
        onRetry={forceTick}
      />
    );
  }
  if (!data) return null;

  const nowMs = Date.now();
  const placed = placeItems(data.columns, data.items);
  const doneItems = showCancelled ? [...placed.done, ...placed.cancelled] : placed.done;

  return (
    <div className="ini" data-testid="initiatives">
      <div className="ini-bar">
        <div className="ini-filter" data-testid="initiatives-filter">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-current={filter === f.value ? 'true' : undefined}
              onClick={() => chooseFilter(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="ini-view" data-testid="initiatives-view">
          {(['board', 'list'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-current={view === v ? 'true' : undefined}
              onClick={() => switchView(v)}
            >
              {v.toUpperCase()}
            </button>
          ))}
        </div>
        <p className="ini-readout" data-testid="initiatives-readout">
          {readoutText(data.counts, nowMs)}
        </p>
      </div>
      {data.items.length === 0 && filter === 'needs_you' ? (
        <section className="ini-empty" data-testid="initiatives-empty">
          <p>{nothingWaitingText(shellBoard ? shellBoard.counts.running : null)}</p>
        </section>
      ) : data.items.length === 0 ? (
        <section className="ini-empty" data-testid="initiatives-empty">
          <p className="ini-empty-headline">NO INITIATIVES</p>
          <p>An initiative starts from a project: a name and a first message.</p>
          <p>
            <a href="/initiatives/new">New initiative</a>
          </p>
        </section>
      ) : view === 'list' ? (
        <InitiativesTable rows={data.items} showProject />
      ) : (
        <div className="ini-board" data-testid="initiatives-board">
          {data.columns.map((c) => (
            <InitiativeColumn
              key={c.workflow}
              testId={`initiatives-col-${c.workflow}`}
              name={c.workflow}
              type={c.type}
              items={placed.byColumn.get(c.workflow) ?? []}
              nowMs={nowMs}
            />
          ))}
          <InitiativeColumn
            testId="initiatives-col-done"
            name="DONE · LAST 30 DAYS"
            items={doneItems}
            nowMs={nowMs}
            footer={
              placed.cancelled.length > 0 && !showCancelled ? (
                <button
                  type="button"
                  className="ini-cancelled"
                  onClick={() => setShowCancelled(true)}
                >
                  {cancelledHiddenText(placed.cancelled.length)}
                </button>
              ) : null
            }
          />
        </div>
      )}
    </div>
  );
}
