/**
 * The hover card as data (SPEC CAP-3, CAP-4; EXPERIENCE § 5): what one character is doing, at
 * what cost, where its link goes, the point the card follows and where the card sits. Pure.
 *
 * A value not received stays null here and reads "not recorded" on the card, never "0" (BR-13).
 * The cost is the instance's decimal string, already in cents (ARCHITECTURE § 14 A-2): it is
 * grouped like web-client's `formatMoney`, never parsed to a float.
 */
import type { WorldPoint } from './camera';
import { pose, type Walker } from './gardener-motion';
import type { Geometry } from './geometry';
import { openLink } from './links';
import { characterLook } from './world-state';
import type { Character, District, Island, Plot, World } from './world';
import type { InstanceView } from '../stores/instances';

export const NOT_RECORDED = 'not recorded';
export const NO_REASON =
  'The instance gives no reason for this stop; it is on the step in the orchestrator.';
export const OUTSIDE = 'outside any initiative';
export const STEP_ENDED = 'this step ended';
/** DESIGN.md `hover-card.width`. */
export const CARD_WIDTH = 340;
export const CARD_GAP = 34;
export const CARD_MARGIN = 12;
export const CARD_ANCHOR_Y = 1.2;
/** Lets the pointer travel from a figure or label to its card before the card closes. */
export const HOVER_CLOSE_MS = 150;

export type CardModel = {
  key: string;
  plot: string;
  island: string;
  state: 'running' | 'waiting';
  glyph: string;
  word: string;
  title: string;
  storyTitle: string | null;
  reason: string | null;
  project: string;
  initiative: string | null;
  step: string;
  model: string | null;
  timeLabel: 'Running for' | 'Waiting for';
  from: string | null;
  cost: string | null;
  instance: string;
  href: string;
  line: string;
  runId: string;
  readAt: string | null;
};

const COST = /^(-?)(\d+)(\.\d+)?$/;

export function formatCost(cost: string | null): string | null {
  if (cost === null) return null;
  const m = COST.exec(cost);
  if (!m) return `$${cost}`;
  const [, sign, whole, fraction] = m;
  return `${sign}$${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${fraction ?? ''}`;
}

type Found = { island: Island; district: District; plot: Plot; character: Character };

function find(world: World, key: string): Found | null {
  for (const island of world.islands) {
    for (const district of island.districts) {
      for (const plot of district.plots) {
        const character = plot.characters.find((c) => c.key === key);
        if (character) return { island, district, plot, character };
      }
    }
  }
  return null;
}

export function cardOf(
  world: World,
  instances: readonly InstanceView[],
  key: string,
): CardModel | null {
  const found = find(world, key);
  if (!found || found.island.state !== 'connected') return null;
  const { island, district, plot, character: c } = found;
  const view = instances.find((v) => v.registry.id === island.key);
  if (!view) return null;
  const look = characterLook(c.state);
  const running = c.state === 'running';
  const { href, line } = openLink(view.registry.web_url, c, island.name);
  return {
    key: c.key,
    plot: plot.key,
    island: island.key,
    state: c.state,
    glyph: look.glyph ?? '',
    word: look.word,
    title: running && c.story_id ? `${c.step_label} · story ${c.story_id}` : c.step_label,
    storyTitle: running ? c.story_title : null,
    reason: running ? null : c.reason,
    project: district.name,
    initiative: plot.dashed ? null : plot.name,
    step: c.step_label,
    model: running ? c.model : null,
    timeLabel: running ? 'Running for' : 'Waiting for',
    from: running ? c.started_at : c.since,
    cost: formatCost(c.cost_usd),
    instance: island.name,
    href,
    line,
    runId: c.run_id,
    readAt: view.overview?.read_at ?? null,
  };
}

export function characterPoint(
  model: Pick<CardModel, 'key' | 'plot' | 'island'>,
  gardeners: readonly Walker[],
  geometry: Geometry,
  now: number,
  reducedMotion: boolean,
): WorldPoint | null {
  const walker = gardeners.find((g) => g.key === model.key);
  if (walker) {
    const at = pose(walker, now, reducedMotion);
    return { x: at.x, y: CARD_ANCHOR_Y, z: at.z };
  }
  for (const island of geometry.islands) {
    for (const district of island.districts) {
      const plot = district.plots.find((p) => p.key === model.plot);
      if (plot) return { x: plot.x, y: CARD_ANCHOR_Y, z: plot.z };
    }
  }
  return null;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

export function placeCard(
  at: { x: number; y: number },
  height: number,
  area: { width: number; height: number },
): { left: number; top: number } {
  let left = at.x + CARD_GAP;
  if (left + CARD_WIDTH > area.width - CARD_MARGIN) left = at.x - CARD_WIDTH - CARD_GAP;
  return {
    left: clamp(left, CARD_MARGIN, area.width - CARD_WIDTH - CARD_MARGIN),
    top: clamp(at.y - height / 2, CARD_MARGIN, area.height - height - CARD_MARGIN),
  };
}
