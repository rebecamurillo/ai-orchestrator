/**
 * The run page's state block (EXPERIENCE § 4.1): the state, the reason, the next action and
 * the one button, built only from fields `GET /runs/{id}/detail` carries. The state itself is
 * `runState(run.status)` and nothing else (hard rule 4).
 */
import { ageText } from '../board/format';
import { calculatedAt } from '../metrics/format';
import { runState, type StateName } from '../state-map';
import {
  bannerText,
  currentStepPath,
  summaryLine,
  stateAgeSeconds,
  stepAt,
  type GateRecordOut,
  type RunDetailOut,
  type SignalKind,
  type StepRowOut,
} from './detail';
import { offersPause } from './pause';
import { compareLinkText } from './skip';

export type StateButton = 'pause' | 'pause-requested' | 'answer' | 'retry' | 'open-pr';

export interface StateBlock {
  shown: StateName;
  reason: string;
  next: string | null;
  button: StateButton | null;
  prNumber?: number;
  prUrl?: string;
  /** A done run's summary line: epics, stories, links, skipped stories and epics. */
  summary?: string;
  compare?: { url: string; text: string }[];
  /** A failed run's "start a new run" address, prefilled from this run, beside its log tail. */
  newRun?: string;
  tail?: string[];
}

/** `/workflows/new` prefilled with this run's template, project, repository and branch. */
export function newRunHref(run: RunDetailOut['run']): string {
  const params = new URLSearchParams({
    template: run.template,
    project: run.project,
    repository: run.repository,
    branch: run.branch,
  });
  return `/workflows/new?${params.toString()}`;
}

const ANSWER_EVENTS: readonly string[] = ['answer', 'continue', 'retry', 'budget_raise'];

/** The words a choice reads in "Answer in Now: …", in the order the request lists them. */
const CHOICE_WORDS: Partial<Record<SignalKind, string>> = {
  answer: 'answer',
  continue: 'continue',
  retry: 'retry',
  budget_raise: 'raise budget',
  skip_step: 'skip step',
  skip_story: 'skip story',
  skip_epic: 'skip epic',
};

const PULL = /^https?:\/\/[^\s]+\/pull\/(\d+)/;

function lastRecord(records: readonly GateRecordOut[], events: readonly string[]) {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    if (events.includes(records[i]!.event)) return records[i]!;
  }
  return null;
}

function sinceText(iso: string | null | undefined, now: Date): string | null {
  if (!iso) return null;
  return ageText((now.getTime() - new Date(iso).getTime()) / 1000);
}

function inShort(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
}

/** "Next stop: {label}." for the first later step a person must pass, or nothing. */
function nextStop(detail: RunDetailOut, from: StepRowOut | null): string {
  const start = from ? detail.steps.indexOf(from) + 1 : 0;
  const stop = detail.steps
    .slice(start)
    .find((s) => s.gate === 'human' && (s.status === 'planned' || s.status === 'queued'));
  return stop ? ` Next stop: ${stop.label}.` : '';
}

/** The operator's answer behind the running attempt: the latest gate record, when it is an
 * answer by the operator made no later than the attempt started. */
export function answerBehind(detail: RunDetailOut, step: StepRowOut): GateRecordOut | null {
  const last = detail.gate_record[detail.gate_record.length - 1];
  if (!last || last.actor !== 'operator' || !ANSWER_EVENTS.includes(last.event)) return null;
  const started = step.latest?.started_at;
  if (started && new Date(last.at).getTime() > new Date(started).getTime()) return null;
  return last;
}

function runningBlock(detail: RunDetailOut, now: Date): StateBlock {
  const step = detail.steps.find((s) => s.status === 'running') ?? null;
  // the request stands until the run pauses; the server stops admitting pause meanwhile
  const button = detail.run.pause_requested
    ? 'pause-requested'
    : offersPause(detail.admitted_signals)
      ? 'pause'
      : null;
  const shown = 'running' as const;
  if (step === null) {
    return { shown, reason: 'No step is running at this moment', next: null, button };
  }
  const n = step.latest?.n ?? step.attempts;
  const age = sinceText(step.latest?.started_at, now);
  const stop = nextStop(detail, step);
  const answer = answerBehind(detail, step);
  if (answer) {
    const parts = [`${step.path} · attempt ${n}, with your note`, age].filter(Boolean);
    const at = calculatedAt(answer.at);
    return {
      shown,
      reason: parts.join(' · '),
      next: `Your answer of ${at} is in History.${stop}`,
      button,
    };
  }
  const parts = [step.path, step.label, `attempt ${n}`, age].filter(Boolean);
  return { shown, reason: parts.join(' · '), next: `Nothing needed from you.${stop}`, button };
}

function waitingBlock(detail: RunDetailOut, now: Date): StateBlock {
  const path = currentStepPath(detail);
  const found = detail.alert?.reason;
  const reason = path && found ? `${path}: ${found}` : (found ?? 'The run waits on you');
  const choices = detail.admitted_signals
    .map((kind) => CHOICE_WORDS[kind])
    .filter((w): w is string => w !== undefined);
  const age = ageText(stateAgeSeconds(detail, now.getTime()));
  const answerIn = choices.length > 0 ? `Answer in Now: ${inShort(choices)}.` : 'Answer in Now.';
  return {
    shown: 'waiting',
    reason,
    next: `Waiting on you for ${age}. ${answerIn}`,
    button: 'answer',
  };
}

function failedBlock(detail: RunDetailOut): StateBlock {
  const step =
    stepAt(detail.steps, currentStepPath(detail)) ??
    detail.steps.find((s) => s.status === 'error') ??
    null;
  const why = detail.alert?.reason || step?.reason || bannerText(detail);
  const exit = step?.latest?.exit_code;
  const head = step ? [step.path, why].filter(Boolean).join(' — ') : why || 'The run failed';
  return {
    shown: 'failed',
    reason: exit == null ? head : `${head} (exit ${exit})`,
    next: 'Retry the step, or cancel the run. Retry keeps the branch and its files; cancel removes the working copies and deletes the branch if it was never pushed.',
    button: detail.admitted_signals.includes('retry') ? 'retry' : null,
    newRun: newRunHref(detail.run),
    tail: step?.latest?.log_tail ?? [],
  };
}

/** The run's pull request: the first `summary.links` entry that is a `/pull/{n}` URL. */
export function pullRequest(detail: RunDetailOut): { number: number; url: string } | null {
  const url = (detail.summary?.links ?? []).find((l) => PULL.test(l));
  if (!url) return null;
  return { number: Number.parseInt(PULL.exec(url)![1]!, 10), url };
}

function doneBlock(detail: RunDetailOut): StateBlock {
  const progress = detail.summary?.progress;
  const pr = pullRequest(detail);
  const prUrl = pr?.url;
  const prNumber = pr?.number;
  const parts: string[] = [];
  if (progress) parts.push(`${progress.stories_done} of ${progress.stories_total} stories`);
  if (prUrl) parts.push(`pull request #${prNumber} opened on ${detail.header.meta.repository}`);
  const next = 'Review the pull request. What to review in the change is on the metrics page.';
  const reason = parts.length > 0 ? parts.join(' · ') : 'Run done';
  const facts = {
    summary: detail.summary ? summaryLine(detail) : undefined,
    compare: detail.run.compare_urls.map((url) => ({ url, text: compareLinkText(detail, url) })),
  };
  if (!prUrl) return { shown: 'done', reason, next, button: null, ...facts };
  return { shown: 'done', reason, next, button: 'open-pr', prNumber, prUrl, ...facts };
}

export function stateBlock(detail: RunDetailOut, now: Date): StateBlock {
  const shown = runState(detail.run.status);
  switch (shown) {
    case 'running':
      return runningBlock(detail, now);
    case 'waiting':
      return waitingBlock(detail, now);
    case 'failed':
      return failedBlock(detail);
    case 'done':
      return doneBlock(detail);
    case 'queued':
      return {
        shown,
        reason: `Waits for a slot on ${detail.header.meta.repository}`,
        next: null,
        button: null,
      };
    default: {
      const cancel = lastRecord(detail.gate_record, ['cancel']);
      return {
        shown,
        reason: cancel ? `Cancelled by you at ${calculatedAt(cancel.at)}` : 'Cancelled by you',
        next: 'Its working copies were removed; a branch it never pushed was deleted, a pushed branch stays.',
        button: null,
      };
    }
  }
}
