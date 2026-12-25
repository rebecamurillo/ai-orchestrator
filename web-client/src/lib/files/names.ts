/**
 * What each file of the files tree is called (EXPERIENCE § 6.3 Order): the Planning table by
 * path below the initiative folder, the epic table by path below the epic folder. Pure.
 */

export type FileKind = 'planning' | 'spec' | 'story' | 'retro' | 'other';

export interface NamedFile {
  path: string;
  name: string;
  kind: FileKind;
  /** Sort key: the table position, then the path breaks ties. */
  rank: number;
}

export interface PlanningFile extends NamedFile {
  mockup: boolean;
}

export interface StoryRef {
  id: string;
  title: string;
  story_file: string | null;
}

export function isWorking(path: string): boolean {
  return path.split('/').includes('.auto');
}

export function below(folder: string, path: string): string {
  const prefix = `${folder}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

function stem(path: string): string {
  const file = path.slice(path.lastIndexOf('/') + 1);
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

type Rule = [match: (rest: string) => boolean, name: (rest: string) => string];

const is =
  (...paths: string[]) =>
  (rest: string) =>
    paths.includes(rest);
const under = (dir: string) => (rest: string) => rest.startsWith(`${dir}/`);
const named = (name: string) => () => name;

export const MOCKUPS_RANK = 7;

const PLANNING: Rule[] = [
  [is('intake.md'), named('Intake')],
  [is('CONTEXT.md'), named('Context')],
  [is('research/questions.md'), named('Research questions')],
  [is('research.md', 'research/research.md'), named('Research')],
  [is('PRD.md'), named('Requirements (PRD)')],
  [is('EXPERIENCE.md'), named('Experience')],
  [is('DESIGN.md'), named('Design')],
  [under('mockups'), (rest) => `Mockup · ${stem(rest)}`],
  [is('ARCHITECTURE.md'), named('Architecture')],
  [under('breakdown'), named('Breakdown')],
  [is('epics.yaml'), named('Epics')],
  [is('gate-result.md'), named('Readiness gate result')],
  [is('INITIATIVE.md'), named('Initiative record')],
];

/** Every Planning-section file is of kind `planning`, working files and unmatched ones included. */
export function planningName(folder: string, path: string): PlanningFile {
  const rest = below(folder, path);
  const at = isWorking(path) ? -1 : PLANNING.findIndex(([match]) => match(rest));
  const rule = PLANNING[at];
  return {
    path,
    name: rule ? rule[1](rest) : rest,
    kind: 'planning',
    rank: at === -1 ? PLANNING.length : at,
    mockup: at === MOCKUPS_RANK,
  };
}

const EPIC_HEAD: [string, string, FileKind][] = [
  ['SPEC.md', 'SPEC', 'spec'],
  ['spec-gate-result.md', 'Spec gate result', 'spec'],
];
const EPIC_TAIL: [string, string, FileKind][] = [
  ['RETROSPECTIVE.md', 'Retrospective', 'retro'],
  ['project-context.md', 'Project context', 'other'],
  ['stories.yaml', 'stories.yaml', 'story'],
];

/** Stories rank between the head and the tail of the table, in `stories` order. */
export function epicName(folder: string, path: string, stories: readonly StoryRef[]): NamedFile {
  const rest = below(folder, path);
  const other = { path, name: rest, kind: 'other' as const };
  if (isWorking(path)) return { ...other, rank: Number.MAX_SAFE_INTEGER };
  const head = EPIC_HEAD.findIndex(([file]) => file === rest);
  if (head !== -1)
    return { path, name: EPIC_HEAD[head]![1], kind: EPIC_HEAD[head]![2], rank: head };
  const story = stories.findIndex((s) => s.story_file === path);
  if (story !== -1) {
    const { id, title } = stories[story]!;
    return { path, name: `${id} ${title}`, kind: 'story', rank: EPIC_HEAD.length + story };
  }
  const tail = EPIC_TAIL.findIndex(([file]) => file === rest);
  const base = EPIC_HEAD.length + stories.length;
  if (tail !== -1)
    return { path, name: EPIC_TAIL[tail]![1], kind: EPIC_TAIL[tail]![2], rank: base + tail };
  return { ...other, rank: base + EPIC_TAIL.length };
}

export function byRank(a: NamedFile, b: NamedFile): number {
  return a.rank - b.rank || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}
