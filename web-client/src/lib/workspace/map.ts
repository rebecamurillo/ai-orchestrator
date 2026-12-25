/**
 * The workspace map and run bar as read (EXPERIENCE § 5 Map, Run bar; ARCHITECTURE.md § 4).
 * A workflow's runs come from `workflow-runs.ts` alone; costs are the `by_workflow` share and
 * the run's own `cost_usd`, shown through the money module and never added up here.
 */
import type { components } from '../../api/schema';
import { durationText } from '../diagram/run-tree';
import type { InitiativeDetail, Selection } from '../initiative/page';
import { runsOf, type RunRef, type WorkflowRuns } from '../initiative/workflow-runs';
import { formatMoney } from '../money';
import { storiesByEpic } from '../run/detail';
import { metricsAddress } from '../run/left-address';
import { shortRunId } from '../run/run-header';
import {
  STATE_WORDS,
  initiativeStepState,
  runState,
  storyCellState,
  workflowState,
  type Shown,
  type StateName,
} from '../state-map';

type Schemas = components['schemas'];
type DetailRun = Schemas['DetailRunOut'];
type StoryCell = Schemas['StoryCellOut'];
type EpicFiles = Pick<Schemas['EpicFilesOut'], 'index' | 'title'>;
type RunStatus = DetailRun['status'];

export interface MapStep {
  id: string;
  shown: StateName;
  line: string;
}

export interface MapItem {
  position: number;
  name: string;
  type: string;
  shown: StateName;
  cost: string;
  line: string;
  steps: MapStep[];
  selected: boolean;
}

export interface EpicRow {
  index: number;
  label: string;
  done: number;
  total: number;
  stories: { id: string; shown: Shown }[];
}

export interface BarRun {
  id: string;
  short: string;
  shown: StateName | null;
  cost: string;
  partial: string | null;
  duration: string;
}

export interface EarlierRun {
  id: string;
  short: string;
  round: number;
  shown: StateName | null;
  cost: string;
}

export interface RunBarView {
  label: string;
  name: string;
  run: BarRun | null;
  toCome: boolean;
  earlier: EarlierRun[];
  metricsHref: string | null;
  pageHref: string | null;
}

/** What the main area holds: the selected workflow, or one of its runs opened by id. */
export interface BarTarget {
  position: number;
  runId: string | null;
}

const figuresOf = (detail: InitiativeDetail, id: string): DetailRun | null =>
  detail.runs.find((r) => r.id === id) ?? null;

const moneyOrNot = (cost: string | null): string =>
  cost === null ? 'not recorded' : formatMoney(cost);

function shareText(detail: InitiativeDetail, position: number): string {
  const share = detail.totals.by_workflow.find((e) => e.position === position);
  const cost = moneyOrNot(share?.cost_usd ?? null);
  return share && share.partial_runs > 0 ? `${cost} · ${share.partial_runs} runs partial` : cost;
}

export function mapItems(
  detail: InitiativeDetail,
  groups: readonly WorkflowRuns[],
  selected: number | null,
): MapItem[] {
  return detail.workflows.map((w) => {
    const group = runsOf(groups, w.position);
    const n = group?.runs.length ?? 0;
    const current = group?.current ? figuresOf(detail, group.current.id) : null;
    const shown = workflowState(w.status);
    const line = [
      STATE_WORDS[shown],
      `${n} run${n === 1 ? '' : 's'}`,
      current ? durationText(current.wall_clock_seconds) : null,
    ]
      .filter((part) => part !== null)
      .join(' · ');
    return {
      position: w.position,
      name: w.workflow,
      type: w.type,
      shown,
      cost: shareText(detail, w.position),
      line,
      steps: w.steps.map((s) => ({ id: s.id, shown: initiativeStepState(s.status), line: s.line })),
      selected: selected === w.position,
    };
  });
}

/** A workflow click: its current step when it is the current workflow, else none. */
export function workflowSelection(detail: InitiativeDetail, position: number): Selection {
  const target = detail.workflows.find((w) => w.position === position);
  const inside =
    position === detail.current_position &&
    (target?.steps.some((s) => s.id === detail.current_step) ?? false);
  return { position, stepId: inside ? detail.current_step : null };
}

export function epicRows(
  stories: StoryCell[],
  status: RunStatus,
  epics: EpicFiles[] | null,
): EpicRow[] {
  return storiesByEpic(stories).map(([index, cells]) => {
    const title = epics?.find((e) => e.index === index)?.title;
    return {
      index,
      label: `Epic ${index + 1}${title ? ` · ${title}` : ''}`,
      done: cells.filter((c) => c.state === 'done' || c.state === 'skipped').length,
      total: cells.length,
      stories: cells.map((c) => ({ id: c.story_id, shown: storyCellState(c.state, status) })),
    };
  });
}

/** The number of file rows the files-by-step view lists. */
export function filesCount(detail: InitiativeDetail): number {
  let n = 0;
  for (const w of detail.workflows) {
    if (w.type === 'interactive') {
      for (const s of w.steps) n += (s.files ?? []).length;
    } else if (w.run_id !== null) {
      n += (w.files ?? []).length;
    }
  }
  return n;
}

export function notStartedSentence(detail: InitiativeDetail, position: number): string {
  const previous = detail.workflows.find((w) => w.position === position - 1);
  if (!previous) return 'Starts when the initiative starts.';
  if (previous.steps.length === 0) return `Starts when ${previous.workflow} is done.`;
  return `Starts when ${previous.workflow} is done: ${previous.steps.map((s) => s.id).join(', ')}.`;
}

function barRun(detail: InitiativeDetail, id: string): BarRun {
  const r = figuresOf(detail, id);
  return {
    id,
    short: shortRunId(id),
    shown: r ? runState(r.status) : null,
    cost: moneyOrNot(r?.cost_usd ?? null),
    partial:
      r && r.cost_partial_n !== null
        ? `partial · ${r.cost_partial_n} of ${r.cost_partial_m ?? '—'} attempts`
        : null,
    duration: durationText(r?.wall_clock_seconds),
  };
}

function earlierRun(detail: InitiativeDetail, ref: RunRef): EarlierRun {
  const r = figuresOf(detail, ref.id);
  return {
    id: ref.id,
    short: shortRunId(ref.id),
    round: ref.round,
    shown: r ? runState(r.status) : null,
    cost: moneyOrNot(r?.cost_usd ?? null),
  };
}

export function runBarView(
  detail: InitiativeDetail,
  groups: readonly WorkflowRuns[],
  target: BarTarget,
): RunBarView {
  const w = detail.workflows.find((x) => x.position === target.position);
  const group = runsOf(groups, target.position);
  const id = target.runId ?? group?.current?.id ?? null;
  return {
    label: `Workflow ${target.position} · ${w?.type ?? '—'}`,
    name: w?.workflow ?? '',
    run: id === null ? null : barRun(detail, id),
    toCome: id === null,
    earlier: (group?.earlier ?? []).map((ref) => earlierRun(detail, ref)),
    metricsHref: id === null ? null : metricsAddress(id),
    pageHref: id === null ? null : `/runs/${id}`,
  };
}
