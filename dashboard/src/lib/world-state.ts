/**
 * The state word and mark of each thing on the map (AD-8, BR-12), a presentation map over
 * stored values. Mark ids are those of `InstancesPage.tsx`; the `reading` mark is a dashed
 * circle drawn as SVG, so it has no text glyph.
 */
import type { InstanceState } from './instance-state';
import type { World } from './world';

export type Mark = 'running' | 'waiting' | 'connected' | 'failed' | 'old' | 'reading';

export type StateLook = { word: string; mark: Mark; glyph: string | null };

const CHARACTER_LOOK: Record<'running' | 'waiting', StateLook> = {
  running: { word: 'running', mark: 'running', glyph: '▶' },
  waiting: { word: 'waiting on you', mark: 'waiting', glyph: '◆' },
};

const INSTANCE_LOOK: Record<InstanceState, StateLook> = {
  connected: { word: 'connected', mark: 'connected', glyph: '●' },
  down: { word: 'not answering', mark: 'failed', glyph: '✕' },
  token_refused: { word: 'token refused', mark: 'failed', glyph: '✕' },
  too_old: { word: 'version too old', mark: 'old', glyph: '△' },
  reading: { word: 'reading', mark: 'reading', glyph: null },
};

export function characterLook(state: 'running' | 'waiting'): StateLook {
  return CHARACTER_LOOK[state];
}

export function instanceLook(state: InstanceState): StateLook {
  return INSTANCE_LOOK[state];
}

export function headerCounts(world: World): { running: number; waiting: number } {
  const counts = { running: 0, waiting: 0 };
  for (const island of world.islands) {
    if (island.state !== 'connected') continue;
    for (const district of island.districts) {
      for (const plot of district.plots) {
        for (const c of plot.characters) counts[c.state] += 1;
      }
    }
  }
  return counts;
}
