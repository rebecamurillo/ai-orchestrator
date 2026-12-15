/**
 * A familio-savings-cycles-shaped initiative owned by the files-tree tests: 129 files, 73 of
 * them agent working files under `.auto/`, story 3.4 with 4 working files. Not a shipped
 * template's content — the shape only.
 */
import type { components } from '../../../src/api/schema';
import { detail, step, workflow, type Detail } from '../initiative-fixtures';

export type RunFilesByEpicOut = components['schemas']['RunFilesByEpicOut'];
export type RunFilesTreeChangedOut = components['schemas']['RunFilesTreeChangedOut'];

export const FOLDER = 'initiatives/familio-savings-cycles';
export const BUILD_RUN_ID = '0193a7b2-5c4d-7e8f-9a0b-1c2d3e4f5a6b';
export const SPEC_RUN_ID = '0193a7b2-0000-7e8f-9a0b-1c2d3e4f5a6b';

/** In § 6.3 order; the Planning tree must read them in this order. */
export const PLANNING_NAMED = [
  ['intake.md', 'Intake'],
  ['CONTEXT.md', 'Context'],
  ['research/questions.md', 'Research questions'],
  ['research.md', 'Research'],
  ['PRD.md', 'Requirements (PRD)'],
  ['EXPERIENCE.md', 'Experience'],
  ['DESIGN.md', 'Design'],
  ['ARCHITECTURE.md', 'Architecture'],
  ['breakdown/epics.md', 'Breakdown'],
  ['epics.yaml', 'Epics'],
  ['gate-result.md', 'Readiness gate result'],
  ['INITIATIVE.md', 'Initiative record'],
] as const;

export const MOCKUPS = [
  'board.html',
  'cycle.html',
  'files.html',
  'states.html',
  'savings.html',
  'members.html',
  'mock.js',
];

export const PLANNING_WORKING = ['.auto/intake-01-gate.md'];

export const EPICS = [
  {
    title: 'cycles',
    slug: 'epic-1-cycles',
    stories: ['cycle model', 'cycle list', 'cycle create', 'cycle close'],
  },
  {
    title: 'members',
    slug: 'epic-2-members',
    stories: ['invite', 'join', 'leave', 'roles', 'member list'],
  },
  {
    title: 'contributions',
    slug: 'epic-3-contributions',
    stories: ['amounts', 'schedule', 'reminders', 'payout order'],
  },
  { title: 'reports', slug: 'epic-4-reports', stories: ['monthly', 'yearly', 'export', 'share'] },
];

/** What `files-by-epic` lists per epic (`EPIC_FILES` on the back end); project-context.md comes from the tree. */
const BY_EPIC_FILES = ['SPEC.md', 'stories.yaml', 'spec-gate-result.md', 'RETROSPECTIVE.md'];
const WORKING_STAGES = ['01-plan.md', '02-implement.md', '03-review.md', '04-verify.log'];

const slugOf = (title: string) => title.replace(/ /g, '-');

export function epicFolder(e: number): string {
  return `${FOLDER}/${EPICS[e]!.slug}`;
}

export function storyFile(e: number, s: number): string {
  return `${epicFolder(e)}/stories/${e + 1}.${s + 1}-${slugOf(EPICS[e]!.stories[s]!)}.md`;
}

export function planningPaths(): string[] {
  return [
    ...PLANNING_NAMED.map(([p]) => `${FOLDER}/${p}`),
    ...MOCKUPS.map((m) => `${FOLDER}/mockups/${m}`),
    ...PLANNING_WORKING.map((p) => `${FOLDER}/${p}`),
  ];
}

/**
 * The Build files in the order the back end lists `workflows[].files` (`auto_files`, owner
 * option 1, 2026-12-15): per epic its story files, its `files-by-epic` files, then its
 * project-context.md and `.auto/` working files from the run's tree, by path.
 */
export function buildFiles(): { path: string; epic: number; working: boolean }[] {
  const out: { path: string; epic: number; working: boolean }[] = [];
  EPICS.forEach((epic, e) => {
    const folder = epicFolder(e);
    const stories = epic.stories.map((_, s) => storyFile(e, s));
    const fromTree = [
      `${folder}/project-context.md`,
      `${folder}/stories/.auto/retro.md`,
      ...epic.stories.flatMap((_, s) =>
        WORKING_STAGES.map((w) => `${folder}/stories/.auto/${e + 1}.${s + 1}-${w}`),
      ),
    ].sort();
    for (const path of [...stories, ...BY_EPIC_FILES.map((f) => `${folder}/${f}`), ...fromTree])
      out.push({ path, epic: e, working: path.split('/').includes('.auto') });
  });
  return out;
}

export function buildPaths(): string[] {
  return buildFiles().map((f) => f.path);
}

export function allPaths(): string[] {
  return [...planningPaths(), ...buildPaths()];
}

const stepFile = (path: string) => ({
  path,
  run_id: SPEC_RUN_ID,
  draft: false,
  changed: false,
  time: null,
});

/** The 20 Planning paths spread over four steps; intake.md and PRD.md repeat in a later round. */
function specSteps() {
  const paths = planningPaths();
  const slices = [paths.slice(0, 4), paths.slice(4, 8), paths.slice(8, 14), paths.slice(14)];
  slices[2]!.push(`${FOLDER}/PRD.md`);
  slices[3]!.push(`${FOLDER}/intake.md`, `${FOLDER}/PRD.md`);
  return slices.map((files, i) => step(`s${i}`, { files: files.map(stepFile) } as never));
}

export function files129Detail(over: Partial<Detail> = {}): Detail {
  return detail({
    id: 'ini-129',
    slug: 'familio-savings-cycles',
    folder: FOLDER,
    workflows: [
      workflow('spec', 1, { run_id: SPEC_RUN_ID, steps: specSteps() } as never),
      workflow('build', 2, {
        type: 'auto',
        run_id: BUILD_RUN_ID,
        files: buildFiles().map((f) => ({ ...f, run_id: BUILD_RUN_ID })),
      } as never),
    ],
    ...over,
  } as never);
}

/** Stories started through 3.4: epics 1 to 3 started, epic 4 not. */
export function files129ByEpic(): RunFilesByEpicOut {
  return {
    epics: EPICS.map((epic, e) => ({
      index: e,
      title: epic.title,
      folder: epicFolder(e),
      files: BY_EPIC_FILES.map((f) => `${epicFolder(e)}/${f}`),
      stories: epic.stories.map((title, s) => ({
        id: `${e + 1}.${s + 1}`,
        title,
        started: e < 3,
        story_file: storyFile(e, s),
        changed: [],
      })),
    })),
  };
}

export function files129Tree(): RunFilesTreeChangedOut {
  const files = allPaths();
  const dirs = new Set<string>();
  for (const path of files) {
    const parts = path.split('/');
    for (let i = 3; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'));
  }
  return {
    root: FOLDER,
    entries: [
      ...[...dirs]
        .sort()
        .map((path) => ({ path, kind: 'dir' as const, size: 0, mtime: 0, changed: false })),
      ...files.map((path) => ({ path, kind: 'file' as const, size: 10, mtime: 1, changed: false })),
    ],
  };
}
