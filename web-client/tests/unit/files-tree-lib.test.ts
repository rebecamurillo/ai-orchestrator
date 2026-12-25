/**
 * The files tree's pure rules (epic 4 story 1, EXPERIENCE § 6.3): file names by what each file
 * is, the groups of both scopes, the current epic, the filters and the failed-read sentence.
 */
import { describe, expect, it } from 'vitest';

import { epicName, isWorking, planningName } from '../../src/lib/files/names';
import {
  applyFilters,
  currentEpicKey,
  fileHref,
  filesReadFailedText,
  initiativeTree,
  runTree,
  sections,
  workflowChips,
} from '../../src/lib/files/tree';
import {
  BUILD_RUN_ID,
  FOLDER,
  epicFolder,
  files129ByEpic,
  files129Detail,
  files129Tree,
} from './fixtures/files-129';
import { workflow } from './initiative-fixtures';

const STORIES = [{ id: '1.1', title: 'cycle model', story_file: 'f/stories/1.1-x.md' }];

describe('names', () => {
  it('a working file is any path with a .auto segment', () => {
    expect(isWorking('a/.auto/b.md')).toBe(true);
    expect(isWorking('.auto/b.md')).toBe(true);
    expect(isWorking('a/auto/b.md')).toBe(false);
    expect(isWorking('a/x.auto.md')).toBe(false);
  });

  it('names Planning files by what they are, research in either place', () => {
    expect(planningName('f', 'f/PRD.md')).toMatchObject({
      name: 'Requirements (PRD)',
      kind: 'planning',
    });
    expect(planningName('f', 'f/research/research.md').name).toBe('Research');
    expect(planningName('f', 'f/research.md').name).toBe('Research');
    expect(planningName('f', 'f/mockups/a/board.html')).toMatchObject({
      name: 'Mockup · board',
      mockup: true,
    });
    expect(planningName('f', 'f/breakdown/epics.md').name).toBe('Breakdown');
  });

  it('an unmatched Planning file is named by its path below the folder and ranks after the table', () => {
    const odd = planningName('f', 'f/notes/zeta.md');
    expect(odd.name).toBe('notes/zeta.md');
    expect(odd.rank).toBeGreaterThan(planningName('f', 'f/INITIATIVE.md').rank);
    expect(planningName('f', 'elsewhere/x.md').name).toBe('elsewhere/x.md');
  });

  it('names epic files by the epic table, stories as "{id} {title}"', () => {
    expect(epicName('f', 'f/SPEC.md', STORIES)).toMatchObject({ name: 'SPEC', kind: 'spec' });
    expect(epicName('f', 'f/spec-gate-result.md', STORIES)).toMatchObject({
      name: 'Spec gate result',
      kind: 'spec',
    });
    expect(epicName('f', 'f/stories/1.1-x.md', STORIES)).toMatchObject({
      name: '1.1 cycle model',
      kind: 'story',
    });
    expect(epicName('f', 'f/RETROSPECTIVE.md', STORIES)).toMatchObject({
      name: 'Retrospective',
      kind: 'retro',
    });
    expect(epicName('f', 'f/project-context.md', STORIES)).toMatchObject({
      name: 'Project context',
      kind: 'other',
    });
    expect(epicName('f', 'f/stories.yaml', STORIES)).toMatchObject({
      name: 'stories.yaml',
      kind: 'story',
    });
    const odd = epicName('f', 'f/notes.md', STORIES);
    expect(odd).toMatchObject({ name: 'notes.md', kind: 'other' });
    expect(odd.rank).toBeGreaterThan(epicName('f', 'f/stories.yaml', STORIES).rank);
  });
});

describe('initiativeTree', () => {
  const byEpic = { [BUILD_RUN_ID]: files129ByEpic() };

  it('orders Planning by the table with the mockups folded, then the epics', () => {
    const groups = initiativeTree(files129Detail(), byEpic);
    expect(groups.map((g) => g.label)).toEqual([
      'Planning · Spec workflow',
      'Epic 1 · cycles',
      'Epic 2 · members',
      'Epic 3 · contributions',
      'Epic 4 · reports',
    ]);
    const planning = groups[0]!;
    expect(planning.files.map((f) => f.name).slice(0, 3)).toEqual([
      'Intake',
      'Context',
      'Research questions',
    ]);
    expect(planning.mockups).toHaveLength(7);
    expect(planning.files[planning.mockupsAt - 1]!.name).toBe('Design');
    expect(planning.files[planning.mockupsAt]!.name).toBe('Architecture');
    expect(planning.count).toBe(20);
    expect(groups.reduce((n, g) => n + g.count, 0)).toBe(129);
    expect(groups.reduce((n, g) => n + g.working.length, 0)).toBe(73);
  });

  it('sections: Planning has no heading, the Build epics sit under "Build workflow · run {short}"', () => {
    const groups = initiativeTree(files129Detail(), byEpic);
    expect(sections(groups).map((s) => [s.heading, s.groups.length])).toEqual([
      [null, 1],
      ['Build workflow · run 0193a7b2', 4],
    ]);
  });

  it('a path under no epic folder is grouped by its first segment, after the epics', () => {
    const d = files129Detail();
    const build = d.workflows[1]!;
    build.files = [
      ...build.files,
      { path: `${FOLDER}/hand-off/notes.md`, run_id: BUILD_RUN_ID, working: false },
    ];
    const groups = initiativeTree(d, byEpic);
    expect(groups.at(-1)).toMatchObject({ label: 'hand-off', count: 1 });
  });

  it('a Build workflow with no run or no files-by-epic read has no epics; a planning step with no files has no group', () => {
    const d = files129Detail({
      workflows: [workflow('spec', 1), workflow('build', 2, { type: 'auto' })],
    } as never);
    expect(initiativeTree(d, {})).toEqual([]);
  });

  it('a Build run with no files-by-epic read still groups its files by first segment', () => {
    const groups = initiativeTree(files129Detail(), {});
    expect(groups.slice(1).map((g) => g.label)).toEqual([
      'epic-1-cycles',
      'epic-2-members',
      'epic-3-contributions',
      'epic-4-reports',
    ]);
  });
});

describe('runTree', () => {
  it('keeps only files under a files-by-epic folder', () => {
    const tree = files129Tree();
    tree.entries.push({
      path: `${FOLDER}/epic-9-other/SPEC.md`,
      kind: 'file',
      size: 1,
      mtime: 1,
      changed: false,
    });
    const byEpic = files129ByEpic();
    byEpic.epics = byEpic.epics.slice(0, 2);
    const groups = runTree(tree, byEpic);
    expect(groups.map((g) => g.label)).toEqual(['Epic 1 · cycles', 'Epic 2 · members']);
    expect(
      groups
        .flatMap((g) => [...g.files, ...g.working])
        .every((f) => f.path.startsWith(epicFolder(0)) || f.path.startsWith(epicFolder(1))),
    ).toBe(true);
    expect(sections(groups)).toEqual([{ key: 'run', heading: null, groups }]);
  });
});

describe('currentEpicKey', () => {
  it('is the highest-index epic with a started story', () => {
    const groups = initiativeTree(files129Detail(), { [BUILD_RUN_ID]: files129ByEpic() });
    expect(currentEpicKey(groups)).toBe(groups[3]!.key);
  });

  it('is the first epic when none started, and none with no epic', () => {
    const byEpic = files129ByEpic();
    byEpic.epics.forEach((e) => e.stories.forEach((s) => (s.started = false)));
    const groups = runTree(files129Tree(), byEpic);
    expect(currentEpicKey(groups)).toBe(groups[0]!.key);
    expect(currentEpicKey([])).toBeNull();
  });
});

describe('filters', () => {
  const groups = initiativeTree(files129Detail(), { [BUILD_RUN_ID]: files129ByEpic() });

  it('offers All workflows, one chip per Planning workflow and one per Build run', () => {
    expect(workflowChips(groups).map((c) => c.label)).toEqual([
      'All workflows',
      'Spec',
      'Build · run 0193a7b2',
    ]);
  });

  it('a workflow chip keeps that workflow only; all keeps everything', () => {
    const [, spec, build] = workflowChips(groups);
    expect(applyFilters(groups, { workflow: spec!.key, kinds: [] }).map((g) => g.label)).toEqual([
      'Planning · Spec workflow',
    ]);
    expect(applyFilters(groups, { workflow: build!.key, kinds: [] })).toHaveLength(4);
    expect(applyFilters(groups, { workflow: 'all', kinds: [] })).toBe(groups);
  });

  it('kind chips unite: Specs and Retros together show SPEC, Spec gate result and Retrospective', () => {
    const shown = applyFilters(groups, { workflow: 'all', kinds: ['specs', 'retros'] });
    expect(shown).toHaveLength(4);
    expect(shown[0]!.files.map((f) => f.name)).toEqual([
      'SPEC',
      'Spec gate result',
      'Retrospective',
    ]);
    expect(shown[0]!.working).toEqual([]);
    expect(shown[0]!.count).toBe(3);
  });

  it('Planning keeps the Planning section, mockups and working file included; Stories keeps story files', () => {
    const planning = applyFilters(groups, { workflow: 'all', kinds: ['planning'] });
    expect(planning.map((g) => g.count)).toEqual([20]);
    const stories = applyFilters(groups, { workflow: 'all', kinds: ['stories'] });
    expect(stories[0]!.files.map((f) => f.name)).toEqual([
      '1.1 cycle model',
      '1.2 cycle list',
      '1.3 cycle create',
      '1.4 cycle close',
      'stories.yaml',
    ]);
  });
});

describe('fileHref', () => {
  it('encodes each segment under the scope’s address', () => {
    expect(fileHref({ kind: 'initiative', initiativeId: 'i1' }, 'a b/c#.md')).toBe(
      '/initiatives/i1/files/a%20b/c%23.md',
    );
    expect(fileHref({ kind: 'run', runId: 'r1' }, 'a/b.md')).toBe('/runs/r1/files/a/b.md');
  });
});

describe('filesReadFailedText', () => {
  it('names the code and the time, or nothing when no answer came', () => {
    const at = new Date('2026-12-15T09:41:07Z');
    expect(filesReadFailedText(500, at)).toBe(
      'Files could not be read. The orchestrator answered 500 at 2026-12-15 09:41Z.',
    );
    expect(filesReadFailedText(null, at)).toBe(
      'Files could not be read. The orchestrator answered nothing at 2026-12-15 09:41Z.',
    );
  });
});
