/**
 * Where the world stands, in ground units (x east, z south): islands, districts and plots
 * placed from the world model and its stable layout (G-10). Pure: no three, no clock.
 *
 * Stable places (EXPERIENCE § 4.1, § 7; Operator ruling 2026-12-22, story 3.2 review): islands,
 * districts and plots are west-anchored and keep their coordinates for the life of the page.
 * `placeWorld(world, layout, previous)` reuses every anchor of `previous`; only a call without
 * `previous` (a page load) re-flows. A first layout gives each island a slot of its width, a
 * reserve of two plot pitches and the water gap. Growth past the reserve may narrow the water
 * down to `MIN_WATER_GAP`; beyond that a district's new plots wrap onto an extra row at its
 * island's south side, so islands never overlap and nothing already placed moves. A plot that
 * leaves still closes the gap in its district.
 */
import type { InstanceState } from './instance-state';
import type { Layout } from './layout';
import type { World } from './world';

export const PLOT_SIZE = 3.4;
export const PLOT_PITCH = 4.4;
export const DISTRICT_DEPTH = 7.4;
export const DISTRICT_PITCH = 10.4;
export const EMPTY_LOT_WIDTH = 8;
export const ISLAND_MIN_R = 8;
export const ISLAND_RIM = 1.6;
export const WATER_GAP = 10;
/** Growth room reserved east of each island at a first layout. */
export const ISLAND_RESERVE = 2 * PLOT_PITCH;
/** The narrowest water left between two islands when one grows past its reserve. */
export const MIN_WATER_GAP = 4;
/** North-south room of one wrapped row of plots. */
export const ROW_PITCH = 6;
/** Open water east of a closed island, where its sign stands (story 3.8). */
export const SIGN_ROOM = 14;

const MIN_SIDES = 11;
const MAX_SIDES = 18;
/** Hedge and street room around a district rectangle inside its island. */
const DISTRICT_MARGIN = 1;
/** From a district's west edge to its first plot's centre. */
const FIRST_PLOT = 7.4;
/** A district's width beyond its plots: the house and the street ends. */
const DISTRICT_ENDS = 6;
const EMPTY_BOUNDS: Bounds = { x0: -20, x1: 20, z0: -20, z1: 20 };
const SIGNED: ReadonlySet<InstanceState> = new Set(['down', 'token_refused', 'too_old']);

export type Bounds = { x0: number; x1: number; z0: number; z1: number };

export type PlotShape = { key: string; x: number; z: number; row: number; dashed: boolean };

/** One row of plots: row 0 is the district's street; later rows are wrapped ones. */
export type RowShape = { z: number; w: number };

export type DistrictShape = {
  key: string;
  /** The fixed west edge; `x` is the centre of the street row. */
  west: number;
  x: number;
  z: number;
  w: number;
  d: number;
  house: { x: number; z: number };
  gate: { x: number };
  street: { z: number };
  /** Plots per row; fixed once the district has wrapped. */
  capacity: number;
  rows: RowShape[];
  plots: PlotShape[];
};

export type IslandShape = {
  key: string;
  state: InstanceState;
  /** The slab: an 11- to 18-sided ellipse of radii `rx`, `rz`; `r` is the larger. */
  cx: number;
  cz: number;
  r: number;
  rx: number;
  rz: number;
  sides: number;
  signRoom: number;
  /** Anchors: the slab's fixed west edge, the content's fixed west edge, the slot width from
   * the first layout, and the z where the next appended district or row goes. */
  west: number;
  inner: number;
  slot: number;
  south: number;
  districts: DistrictShape[];
};

export type Geometry = { islands: IslandShape[]; bounds: Bounds };

type Source = {
  key: string;
  state: InstanceState;
  districts: { key: string; plots: string[] }[];
  dashed: ReadonlyMap<string, boolean>;
};

function rowWidth(plots: number): number {
  return Math.max(EMPTY_LOT_WIDTH, DISTRICT_ENDS + plots * PLOT_PITCH);
}

function district(
  key: string,
  z: number,
  dWest: number,
  capacity: number,
  rows: RowShape[],
  plotKeys: readonly string[],
  dashed: ReadonlyMap<string, boolean>,
): DistrictShape {
  const plots = plotKeys.map((plotKey, n) => {
    const row = Math.floor(n / capacity);
    const col = n % capacity;
    return {
      key: plotKey,
      x: dWest + FIRST_PLOT + col * PLOT_PITCH,
      z: rows[row]!.z,
      row,
      dashed: dashed.get(plotKey) ?? false,
    };
  });
  const sized = rows.map((row, n) => {
    const count = plots.filter((p) => p.row === n).length;
    return { z: row.z, w: n === 0 || count > 0 ? rowWidth(count) : 0 };
  });
  const w = sized[0]!.w;
  return {
    key,
    west: dWest,
    x: dWest + w / 2,
    z,
    w,
    d: DISTRICT_DEPTH,
    house: { x: dWest + 2.4, z: z - 1.2 },
    gate: { x: dWest + 2.4 },
    street: { z: z + DISTRICT_DEPTH / 2 + DISTRICT_MARGIN },
    capacity,
    rows: sized,
    plots,
  };
}

/** Plots that fit on one row before the island's slab would reach `eastLimit`. */
function capacityFor(eastLimit: number, west: number, inner: number): number {
  const room = eastLimit - (inner - west) - inner - 2 * DISTRICT_MARGIN - DISTRICT_ENDS;
  return Math.max(1, Math.floor(room / PLOT_PITCH));
}

function slab(
  source: Source,
  west: number,
  inner: number,
  slot: number,
  south: number,
  districts: DistrictShape[],
): IslandShape {
  let x1 = inner;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const d of districts) {
    // bands, not boxes, so a first layout centres on z = 0; the rim covers the street's 0.2 overhang
    z0 = Math.min(z0, d.z - DISTRICT_PITCH / 2);
    z1 = Math.max(z1, d.z + DISTRICT_PITCH / 2);
    for (const [n, row] of d.rows.entries()) {
      x1 = Math.max(x1, d.west + row.w + DISTRICT_MARGIN);
      if (n > 0 && row.w > 0) z1 = Math.max(z1, row.z + ROW_PITCH / 2);
    }
  }
  if (districts.length === 0) z0 = z1 = 0;
  const hx = (x1 - inner) / 2;
  const rx = hx + (inner - west);
  const ratio = hx / rx;
  const rz = Math.max(ISLAND_MIN_R, ((z1 - z0) / 2 + ISLAND_RIM) / Math.sqrt(1 - ratio * ratio));
  return {
    key: source.key,
    state: source.state,
    cx: west + rx,
    cz: (z0 + z1) / 2,
    r: Math.max(rx, rz),
    rx,
    rz,
    sides: Math.min(MAX_SIDES, Math.max(MIN_SIDES, MIN_SIDES + districts.length)),
    signRoom: SIGNED.has(source.state) ? SIGN_ROOM : 0,
    west,
    inner,
    slot,
    south,
    districts,
  };
}

/** A first layout of one island with its slab's west edge at `west`. */
function fresh(source: Source, west: number, eastLimit: number): IslandShape {
  const n = source.districts.length;
  const widest = Math.max(0, ...source.districts.map((d) => rowWidth(d.plots.length)));
  const hx = n === 0 ? 0 : widest / 2 + DISTRICT_MARGIN;
  // the natural ellipse around the content box: radius √2 × half-width plus the rim
  const rx = Math.max(ISLAND_MIN_R, Math.SQRT2 * hx + ISLAND_RIM);
  const inner = west + rx - hx;
  const dWest = inner + DISTRICT_MARGIN;
  const capacity = capacityFor(eastLimit, west, inner);
  const districts = source.districts.map((d, k) => {
    const z = -((n - 1) * DISTRICT_PITCH) / 2 + k * DISTRICT_PITCH;
    const rows = [{ z: z + 0.6, w: 0 }];
    return district(d.key, z, dWest, capacity, rows, d.plots, source.dashed);
  });
  const shape = slab(source, west, inner, 0, (n * DISTRICT_PITCH) / 2, districts);
  return { ...shape, slot: 2 * shape.rx + shape.signRoom + ISLAND_RESERVE + WATER_GAP };
}

/** The same island on a later read: every anchor of `previous` kept, additions appended. */
function grown(source: Source, previous: IslandShape, eastLimit: number): IslandShape {
  const { west, inner, slot } = previous;
  let south = previous.south;
  const dWest = inner + DISTRICT_MARGIN;
  const before = new Map(previous.districts.map((d) => [d.key, d]));
  const districts = source.districts.map((d) => {
    const old = before.get(d.key);
    let z: number;
    if (old) z = old.z;
    else {
      z = south + DISTRICT_PITCH / 2;
      south += DISTRICT_PITCH;
    }
    const rows = old ? old.rows.map((row) => ({ ...row })) : [{ z: z + 0.6, w: 0 }];
    const capacity = old && rows.length > 1 ? old.capacity : capacityFor(eastLimit, west, inner);
    while (rows.length * capacity < d.plots.length) {
      rows.push({ z: south + ROW_PITCH / 2, w: 0 });
      south += ROW_PITCH;
    }
    return district(d.key, z, dWest, capacity, rows, d.plots, source.dashed);
  });
  return slab(source, west, inner, slot, south, districts);
}

function sources(world: World, layout: Layout): Source[] {
  const byKey = new Map(world.islands.map((island) => [island.key, island]));
  return layout.order.islands.flatMap((islandKey) => {
    const island = byKey.get(islandKey);
    if (!island) return [];
    const dashed = new Map<string, boolean>();
    for (const d of island.districts) {
      for (const p of d.plots) dashed.set(p.key, p.dashed);
    }
    return [
      {
        key: islandKey,
        state: island.state,
        districts: (layout.order.districts[islandKey] ?? []).map((key) => ({
          key,
          plots: layout.order.plots[key] ?? [],
        })),
        dashed,
      },
    ];
  });
}

export function placeWorld(
  world: World,
  layout: Layout,
  previous: Geometry | null = null,
): Geometry {
  const before = new Map((previous?.islands ?? []).map((i) => [i.key, i]));
  const list = sources(world, layout);

  // west anchors: kept islands stay; new ones append east of everything already placed
  let cursor = 0;
  for (const kept of before.values()) {
    cursor = Math.max(cursor, kept.west + kept.slot, kept.cx + kept.rx + kept.signRoom + WATER_GAP);
  }
  const anchors = new Map<string, number>();
  for (const source of list) {
    const kept = before.get(source.key);
    if (kept) {
      anchors.set(source.key, kept.west);
      continue;
    }
    anchors.set(source.key, cursor);
    cursor += fresh(source, cursor, Infinity).slot;
  }

  const ordered = [...list].sort((a, b) => anchors.get(a.key)! - anchors.get(b.key)!);
  const islands = ordered.map((source, n) => {
    const next = ordered[n + 1];
    const eastLimit = next ? anchors.get(next.key)! - MIN_WATER_GAP : Infinity;
    const kept = before.get(source.key);
    return kept
      ? grown(source, kept, eastLimit)
      : fresh(source, anchors.get(source.key)!, eastLimit);
  });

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
