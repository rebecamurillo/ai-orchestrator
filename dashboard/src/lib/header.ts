/**
 * The header as data (SPEC CAP-3, EXPERIENCE § 3, § 13): the readout, the announcement of a
 * waiting run that appeared since the page opened, the health rows and their "read n s ago".
 * Pure.
 *
 * "read n s ago" counts local time since a read reached this page (as the hover card does),
 * never the browser clock against a server time.
 */
import { agentsOf } from './agents';
import { NOT_RECORDED } from './card';
import type { InstanceState } from './instance-state';
import { headerCounts, instanceLook, type Mark } from './world-state';
import type { World } from './world';
import type { InstanceView } from '../stores/instances';

export const NOTHING = 'Nothing running · nothing waiting on you';
export const NOTHING_WAITING = 'nothing waiting on you';
export const NOT_READ = 'not read yet';

export type Readout =
  { kind: 'none' } | { kind: 'nothing' } | { kind: 'counts'; running: number; waiting: number };

export function readoutOf(world: World): Readout {
  if (!world.islands.some((i) => i.state === 'connected')) return { kind: 'none' };
  const { running, waiting } = headerCounts(world);
  if (running === 0 && waiting === 0) return { kind: 'nothing' };
  return { kind: 'counts', running, waiting };
}

export type Seen = { islands: ReadonlySet<string>; waiting: ReadonlySet<string> };

export function announce(seen: Seen | null, world: World): { seen: Seen; text: string | null } {
  const islands = new Set(seen?.islands ?? []);
  const waiting = new Set(seen?.waiting ?? []);
  const sentences: string[] = [];
  for (const island of world.islands) {
    if (island.state !== 'connected') continue;
    const first = !islands.has(island.key);
    islands.add(island.key);
    for (const row of agentsOf({ islands: [island] })) {
      if (row.state !== 'waiting' || waiting.has(row.key)) continue;
      waiting.add(row.key);
      if (!first) {
        sentences.push(`Waiting on you: ${row.step} — ${row.project} on ${row.instance}.`);
      }
    }
  }
  return { seen: { islands, waiting }, text: sentences.length ? sentences.join(' ') : null };
}

export type Receipt = { readAt: string | null; at: number };

export function receipts(
  prev: ReadonlyMap<string, Receipt>,
  instances: readonly InstanceView[],
  now: number,
): Map<string, Receipt> {
  const next = new Map<string, Receipt>();
  for (const v of instances) {
    const kept = prev.get(v.registry.id);
    next.set(
      v.registry.id,
      kept && kept.readAt === v.last_read_at ? kept : { readAt: v.last_read_at, at: now },
    );
  }
  return next;
}

export function secondsAgo(r: Receipt | undefined, now: number): number | null {
  if (!r || r.readAt === null) return null;
  return Math.floor(Math.max(0, now - r.at) / 1000);
}

export type HealthRow = {
  id: string;
  name: string;
  served: string | null;
  version: string;
  versionRecorded: boolean;
  state: InstanceState;
  word: string;
  mark: Mark;
  glyph: string | null;
};

export function healthRows(instances: readonly InstanceView[]): HealthRow[] {
  return instances.map((v) => {
    const look = instanceLook(v.state);
    return {
      id: v.registry.id,
      name: v.registry.name,
      served: v.served_name !== null && v.served_name !== v.registry.name ? v.served_name : null,
      version: v.version ?? NOT_RECORDED,
      versionRecorded: v.version !== null,
      state: v.state,
      word: look.word,
      mark: look.mark,
      glyph: look.glyph,
    };
  });
}

const ALERT: ReadonlySet<InstanceState> = new Set(['down', 'token_refused', 'too_old']);

export function alerts(instances: readonly InstanceView[]): HealthRow[] {
  return healthRows(instances).filter((r) => ALERT.has(r.state));
}
