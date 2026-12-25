/**
 * The Agents list (SPEC CAP-3, EXPERIENCE § 4.6, § 12): every character on the map as a row,
 * waiting rows first; a row flies the camera to its character and pins its card.
 */
import { useEffect, useRef } from 'react';

import type { AgentRow } from '../lib/agents';

export type AgentsListProps = { rows: readonly AgentRow[]; onPick(key: string): void };

export default function AgentsList({ rows, onPick }: AgentsListProps) {
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    nav.current?.querySelector('button')?.focus({ preventScroll: true });
  }, []);

  return (
    <nav className="agents" aria-label="Agents on the map" ref={nav}>
      <h3>Agents on the map ({rows.length})</h3>
      {rows.length === 0 ? (
        <p className="t3">No step is running and nothing is waiting on you.</p>
      ) : (
        rows.map((row) => (
          <button
            key={row.key}
            type="button"
            data-agent-key={row.key}
            onClick={() => onPick(row.key)}
          >
            <span className={`mark mark-${row.state}`} aria-hidden="true">
              {row.glyph}
            </span>
            <span>
              <span className={`st-${row.state}`}>{row.word}</span> · {row.step}
              <br />
              <span className="t3">
                {row.project} · {row.where}
              </span>
            </span>
          </button>
        ))
      )}
    </nav>
  );
}
