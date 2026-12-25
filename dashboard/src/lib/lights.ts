/**
 * Where the night lights stand (SPEC CAP-6, EXPERIENCE § 14): lamps between plots, a window and
 * a door light per house, a glow and fireflies at each plot with a running gardener, a moon glade
 * and star glints on the water. Pure: no three, no clock. By day nothing is lit.
 *
 * The scene draws the houses and lamp posts from the same constants, so lights and the things
 * they light agree.
 */
import { type Geometry, PLOT_PITCH } from './geometry';
import type { ColourView } from './palette';
import type { World } from './world';

export const WATER_Y = -1.2;
export const GRASS_HEIGHT = 0.15;
/** House-relative, on the house's south face. */
export const HOUSE_WINDOW = { x: 0.6, y: 1.1, z: 1.12 } as const;
export const HOUSE_DOOR = { x: -0.5, y: 0.5, z: 1.12 } as const;
export const LAMP_HEIGHT = 1.6;
export const FIREFLIES = 7;
export const GLINTS = 12;

export type Point3 = { x: number; y: number; z: number };

export type Light =
  | { kind: 'lamp'; at: Point3 }
  | { kind: 'window'; at: Point3; house: string }
  | { kind: 'door'; at: Point3; house: string }
  | { kind: 'glow'; at: Point3; plot: string }
  | { kind: 'firefly'; at: Point3; plot: string; phase: number }
  | { kind: 'glade'; at: Point3 }
  | { kind: 'glint'; at: Point3 };

/** One lamp head per pair of plots in each row: between plots 2k and 2k+1, on the row's path. */
export function lampPosts(geometry: Geometry): Point3[] {
  const y = GRASS_HEIGHT + LAMP_HEIGHT;
  const posts: Point3[] = [];
  for (const island of geometry.islands) {
    for (const district of island.districts) {
      district.rows.forEach((row, r) => {
        const plots = district.plots.filter((p) => p.row === r);
        const z = r === 0 ? district.street.z : (district.rows[r - 1]!.z + row.z) / 2;
        for (let k = 0; 2 * k < plots.length; k += 1) {
          const a = plots[2 * k]!;
          const b = plots[2 * k + 1];
          posts.push({ x: b ? (a.x + b.x) / 2 : a.x + PLOT_PITCH / 2, y, z });
        }
      });
    }
  }
  return posts;
}

function runningPlots(world: World): Set<string> {
  const keys = new Set<string>();
  for (const island of world.islands) {
    if (island.state !== 'connected') continue;
    for (const district of island.districts) {
      for (const plot of district.plots) {
        if (plot.characters.some((c) => c.state === 'running')) keys.add(plot.key);
      }
    }
  }
  return keys;
}

export function lights(
  { world, geometry }: { world: World; geometry: Geometry },
  view: ColourView,
): Light[] {
  if (view === 'day') return [];
  const out: Light[] = lampPosts(geometry).map((at) => ({ kind: 'lamp', at }));
  const running = runningPlots(world);
  for (const island of geometry.islands) {
    for (const district of island.districts) {
      const { x, z } = district.house;
      out.push({
        kind: 'window',
        house: district.key,
        at: { x: x + HOUSE_WINDOW.x, y: GRASS_HEIGHT + HOUSE_WINDOW.y, z: z + HOUSE_WINDOW.z },
      });
      out.push({
        kind: 'door',
        house: district.key,
        at: { x: x + HOUSE_DOOR.x, y: GRASS_HEIGHT + HOUSE_DOOR.y, z: z + HOUSE_DOOR.z },
      });
      for (const plot of district.plots) {
        if (!running.has(plot.key)) continue;
        out.push({
          kind: 'glow',
          plot: plot.key,
          at: { x: plot.x, y: GRASS_HEIGHT + LAMP_HEIGHT, z: plot.z },
        });
        for (let i = 0; i < FIREFLIES; i += 1) {
          const angle = (2 * Math.PI * i) / FIREFLIES + 0.4;
          const radius = 0.8 + 0.25 * (i % 3);
          out.push({
            kind: 'firefly',
            plot: plot.key,
            phase: i,
            at: {
              x: plot.x + radius * Math.cos(angle),
              y: GRASS_HEIGHT + 0.6 + 0.15 * (i % 4),
              z: plot.z + radius * Math.sin(angle),
            },
          });
        }
      }
    }
  }
  const { x0, x1, z0, z1 } = geometry.bounds;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  out.push({ kind: 'glade', at: { x: cx + 20, y: WATER_Y + 0.05, z: cz - 4 } });
  const ring = Math.max(x1 - x0, z1 - z0) / 2 + 6;
  for (let i = 0; i < GLINTS; i += 1) {
    const angle = (2 * Math.PI * i) / GLINTS;
    out.push({
      kind: 'glint',
      at: { x: cx + ring * Math.cos(angle), y: WATER_Y + 0.03, z: cz + ring * Math.sin(angle) },
    });
  }
  return out;
}
