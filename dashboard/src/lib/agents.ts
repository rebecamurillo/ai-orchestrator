/**
 * The Agents list as data (SPEC CAP-3, EXPERIENCE § 4.6, § 12): one row per character of a
 * connected island in map order (island → district → plot, the label order), and the next
 * waiting character W flies to. Pure.
 */
import { characterLook } from './world-state';
import type { World } from './world';

export type AgentRow = {
  key: string;
  state: 'running' | 'waiting';
  glyph: string;
  word: string;
  step: string;
  project: string;
  where: string;
  instance: string;
};

export function agentsOf(world: World): AgentRow[] {
  const rows: AgentRow[] = [];
  for (const island of world.islands) {
    if (island.state !== 'connected') continue;
    for (const district of island.districts) {
      for (const plot of district.plots) {
        for (const c of plot.characters) {
          const look = characterLook(c.state);
          const story = c.state === 'running' && c.story_id ? ` ${c.story_id}` : '';
          rows.push({
            key: c.key,
            state: c.state,
            glyph: look.glyph ?? '',
            word: look.word,
            step: `${c.step_label}${story}`,
            project: district.name,
            where: plot.name,
            instance: island.name,
          });
        }
      }
    }
  }
  return rows;
}

export function waitingFirst(rows: readonly AgentRow[]): AgentRow[] {
  return [
    ...rows.filter((r) => r.state === 'waiting'),
    ...rows.filter((r) => r.state !== 'waiting'),
  ];
}

export function nextWaiting(world: World, after: string | null): string | null {
  const keys = agentsOf(world)
    .filter((r) => r.state === 'waiting')
    .map((r) => r.key);
  if (keys.length === 0) return null;
  const at = after === null ? -1 : keys.indexOf(after);
  return at === -1 ? keys[0]! : keys[(at + 1) % keys.length]!;
}
