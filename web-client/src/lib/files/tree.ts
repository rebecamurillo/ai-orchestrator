/**
 * The files tree's model at both scopes (EXPERIENCE § 6.3; ARCHITECTURE.md § 5 Files F1).
 * Initiative scope: Planning from `workflows[].steps[].files` (every round), Build from
 * `workflows[].files` grouped by the `files-by-epic` epics. Run scope: the run's tree, kept to
 * the `files-by-epic` folders. Pure, no I/O.
 */
import type { components } from '../../api/schema';
import { calculatedAt } from '../metrics/format';
import { fileAddress } from '../run/file-path';
import { shortRunId } from '../run/run-header';
import { below, byRank, epicName, isWorking, planningName, type NamedFile } from './names';

type InitiativeDetailOut = components['schemas']['InitiativeDetailOut'];
type RunFilesByEpicOut = components['schemas']['RunFilesByEpicOut'];
type RunFilesTreeChangedOut = components['schemas']['RunFilesTreeChangedOut'];
type EpicFilesOut = components['schemas']['EpicFilesOut'];

export type FilesScope =
  { kind: 'initiative'; initiativeId: string } | { kind: 'run'; runId: string };

export interface FilesGroup {
  key: string;
  label: string;
  section: 'planning' | 'build';
  /** The workflow the group belongs to; the workflow filter keys on it. */
  sectionKey: string;
  /** The heading above the section, shown before its first group. */
  heading: string | null;
  files: NamedFile[];
  mockups: NamedFile[];
  /** Where in `files` the Mockups fold sits. */
  mockupsAt: number;
  working: NamedFile[];
  count: number;
  epic: boolean;
  started: boolean;
}

export interface FilesSection {
  key: string;
  heading: string | null;
  groups: FilesGroup[];
}

export type KindFilter = 'planning' | 'specs' | 'stories' | 'retros';

export interface FilesFilter {
  /** `all` or a group's `sectionKey`. */
  workflow: string;
  kinds: KindFilter[];
}

const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function group(base: Omit<FilesGroup, 'count' | 'mockupsAt'>): FilesGroup {
  const files = [...base.files].sort(byRank);
  const mockupsAt = files.filter((f) => f.rank < (base.mockups[0]?.rank ?? Infinity)).length;
  return {
    ...base,
    files,
    mockups: [...base.mockups].sort(byRank),
    working: [...base.working].sort(byRank),
    mockupsAt,
    count: files.length + base.mockups.length + base.working.length,
  };
}

function planningGroup(
  folder: string,
  wf: InitiativeDetailOut['workflows'][number],
): FilesGroup | null {
  const paths = [...new Set(wf.steps.flatMap((s) => s.files.map((f) => f.path)))];
  if (paths.length === 0) return null;
  const named = paths.map((p) => planningName(folder, p));
  return group({
    key: `planning-${wf.position}`,
    label: `Planning · ${capitalised(wf.workflow)} workflow`,
    section: 'planning',
    sectionKey: `wf-${wf.position}`,
    heading: null,
    files: named.filter((f) => !f.mockup && !isWorking(f.path)),
    mockups: named.filter((f) => f.mockup),
    working: named.filter((f) => isWorking(f.path)),
    epic: false,
    started: false,
  });
}

/** Groups `paths` by epic folder; a path under none is grouped by its first segment below `folder`. */
function buildGroups(
  paths: readonly string[],
  epics: readonly EpicFilesOut[],
  folder: string,
  ids: { prefix: string; sectionKey: string; heading: string | null },
  keepStray: boolean,
): FilesGroup[] {
  const byEpic = new Map<number, string[]>(epics.map((e) => [e.index, []]));
  const stray = new Map<string, string[]>();
  for (const path of paths) {
    const epic = epics.find((e) => path.startsWith(`${e.folder}/`));
    if (epic) byEpic.get(epic.index)!.push(path);
    else if (keepStray) {
      const segment = below(folder, path).split('/')[0]!;
      stray.set(segment, [...(stray.get(segment) ?? []), path]);
    }
  }
  const common = {
    section: 'build' as const,
    sectionKey: ids.sectionKey,
    heading: ids.heading,
    mockups: [],
  };
  const epicGroups = epics.map((e) => {
    const named = byEpic.get(e.index)!.map((p) => epicName(e.folder, p, e.stories));
    return group({
      ...common,
      key: `${ids.prefix}:epic-${e.index}`,
      label: `Epic ${e.index + 1} · ${e.title}`,
      files: named.filter((f) => !isWorking(f.path)),
      working: named.filter((f) => isWorking(f.path)),
      epic: true,
      started: e.stories.some((s) => s.started),
    });
  });
  const strayGroups = [...stray.entries()].map(([segment, list]) => {
    const named = list.map((p) => epicName(`${folder}/${segment}`, p, []));
    return group({
      ...common,
      key: `${ids.prefix}:dir-${segment}`,
      label: segment,
      files: named.filter((f) => !isWorking(f.path)),
      working: named.filter((f) => isWorking(f.path)),
      epic: false,
      started: false,
    });
  });
  return [...epicGroups, ...strayGroups];
}

export function initiativeTree(
  detail: InitiativeDetailOut,
  byEpic: Readonly<Record<string, RunFilesByEpicOut>>,
): FilesGroup[] {
  const workflows = [...detail.workflows].sort((a, b) => a.position - b.position);
  const planning = workflows
    .filter((wf) => wf.type !== 'auto')
    .map((wf) => planningGroup(detail.folder, wf))
    .filter((g): g is FilesGroup => g !== null);
  const build = workflows
    .filter((wf) => wf.type === 'auto' && wf.run_id !== null)
    .flatMap((wf) =>
      buildGroups(
        wf.files.map((f) => f.path),
        byEpic[wf.run_id!]?.epics ?? [],
        detail.folder,
        {
          prefix: wf.run_id!,
          sectionKey: `wf-${wf.position}`,
          heading: `${capitalised(wf.workflow)} workflow · run ${shortRunId(wf.run_id!)}`,
        },
        true,
      ),
    );
  return [...planning, ...build];
}

export function runTree(tree: RunFilesTreeChangedOut, byEpic: RunFilesByEpicOut): FilesGroup[] {
  const paths = tree.entries.filter((e) => e.kind === 'file').map((e) => e.path);
  return buildGroups(
    paths,
    byEpic.epics,
    tree.root,
    { prefix: 'run', sectionKey: 'run', heading: null },
    false,
  );
}

export function sections(groups: readonly FilesGroup[]): FilesSection[] {
  const out: FilesSection[] = [];
  for (const g of groups) {
    const last = out.at(-1);
    if (last && last.key === g.sectionKey) last.groups.push(g);
    else out.push({ key: g.sectionKey, heading: g.heading, groups: [g] });
  }
  return out;
}

export function currentEpicKey(groups: readonly FilesGroup[]): string | null {
  const epics = groups.filter((g) => g.epic);
  const started = epics.filter((g) => g.started).at(-1);
  return (started ?? epics[0])?.key ?? null;
}

export function workflowChips(groups: readonly FilesGroup[]): { key: string; label: string }[] {
  const chips = [{ key: 'all', label: 'All workflows' }];
  for (const s of sections(groups)) {
    const first = s.groups[0]!;
    const label =
      first.section === 'planning'
        ? first.label.replace(/^Planning · (.*) workflow$/, '$1')
        : buildChip(s.heading);
    chips.push({ key: s.key, label });
  }
  return chips;
}

function buildChip(heading: string | null): string {
  return (heading ?? '').replace(/^(.*) workflow · (run .*)$/, '$1 · $2');
}

const KIND_OF_FILTER: Record<KindFilter, NamedFile['kind']> = {
  planning: 'planning',
  specs: 'spec',
  stories: 'story',
  retros: 'retro',
};

export function applyFilters(groups: FilesGroup[], filter: FilesFilter): FilesGroup[] {
  if (filter.workflow === 'all' && filter.kinds.length === 0) return groups;
  const inWorkflow = groups.filter(
    (g) => filter.workflow === 'all' || g.sectionKey === filter.workflow,
  );
  if (filter.kinds.length === 0) return inWorkflow;
  const kinds = new Set(filter.kinds.map((k) => KIND_OF_FILTER[k]));
  const keep = (list: NamedFile[]) => list.filter((f) => kinds.has(f.kind));
  return inWorkflow
    .map((g) => {
      const files = keep(g.files);
      const mockups = keep(g.mockups);
      const working = keep(g.working);
      const mockupsAt = files.filter((f) => f.rank < (mockups[0]?.rank ?? Infinity)).length;
      return {
        ...g,
        files,
        mockups,
        working,
        mockupsAt,
        count: files.length + mockups.length + working.length,
      };
    })
    .filter((g) => g.count > 0);
}

export function fileHref(scope: FilesScope, path: string): string {
  if (scope.kind === 'run') return fileAddress(scope.runId, path);
  const rest = path.split('/').map(encodeURIComponent).join('/');
  return `/initiatives/${scope.initiativeId}/files/${rest}`;
}

export function filesReadFailedText(code: number | null, at: Date): string {
  return `Files could not be read. The orchestrator answered ${code ?? 'nothing'} at ${calculatedAt(at.toISOString())}.`;
}
