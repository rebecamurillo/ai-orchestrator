/**
 * The words and choices of the run page's Now tab (EXPERIENCE § 4.4), built only from the
 * detail payload. Every state is read through `state-map.ts` (hard rule 4); money through
 * `money.ts`; the failed notice is the payload's own text, never reworded.
 */
import { ageText } from '../board/format';
import { calculatedAt } from '../metrics/format';
import { formatMoney } from '../money';
import { runState } from '../state-map';
import {
  bannerText,
  currentStepPath,
  stateEnteredAt,
  stepAt,
  type GateRecordOut,
  type RunDetailOut,
  type StepRowOut,
} from './detail';
import { answerBehind, pullRequest } from './state-block';

/** The "Answer sent …" sentence shown above the resumed step. */
export type AnsweredNotice = string;

export type NowView =
  | { kind: 'running'; step: StepRowOut | null; answered: AnsweredNotice | null }
  | { kind: 'waiting'; step: StepRowOut | null }
  | { kind: 'failed'; step: StepRowOut | null; notice: string }
  | { kind: 'done'; line: string; lines: string[] }
  | { kind: 'quiet' };

const CHOICE_WORDS: Record<string, string> = {
  answer: 'answer',
  continue: 'continue',
  retry: 'retry',
  budget_raise: 'raise budget',
};

const FIRST_ERROR = /\b(error|errors|failed|failure|fatal|exception|traceback)\b|exited [1-9]|✗/i;
const END_TOLERANCE_PX = 8;
const FREED_AFTER_MS = 7 * 24 * 3600 * 1000;
const ENDED: readonly string[] = ['done', 'failed', 'cancelled'];

function attemptN(step: StepRowOut): number {
  return step.latest?.n ?? step.attempts;
}

function failedStep(detail: RunDetailOut): StepRowOut | null {
  return (
    stepAt(detail.steps, currentStepPath(detail)) ??
    detail.steps.find((s) => s.status === 'error') ??
    null
  );
}

export function nowView(detail: RunDetailOut): NowView {
  switch (runState(detail.run.status)) {
    case 'running': {
      const step = detail.steps.find((s) => s.status === 'running') ?? null;
      const record = step ? answerBehind(detail, step) : null;
      return {
        kind: 'running',
        step,
        answered: step && record ? answeredNotice(record, step) : null,
      };
    }
    case 'waiting':
      return { kind: 'waiting', step: stepAt(detail.steps, currentStepPath(detail)) };
    case 'failed': {
      const step = failedStep(detail);
      return { kind: 'failed', step, notice: failedNotice(detail, step) };
    }
    case 'done': {
      const last = [...detail.steps].reverse().find((s) => s.latest !== null);
      return {
        kind: 'done',
        line: doneLine(detail, detail.header.meta.repository),
        lines: last?.latest?.log_tail ?? [],
      };
    }
    default:
      return { kind: 'quiet' };
  }
}

export function answeredNotice(record: GateRecordOut, step: StepRowOut): AnsweredNotice {
  const choice = CHOICE_WORDS[record.event] ?? record.event;
  const resumes = `${step.label} runs as attempt ${attemptN(step)}`;
  return `Answer sent ${calculatedAt(record.at)} · ${choice}. ${resumes}. Your answer is in History.`;
}

export function failedNotice(detail: RunDetailOut, step: StepRowOut | null): string {
  const payload = detail.alert?.payload;
  const command = payload?.command;
  const code = payload?.code;
  if (typeof command === 'string' && (typeof code === 'number' || typeof code === 'string')) {
    return `${command} exited ${code}`;
  }
  const text = bannerText(detail) || step?.reason || '';
  if (!text) return 'The step failed.';
  const exit = step?.latest?.exit_code;
  return exit == null ? text : `${text} (exit ${exit})`;
}

export function doneLine(detail: RunDetailOut, repository: string): string {
  const pr = pullRequest(detail);
  return pr ? `Run done. Pull request #${pr.number} opened on ${repository}.` : 'Run done.';
}

function durationText(seconds: number): string {
  return seconds < 60 ? `${Math.round(seconds)}s` : ageText(seconds);
}

export function stepHeadMeta(step: StepRowOut, now: Date): string {
  const latest = step.latest;
  let time: string | null = null;
  if (step.status === 'running' && latest?.started_at) {
    time = ageText((now.getTime() - new Date(latest.started_at).getTime()) / 1000);
  } else if (latest?.seconds != null) {
    time = durationText(latest.seconds);
  }
  const cost = latest?.cost_usd ? formatMoney(latest.cost_usd) : null;
  return [latest?.model ?? null, `attempt ${attemptN(step)}`, time, cost]
    .filter((part): part is string => part !== null)
    .join(' · ');
}

export function firstErrorIndex(lines: readonly string[]): number | null {
  const index = lines.findIndex((line) => FIRST_ERROR.test(line));
  return index < 0 ? null : index;
}

export function atLogEnd(box: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}): boolean {
  return box.scrollTop >= box.scrollHeight - box.clientHeight - END_TOLERANCE_PX;
}

export function logReadFailedText(code: number | null, at: Date): string {
  return `Log could not be read. The orchestrator answered ${code ?? 'nothing'} at ${calculatedAt(at.toISOString())}. The run itself is not affected.`;
}

export function isFreedLog(detail: RunDetailOut, code: number | null, nowMs: number): boolean {
  if (code !== 404 || !ENDED.includes(detail.run.status)) return false;
  return nowMs - new Date(stateEnteredAt(detail)).getTime() > FREED_AFTER_MS;
}

export function freedLogText(detail: RunDetailOut): string {
  const day = stateEnteredAt(detail).slice(0, 10);
  return `This log is no longer kept on the instance: run ${detail.run.id} ended on ${day} and its working copy was freed after 7 days. The committed version is on branch ${detail.run.branch}.`;
}
