/**
 * The map's states (SPEC CAP-5, EXPERIENCE § 6, story 3.8): the empty view, the first-read
 * note, and the sign of an island that cannot be read. Pure: no React, no three, no clock.
 *
 * Every fact on a sign comes from the island (`api_url`, `failure`, `last_answer_at`,
 * `version`); the cause line is `causeLine`'s, never a literal status.
 */
import { causeLine } from './cause';
import type { Walker } from './gardener-motion';
import type { IslandShape } from './geometry';
import type { Island, World } from './world';
import { instanceLook, type Mark } from './world-state';

export type SignModel = {
  key: string;
  island: string;
  mark: Mark;
  glyph: string;
  title: string;
  lines: string[];
  action: { text: string; link: { href: string; text: string } | null };
  cause: string | null;
};

/** Before the registry's first answer an empty store means nothing yet, so the map stays. */
export function mapView(registryRead: boolean, world: World): 'empty' | 'map' {
  return registryRead && world.islands.length === 0 ? 'empty' : 'map';
}

export function readingNote(world: World): string | null {
  if (!world.islands.some((island) => island.state === 'reading')) return null;
  const n = world.islands.length;
  return `Reading ${n} ${n === 1 ? 'instance' : 'instances'} — the map fills in as each one answers.`;
}

export function formatTime(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone,
  }).format(new Date(iso));
}

function downLines(island: Island, timeZone: string | undefined): string[] {
  return [
    island.last_answer_at === null
      ? 'No answer since this page opened'
      : `Last answer ${formatTime(island.last_answer_at, timeZone)}`,
    'Two reads missed.',
    'Its gardens come back when it answers; the other instances are unaffected.',
  ];
}

export function signOf(island: Island, timeZone?: string): SignModel | null {
  const { state, name } = island;
  if (state !== 'down' && state !== 'token_refused' && state !== 'too_old') return null;
  const look = instanceLook(state);
  const base = {
    key: island.key,
    island: island.key,
    mark: look.mark,
    glyph: look.glyph ?? '',
    cause: island.failure ? causeLine(island.api_url, island.failure) : null,
  };
  switch (state) {
    case 'down':
      if (island.failure?.call === 'garden') {
        return {
          ...base,
          title: 'Garden could not read this instance',
          lines: downLines(island, timeZone),
          action: { text: 'Check Garden.', link: null },
        };
      }
      return {
        ...base,
        title: `${name} is not answering`,
        lines: downLines(island, timeZone),
        action: { text: 'Check the instance on its host.', link: null },
      };
    case 'token_refused':
      return {
        ...base,
        title: `${name} refused Garden's token`,
        lines: [
          'The instance answers, but not to the read-only token saved for it, so Garden shows none of its gardens.',
        ],
        // Instances has no per-instance address; the link text names the row
        action: {
          text: 'Create a new read-only token on the instance and paste it in',
          link: { href: '/instances', text: `Instances › ${name}` },
        },
      };
    case 'too_old':
      return {
        ...base,
        title: `${name} · version too old, upgrade to connect`,
        lines: [
          `This instance runs ${island.version ?? 'not recorded'}.`,
          'Garden reads instances from the release that brings read-only access; until it is upgraded, Garden shows no garden for it.',
        ],
        action: {
          text: 'Upgrade the instance on its host; Garden connects at the next read.',
          link: null,
        },
      };
  }
}

/** A closed island's leaving gardeners would walk to a house no longer drawn. */
export function withoutClosed(walkers: readonly Walker[], world: World): Walker[] {
  const connected = new Set(
    world.islands.filter((island) => island.state === 'connected').map((island) => island.key),
  );
  return walkers.filter((walker) => connected.has(walker.island));
}

/** `count` points evenly spaced on the inset ellipse; `angle` is the tangent, atan2(dz, dx). */
export function rimPoints(
  island: Pick<IslandShape, 'cx' | 'cz' | 'rx' | 'rz'>,
  count: number,
  inset: number,
): { x: number; z: number; angle: number }[] {
  const a = island.rx - inset;
  const b = island.rz - inset;
  return Array.from({ length: count }, (_, n) => {
    const t = (2 * Math.PI * n) / count;
    return {
      x: island.cx + a * Math.cos(t),
      z: island.cz + b * Math.sin(t),
      angle: Math.atan2(b * Math.cos(t), -a * Math.sin(t)),
    };
  });
}
