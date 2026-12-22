/**
 * Growth stages of an initiative's plant (ux-g3, DESIGN.md § Shapes › Plants), from completed
 * stories only. Pure.
 */
import type { OverviewOut } from './read-result';

export type EpicCount = OverviewOut['initiatives'][number]['epics'][number];

export type Branch = {
  frame: string;
  title: string | null;
  pale: boolean;
  clusters: number;
  blossom: boolean;
};

export type Flower = {
  kind: 'flower';
  sprout: boolean;
  stage: number;
  leaves: number;
  bud: boolean;
  bloom: boolean;
  done: number;
  total: number;
  label: string;
};

export type Tree = {
  kind: 'tree';
  trunk: number;
  branches: Branch[];
  done: number;
  total: number;
  label: string;
};

export type Growth = Flower | Tree;

const MAX_LEAVES = 10;
const MAX_CLUSTERS = 8;

export function growth(epics: readonly EpicCount[]): Growth {
  let done = 0;
  let total = 0;
  for (const e of epics) {
    done += e.stories_done;
    total += e.stories_total;
  }
  const label = `${done}/${total} stories`;
  if (epics.length < 2) {
    return {
      kind: 'flower',
      sprout: epics.length === 0,
      stage: done,
      leaves: Math.min(done, MAX_LEAVES),
      bud: done < total,
      bloom: total > 0 && done === total,
      done,
      total,
      label,
    };
  }
  return {
    kind: 'tree',
    trunk: total === 0 ? 0 : done / total,
    branches: epics.map((e) => ({
      frame: e.frame,
      title: e.title,
      pale: e.stories_done === 0,
      clusters: Math.min(e.stories_done, MAX_CLUSTERS),
      blossom: e.stories_total > 0 && e.stories_done === e.stories_total,
    })),
    done,
    total,
    label,
  };
}
