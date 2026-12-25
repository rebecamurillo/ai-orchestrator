/**
 * The request's facts (EXPERIENCE § 4.5; ARCHITECTURE § 5 Request), read off the detail and
 * never a status of its own (hard rule 4): the cards `admitted_signals` gives, the attribution
 * and reference, what to read, the body each card posts and the sentences around the send
 * button. Every body carries the `park_seq` that was on screen when the card was chosen (AD-24).
 */
import type { components } from '../../api/schema';
import { calculatedAt } from '../metrics/format';
import { acceptBody, offersAccept, protectedHits } from './accept';
import { answerBody, answerTarget } from './answer';
import { budgetRaiseBody } from './budget';
import { checkpointSummaryLine, isDoneCheckpoint, isSpecCheckpoint } from './checkpoint';
import {
  currentStepPath,
  misconfiguredFiles,
  stateEnteredAt,
  stepAt,
  type ParkKind,
  type RunDetailOut,
} from './detail';
import { fileAddress } from './file-path';
import { choiceCopy, REQUEST_KINDS, type ChoiceKind, type CopyVars } from './request-copy';
import type { SessionOut } from './session';
import { retryBody, signalBody, type SignalIn } from './signals';
import { currentEpicNumber } from './skip';
import { withStanding } from './standing';

type ProblemDetail = components['schemas']['ProblemDetail'];
type RunFileOut = components['schemas']['RunFileOut'];

export interface Choice {
  kind: ChoiceKind;
  label: string;
  causes: string;
  after: string;
}

export interface Material {
  label: string;
  path: string;
  /** The file view's address on the run page. */
  href: string;
  /** A protected hit, read as its diff. */
  diff: boolean;
  /** The planned story file of a spec checkpoint, whose content the request folds in. */
  planned?: true;
}

export interface ChoiceInput {
  note: string;
  mode: string;
  amount: string;
  /** The answer is kept as a standing rule of the Run (issue #99). */
  standing?: boolean;
}

export const STOP_CHANGED_NOTICE =
  'The run moved to another stop while you were choosing. Choose again; your note is kept.';

function parkKind(detail: RunDetailOut): ParkKind | null {
  return detail.alert?.park_kind ?? null;
}

export function requestVars(detail: RunDetailOut): CopyVars {
  const path = currentStepPath(detail);
  const row = stepAt(detail.steps, path);
  const target = answerTarget(detail);
  return {
    step: row?.label ?? path ?? 'the step',
    path,
    attempt: target.attempt,
    next: target.attempt + 1,
    story: target.storyId,
    epic: currentEpicNumber(detail),
  };
}

/** One card per request signal `admitted_signals` holds, as read (BR-5); none on a
 * conversation stop, whose pane is the composer. */
export function requestChoices(detail: RunDetailOut, vars: CopyVars): Choice[] {
  const park = parkKind(detail);
  if (park === 'conversation') return [];
  const admitted = detail.admitted_signals as readonly string[];
  return REQUEST_KINDS.filter((kind) => admitted.includes(kind)).map((kind) => ({
    kind,
    ...choiceCopy(park, kind, vars),
  }));
}

export function attributionLine(detail: RunDetailOut): string {
  const vars = requestVars(detail);
  return `Request · ${vars.step} · attempt ${vars.attempt} · ${calculatedAt(stateEnteredAt(detail))}`;
}

/** The reference beside "Why the run stopped", only where the alert carries one. */
export function whyReference(detail: RunDetailOut): string | null {
  const payload = detail.alert?.payload;
  const command = payload?.command;
  const code = payload?.code;
  if (typeof command === 'string' && (typeof code === 'number' || typeof code === 'string')) {
    return `${command} exited ${code}`;
  }
  const files = misconfiguredFiles(detail.alert?.reason);
  if (files.length > 0) return files.join(', ');
  const story = detail.alert?.checkpoint_story;
  if (isDoneCheckpoint(detail, parkKind(detail)) && story) return checkpointSummaryLine(story);
  return null;
}

/** What to read before answering: the protected files' diffs, the planned story file. */
export function material(
  detail: RunDetailOut,
  runId: string,
  plannedFile: RunFileOut | null,
): Material[] {
  const park = parkKind(detail);
  if (park === 'protected_path') {
    return protectedHits(detail.alert).map((hit) => ({
      label: hit.path,
      path: hit.path,
      href: fileAddress(runId, hit.path, true),
      diff: true,
    }));
  }
  if (plannedFile && isSpecCheckpoint(detail, park)) {
    const { path } = plannedFile;
    return [{ label: path, path, href: fileAddress(runId, path), diff: false, planned: true }];
  }
  return [];
}

/** The body one card posts, with the stop it was chosen at. */
export function choiceBody(
  detail: RunDetailOut,
  kind: ChoiceKind,
  input: ChoiceInput,
  stop: number,
): SignalIn {
  const park = parkKind(detail);
  let body: SignalIn;
  if (kind === 'answer') {
    const answer = answerBody(input.note.trim(), park === 'checkpoint' ? 'restart' : input.mode);
    body = withStanding(answer, input.standing ?? false);
  } else if (kind === 'retry') {
    body = retryBody(input.mode, input.note);
  } else if (kind === 'continue' && offersAccept(detail, park)) {
    body = acceptBody(protectedHits(detail.alert).map((hit) => hit.path));
  } else if (kind === 'budget_raise') {
    body = budgetRaiseBody(input.amount.trim());
  } else {
    body = signalBody(kind);
  }
  return { ...body, stop };
}

export function canSend(state: {
  choice: ChoiceKind | null;
  note: string;
  amount: string;
  posting: boolean;
}): boolean {
  if (state.choice === null || state.posting) return false;
  if (state.choice === 'answer') return state.note.trim().length > 0;
  if (state.choice === 'budget_raise') return state.amount.trim().length > 0;
  return true;
}

export function sendLabel(choice: ChoiceKind | null): string {
  return choice === 'cancel' ? 'Send answer and stop the run' : 'Send answer';
}

export function afterLine(choice: Choice | null, count: number): string {
  return choice ? `After your answer: ${choice.after}.` : `Choose one of the ${count}.`;
}

export function refusalText(problem: ProblemDetail): string {
  return `The answer was not recorded: ${problem.detail ?? problem.title}. The run still waits on you.`;
}

export function answerSentText(at: Date, label: string, after: string): string {
  const resumes = after.charAt(0).toUpperCase() + after.slice(1);
  return `Answer sent ${calculatedAt(at.toISOString())} · ${label}. ${resumes}. Your answer is in History.`;
}

/** A conversation turn's question: the last turn's reply, else the alert's reason. */
export function conversationAsked(session: SessionOut | null, detail: RunDetailOut): string {
  const last = session?.turns.at(-1);
  if (last && last.reply.trim()) return last.reply;
  return detail.alert?.reason ?? '';
}
