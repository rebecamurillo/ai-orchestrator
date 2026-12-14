/**
 * The request's words (ARCHITECTURE § 3 T-17; EXPERIENCE § 4.5): for each `(park_kind, signal
 * kind)` the card's label, the one line of what it causes and the "After your answer" sentence,
 * and one question per park kind. The table is a total `Record` over the generated park kinds,
 * so a kind the API gains fails `tsc` here until it has words. No choice is a default: the
 * offered cards are `admitted_signals` as read, and none is preselected.
 */
import { acceptLine } from './accept';
import { rejectHint } from './checkpoint';
import type { ParkKind } from './detail';
import type { SignalKind } from './signals';
import {
  SKIP_EPIC_LABEL,
  SKIP_STEP_LABEL,
  SKIP_STORY_LABEL,
  skipEpicConfirmLine,
  skipStepConfirmLine,
  skipStoryConfirmLine,
} from './skip';

/** The signals a request offers as cards, in display order. Pause, start, terminal and
 * session signals stay with the state block, the command block and the session panel. */
export const REQUEST_KINDS = [
  'answer',
  'continue',
  'retry',
  'budget_raise',
  'skip_step',
  'skip_story',
  'skip_epic',
  'cancel',
] as const satisfies readonly SignalKind[];

export type ChoiceKind = (typeof REQUEST_KINDS)[number];

/** What the copy may name, read off the detail by `request.ts::requestVars`. */
export interface CopyVars {
  /** The parked row's label, else its path. */
  step: string;
  /** The parked row's path, or `null` when the detail names none. */
  path: string | null;
  /** The attempt that stopped. */
  attempt: number;
  /** The attempt a resume starts. */
  next: number;
  /** The current story id, `''` when the detail names none. */
  story: string;
  /** The 1-based epic number. */
  epic: number;
}

export interface ChoiceCopy {
  label: string;
  causes: string;
  after: string;
}

type Line = string | ((vars: CopyVars, park: ParkKind | null) => string);

interface ChoiceText {
  label: Line;
  causes: Line;
  after: Line;
}

export interface ParkCopy {
  asked: string;
  choices: Partial<Record<ChoiceKind, Partial<ChoiceText>>>;
}

export const DEFAULT_CHOICE: Record<ChoiceKind, ChoiceText> = {
  answer: {
    label: 'Answer',
    causes: 'Your note is the answer; {step} runs again with it as attempt {next}.',
    after: '{step} runs again with your answer',
  },
  continue: {
    label: 'Continue',
    causes: '{step} is taken as it is and the run goes on.',
    after: 'the run goes on after {step}',
  },
  retry: {
    label: 'Retry {step}',
    causes: '{step} runs again as attempt {next}; a note replaces the template’s retry prompt.',
    after: '{step} runs again as attempt {next}',
  },
  budget_raise: {
    label: 'Raise budget',
    causes:
      'The run’s budget becomes the figure you enter; the run goes on from {step}, or stays at its stop when {step} still waits on you.',
    after: 'the run goes on from {step} under the new budget, unless {step} still waits on you',
  },
  skip_step: {
    label: SKIP_STEP_LABEL,
    causes: (v) => skipStepConfirmLine(v.path),
    after: 'the run goes on after {step}',
  },
  skip_story: {
    label: SKIP_STORY_LABEL,
    causes: (v) => skipStoryConfirmLine(v.story),
    after: '{story} is marked skipped and the next story starts',
  },
  skip_epic: {
    label: SKIP_EPIC_LABEL,
    causes: (v, park) => skipEpicConfirmLine(v.epic, park === 'push_rejected'),
    after: '{epic} is marked skipped and the next epic starts',
  },
  cancel: {
    label: 'Stop the run',
    causes:
      'The run ends as cancelled; its worktrees are removed, and a branch it created and never pushed is deleted.',
    after:
      'the run ends as cancelled; its worktrees are removed and an unpushed branch it created is deleted',
  },
};

const ANOTHER_WAY = 'or choose another way on?';

export const REQUEST_COPY: Record<ParkKind, ParkCopy> = {
  blocked: {
    asked: `The agent stopped on {step} with a question. Answer it, ${ANOTHER_WAY}`,
    choices: {},
  },
  checkpoint: {
    asked: '{step} reached a checkpoint. Accept it and go on?',
    choices: {
      continue: {
        label: 'Accept',
        causes: '{step} is accepted as it stands and the run goes on.',
      },
      answer: {
        label: 'Reject and re-plan',
        causes: (v) => `${rejectHint({ storyId: v.story, attempt: v.attempt })}.`,
        after: '{story} is planned again with your note as its reason',
      },
    },
  },
  verify_failed: {
    asked: `Verification failed on {step}. Retry it, ${ANOTHER_WAY}`,
    choices: {},
  },
  budget: {
    asked: 'The run reached its budget. Raise it to go on?',
    choices: {},
  },
  timeout: {
    asked: `{step} ran past its time limit. Retry it, ${ANOTHER_WAY}`,
    choices: {},
  },
  push_rejected: {
    asked: `The remote refused the push of {step}. Retry it, ${ANOTHER_WAY}`,
    choices: {
      retry: { causes: 'Resolve on the remote, then retry: retry fetches first.' },
    },
  },
  protected_path: {
    asked: '{step} changed protected files. Accept the changes?',
    choices: {
      continue: {
        label: 'Accept changes',
        causes: (v) => `${acceptLine(v.story)}.`,
        after: 'the check of {step} resumes on the same tree',
      },
    },
  },
  misconfigured: {
    asked: `{step} cannot run as configured. Fix it and retry, ${ANOTHER_WAY}`,
    choices: {},
  },
  plan_stale: {
    asked: 'The plan’s file changed on the branch after the run planned it. Go on with this plan?',
    choices: {},
  },
  internal: {
    asked: `The orchestrator failed inside {step}. Retry it, ${ANOTHER_WAY}`,
    choices: {},
  },
  dependency: {
    asked: `{step} depends on work that is not ready. Retry it, ${ANOTHER_WAY}`,
    choices: {},
  },
  merge_conflict: {
    asked: `Merging {step} met a conflict. Resolve it and retry, ${ANOTHER_WAY}`,
    choices: {},
  },
  paused: {
    asked: 'The run is paused before {step}. Resume it?',
    choices: {
      continue: {
        label: 'Resume',
        causes: 'The run resumes at {step}.',
        after: 'the run resumes at {step}',
      },
    },
  },
  conversation: {
    asked: '{step} waits on your reply in the conversation.',
    choices: {},
  },
};

const UNKNOWN_PARK_ASKED = 'The run stopped on {step}. How should it go on?';

/** `{step}`, `{next}`, `{story}` and `{epic}` filled; a story or epic is named with its noun,
 * and a story the detail does not name reads "this story". */
export function fillCopy(text: string, vars: CopyVars): string {
  return text
    .replaceAll('{step}', vars.step)
    .replaceAll('{next}', String(vars.next))
    .replaceAll('{story}', vars.story ? `story ${vars.story}` : 'this story')
    .replaceAll('{epic}', `epic ${vars.epic}`);
}

function resolve(line: Line, vars: CopyVars, park: ParkKind | null): string {
  return typeof line === 'function' ? line(vars, park) : fillCopy(line, vars);
}

/** One card's words: the park kind's override where it has one, the default otherwise. */
export function choiceCopy(park: ParkKind | null, kind: ChoiceKind, vars: CopyVars): ChoiceCopy {
  const over = park ? REQUEST_COPY[park].choices[kind] : undefined;
  const base = DEFAULT_CHOICE[kind];
  return {
    label: resolve(over?.label ?? base.label, vars, park),
    causes: resolve(over?.causes ?? base.causes, vars, park),
    after: resolve(over?.after ?? base.after, vars, park),
  };
}

/** The request's question, one sentence. */
export function askedLine(park: ParkKind | null, vars: CopyVars): string {
  return fillCopy(park ? REQUEST_COPY[park].asked : UNKNOWN_PARK_ASKED, vars);
}
