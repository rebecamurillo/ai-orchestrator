/**
 * The workspace state block (EXPERIENCE § 5, UI-1): the initiative's state from
 * `initiativeState(detail.status)` alone, with the reason, next action and button of the
 * first fact that applies. The current run's block lends its lines only when its own state
 * agrees with the initiative's; the state itself is never taken from the run (hard rule 4).
 */
import { cancelledStateLine } from '../initiative/actions';
import { attentionSuffix, type InitiativeDetail } from '../initiative/page';
import { stopBanner, stopStateLine, type Banner } from '../initiative/stops';
import type { RunDetailOut } from '../run/detail';
import { stateBlock, type StateButton } from '../run/state-block';
import { initiativeState, runState, type StateName } from '../state-map';

export interface WorkspaceBlock {
  shown: StateName;
  prefix: string;
  reason: string;
  next: string | null;
  button: StateButton | null;
  prNumber?: number;
  prUrl?: string;
  stop: Banner | null;
}

export const CANCELLED_NEXT =
  'Its working copies were removed; a branch it never pushed was deleted, a pushed branch stays.';

/** The first stop over the current workflow and the later ones, so a later workflow's budget
 * stop is found before it has started. */
export function currentStop(detail: InitiativeDetail): Banner | null {
  const positions = detail.workflows
    .map((w) => w.position)
    .filter((p) => p >= detail.current_position)
    .sort((a, b) => a - b);
  for (const p of positions) {
    const banner = stopBanner(detail, p);
    if (banner) return banner;
  }
  return null;
}

export function workspaceBlock(
  detail: InitiativeDetail,
  run: RunDetailOut | null,
  now: Date,
): WorkspaceBlock {
  const shown = initiativeState(detail.status);
  const base = {
    shown,
    prefix: `workflow ${detail.current_position} of ${detail.workflow_count} · ${detail.workflow} — `,
    next: null,
    button: null,
    stop: null,
  };
  const stop = currentStop(detail);
  if (stop) return { ...base, reason: stop.head, next: stop.body, stop };
  if (detail.status === 'cancelled') {
    return { ...base, reason: cancelledStateLine(detail), next: CANCELLED_NEXT };
  }
  const line = stopStateLine(detail);
  if (line !== null) return { ...base, reason: line };
  if (run !== null && runState(run.run.status) === shown) {
    const b = stateBlock(run, now);
    return {
      ...base,
      reason: b.reason,
      next: b.next,
      button: b.button,
      ...(b.prUrl !== undefined ? { prNumber: b.prNumber, prUrl: b.prUrl } : {}),
    };
  }
  return {
    ...base,
    reason: detail.reason ? detail.reason : `${detail.step}${attentionSuffix(detail)}`,
  };
}
