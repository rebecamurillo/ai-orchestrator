/**
 * Every stored status value → one of the eight on-screen states (ARCHITECTURE.md UI-1).
 * Each map is a total `Record` over the generated type it reads, so a value the API gains
 * fails `tsc` here until it is given a state.
 */
import type { components } from '../api/schema';

type Schemas = components['schemas'];
type RunStatus = Schemas['RunSummaryOut']['status'];
type StepStatus = Schemas['DrawerAttemptOut']['status'];
type InitiativeStatus = Schemas['InitiativeDetailOut']['status'];
type InitiativeStepStatus = Schemas['DetailStepOut']['status'];
type WorkflowStatus = Schemas['DetailWorkflowOut']['status'];

export type StateName =
  'running' | 'waiting' | 'failed' | 'done' | 'queued' | 'cancelled' | 'skipped' | 'to-come';

/** A state, or a stored word no map knows, shown as itself with no mark. */
export type Shown = StateName | { raw: string };

export const STATE_WORDS: Record<StateName, string> = {
  running: 'running',
  waiting: 'waiting on you',
  failed: 'failed',
  done: 'done',
  queued: 'queued',
  cancelled: 'cancelled',
  skipped: 'skipped',
  'to-come': 'to come',
};

const RUN: Record<RunStatus, StateName> = {
  queued: 'queued',
  running: 'running',
  needs_you: 'waiting',
  done: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
};

const STEP: Record<StepStatus, StateName> = {
  planned: 'to-come',
  queued: 'queued',
  running: 'running',
  done: 'done',
  blocked: 'waiting',
  checkpoint: 'waiting',
  error: 'failed',
  skipped: 'skipped',
};

const INITIATIVE: Record<InitiativeStatus, StateName> = {
  running: 'running',
  'waiting for her': 'waiting',
  failed: 'failed',
  done: 'done',
  cancelled: 'cancelled',
};

const INITIATIVE_STEP: Record<InitiativeStepStatus, StateName> = {
  planned: 'to-come',
  running: 'running',
  'waiting for her': 'waiting',
  done: 'done',
  skipped: 'skipped',
  failed: 'failed',
};

const WORKFLOW: Record<NonNullable<WorkflowStatus> | 'null', StateName> = {
  ...RUN,
  null: 'to-come',
};

export const runState = (status: RunStatus): StateName => RUN[status];
export const stepState = (status: StepStatus): StateName => STEP[status];
export const initiativeState = (status: InitiativeStatus): StateName => INITIATIVE[status];
export const initiativeStepState = (status: InitiativeStepStatus): StateName =>
  INITIATIVE_STEP[status];
export const workflowState = (status: WorkflowStatus): StateName => WORKFLOW[status ?? 'null'];

/** A plain-string status: a step status if it is one, otherwise its raw word. */
export function stateOfString(value: string): Shown {
  // `Object.hasOwn`, not `in`: an inherited name such as "toString" must stay raw.
  return Object.hasOwn(STEP, value) ? STEP[value as StepStatus] : { raw: value };
}

/** The eight three-letter tokens the payloads carry (`StepToken`); the contract types them as `string`. */
type StepToken = 'QUE' | 'RUN' | 'BLK' | 'CHK' | 'DON' | 'ERR' | 'CAN' | 'SKP';

const STEP_TOKEN: Record<StepToken, StateName> = {
  QUE: 'queued',
  RUN: 'running',
  BLK: 'waiting',
  CHK: 'waiting',
  DON: 'done',
  ERR: 'failed',
  CAN: 'cancelled',
  SKP: 'skipped',
};

/** A three-letter token, only where a payload carries no status field (`ProjectRunOut`). */
export function tokenState(token: string): Shown {
  return Object.hasOwn(STEP_TOKEN, token) ? STEP_TOKEN[token as StepToken] : stateOfString(token);
}

/** `StoryCellOut.state` (`run_views_summary.py` writes done, skipped, current, future). */
export function storyCellState(state: string, runStatus: RunStatus): Shown {
  if (state === 'done') return 'done';
  if (state === 'skipped') return 'skipped';
  if (state === 'future') return 'to-come';
  if (state === 'current') return runState(runStatus);
  return stateOfString(state);
}

export const wordOf = (shown: Shown): string =>
  typeof shown === 'string' ? STATE_WORDS[shown] : shown.raw;
