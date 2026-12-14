// @ts-check
/**
 * The `GET /initiatives/{id}/history` reply (ARCH-7) that `stub-backend.mjs` serves and
 * `tests/unit/stub-history-shape.test.ts` type-checks against the generated contract.
 *
 * Plain JS for the reason `projects-fixtures.mjs` gives; `@ts-check` makes `tsc` hold the
 * literals below to `InitiativeHistoryOut`.
 */

/** @typedef {import('../../src/api/schema').components['schemas']['InitiativeHistoryOut']} InitiativeHistoryOut */
/** @typedef {InitiativeHistoryOut['items'][number]} InitiativeHistoryItemOut */

const SPEC_RUN = '0193a000-0000-7000-8000-0000000000c1';
const BUILD_RUN = '0193a000-0000-7000-8000-0000000000c4';
const DEFAULT_LIMIT = 50;

/** @type {InitiativeHistoryItemOut[]} newest first */
const ITEMS = [
  {
    id: '0193a000-0000-7000-8000-0000000000f4',
    at: '2026-11-23T10:15:00Z',
    path: 'steps[1]',
    event: 'blocked',
    actor: 'machine',
    text: 'The agent stopped: verification failed on story 2.',
    attempt_n: 1,
    mode: null,
    run_id: BUILD_RUN,
    round: 1,
    workflow: 2,
    workflow_name: 'build',
  },
  {
    id: '0193a000-0000-7000-8000-0000000000f3',
    at: '2026-11-23T09:00:00Z',
    path: null,
    event: 'start',
    actor: 'operator',
    text: 'Started build.',
    attempt_n: null,
    mode: null,
    run_id: BUILD_RUN,
    round: 1,
    workflow: 2,
    workflow_name: 'build',
  },
  {
    id: '0193a000-0000-7000-8000-0000000000f2',
    at: '2026-11-22T21:30:00Z',
    path: 'steps[1]',
    event: 'answer',
    actor: 'operator',
    text: 'Answered the ux step.',
    attempt_n: 3,
    mode: 'session',
    run_id: SPEC_RUN,
    round: 2,
    workflow: 1,
    workflow_name: 'spec',
  },
  {
    id: '0193a000-0000-7000-8000-0000000000f1',
    at: '2026-11-22T20:00:00Z',
    path: null,
    event: 'start',
    actor: 'operator',
    text: 'Started spec.',
    attempt_n: null,
    mode: null,
    run_id: SPEC_RUN,
    round: 1,
    workflow: 1,
    workflow_name: 'spec',
  },
];

/**
 * One page of the stub initiative's history, windowed by `limit` and `cursor` (the index the
 * previous page stopped at, opaque to callers). The same items answer for every initiative id.
 *
 * @param {string} _initiativeId
 * @param {URLSearchParams} searchParams
 * @returns {InitiativeHistoryOut}
 */
export function historyPage(_initiativeId, searchParams) {
  const limit = Number(searchParams.get('limit') ?? DEFAULT_LIMIT);
  const start = Number(searchParams.get('cursor') ?? 0);
  const end = start + limit;
  return {
    items: ITEMS.slice(start, end),
    next_cursor: end < ITEMS.length ? String(end) : null,
    total: ITEMS.length,
  };
}
