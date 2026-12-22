/**
 * Where the world stands, in ground units (x east, z south): islands, districts and plots
 * placed from the world model and its stable layout (G-10). Pure: no three, no clock.
 *
 * Islands sit side by side by their radii, so an island shifts east when one west of it grows,
 * shrinks, appears or leaves; a read with the same shape gives the same numbers.
 */
import type { InstanceState } from './instance-state';
import type { Layout } from './layout';
import type { Plot, World } from './world';

export const PLOT_SIZE = 3.4;
export const PLOT_PITCH = 4.4;
export const DISTRICT_DEPTH = 7.4;
export const DISTRICT_PITCH = 10.4;
export const EMPTY_LOT_WIDTH = 8;
export const ISLAND_MIN_R = 8;
export const ISLAND_RIM = 1.6;
export const WATER_GAP = 10;
/** Open water east of a closed island, where its sign stands (story 3.8). */
export const SIGN_ROOM = 14;

const MIN_SIDES = 11;
const MAX_SIDES = 18;
/** Hedge and street room around a district rectangle inside its island. */
const DISTRICT_MARGIN = 1;
const EMPTY_BOUNDS: Bounds = { x0: -20, x1: 20, z0: -20, z1: 20 };
const SIGNED: ReadonlySet<InstanceState> = new Set(['down', 'token_refused', 'too_old']);

export type Bounds = { x0: number; x1: number; z0: number; z1: number };

export type PlotShape = { key: string; x: number; z: number; dashed: boolean };

export type DistrictShape = {
  key: string;
  x: number;
  z: number;
  w: number;
  d: number;
  house: { x: number; z: number };
  gate: { x: number };
  street: { z: number };
  plots: PlotShape[];
};

export type IslandShape = {
  key: string;
  state: InstanceState;
  cx: number;
  cz: number;
  r: number;
  sides: number;
  signRoom: number;
  districts: DistrictShape[];
};

export type Geometry = { islands: IslandShape[]; bounds: Bounds };

/** A district placed around its island's centre at (0, 0); shifted once the centre is known. */
function district(
  key: string,
  order: number,
  count: number,
  plotKeys: readonly string[],
  plots: ReadonlyMap<string, Plot>,
): DistrictShape {
  const w = Math.max(EMPTY_LOT_WIDTH, 6 + plotKeys.length * PLOT_PITCH);
  const z = -((count - 1) * DISTRICT_PITCH) / 2 + order * DISTRICT_PITCH;
  const west = -w / 2;
  return {
    key,
    x: 0,
    z,
    w,
    d: DISTRICT_DEPTH,
    house: { x: west + 2.4, z: z - 1.2 },
    gate: { x: west + 2.4 },
    street: { z: z + DISTRICT_DEPTH / 2 + DISTRICT_MARGIN },
    plots: plotKeys.map((plotKey, n) => ({
      key: plotKey,
      x: west + 5.6 + n * PLOT_PITCH + PLOT_PITCH / 2 - 0.4,
      z: z + 0.6,
      dashed: plots.get(plotKey)?.dashed ?? false,
    })),
  };
}

function shifted(d: DistrictShape, cx: number, cz: number): DistrictShape {
  return {
    ...d,
    x: d.x + cx,
    z: d.z + cz,
    house: { x: d.house.x + cx, z: d.house.z + cz },
    gate: { x: d.gate.x + cx },
    street: { z: d.street.z + cz },
    plots: d.plots.map((p) => ({ ...p, x: p.x + cx, z: p.z + cz })),
  };
}

function enclosing(districts: readonly DistrictShape[]): number {
  let far = 0;
  for (const d of districts) {
    far = Math.max(
      far,
      Math.hypot(d.w / 2 + DISTRICT_MARGIN, Math.abs(d.z) + d.d / 2 + DISTRICT_MARGIN),
    );
  }
  return far;
}

export function placeWorld(world: World, layout: Layout): Geometry {
  const byKey = new Map(world.islands.map((island) => [island.key, island]));
  const islands: IslandShape[] = [];
  let east: number | null = null;
  for (const islandKey of layout.order.islands) {
    const island = byKey.get(islandKey);
    if (!island) continue;
    const plots = new Map<string, Plot>();
    for (const d of island.districts) for (const p of d.plots) plots.set(p.key, p);
    const districtKeys = layout.order.districts[islandKey] ?? [];
    const local = districtKeys.map((key, order) =>
      district(key, order, districtKeys.length, layout.order.plots[key] ?? [], plots),
    );
    const r = Math.max(ISLAND_MIN_R, enclosing(local) + ISLAND_RIM);
    const signRoom = SIGNED.has(island.state) ? SIGN_ROOM : 0;
    const cx: number = east === null ? r : east + WATER_GAP + r;
    const cz = 0;
    east = cx + r + signRoom;
    islands.push({
      key: islandKey,
      state: island.state,
      cx,
      cz,
      r,
      sides: Math.min(MAX_SIDES, Math.max(MIN_SIDES, MIN_SIDES + local.length)),
      signRoom,
      districts: local.map((d) => shifted(d, cx, cz)),
    });
  }
  if (islands.length === 0) return { islands, bounds: { ...EMPTY_BOUNDS } };
  const bounds: Bounds = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
  for (const i of islands) {
    bounds.x0 = Math.min(bounds.x0, i.cx - i.r);
    bounds.x1 = Math.max(bounds.x1, i.cx + i.r + i.signRoom);
    bounds.z0 = Math.min(bounds.z0, i.cz - i.r);
    bounds.z1 = Math.max(bounds.z1, i.cz + i.r);
  }
  return { islands, bounds };
}
