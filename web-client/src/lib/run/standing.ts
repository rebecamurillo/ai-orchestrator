/**
 * Standing rules (issue #99): the answers the operator kept for the rest of the Run, read off
 * the detail, and the bodies that keep and revoke one. A standing answer is an `answer` with
 * `payload.standing: true`; the backend keeps its text and sends it to every later agent step.
 * `revoke_rule` is offered by `admitted_signals` while the Run holds a rule, and the screen
 * renders it beside each rule rather than as a stop choice.
 */
import type { components } from '../../api/schema';
import type { RunDetailOut } from './detail';
import type { SignalIn } from './signals';

export type StandingRuleOut = components['schemas']['StandingRuleOut'];

export const REVOKE_RULE = 'revoke_rule';
export const STANDING_HEADING = 'Standing rules';
export const STANDING_NOTE = 'Sent to every later agent step of this run, after its own prompt.';
export const KEEP_STANDING_LABEL = 'Keep as a standing rule for the rest of this run';
export const REVOKE_LABEL = 'Revoke';

/** The Run's rules, oldest first; `[]` for a response that predates the field. */
export function standingRules(detail: RunDetailOut): StandingRuleOut[] {
  return detail.run.standing_rules ?? [];
}

/** Whether the Run admits a revoke now: the server's list decides, never the screen. */
export function canRevoke(detail: RunDetailOut): boolean {
  return (detail.admitted_signals as readonly string[]).includes(REVOKE_RULE);
}

/** `POST /runs/{id}/signals`'s body that removes one rule. */
export function revokeRuleBody(ruleId: string): SignalIn {
  return { kind: REVOKE_RULE, payload: { rule_id: ruleId } };
}

/** An answer body, marked standing when the operator ticked the box; unchanged otherwise. */
export function withStanding(body: SignalIn, standing: boolean): SignalIn {
  if (!standing || body.kind !== 'answer') return body;
  return { ...body, payload: { ...(body.payload ?? {}), standing: true } };
}
