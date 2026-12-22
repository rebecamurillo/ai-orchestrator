/**
 * The cause line of a sign (§ 14 A-7): which call decided, and what it answered. Pure and
 * total over every `(call, kind)` pair.
 */
import type { Failure } from './read-result';

const PATHS = { healthz: '/healthz', overview: '/api/v1/overview' } as const;

function gardenLine(failure: Failure): string {
  switch (failure.kind) {
    case 'unreadable':
      return 'Garden cannot decrypt the token saved for this instance. Paste it again in Instances.';
    case 'no_answer':
      return 'Garden’s own read of this instance got no answer';
    case 'status':
      if (failure.status !== null) {
        return `Garden’s own read of this instance failed — ${failure.status}`;
      }
      return 'Garden’s own read of this instance failed';
    default:
      return 'Garden’s own read of this instance failed';
  }
}

export function causeLine(api_url: string, failure: Failure): string {
  if (failure.call === 'garden') return gardenLine(failure);
  const head = `GET ${api_url}${PATHS[failure.call]} — `;
  const status = failure.status === null ? '' : `${failure.status}, `;
  switch (failure.kind) {
    case 'timeout':
      return `${head}no answer in 5 s`;
    case 'no_answer':
      return `${head}no answer`;
    case 'redirect':
      return `${head}${status}redirect not followed`;
    case 'status':
      return failure.status === null ? `${head}failed` : `${head}${failure.status}`;
    case 'unreadable':
      return `${head}${status}answer not readable`;
  }
}
