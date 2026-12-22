/**
 * The classifier (G-5, § 14 A-7): from the answers of `/healthz` and the overview to one
 * `ReadResult`. Pure; the instance client produces its input.
 */
import type { Failure, OverviewOut, ReadResult } from './read-result';

/** The body of an answer whose text did not parse as JSON. */
export const UNREADABLE: unique symbol = Symbol('unreadable');

export type CallResult =
  | { kind: 'answered'; status: number; redirected: boolean; body: unknown }
  | { kind: 'timeout' }
  | { kind: 'no_answer' };

type Answered = Extract<CallResult, { kind: 'answered' }>;

function isObject(body: unknown): body is Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body);
}

function isHealth(body: unknown): body is { status: string; version: string } {
  return isObject(body) && typeof body.status === 'string' && typeof body.version === 'string';
}

function isOverview(body: unknown): body is OverviewOut {
  if (!isObject(body)) return false;
  const contract = body.overview_contract;
  return typeof contract === 'number' && Number.isInteger(contract) && contract >= 1;
}

const isSuccess = (result: Answered) => result.status >= 200 && result.status < 300;

/** True when `/healthz` answered 2xx with string `status` and `version`: the overview may follow. */
export function healthAnswered(result: CallResult): boolean {
  return (
    result.kind === 'answered' && !result.redirected && isSuccess(result) && isHealth(result.body)
  );
}

/** The failure of a call that did not answer, was redirected, or answered other than 2xx. */
function callFailure(call: Failure['call'], result: CallResult): Failure | null {
  if (result.kind !== 'answered') return { call, kind: result.kind, status: null };
  // an opaque redirect carries status 0, which is no status at all
  if (result.redirected) return { call, kind: 'redirect', status: result.status || null };
  if (!isSuccess(result)) return { call, kind: 'status', status: result.status };
  return null;
}

export function classify(
  instance_id: string,
  healthz: CallResult,
  overview: CallResult | null,
  checked_at: string,
): ReadResult {
  const base = { instance_id, checked_at, overview: null };

  const healthFailure = callFailure('healthz', healthz);
  if (healthFailure !== null || healthz.kind !== 'answered' || !isHealth(healthz.body)) {
    const failure = healthFailure ?? {
      call: 'healthz' as const,
      kind: 'unreadable' as const,
      status: (healthz as Answered).status,
    };
    return { ...base, outcome: 'not_answering', version: null, failure };
  }
  const version = healthz.body.version;

  const answer: CallResult = overview ?? { kind: 'no_answer' };
  if (answer.kind === 'answered' && !answer.redirected) {
    const status = answer.status;
    if (status === 404) {
      return {
        ...base,
        outcome: 'too_old',
        version,
        failure: { call: 'overview', kind: 'status', status },
      };
    }
    if (status === 401 || status === 403) {
      return {
        ...base,
        outcome: 'token_refused',
        version,
        failure: { call: 'overview', kind: 'status', status },
      };
    }
    if (isSuccess(answer) && isOverview(answer.body)) {
      return { ...base, outcome: 'connected', version, overview: answer.body, failure: null };
    }
  }
  const failure = callFailure('overview', answer) ?? {
    call: 'overview' as const,
    kind: 'unreadable' as const,
    status: (answer as Answered).status,
  };
  return { ...base, outcome: 'not_answering', version, failure };
}
