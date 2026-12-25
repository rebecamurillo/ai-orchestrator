/**
 * `src/lib/files/search.ts` (epic 4 story 2, EXPERIENCE § 6.3 Search): the story-id boundary
 * rule, names and titles only, narrowing the groups and counting what is shown.
 */
import { describe, expect, it } from 'vitest';

import type { NamedFile } from '../../src/lib/files/names';
import {
  fileMatches,
  findMatch,
  highlight,
  noMatchText,
  normaliseQuery,
  searchFootText,
  searchGroups,
} from '../../src/lib/files/search';
import type { FilesGroup } from '../../src/lib/files/tree';

const file = (path: string, name: string, rank = 0): NamedFile => ({
  path,
  name,
  kind: 'other',
  rank,
});

function group(over: Partial<FilesGroup> & { key: string }): FilesGroup {
  const files = over.files ?? [];
  const mockups = over.mockups ?? [];
  const working = over.working ?? [];
  return {
    label: over.key,
    section: 'build',
    sectionKey: 's',
    heading: null,
    mockupsAt: files.length,
    count: files.length + mockups.length + working.length,
    epic: true,
    started: false,
    ...over,
    files,
    mockups,
    working,
  };
}

describe('normaliseQuery', () => {
  it('trims and lower-cases', () => {
    expect(normaliseQuery('  PRD ')).toBe('prd');
    expect(normaliseQuery('   ')).toBe('');
  });
});

describe('findMatch', () => {
  it.each([
    ['3.4 payout order', [0, 3]],
    ['3.4-01-plan.md', [0, 3]],
    ['13.4 later', null],
    ['3.40 other', null],
    ['2.3.4 deep', null],
    ['3.4.1 sub', [0, 3]],
    ['13.4 then 3.4 here', [10, 13]],
  ])('"3.4" in "%s" → %j', (text, expected) => {
    expect(findMatch(text, '3.4')).toEqual(expected);
  });

  it('is case-insensitive and finds a match mid-word for non-numeric text', () => {
    expect(findMatch('Requirements (PRD)', 'prd')).toEqual([14, 17]);
    expect(findMatch('PayOut', 'payout')).toEqual([0, 6]);
  });

  it('does not apply the number boundary to text that neither starts nor ends with a digit', () => {
    expect(findMatch('a13.4b', '.')).toEqual([3, 4]);
    expect(findMatch('x13', 'x1')).toBeNull();
    expect(findMatch('x1', 'x1')).toEqual([0, 2]);
  });

  it('an empty query matches nothing', () => {
    expect(findMatch('anything', '')).toBeNull();
  });
});

describe('fileMatches', () => {
  it('matches the human name or the file’s own name, never a folder segment', () => {
    const f = file('initiatives/familio-savings-cycles/PRD.md', 'Requirements (PRD)');
    expect(fileMatches(f, 'requirements')).toBe(true);
    expect(fileMatches(f, 'prd.md')).toBe(true);
    expect(fileMatches(f, 'cycles')).toBe(false);
    expect(fileMatches(f, 'familio')).toBe(false);
  });
});

describe('searchGroups', () => {
  const groups = [
    group({
      key: 'planning',
      files: [file('f/intake.md', 'Intake', 0), file('f/PRD.md', 'Requirements (PRD)', 4)],
      mockups: [file('f/mockups/board.html', 'Mockup · board', 7)],
      working: [file('f/.auto/board-01.md', '.auto/board-01.md', 99)],
      mockupsAt: 2,
    }),
    group({
      key: 'epic-3',
      files: [file('e/stories/3.4-payout.md', '3.4 payout order', 2)],
      working: [
        file('e/stories/.auto/3.4-01-plan.md', 'stories/.auto/3.4-01-plan.md', 99),
        file('e/stories/.auto/3.3-01-plan.md', 'stories/.auto/3.3-01-plan.md', 99),
      ],
    }),
  ];

  it('an empty query keeps the groups as they are', () => {
    const out = searchGroups(groups, '');
    expect(out.groups).toBe(groups);
    expect(out.shown).toBe(4);
  });

  it('keeps only matching files, recounts, drops empty groups, never counts working files as shown', () => {
    const out = searchGroups(groups, '3.4');
    expect(out.groups.map((g) => g.key)).toEqual(['epic-3']);
    const [g] = out.groups;
    expect(g!.files.map((f) => f.name)).toEqual(['3.4 payout order']);
    expect(g!.working.map((f) => f.path)).toEqual(['e/stories/.auto/3.4-01-plan.md']);
    expect(g!.count).toBe(2);
    expect(out.shown).toBe(1);
  });

  it('counts matching mockups as shown and recomputes where their fold sits', () => {
    const out = searchGroups(groups, 'board');
    const [g] = out.groups;
    expect(g!.key).toBe('planning');
    expect(g!.files).toEqual([]);
    expect(g!.mockups.map((f) => f.name)).toEqual(['Mockup · board']);
    expect(g!.mockupsAt).toBe(0);
    expect(g!.working).toHaveLength(1);
    expect(out.shown).toBe(1);
  });

  it('a group whose only match is a working file stays, with nothing shown', () => {
    const out = searchGroups(groups, '3.3');
    expect(out.groups.map((g) => g.key)).toEqual(['epic-3']);
    expect(out.shown).toBe(0);
  });

  it('no match leaves no group', () => {
    expect(searchGroups(groups, 'zzz')).toEqual({ groups: [], shown: 0 });
  });
});

describe('highlight', () => {
  it('splits around the first accepted hit', () => {
    expect(highlight('13.4 and 3.4 payout', '3.4')).toEqual([
      { text: '13.4 and ', hit: false },
      { text: '3.4', hit: true },
      { text: ' payout', hit: false },
    ]);
  });

  it('keeps the text whole without a hit or a query', () => {
    expect(highlight('Intake', 'zzz')).toEqual([{ text: 'Intake', hit: false }]);
    expect(highlight('Intake', '')).toEqual([{ text: 'Intake', hit: false }]);
  });

  it('drops empty pieces when the hit is the whole text', () => {
    expect(highlight('SPEC', 'spec')).toEqual([{ text: 'SPEC', hit: true }]);
  });
});

describe('texts', () => {
  it('reads the foot and the no-match sentence', () => {
    expect(searchFootText(1)).toBe('1 shown · names and titles');
    expect(noMatchText('zzz')).toBe('No file name or title contains “zzz”.');
  });
});
