/**
 * The Steps tab's rows (EXPERIENCE § 4.6): the run's steps grouped by epic, one row per story
 * frame and one per step outside any story, read from `steps` and `stories` as the detail
 * holds them. Epic and story titles come from `GET /runs/{id}/files-by-epic` when that read
 * answered (ARCHITECTURE.md § 4).
 */
import { durationText } from '../diagram/run-tree';
import { addMoney, formatMoney } from '../money';
import { stateOfString, storyCellState, type Shown } from '../state-map';
import {
  currentStepPath,
  epicDoneCount,
  hasEpicFrames,
  stepAt,
  type RunDetailOut,
  type StepRowOut,
  type StoryCellOut,
} from './detail';
import type { RunFilesByEpicOut } from './files-by-epic';

export type StepsTitles = { epics: Map<number, string>; stories: Map<string, string> };

export type StepsRow = {
  key: string;
  kind: 'story' | 'step';
  id: string;
  title: string;
  live: string | null;
  /** Skipped steps with their reason: `skipped — {reason}`. */
  note?: string;
  /** The step the row opens in the step view: its own, or a story's current or last run step. */
  open?: { path: string; seq: number; n: number };
  shown: Shown;
  time: string;
  cost: string;
  seqs: number[];
  current: boolean;
};

export type StepsSection = { epic: number | null; head: string | null; rows: StepsRow[] };

export function stepsTitles(out: RunFilesByEpicOut): StepsTitles {
  const epics = new Map<number, string>();
  const stories = new Map<string, string>();
  for (const epic of out.epics) {
    epics.set(epic.index, epic.title);
    for (const story of epic.stories) stories.set(story.id, story.title);
  }
  return { epics, stories };
}

const EPIC_INDEX = /epics\[(\d+)\]/;
const STORY_FRAME = /^(.*stories\[\d+\])(?:\.|$)/;
const STORY_SEGMENT = /^story (.+)$/;
const EPIC_SEGMENT = /^epic \d+$/;

type Draft = { epic: number | null; frame: string | null; id: string; steps: StepRowOut[] };

const segments = (label: string): string[] => label.split(' · ');

function storyId(step: StepRowOut, frame: string): string {
  for (const segment of segments(step.label)) {
    const match = STORY_SEGMENT.exec(segment);
    if (match) return match[1]!;
  }
  return frame;
}

function secondsText(steps: StepRowOut[]): string {
  const seconds = steps.map((s) => s.latest?.seconds).filter((s): s is number => s != null);
  return seconds.length === 0 ? '—' : durationText(seconds.reduce((a, b) => a + b, 0));
}

function costText(steps: StepRowOut[]): string {
  let total: string | null = null;
  for (const step of steps) {
    if (step.cost_usd === undefined) continue;
    const next = addMoney(total ?? '0', step.cost_usd);
    if (next !== null) total = next;
  }
  return total === null ? '—' : formatMoney(total);
}

function skippedNote(steps: StepRowOut[], named: boolean): string | undefined {
  const lines = steps
    .filter((s) => s.status === 'skipped' && s.reason)
    .map((s) => `${named ? `${segments(s.label).at(-1)} ` : ''}skipped — ${s.reason}`);
  return lines.length > 0 ? lines.join(' · ') : undefined;
}

function openOf(step: StepRowOut | undefined): StepsRow['open'] {
  if (!step) return undefined;
  return { path: step.path, seq: step.seq, n: step.latest?.n ?? 0 };
}

function drafts(detail: RunDetailOut): Draft[] {
  const framed = hasEpicFrames(detail);
  const out: Draft[] = [];
  const byFrame = new Map<string, Draft>();
  for (const step of detail.steps) {
    const epicMatch = framed ? EPIC_INDEX.exec(step.path) : null;
    const epic = epicMatch ? Number(epicMatch[1]) : null;
    const frame = STORY_FRAME.exec(step.path)?.[1] ?? null;
    if (frame === null) {
      out.push({ epic, frame: null, id: String(step.seq), steps: [step] });
      continue;
    }
    let draft = byFrame.get(frame);
    if (!draft) {
      draft = { epic, frame, id: storyId(step, frame), steps: [] };
      byFrame.set(frame, draft);
      out.push(draft);
    }
    draft.steps.push(step);
  }
  for (const cell of detail.stories) {
    const epic = framed ? cell.epic_index : null;
    if (out.some((d) => d.frame !== null && d.id === cell.story_id && d.epic === epic)) continue;
    const draft: Draft = { epic, frame: null, id: cell.story_id, steps: [] };
    const last = out.map((d) => d.epic).lastIndexOf(epic);
    if (last === -1) out.push(draft);
    else out.splice(last + 1, 0, draft);
  }
  return out;
}

function cellOf(detail: RunDetailOut, draft: Draft): StoryCellOut | undefined {
  return detail.stories.find(
    (cell) => cell.story_id === draft.id && (draft.epic === null || cell.epic_index === draft.epic),
  );
}

function toRow(
  detail: RunDetailOut,
  draft: Draft,
  titles: StepsTitles | null,
  current: StepRowOut | null,
): StepsRow {
  const seqs = draft.steps.map((s) => s.seq);
  const isCurrent = current !== null && seqs.includes(current.seq);
  const live = isCurrent
    ? `${segments(current.label).at(-1)} · attempt ${current.latest?.n ?? current.attempts}`
    : null;
  const time = secondsText(draft.steps);
  const isStory = draft.frame !== null || draft.steps.length === 0;
  if (!isStory) {
    const step = draft.steps[0]!;
    return {
      key: `step-${step.seq}`,
      kind: 'step',
      id: draft.id,
      title: segments(step.label)
        .filter((s) => !EPIC_SEGMENT.test(s))
        .join(' · '),
      live,
      note: skippedNote([step], false),
      open: openOf(step),
      shown: stateOfString(step.status),
      time,
      cost: step.cost_usd === undefined ? '—' : formatMoney(step.cost_usd),
      seqs,
      current: isCurrent,
    };
  }
  const cell = cellOf(detail, draft);
  const own = isCurrent ? current : draft.steps.at(-1);
  let shown: Shown = { raw: '' };
  if (cell) shown = storyCellState(cell.state, detail.run.status);
  else if (own) shown = stateOfString(own.status);
  return {
    key: draft.frame ?? `cell-${draft.epic ?? ''}-${draft.id}`,
    kind: 'story',
    id: draft.id,
    title: titles?.stories.get(draft.id) ?? '',
    live,
    note: skippedNote(draft.steps, true),
    open: openOf(
      isCurrent
        ? current
        : ([...draft.steps].reverse().find((s) => s.latest !== null) ?? draft.steps[0]),
    ),
    shown,
    time,
    cost: cell?.cost_usd !== undefined ? formatMoney(cell.cost_usd) : costText(draft.steps),
    seqs,
    current: isCurrent,
  };
}

function head(detail: RunDetailOut, epic: number, titles: StepsTitles | null): string {
  const title = titles?.epics.get(epic);
  const cells = detail.stories.filter((cell) => cell.epic_index === epic);
  return `Epic ${epic + 1}${title ? ` · ${title}` : ''} · ${epicDoneCount(cells)} stories`;
}

export function stepsSections(detail: RunDetailOut, titles: StepsTitles | null): StepsSection[] {
  const current = stepAt(detail.steps, currentStepPath(detail));
  const sections: StepsSection[] = [];
  for (const draft of drafts(detail)) {
    const row = toRow(detail, draft, titles, current);
    const last = sections.at(-1);
    if (last && last.epic === draft.epic) {
      last.rows.push(row);
      continue;
    }
    sections.push({
      epic: draft.epic,
      head: draft.epic === null ? null : head(detail, draft.epic, titles),
      rows: [row],
    });
  }
  return sections;
}

export function rowOfSeq(sections: StepsSection[], seq: number): string | null {
  for (const section of sections) {
    const row = section.rows.find((r) => r.seqs.includes(seq));
    if (row) return row.key;
  }
  return null;
}

export function stepMissingText(raw: string): string {
  return `Step ${raw} is not in this run`;
}
