/**
 * The world model (SPEC CAP-1, G-10, ux-g2): islands, districts, plots and characters built
 * from the instances store's views. Pure: no clock, no randomness, no I/O.
 *
 * A Run whose `project_id` names no project of its read has no district to stand in and is
 * not drawn; the overview contract never produces one.
 */
import { growth, type Growth } from './growth';
import type { InstanceState } from './instance-state';
import { byInitiativeOrder, byProjectOrder } from './layout';
import type { Failure, OverviewOut } from './read-result';
import type { InstanceView } from '../stores/instances';

type RunOut = OverviewOut['runs'][number];

type CharacterBase = {
  key: string;
  run_id: string;
  run_label: string;
  cost_usd: string | null;
};

export type RunningCharacter = CharacterBase & {
  step_path: string;
  step_label: string;
  story_id: string | null;
  story_title: string | null;
  model: string | null;
  started_at: string | null;
  state: 'running';
};

export type WaitingCharacter = CharacterBase & {
  step_path: string | null;
  step_label: string;
  since: string | null;
  reason: string | null;
  state: 'waiting';
};

export type Character = RunningCharacter | WaitingCharacter;

export type InitiativePlot = {
  key: string;
  dashed: false;
  initiative_id: string;
  name: string;
  kind: 'flower' | 'tree';
  growth: Growth;
  characters: Character[];
};

export type DashedPlot = {
  key: string;
  dashed: true;
  run_id: string;
  name: string;
  characters: Character[];
};

export type Plot = InitiativePlot | DashedPlot;

export type District = {
  key: string;
  project_id: string;
  name: string;
  plots: Plot[];
  counts: { running: number; waiting: number };
};

export type Island = {
  key: string;
  name: string;
  served_name: string | null;
  version: string | null;
  state: InstanceState;
  api_url: string;
  last_answer_at: string | null;
  failure: Failure | null;
  districts: District[];
};

export type World = { islands: Island[] };

/** The marker of a parked Run's character when `park.step_path` is null (§ 14 A-4). */
const PARK = 'park';

export function islandKey(registryId: string): string {
  return registryId;
}

export function districtKey(registryId: string, projectId: string): string {
  return JSON.stringify([registryId, projectId]);
}

export function plotKey(registryId: string, initiativeOrRunId: string): string {
  return JSON.stringify([registryId, initiativeOrRunId]);
}

export function characterKey(registryId: string, runId: string, stepPath: string): string {
  return JSON.stringify([registryId, runId, stepPath]);
}

function byKey(a: { key: string }, b: { key: string }): number {
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

function charactersOf(registryId: string, runs: readonly RunOut[]): Character[] {
  const characters: Character[] = [];
  for (const r of runs) {
    const base = { run_id: r.id, run_label: r.label, cost_usd: r.cost_usd };
    for (const s of r.steps) {
      characters.push({
        key: characterKey(registryId, r.id, s.path),
        ...base,
        step_path: s.path,
        step_label: s.label,
        story_id: s.story_id,
        story_title: s.story_title,
        model: s.model,
        started_at: s.started_at,
        state: 'running',
      });
    }
    if (r.park) {
      characters.push({
        key: characterKey(registryId, r.id, r.park.step_path ?? PARK),
        ...base,
        step_path: r.park.step_path,
        step_label: r.park.step_label ?? r.label,
        since: r.park.since,
        reason: r.park.reason,
        state: 'waiting',
      });
    }
  }
  return characters.sort(byKey);
}

function districtsOf(registryId: string, read: OverviewOut): District[] {
  const initiativeIds = new Set(read.initiatives.map((n) => n.id));
  return [...read.projects].sort(byProjectOrder).map((p) => {
    const initiativePlots: Plot[] = read.initiatives
      .filter((n) => n.project_id === p.id)
      .sort(byInitiativeOrder)
      .map((n) => {
        const g = growth(n.epics);
        return {
          key: plotKey(registryId, n.id),
          dashed: false,
          initiative_id: n.id,
          name: n.name,
          kind: g.kind,
          growth: g,
          characters: charactersOf(
            registryId,
            read.runs.filter((r) => r.initiative_id === n.id),
          ),
        };
      });
    const dashedPlots: Plot[] = read.runs
      .filter(
        (r) =>
          r.project_id === p.id &&
          (r.initiative_id === null || !initiativeIds.has(r.initiative_id)),
      )
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((r) => ({
        key: plotKey(registryId, r.id),
        dashed: true,
        run_id: r.id,
        name: r.label,
        characters: charactersOf(registryId, [r]),
      }));
    const plots = [...initiativePlots, ...dashedPlots];
    const counts = { running: 0, waiting: 0 };
    for (const plot of plots) for (const c of plot.characters) counts[c.state] += 1;
    return { key: districtKey(registryId, p.id), project_id: p.id, name: p.name, plots, counts };
  });
}

export function buildWorld(instances: readonly InstanceView[]): World {
  return {
    islands: instances.map((v) => ({
      key: islandKey(v.registry.id),
      name: v.registry.name,
      served_name: v.served_name,
      version: v.version,
      state: v.state,
      api_url: v.registry.api_url,
      last_answer_at: v.last_answer_at,
      failure: v.failure,
      districts:
        v.state === 'connected' && v.overview ? districtsOf(v.registry.id, v.overview) : [],
    })),
  };
}
