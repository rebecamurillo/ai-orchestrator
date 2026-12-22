/**
 * The label layer's model (SPEC CAP-3, EXPERIENCE § 4.4, § 11): one label per island,
 * district, initiative plant, empty lot and character, depth-first, each with its world anchor,
 * its near/far mode and, for a character, its button's accessible name. Pure: no React, no three,
 * no clock.
 *
 * A dashed plot (a Run outside any initiative) is not a plant and gets no label; its characters
 * still do. The plant mark is a flower/tree kind, never a status (ARCHITECTURE § 14 A-1).
 */
import type { WorldPoint } from './camera';
import type { Geometry, IslandShape } from './geometry';
import type { Character, World } from './world';
import { characterLook } from './world-state';

export const LABEL_FLOOR_PX = 11;
/** DESIGN.md typography: district 15 px; plant, character, island, lot 12 px; mono counts 11.5 px. */
export const LABEL_PX = { district: 15, map: 12, count: 11.5 } as const;

/** Above the gardener's hat (grass 0.15 + figure top ≈ 1.85, `Gardener.tsx`). */
export const CHARACTER_LABEL_Y = 2.3;
export const DISTRICT_LABEL_Y = 3.6;
export const GROUND_LABEL_Y = 0.2;

export type LabelMode = 'full' | 'counts' | 'mark' | 'hidden';

type Base = { key: string; island: string; anchor: WorldPoint };

export type IslandLabel = Base & { kind: 'island'; text: string };
export type DistrictLabel = Base & {
  kind: 'district';
  name: string;
  where: string;
  counts: { running: number; waiting: number };
};
export type PlantLabel = Base & {
  kind: 'plant';
  name: string;
  plantKind: 'flower' | 'tree';
  stories: string;
  title: string;
};
export type LotLabel = Base & { kind: 'lot'; text: string };
export type CharacterLabel = Base & {
  kind: 'character';
  state: 'running' | 'waiting';
  glyph: string;
  word: string;
  text: string;
  name: string;
  project: string;
};

export type Label = IslandLabel | DistrictLabel | PlantLabel | LotLabel | CharacterLabel;

export function characterName(c: Character, project: string): string {
  const story = c.state === 'running' && c.story_id ? ` · story ${c.story_id}` : '';
  return `${c.step_label}${story} · ${characterLook(c.state).word} — ${project} — show details`;
}

function characterText(c: Character): string {
  if (c.state === 'waiting') return 'waiting on you';
  return c.story_id ? `${c.step_label} ${c.story_id}` : c.step_label;
}

function islandText(island: World['islands'][number]): string {
  if (island.state === 'reading') return `${island.name} · reading`;
  return `${island.name} · ${island.version ?? 'not recorded'}`;
}

export function labelsOf(world: World, geometry: Geometry): Label[] {
  const labels: Label[] = [];
  for (const island of world.islands) {
    const shape: IslandShape | undefined = geometry.islands.find((s) => s.key === island.key);
    const centre = { x: shape?.cx ?? 0, z: shape?.cz ?? 0 };
    labels.push({
      kind: 'island',
      key: island.key,
      island: island.key,
      text: islandText(island),
      anchor: shape
        ? { x: shape.cx, y: GROUND_LABEL_Y, z: shape.cz + shape.rz + 0.6 }
        : { ...centre, y: GROUND_LABEL_Y },
    });
    for (const district of island.districts) {
      const dShape = shape?.districts.find((d) => d.key === district.key);
      labels.push({
        kind: 'district',
        key: district.key,
        island: island.key,
        name: district.name,
        where: `on ${island.name}`,
        counts: { ...district.counts },
        anchor: dShape
          ? { x: dShape.house.x, y: DISTRICT_LABEL_Y, z: dShape.house.z }
          : { ...centre, y: DISTRICT_LABEL_Y },
      });
      if (district.plots.length === 0) {
        labels.push({
          kind: 'lot',
          key: JSON.stringify([district.key, 'lot']),
          island: island.key,
          text: `${district.name} · nothing growing`,
          anchor: dShape
            ? { x: dShape.x, y: GROUND_LABEL_Y, z: dShape.z }
            : { ...centre, y: GROUND_LABEL_Y },
        });
      }
      for (const plot of district.plots) {
        const pShape = dShape?.plots.find((p) => p.key === plot.key);
        const ground = pShape ? { x: pShape.x, z: pShape.z } : centre;
        if (!plot.dashed) {
          labels.push({
            kind: 'plant',
            key: plot.key,
            island: island.key,
            name: plot.name,
            plantKind: plot.kind,
            stories: plot.growth.label,
            title: `${plot.name} — ${plot.growth.label}`,
            anchor: pShape
              ? { x: pShape.x, y: GROUND_LABEL_Y, z: pShape.z + 2.3 }
              : { ...centre, y: GROUND_LABEL_Y },
          });
        }
        for (const c of plot.characters) {
          const look = characterLook(c.state);
          labels.push({
            kind: 'character',
            key: c.key,
            island: island.key,
            state: c.state,
            glyph: look.glyph ?? '',
            word: look.word,
            text: characterText(c),
            name: characterName(c, district.name),
            project: district.name,
            anchor: { ...ground, y: CHARACTER_LABEL_Y },
          });
        }
      }
    }
  }
  return labels;
}

export function labelMode(label: Label, far: boolean): LabelMode {
  switch (label.kind) {
    case 'island':
      return 'full';
    case 'district':
      return far ? 'counts' : 'full';
    case 'plant':
    case 'lot':
      return far ? 'hidden' : 'full';
    case 'character':
      return label.state === 'running' && far ? 'mark' : 'full';
  }
}

/** Where focus goes when the character `gone` leaves: the next remaining one, else the previous. */
export function nextFocus(
  previous: readonly string[],
  present: ReadonlySet<string>,
  gone: string,
): string | null {
  const at = previous.indexOf(gone);
  if (at === -1) return null;
  for (let n = at + 1; n < previous.length; n += 1) {
    if (present.has(previous[n]!)) return previous[n]!;
  }
  for (let n = at - 1; n >= 0; n -= 1) {
    if (present.has(previous[n]!)) return previous[n]!;
  }
  return null;
}
