/**
 * The signs' cause line (story 2.3 AC14; § 14 A-7): built from the failure, total over every
 * call and kind.
 */
import { describe, expect, it } from 'vitest';

import { causeLine } from '../../src/lib/cause';
import type { Failure } from '../../src/lib/read-result';

const API = 'http://127.0.0.1:8010';

describe('causeLine for an instance call', () => {
  it.each<[Failure, string]>([
    [{ call: 'healthz', kind: 'timeout', status: null }, `GET ${API}/healthz — no answer in 5 s`],
    [{ call: 'healthz', kind: 'no_answer', status: null }, `GET ${API}/healthz — no answer`],
    [
      { call: 'healthz', kind: 'redirect', status: 302 },
      `GET ${API}/healthz — 302, redirect not followed`,
    ],
    [
      { call: 'healthz', kind: 'redirect', status: null },
      `GET ${API}/healthz — redirect not followed`,
    ],
    [{ call: 'healthz', kind: 'status', status: 500 }, `GET ${API}/healthz — 500`],
    [
      { call: 'healthz', kind: 'unreadable', status: 200 },
      `GET ${API}/healthz — 200, answer not readable`,
    ],
    [
      { call: 'overview', kind: 'timeout', status: null },
      `GET ${API}/api/v1/overview — no answer in 5 s`,
    ],
    [
      { call: 'overview', kind: 'no_answer', status: null },
      `GET ${API}/api/v1/overview — no answer`,
    ],
    [
      { call: 'overview', kind: 'redirect', status: 301 },
      `GET ${API}/api/v1/overview — 301, redirect not followed`,
    ],
    [{ call: 'overview', kind: 'status', status: 401 }, `GET ${API}/api/v1/overview — 401`],
    [{ call: 'overview', kind: 'status', status: 403 }, `GET ${API}/api/v1/overview — 403`],
    [{ call: 'overview', kind: 'status', status: 404 }, `GET ${API}/api/v1/overview — 404`],
    [
      { call: 'overview', kind: 'unreadable', status: 200 },
      `GET ${API}/api/v1/overview — 200, answer not readable`,
    ],
  ])('%j', (failure, line) => {
    expect(causeLine(API, failure)).toBe(line);
  });

  it('uses the api_url as given', () => {
    expect(causeLine('https://h/x', { call: 'healthz', kind: 'status', status: 503 })).toBe(
      'GET https://h/x/healthz — 503',
    );
  });
});

describe('causeLine for Garden’s own read', () => {
  it.each<[Failure, string]>([
    [
      { call: 'garden', kind: 'unreadable', status: null },
      'Garden cannot decrypt the token saved for this instance. Paste it again in Instances.',
    ],
    [
      { call: 'garden', kind: 'no_answer', status: null },
      'Garden’s own read of this instance got no answer',
    ],
    [
      { call: 'garden', kind: 'status', status: 500 },
      'Garden’s own read of this instance failed — 500',
    ],
    [
      { call: 'garden', kind: 'timeout', status: null },
      'Garden’s own read of this instance failed',
    ],
    [
      { call: 'garden', kind: 'redirect', status: 302 },
      'Garden’s own read of this instance failed',
    ],
  ])('%j', (failure, line) => {
    expect(causeLine(API, failure)).toBe(line);
  });
});

describe('total_over_failure', () => {
  const calls: Failure['call'][] = ['healthz', 'overview', 'garden'];
  const kinds: Failure['kind'][] = ['no_answer', 'timeout', 'redirect', 'status', 'unreadable'];
  const statuses = [null, 302, 404, 500];

  for (const call of calls) {
    for (const kind of kinds) {
      it.each(statuses)(`${call} ${kind} with status %j has a line`, (status) => {
        const line = causeLine(API, { call, kind, status });

        expect(typeof line).toBe('string');
        expect(line.trim()).not.toBe('');
        expect(line).not.toContain('null');
        expect(line).not.toContain('undefined');
      });
    }
  }
});
