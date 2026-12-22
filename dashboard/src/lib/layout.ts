/**
 * Stable places (G-10, EXPERIENCE § 7): the layout is a pure function of the previous layout
 * and the world. Existing keys never reorder; a key gone closes the gap; a new key appends at
 * the end of its street or island, even when it would sort earlier on a first draw.
 */
import type { World } from './world';

export type Place = { order: number; col: number; row: number };

export type Layout = {
  islands: Record<string, Place>;
  districts: Record<string, Place>;
  plots: Record<string, Place>;
  characters: Record<string, { plot: string; offset: number }>;
  order: {
    islands: string[];
    districts: Record<string, string[]>;
    plots: Record<string, string[]>;
  };
};

/** Distance between two characters standing on one plot. */
export const CHARACTER_STEP = 0.6;

// ISO 8601 UTC strings and UUIDs compare correctly as plain strings
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function byProjectOrder(a: { name: string; id: string }, b: { name: string; id: string }) {
  return compare(a.name, b.name) || compare(a.id, b.id);
}

export function byInitiativeOrder(
  a: { created_at: string; id: string },
  b: { created_at: string; id: string },
) {
  return compare(a.created_at, b.created_at) || compare(a.id, b.id);
}

function keep(previous: readonly string[] | undefined, current: readonly string[]): string[] {
  if (!previous) return [...current];
  const present = new Set(current);
  const kept = previous.filter((key) => present.has(key));
  const known = new Set(kept);
  return [...kept, ...current.filter((key) => !known.has(key))];
}

export function layout(previous: Layout | null, world: World): Layout {
  const result: Layout = {
    islands: {},
    districts: {},
    plots: {},
    characters: {},
    order: { islands: world.islands.map((island) => island.key), districts: {}, plots: {} },
  };
  result.order.islands.forEach((key, order) => {
    result.islands[key] = { order, col: order, row: 0 };
  });
  for (const island of world.islands) {
    const districts = keep(
      previous?.order.districts[island.key],
      island.districts.map((d) => d.key),
    );
    result.order.districts[island.key] = districts;
    districts.forEach((key, order) => {
      result.districts[key] = { order, col: 0, row: order };
    });
    for (const district of island.districts) {
      const plots = keep(
        previous?.order.plots[district.key],
        district.plots.map((p) => p.key),
      );
      result.order.plots[district.key] = plots;
      plots.forEach((key, order) => {
        result.plots[key] = { order, col: order, row: 0 };
      });
      for (const plot of district.plots) {
        plot.characters
          .map((c) => c.key)
          .sort(compare)
          .forEach((key, index) => {
            result.characters[key] = { plot: plot.key, offset: index * CHARACTER_STEP };
          });
      }
    }
  }
  return result;
}
