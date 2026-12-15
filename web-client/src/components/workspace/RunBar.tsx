/** The run bar (EXPERIENCE § 5 Run bar): the run the main area holds, its figures and its links. */
import { useRef, useState, type KeyboardEvent } from 'react';

import type { RunBarView } from '../../lib/workspace/map';
import { STATE_WORDS } from '../../lib/state-map';
import StateBadge from '../state/StateBadge';

interface Props {
  view: RunBarView;
  onOpenRun(runId: string): void;
}

export default function RunBar({ view, onOpenRun }: Props) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const run = view.run;

  function close(): void {
    setOpen(false);
    toggleRef.current?.focus();
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') close();
  }

  return (
    <div className="ws-runbar" data-testid="ws-runbar">
      <span className="ws-runbar-label">{view.label}</span>
      <span className="ws-runbar-name">{view.name}</span>
      {run === null ? (
        <StateBadge shown="to-come" />
      ) : (
        <>
          <span className="ws-mono" title={run.id}>
            run {run.short}
          </span>
          {run.shown ? <StateBadge shown={run.shown} /> : null}
          <span className="ws-runbar-figures">
            {run.cost} · {run.duration}
            {run.partial ? ` · ${run.partial}` : ''}
          </span>
        </>
      )}
      {view.earlier.length > 0 ? (
        <span className="ws-earlier" onKeyDown={onKeyDown}>
          <button
            type="button"
            ref={toggleRef}
            data-testid="ws-earlier"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            earlier runs ({view.earlier.length}) ›
          </button>
          {open ? (
            <ul className="ws-earlier-list" data-testid="ws-earlier-list">
              {view.earlier.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenRun(r.id);
                    }}
                  >
                    run {r.short} · round {r.round} · {r.shown ? STATE_WORDS[r.shown] : '—'} ·{' '}
                    {r.cost}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </span>
      ) : null}
      {view.metricsHref && view.pageHref ? (
        <span className="ws-runbar-links">
          <a href={view.metricsHref}>metrics ›</a>
          <a href={view.pageHref} data-testid="ws-open-run">
            Open run page ↗
          </a>
        </span>
      ) : null}
    </div>
  );
}
