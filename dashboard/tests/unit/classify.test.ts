/**
 * The classifier (story 2.3 AC13; G-5, § 14 A-7): one case per row of the classification —
 * `/healthz` decides `not_answering`, then the overview decides the outcome.
 */
import { describe, expect, it } from 'vitest';

import { type CallResult, UNREADABLE, classify, healthAnswered } from '../../src/lib/classify';
import type { Failure, ReadResult } from '../../src/lib/read-result';

const ID = '01900000-0000-7000-8000-000000000001';
const AT = '2026-12-22T10:00:00.000Z';
const VERSION = '0.0.0+source';

function answered(status: number, body: unknown = UNREADABLE, redirected?: boolean): CallResult {
  return {
    kind: 'answered',
    status,
    redirected: redirected ?? (status >= 300 && status < 400),
    body,
  };
}

const TIMEOUT: CallResult = { kind: 'timeout' };
const NO_ANSWER: CallResult = { kind: 'no_answer' };
const HEALTHY = answered(200, { status: 'ok', version: VERSION });
const OVERVIEW = {
  overview_contract: 1,
  instance: { name: 'unit' },
  projects: [],
  initiatives: [],
  runs: [],
  read_at: AT,
};

function expectResult(
  result: ReadResult,
  expected: Omit<ReadResult, 'instance_id' | 'checked_at'>,
) {
  expect(result).toEqual({ instance_id: ID, checked_at: AT, ...expected });
}

describe('healthz decides not_answering', () => {
  it.each<[string, CallResult, Failure]>([
    ['no answer', NO_ANSWER, { call: 'healthz', kind: 'no_answer', status: null }],
    ['a timeout', TIMEOUT, { call: 'healthz', kind: 'timeout', status: null }],
    ['a 3xx', answered(302), { call: 'healthz', kind: 'redirect', status: 302 }],
    [
      'an opaque redirect',
      answered(0, UNREADABLE, true),
      { call: 'healthz', kind: 'redirect', status: null },
    ],
    ['a 500', answered(500), { call: 'healthz', kind: 'status', status: 500 }],
    [
      'a 404',
      answered(404, { status: 'ok', version: '1' }),
      { call: 'healthz', kind: 'status', status: 404 },
    ],
    ['an unparsable 200', answered(200), { call: 'healthz', kind: 'unreadable', status: 200 }],
    [
      'a 200 without version',
      answered(200, { status: 'ok' }),
      { call: 'healthz', kind: 'unreadable', status: 200 },
    ],
    [
      'a 200 with a numeric version',
      answered(200, { status: 'ok', version: 1 }),
      { call: 'healthz', kind: 'unreadable', status: 200 },
    ],
    [
      'a 200 without string status',
      answered(200, { status: true, version: '1' }),
      { call: 'healthz', kind: 'unreadable', status: 200 },
    ],
    [
      'a 200 holding a list',
      answered(200, []),
      { call: 'healthz', kind: 'unreadable', status: 200 },
    ],
    [
      'a 200 holding null',
      answered(200, null),
      { call: 'healthz', kind: 'unreadable', status: 200 },
    ],
  ])('%s', (_, healthz, failure) => {
    expectResult(classify(ID, healthz, answered(200, OVERVIEW), AT), {
      outcome: 'not_answering',
      version: null,
      overview: null,
      failure,
    });
  });
});

describe('the overview decides the outcome once /healthz answered', () => {
  it('404 is too_old, with the version as served', () => {
    expectResult(classify(ID, HEALTHY, answered(404), AT), {
      outcome: 'too_old',
      version: VERSION,
      overview: null,
      failure: { call: 'overview', kind: 'status', status: 404 },
    });
  });

  it.each([401, 403])('%i is token_refused, the status kept as received', (status) => {
    expectResult(classify(ID, HEALTHY, answered(status), AT), {
      outcome: 'token_refused',
      version: VERSION,
      overview: null,
      failure: { call: 'overview', kind: 'status', status },
    });
  });

  it('200 with overview_contract 1 is connected', () => {
    expectResult(classify(ID, HEALTHY, answered(200, OVERVIEW), AT), {
      outcome: 'connected',
      version: VERSION,
      overview: OVERVIEW as never,
      failure: null,
    });
  });

  it('200 with overview_contract 2 and unknown fields is connected, the fields kept', () => {
    const grown = { ...OVERVIEW, overview_contract: 2, weather: { sun: true } };

    const result = classify(ID, HEALTHY, answered(200, grown), AT);

    expect(result.outcome).toBe('connected');
    expect(result.overview).toEqual(grown);
    expect(result.failure).toBeNull();
  });

  it.each<[string, unknown]>([
    ['a missing contract', { ...OVERVIEW, overview_contract: undefined }],
    ['contract 0', { ...OVERVIEW, overview_contract: 0 }],
    ['a fractional contract', { ...OVERVIEW, overview_contract: 1.5 }],
    ['a string contract', { ...OVERVIEW, overview_contract: '1' }],
    ['an unparsable body', UNREADABLE],
    ['a list', [OVERVIEW]],
  ])('200 with %s is not_answering, unreadable', (_, body) => {
    expectResult(classify(ID, HEALTHY, answered(200, body), AT), {
      outcome: 'not_answering',
      version: VERSION,
      overview: null,
      failure: { call: 'overview', kind: 'unreadable', status: 200 },
    });
  });

  it.each<[string, CallResult | null, Failure]>([
    ['a timeout', TIMEOUT, { call: 'overview', kind: 'timeout', status: null }],
    ['no answer', NO_ANSWER, { call: 'overview', kind: 'no_answer', status: null }],
    ['no overview call', null, { call: 'overview', kind: 'no_answer', status: null }],
    ['a 3xx', answered(307), { call: 'overview', kind: 'redirect', status: 307 }],
    ['a 500', answered(500), { call: 'overview', kind: 'status', status: 500 }],
    ['a 502', answered(502), { call: 'overview', kind: 'status', status: 502 }],
  ])('%s is not_answering', (_, overview, failure) => {
    expectResult(classify(ID, HEALTHY, overview, AT), {
      outcome: 'not_answering',
      version: VERSION,
      overview: null,
      failure,
    });
  });
});

describe('healthAnswered', () => {
  it('is true only for a 2xx /healthz with string status and version', () => {
    expect(healthAnswered(HEALTHY)).toBe(true);
    expect(healthAnswered(answered(204, { status: 'ok', version: '1' }))).toBe(true);
    expect(healthAnswered(answered(200, { status: 'ok' }))).toBe(false);
    expect(healthAnswered(answered(302, { status: 'ok', version: '1' }))).toBe(false);
    expect(healthAnswered(answered(200, { status: 'ok', version: '1' }, true))).toBe(false);
    expect(healthAnswered(TIMEOUT)).toBe(false);
    expect(healthAnswered(NO_ANSWER)).toBe(false);
  });
});
