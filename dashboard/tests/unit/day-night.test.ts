/**
 * Day and night (story 3.9, SPEC CAP-6; EXPERIENCE § 14; DESIGN.md § Colors › Day and night,
 * § Contrast): the palette of both views, their contrast, the night light list and the view
 * that follows the computer's colour scheme.
 */
import { describe, expect, it, vi } from 'vitest';

import { type DistrictShape, type Geometry, PLOT_PITCH, placeWorld } from '../../src/lib/geometry';
import { layout } from '../../src/lib/layout';
import {
  FIREFLIES,
  GLINTS,
  GRASS_HEIGHT,
  HOUSE_DOOR,
  HOUSE_WINDOW,
  LAMP_HEIGHT,
  type Light,
  lampPosts,
  lights,
} from '../../src/lib/lights';
import {
  SCHEME_QUERY,
  TOKENS,
  contrast,
  followScheme,
  palette,
  parsePalette,
  variableOf,
  variables,
  viewOf,
} from '../../src/lib/palette';
import { buildWorld, plotKey, type World } from '../../src/lib/world';
import { initiative, overview, park, project, run, step, view } from './world-fixtures';

// Copied literally from the hub's initiatives/orchestrator-garden-dashboard/garden-3-map/SPEC.md
// § Colour tokens (DESIGN.md day and night values); `null` is that table's "—".
const TABLE: [token: string, day: string | null, night: string | null][] = [
  ['bg', '#F4F1EA', '#0E1722'],
  ['surface', '#FFFFFF', '#18222E'],
  ['raised', '#FBF8F2', '#202C3A'],
  ['line', '#E2DCCF', '#263240'],
  ['line-strong', '#CFC6B4', '#344354'],
  ['control', '#7D7A70', '#8291A0'],
  ['text', '#1D2320', '#E6EBF0'],
  ['text-2', '#4A524D', '#B3BDC8'],
  ['text-3', '#5E6661', '#9AA6B2'],
  ['accent', '#0B6B5E', '#7FD4C1'],
  ['state.running', '#2453B8', '#93AEF5'],
  ['state.waiting', '#8A5700', '#F2C55C'],
  ['state.failed', '#B8302E', '#F48A84'],
  ['state.done', '#1C7339', '#5FD08E'],
  ['state.idle', '#5C676B', '#B3BDC8'],
  ['map.water', '#8CC3D4', '#13283A'],
  ['map.water-deep', '#79B5C8', '#0F2131'],
  ['map.grass', '#B5CF8F', '#6E9468'],
  ['map.island-side', '#6A4B33', '#86705C'],
  ['map.grey-grass', '#C9CBC4', '#4F5554'],
  ['map.hedge', '#6F8E55', '#3E5F46'],
  ['map.lot', '#C9DDAA', '#62875D'],
  ['map.path', '#E7DCC4', '#4F5A5C'],
  ['map.wall', '#F2E8D5', '#8F8676'],
  ['map.roof', '#B5754F', '#6E4A3A'],
  ['map.fence', '#8C8778', '#A49E8F'],
  ['map.soil', '#7A5A40', '#2E241E'],
  ['map.lamp-off', '#F4EBD9', null],
  ['plant.stem', '#CFE2B3', '#A6BC96'],
  ['plant.leaf', '#C6DDA5', '#B7CBA6'],
  ['plant.trunk', '#6A4B33', '#3A2E26'],
  ['plant.twig', '#B9A58F', '#6F665C'],
  ['plant.petal', '#F7C6BE', '#E8B4C0'],
  ['plant.bud', '#E0C47E', '#D9C07E'],
  ['figure.body', '#2F3A4C', '#F5F7FA'],
  ['figure.tool', '#6A7486', '#9AA6B2'],
  ['figure.hat', '#F3E3C3', '#E7C58E'],
  ['figure.skin', '#E8CDB0', '#D6B999'],
  ['light.lamp', null, '#FFC873'],
  ['light.window', null, '#FFD27A'],
  ['light.firefly', null, '#F6EFA0'],
];

const GROUNDS = ['bg', 'surface', 'raised'] as const;
const TEXT_TOKENS = [
  'text',
  'text-2',
  'text-3',
  'accent',
  'state.running',
  'state.waiting',
  'state.failed',
  'state.done',
  'state.idle',
] as const;

const P1 = 'p-1';
const P2 = 'p-2';

/** One connected island: district p-1 of five plots (n-1 running, n-2 only waiting), p-2 of two. */
function scene() {
  const read = overview({
    projects: [project(P1, 'alpha'), project(P2, 'beta')],
    initiatives: [
      ...[1, 2, 3, 4, 5].map((n) =>
        initiative(`n-${n}`, P1, { created_at: `2026-12-0${n}T00:00:00Z` }),
      ),
      initiative('m-1', P2, { created_at: '2026-12-01T00:00:00Z' }),
      initiative('m-2', P2, { created_at: '2026-12-02T00:00:00Z' }),
    ],
    runs: [
      run('r-run', P1, { initiative_id: 'n-1', steps: [step('build')] }),
      run('r-wait', P1, { initiative_id: 'n-2', status: 'needs_you', park: park() }),
    ],
  });
  const world = buildWorld([view('a', 'connected', read)]);
  const geometry = placeWorld(world, layout(null, world));
  return { world, geometry };
}

function count(list: readonly Light[], kind: Light['kind']): number {
  return list.filter((l) => l.kind === kind).length;
}

describe('palette', () => {
  it('values', () => {
    expect([...TOKENS]).toEqual(TABLE.map(([token]) => token));
    const expected = {
      day: Object.fromEntries(TABLE.flatMap(([t, d]) => (d === null ? [] : [[t, d]]))),
      night: Object.fromEntries(TABLE.flatMap(([t, , n]) => (n === null ? [] : [[t, n]]))),
    };
    expect({ ...palette.day }).toEqual(expected.day);
    expect({ ...palette.night }).toEqual(expected.night);
    expect('map.lamp-off' in palette.night).toBe(false);
    for (const t of ['light.lamp', 'light.window', 'light.firefly']) {
      expect(t in palette.day).toBe(false);
    }
    expect(Object.isFrozen(palette)).toBe(true);
  });

  it('parses an empty sheet to two empty views', () => {
    expect(parsePalette('')).toEqual({ day: {}, night: {} });
    expect(parsePalette(':root { --bg: #000000; }')).toEqual({ day: { bg: '#000000' }, night: {} });
  });

  it('names variables as the CSS does', () => {
    expect(variableOf('state.running')).toBe('--state-running');
    expect(variableOf('text-2')).toBe('--text-2');
    expect(variables('night')['light-lamp']).toBe('#FFC873');
    expect(variables('night')['map-lamp-off']).toBeUndefined();
    expect(variables('day')['map-water']).toBe('#8CC3D4');
  });

  it('contrast', () => {
    expect(contrast('#FFFFFF', '#000000')).toBeCloseTo(21, 10);
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 10);
    expect(contrast('#5E6661', '#5E6661')).toBe(1);
    for (const v of ['day', 'night'] as const) {
      const p = palette[v];
      for (const ground of GROUNDS) {
        for (const token of TEXT_TOKENS) {
          expect(
            contrast(p[token]!, p[ground]!),
            `${v} ${token} on ${ground}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        expect(
          contrast(p.control!, p[ground]!),
          `${v} control on ${ground}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe('lights', () => {
  it('lights', () => {
    const input = scene();
    const night = lights(input, 'night');
    const [alpha, beta] = input.geometry.islands[0]!.districts;
    expect(alpha!.plots).toHaveLength(5);
    expect(beta!.plots).toHaveLength(2);

    expect(count(night, 'lamp')).toBe(3 + 1);
    for (const d of [alpha!, beta!]) {
      const windows = night.filter((l) => l.kind === 'window' && l.house === d.key);
      const doors = night.filter((l) => l.kind === 'door' && l.house === d.key);
      expect(windows).toHaveLength(1);
      expect(doors).toHaveLength(1);
      expect(windows[0]!.at).toEqual({
        x: d.house.x + HOUSE_WINDOW.x,
        y: GRASS_HEIGHT + HOUSE_WINDOW.y,
        z: d.house.z + HOUSE_WINDOW.z,
      });
      expect(doors[0]!.at).toEqual({
        x: d.house.x + HOUSE_DOOR.x,
        y: GRASS_HEIGHT + HOUSE_DOOR.y,
        z: d.house.z + HOUSE_DOOR.z,
      });
    }
    expect(count(night, 'window')).toBe(2);
    expect(count(night, 'door')).toBe(2);

    const running = plotKey('a', 'n-1');
    const glows = night.filter((l) => l.kind === 'glow');
    expect(glows.map((l) => l.kind === 'glow' && l.plot)).toEqual([running]);
    const plot = alpha!.plots.find((p) => p.key === running)!;
    expect(glows[0]!.at).toEqual({ x: plot.x, y: GRASS_HEIGHT + LAMP_HEIGHT, z: plot.z });
    const flies = night.filter((l) => l.kind === 'firefly');
    expect(flies).toHaveLength(FIREFLIES);
    expect(FIREFLIES).toBe(7);
    expect(flies.every((l) => l.kind === 'firefly' && l.plot === running)).toBe(true);
    expect(flies.map((l) => l.kind === 'firefly' && l.phase)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const f of flies) {
      expect(Math.hypot(f.at.x - plot.x, f.at.z - plot.z)).toBeGreaterThan(0.5);
    }

    expect(count(night, 'glade')).toBe(1);
    expect(count(night, 'glint')).toBe(GLINTS);
    expect(GLINTS).toBeGreaterThan(0);

    expect(lights(input, 'day')).toEqual([]);
    expect(lights(input, 'night')).toEqual(night);
    expect(lights(scene(), 'night')).toEqual(night);
  });

  it('gives no glow to a running character on an island not connected', () => {
    const { world, geometry } = scene();
    const down: World = { islands: world.islands.map((i) => ({ ...i, state: 'down' })) };
    const night = lights({ world: down, geometry }, 'night');
    expect(count(night, 'glow')).toBe(0);
    expect(count(night, 'firefly')).toBe(0);
    expect(count(night, 'lamp')).toBe(4);
  });

  it('gives no glow to a running plot missing from the geometry', () => {
    const { world, geometry } = scene();
    const running = plotKey('a', 'n-1');
    const pruned: Geometry = {
      ...geometry,
      islands: geometry.islands.map((i) => ({
        ...i,
        districts: i.districts.map((d) => ({
          ...d,
          plots: d.plots.filter((p) => p.key !== running),
        })),
      })),
    };
    expect(count(lights({ world, geometry: pruned }, 'night'), 'glow')).toBe(0);
  });

  it('places lamps between pairs of plots, on wrapped rows too', () => {
    const plot = (key: string, x: number, z: number, row: number) => ({
      key,
      x,
      z,
      row,
      dashed: false,
    });
    const district = {
      key: 'd',
      street: { z: 9 },
      rows: [
        { z: 6, w: 20 },
        { z: 14, w: 10 },
      ],
      plots: [
        plot('a', 0, 6, 0),
        plot('b', 4, 6, 0),
        plot('c', 8, 6, 0),
        plot('d', 0, 14, 1),
        plot('e', 4, 14, 1),
      ],
    } as unknown as DistrictShape;
    const geometry = {
      islands: [{ districts: [district] }],
      bounds: { x0: 0, x1: 10, z0: 0, z1: 10 },
    } as unknown as Geometry;
    const y = GRASS_HEIGHT + LAMP_HEIGHT;
    expect(lampPosts(geometry)).toEqual([
      { x: 2, y, z: 9 },
      { x: 8 + PLOT_PITCH / 2, y, z: 9 },
      { x: 2, y, z: 10 },
    ]);
  });
});

type Listener = (e: { matches: boolean }) => void;

function mediaList(matches: boolean) {
  const listeners = new Set<Listener>();
  return {
    matches,
    addEventListener: vi.fn((_: 'change', l: Listener) => void listeners.add(l)),
    removeEventListener: vi.fn((_: 'change', l: Listener) => void listeners.delete(l)),
    fire(next: boolean) {
      for (const l of listeners) l({ matches: next });
    },
  };
}

describe('scheme', () => {
  it('follows_the_computer', () => {
    const list = mediaList(false);
    const matchMedia = vi.fn(() => list);
    const onChange = vi.fn();
    const followed = followScheme(matchMedia, onChange);

    expect(matchMedia).toHaveBeenCalledWith(SCHEME_QUERY);
    expect(SCHEME_QUERY).toBe('(prefers-color-scheme: dark)');
    expect(followed.view).toBe('day');
    list.fire(true);
    expect(onChange).toHaveBeenLastCalledWith('night');
    list.fire(false);
    expect(onChange).toHaveBeenLastCalledWith('day');
    followed.stop();
    expect(list.removeEventListener).toHaveBeenCalledWith(
      'change',
      list.addEventListener.mock.calls[0]![1],
    );
    list.fire(true);
    expect(onChange).toHaveBeenCalledTimes(2);

    expect(
      followScheme(
        vi.fn(() => mediaList(true)),
        vi.fn(),
      ).view,
    ).toBe('night');
    const bare = followScheme(undefined, onChange);
    expect(bare.view).toBe('day');
    expect(() => bare.stop()).not.toThrow();
    const listless = followScheme(() => ({ matches: true }), onChange);
    expect(listless.view).toBe('night');
    expect(() => listless.stop()).not.toThrow();
  });

  it('names the view of a scheme', () => {
    expect(viewOf(true)).toBe('night');
    expect(viewOf(false)).toBe('day');
  });
});
