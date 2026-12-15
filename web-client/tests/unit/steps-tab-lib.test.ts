/**
 * The Steps tab's pure pieces (orchestrator-ui-rebuild 2-5, AC1, AC5, AC6): rows grouped by
 * epic from `steps` and `stories` as read, the row a `#step-{seq}` fragment names, and the
 * failed-read line. Fixtures are owned here — no shipped template is read (hard rule 6).
 */
import { describe, expect, it } from 'vitest';

import type { RunDetailOut, StepRowOut, StoryCellOut } from '../../src/lib/run/detail';
import { stepFragment } from '../../src/lib/run/anchor';
import { readFailedText } from '../../src/lib/run/read-failed';
import {
  rowOfSeq,
  stepMissingText,
  stepsSections,
  stepsTitles,
  type StepsRow,
  type StepsTitles,
} from '../../src/lib/run/steps-tab';
import { step } from '../fixtures/run-graph';
import { runDetail, type DetailOverrides } from '../fixtures/run-detail';

const LATEST = {
  n: 2,
  harness: 'claude',
  model: 'sonnet',
  seconds: 60,
  exit_code: null,
  cost_usd: null,
  ended_at: null,
  started_at: null,
  log_tail: [],
};

function epicSteps(): StepRowOut[] {
  const rows: StepRowOut[] = [step('plan', { seq: 1, label: 'plan', status: 'done' })];
  let seq = 2;
  for (const e of [0, 1]) {
    rows.push(
      step(`epics[${e}].branch`, { seq: seq++, label: `epic ${e + 1} · branch`, status: 'done' }),
    );
    for (const k of [0, 1, 2]) {
      const frame = `epics[${e}].stories[${k}]`;
      const id = `${e + 1}-${k + 1}`;
      const running = e === 1 && k === 0;
      rows.push(
        step(`${frame}.build`, {
          seq: seq++,
          label: `epic ${e + 1} · story ${id} · build`,
          status: running ? 'running' : e === 0 ? 'done' : 'queued',
          attempts: running ? 2 : 1,
          latest: running || e === 0 ? LATEST : null,
          cost_usd: e === 0 ? '1.10' : undefined,
        }),
        step(`${frame}.verify`, {
          seq: seq++,
          label: `epic ${e + 1} · story ${id} · verify`,
          status: e === 0 ? 'done' : 'queued',
          latest: e === 0 ? { ...LATEST, seconds: 30 } : null,
          cost_usd: e === 0 ? '0.20' : undefined,
        }),
      );
    }
  }
  return rows;
}

function cells(): StoryCellOut[] {
  return [
    { epic_index: 0, story_id: '1-1', state: 'done', cost_usd: '1.30' },
    { epic_index: 0, story_id: '1-2', state: 'done' },
    { epic_index: 0, story_id: '1-3', state: 'done' },
    { epic_index: 1, story_id: '2-1', state: 'current' },
    { epic_index: 1, story_id: '2-2', state: 'future' },
    { epic_index: 1, story_id: '2-3', state: 'future' },
  ];
}

function detail(overrides: DetailOverrides = {}): RunDetailOut {
  return runDetail(epicSteps(), { stories: cells(), ...overrides });
}

const TITLES = stepsTitles({
  epics: [
    {
      index: 0,
      title: 'Ledger',
      folder: 'e1',
      files: [],
      stories: [
        { id: '1-1', title: 'Write the ledger', started: true, story_file: null, changed: [] },
      ],
    },
  ],
});

const rows = (d: RunDetailOut, titles: StepsTitles | null = TITLES): StepsRow[] =>
  stepsSections(d, titles).flatMap((section) => section.rows);

describe('stepsSections', () => {
  it('groups rows by epic, one story row per story frame, with n/m heads', () => {
    const sections = stepsSections(detail(), TITLES);
    expect(sections.map((s) => s.head)).toEqual([
      null,
      'Epic 1 · Ledger · 3/3 stories',
      'Epic 2 · 0/3 stories',
    ]);
    expect(sections.map((s) => s.epic)).toEqual([null, 0, 1]);
    expect(sections[1]!.rows.map((r) => `${r.kind}:${r.id}`)).toEqual([
      'step:2',
      'story:1-1',
      'story:1-2',
      'story:1-3',
    ]);
    expect(sections[1]!.rows[0]!.title).toBe('branch');
    expect(sections[0]!.rows[0]!.title).toBe('plan');
  });

  it('heads without titles name the epic number only', () => {
    expect(stepsSections(detail(), null).map((s) => s.head)).toEqual([
      null,
      'Epic 1 · 3/3 stories',
      'Epic 2 · 0/3 stories',
    ]);
  });

  it('fills a story row from its cell: title, state, time, cost', () => {
    const first = rows(detail()).find((r) => r.id === '1-1')!;
    expect(first.title).toBe('Write the ledger');
    expect(first.shown).toBe('done');
    expect(first.time).toBe('01m 30s');
    expect(first.cost).toBe('$1.30');
    expect(first.seqs).toEqual([3, 4]);
    const second = rows(detail()).find((r) => r.id === '1-2')!;
    expect(second.title).toBe('');
    expect(second.cost).toBe('$1.30');
    const future = rows(detail()).find((r) => r.id === '2-2')!;
    expect(future.shown).toBe('to-come');
    expect(future.time).toBe('—');
    expect(future.cost).toBe('—');
  });

  it('marks the row holding the current step with its live line', () => {
    const all = rows(detail());
    const current = all.filter((r) => r.current);
    expect(current.map((r) => r.id)).toEqual(['2-1']);
    expect(current[0]!.live).toBe('build · attempt 2');
    expect(current[0]!.shown).toBe('running');
    expect(all.filter((r) => r.live !== null)).toHaveLength(1);
  });

  it('uses the attempt count when the current step has no latest attempt', () => {
    const steps = epicSteps().map((s) => (s.status === 'running' ? { ...s, latest: null } : s));
    const d = runDetail(steps, { stories: cells() });
    expect(rows(d).find((r) => r.current)!.live).toBe('build · attempt 2');
  });

  it('draws a story row with no cell from its current or last step', () => {
    const d = detail({ stories: [] });
    const all = rows(d);
    expect(all.find((r) => r.id === '2-1')!.shown).toBe('running');
    expect(all.find((r) => r.id === '1-1')!.shown).toBe('done');
    expect(all.find((r) => r.id === '1-1')!.cost).toBe('$1.30');
    expect(all.find((r) => r.id === '2-2')!.shown).toBe('queued');
    expect(stepsSections(d, null)[1]!.head).toBe('Epic 1 · 0/0 stories');
  });

  it('appends a cell with no steps as a story row in its epic', () => {
    const d = detail({
      stories: [...cells(), { epic_index: 0, story_id: '1-4', state: 'skipped' }],
    });
    const epic1 = stepsSections(d, null)[1]!;
    const last = epic1.rows.at(-1)!;
    expect(last).toMatchObject({ kind: 'story', id: '1-4', shown: 'skipped', seqs: [] });
    expect(epic1.head).toBe('Epic 1 · 3/4 stories');
  });

  it('appends a cell of an epic with no rows at the end', () => {
    const d = detail({
      stories: [...cells(), { epic_index: 4, story_id: '5-1', state: 'future' }],
    });
    const sections = stepsSections(d, null);
    expect(sections.at(-1)).toMatchObject({ epic: 4, head: 'Epic 5 · 0/1 stories' });
  });

  it('takes the story id from the frame when the label names no story', () => {
    const d = runDetail(
      [step('epics[0].stories[0].build', { seq: 1, label: 'build', status: 'done' })],
      { stories: [] },
    );
    expect(rows(d, null)[0]!.id).toBe('epics[0].stories[0]');
  });

  it('has no heads for a run with no epic frames', () => {
    const d = runDetail(
      [
        step('sync', { seq: 1, status: 'done', cost_usd: '0.5' }),
        step('build', { seq: 2, status: 'running', latest: LATEST, attempts: 1 }),
        step('stories[0].build', { seq: 3, label: 'story 7 · build', status: 'queued' }),
      ],
      { stories: [{ epic_index: 0, story_id: '7', state: 'future' }] },
    );
    const sections = stepsSections(d, null);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.head).toBeNull();
    expect(sections[0]!.rows.map((r) => `${r.kind}:${r.id}`)).toEqual([
      'step:1',
      'step:2',
      'story:7',
    ]);
    expect(sections[0]!.rows[0]!.cost).toBe('$0.50');
    expect(sections[0]!.rows[0]!.time).toBe('—');
    expect(sections[0]!.rows[1]!.current).toBe(true);
    expect(sections[0]!.rows[1]!.live).toBe('build · attempt 2');
    expect(sections[0]!.rows[1]!.cost).toBe('—');
  });

  it('marks nothing when the run has no current step', () => {
    const d = detail({ run: { status: 'done' } });
    expect(rows(d).some((r) => r.current)).toBe(false);
  });

  it('keeps a cost that does not parse out of the sum', () => {
    const d = runDetail(
      [
        step('stories[0].a', { seq: 1, label: 'story 1 · a', cost_usd: 'n/a' }),
        step('stories[0].b', { seq: 2, label: 'story 1 · b', cost_usd: '0.25' }),
      ],
      { stories: [] },
    );
    expect(rows(d, null)[0]!.cost).toBe('$0.25');
  });

  it('builds titles from the files-by-epic reply', () => {
    expect(TITLES.epics.get(0)).toBe('Ledger');
    expect(TITLES.stories.get('1-1')).toBe('Write the ledger');
  });
});

describe('rowOfSeq and stepMissingText', () => {
  it('finds the row key holding a seq, or null', () => {
    const sections = stepsSections(detail(), null);
    const key = rowOfSeq(sections, 4);
    expect(rows(detail(), null).find((r) => r.key === key)!.id).toBe('1-1');
    expect(rowOfSeq(sections, 1)).toBe(rows(detail(), null)[0]!.key);
    expect(rowOfSeq(sections, 999)).toBeNull();
  });

  it('names the step as written', () => {
    expect(stepMissingText('abc')).toBe('Step abc is not in this run');
    expect(stepMissingText('999')).toBe('Step 999 is not in this run');
  });
});

describe('readFailedText', () => {
  const at = new Date('2026-12-14T10:42:00Z');
  it('names the code and the time', () => {
    expect(readFailedText('Steps', 502, at)).toBe(
      'Steps could not be read. The orchestrator answered 502 at 2026-12-14 10:42Z. The run itself is not affected: it keeps running, and Now still follows its log.',
    );
  });
  it('says nothing answered when there is no code', () => {
    expect(readFailedText('History', null, at)).toContain(
      'History could not be read. The orchestrator answered nothing at',
    );
  });
});

describe('stepFragment', () => {
  it.each([
    ['', null],
    ['#now', null],
    ['#step-7', { seq: 7 }],
    ['#step-0', { seq: 0 }],
    ['#step-abc', { raw: 'abc' }],
    ['#step-7x', { raw: '7x' }],
    ['#step-%41', { raw: 'A' }],
    ['#step-%E0%A4%A', { raw: '%E0%A4%A' }],
  ])('%s → %j', (hash, expected) => {
    expect(stepFragment(hash)).toEqual(expected);
  });
});

// Operator answer, story 2-7 park 7 (2026-12-14): a skipped step names its reason in Steps
describe('a skipped step in Steps (story 2-7)', () => {
  it('a step row reads skipped — {reason}', () => {
    const detail = runDetail([
      step('verify', {
        seq: 1,
        label: 'verify',
        status: 'skipped',
        reason: 'no quality_gate_command',
      }),
    ]);
    const row = stepsSections(detail, null)[0]!.rows[0]!;
    expect(row.note).toBe('skipped — no quality_gate_command');
  });

  it('a story row names each skipped step with its reason', () => {
    const detail = runDetail([
      step('epics[0].stories[0].build', { seq: 1, label: 'story 1-1 · build', status: 'done' }),
      step('epics[0].stories[0].verify', {
        seq: 2,
        label: 'story 1-1 · verify',
        status: 'skipped',
        reason: 'story skipped',
      }),
    ]);
    const row = stepsSections(detail, null)[0]!.rows[0]!;
    expect(row.note).toBe('verify skipped — story skipped');
  });

  it('a skipped step with no reason, or a step not skipped, has no note', () => {
    const detail = runDetail([
      step('a', { seq: 1, label: 'a', status: 'skipped', reason: null }),
      step('b', { seq: 2, label: 'b', status: 'done', reason: 'ignored' }),
    ]);
    const rows = stepsSections(detail, null)
      .flatMap((section) => section.rows)
      .filter((row) => row.kind === 'step');
    expect(rows.map((r) => r.note ?? null)).toEqual([null, null]);
  });
});

// Operator answer, story 2-7 park 7 (2026-12-14): a Steps row opens its step in the step view
describe('the step a Steps row opens (story 2-7)', () => {
  it('a step row opens its own step; a story row its current, else last run, else first step', () => {
    const rows = stepsSections(detail(), null).flatMap((section) => section.rows);
    const plan = rows.find((r) => r.key === 'step-1')!;
    expect(plan.open).toEqual({ path: 'plan', seq: 1, n: 0 });
    const current = rows.find((r) => r.current)!;
    expect(current.open).toEqual({ path: 'epics[1].stories[0].build', seq: current.seqs[0], n: 2 });
    const doneStory = rows.find((r) => r.key === 'epics[0].stories[0]')!;
    expect(doneStory.open?.path).toBe('epics[0].stories[0].verify');
    const queued = rows.find((r) => r.key === 'epics[1].stories[2]')!;
    expect(queued.open).toEqual({ path: 'epics[1].stories[2].build', seq: queued.seqs[0], n: 0 });
  });

  it('a story cell with no steps opens nothing', () => {
    const only = runDetail([], { stories: [{ epic_index: 0, story_id: '9-9', state: 'future' }] });
    const row = stepsSections(only, null).flatMap((section) => section.rows)[0]!;
    expect(row.open).toBeUndefined();
  });
});
