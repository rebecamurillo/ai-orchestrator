/**
 * The map page's header (SPEC CAP-3; EXPERIENCE § 3, § 13): how many run and wait, the button
 * to the next waiting character, a polite announcement of a waiting run that appeared since the
 * page opened, the health chips of instances not connected and their popover, and the nav.
 *
 * It sits outside the "Garden map" region; `GardenMap` owns the popover's open state so Esc
 * closes popover, card and list in one order.
 */
import { type MouseEvent, type RefObject, useEffect, useRef, useState } from 'react';

import {
  alerts,
  announce,
  healthRows,
  NOT_READ,
  NOTHING,
  NOTHING_WAITING,
  readoutOf,
  type Receipt,
  receipts,
  secondsAgo,
  type Seen,
} from '../lib/header';
import { instanceLook } from '../lib/world-state';
import type { World } from '../lib/world';
import type { InstanceView } from '../stores/instances';

export type HeaderProps = {
  world: World;
  instances: readonly InstanceView[];
  pollSeconds: number;
  onNextWaiting(): void;
  popoverOpen: boolean;
  onPopover(open: boolean): void;
  openerRef: RefObject<HTMLButtonElement | null>;
};

const TICK_MS = 1000;

function ReadingMark() {
  return (
    <svg className="mark" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <circle
        cx="5"
        cy="5"
        r="3.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeDasharray="2 1.6"
      />
    </svg>
  );
}

export default function Header({
  world,
  instances,
  pollSeconds,
  onNextWaiting,
  popoverOpen,
  onPopover,
  openerRef,
}: HeaderProps) {
  const seen = useRef<Seen | null>(null);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    const r = announce(seen.current, world);
    seen.current = r.seen;
    if (r.text) setAnnouncement(r.text);
  }, [world]);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const received = useRef(new Map<string, Receipt>());
  received.current = receipts(received.current, instances, Date.now());
  const ago = (id: string) => secondsAgo(received.current.get(id), now);

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    openerRef.current = event.currentTarget;
    onPopover(!popoverOpen);
  };

  const readout = readoutOf(world);
  const rows = healthRows(instances);
  const connected = rows.filter((r) => r.state === 'connected').length;
  const ages = rows.map((r) => ago(r.id)).filter((s): s is number => s !== null);
  const freshest = ages.length ? Math.min(...ages) : null;
  const connectedLook = instanceLook('connected');

  return (
    <header className="site-header garden-header">
      <a className="brand" href="/">
        Garden
      </a>
      <div className="readout">
        {readout.kind === 'nothing' && <span>{NOTHING}</span>}
        {readout.kind === 'counts' && (
          <>
            <span>
              <span className="mark mark-running" aria-hidden="true">
                ▶
              </span>{' '}
              {readout.running} running
            </span>
            {' · '}
            {readout.waiting > 0 ? (
              <button
                type="button"
                className="readout-waiting"
                title="Next character waiting on you (key W)"
                onClick={onNextWaiting}
              >
                <span className="mark mark-waiting" aria-hidden="true">
                  ◆
                </span>{' '}
                {readout.waiting} waiting on you
              </button>
            ) : (
              <span>{NOTHING_WAITING}</span>
            )}
          </>
        )}
        <span role="status" aria-live="polite" className="visually-hidden" data-testid="announce">
          {announcement}
        </span>
      </div>
      {instances.length > 0 && (
        <div className="health">
          <button
            type="button"
            className="chip"
            aria-expanded={popoverOpen}
            aria-controls="health-pop"
            onClick={toggle}
          >
            <span className={`mark mark-${connectedLook.mark}`} aria-hidden="true">
              {connectedLook.glyph}
            </span>{' '}
            {connected} of {rows.length} instances connected
            {freshest !== null && <span className="chip-read"> · read {freshest} s ago</span>}
          </button>
          {alerts(instances).map((row) => (
            <button
              key={row.id}
              type="button"
              className="chip alert"
              aria-expanded={popoverOpen}
              aria-controls="health-pop"
              onClick={toggle}
            >
              <span className={`mark mark-${row.mark}`} aria-hidden="true">
                {row.glyph}
              </span>{' '}
              <span className="name">{row.name}</span> <span>{row.word}</span>
            </button>
          ))}
        </div>
      )}
      {popoverOpen && (
        <div className="health-pop" id="health-pop" role="dialog" aria-label="Instance health">
          <table>
            <tbody>
              {rows.map((row) => {
                const s = ago(row.id);
                return (
                  <tr key={row.id}>
                    <td className={`mark-cell mark-${row.mark}`}>
                      {row.glyph === null ? (
                        <ReadingMark />
                      ) : (
                        <span className="mark" aria-hidden="true">
                          {row.glyph}
                        </span>
                      )}
                    </td>
                    <td>
                      <b>{row.name}</b>
                      {row.served && ` (serves “${row.served}”)`}
                      <div className={row.versionRecorded ? 'mono' : 'mono nr'}>{row.version}</div>
                    </td>
                    <td>{row.word}</td>
                    <td className="read">{s === null ? NOT_READ : `read ${s} s ago`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p>
            Each instance is read every {pollSeconds} s. <a href="/instances">Instances ›</a>
          </p>
        </div>
      )}
      <nav>
        <a href="/" aria-current="page">
          Gardens
        </a>{' '}
        <a href="/instances">Instances</a>{' '}
        <form method="post" action="/logout">
          <button type="submit">Log out</button>
        </form>
      </nav>
    </header>
  );
}
