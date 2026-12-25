/**
 * The instance client (story 2.3 AC15, AC16; G-1, G-5): exactly three GET URLs, each with
 * `redirect: "manual"` and a 5 s timeout, the bearer only on the overview and the ping.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  TIMEOUT_MS,
  healthz,
  instanceClient,
  overview,
  ping,
  probe,
  readInstance,
} from '../../src/instances/client';

const API = 'http://127.0.0.1:8010';
const TOKEN = 'unit-read-token';
const AT = new Date('2026-12-22T10:00:00.000Z');
const OVERVIEW = {
  overview_contract: 1,
  instance: { name: 'unit' },
  projects: [],
  initiatives: [],
  runs: [],
  read_at: AT.toISOString(),
};

type Seen = { url: string; method: string; redirect: string; bearer: string | null };

let seen: Seen[];
let timeout: ReturnType<typeof vi.spyOn>;

function stubFetch(answer: (url: URL) => Response | Promise<Response>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      seen.push({
        url: request.url,
        method: request.method,
        redirect: request.redirect,
        bearer: request.headers.get('authorization'),
      });
      return answer(new URL(request.url));
    }),
  );
}

function healthy(url: URL): Response {
  if (url.pathname === '/healthz') return Response.json({ status: 'ok', version: '1.0.0-beta.14' });
  if (url.pathname === '/api/v1/overview') return Response.json(OVERVIEW);
  return Response.json({ detail: 'forbidden' }, { status: 403 });
}

beforeEach(() => {
  seen = [];
  timeout = vi.spyOn(AbortSignal, 'timeout');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function expectEveryRequestBounded() {
  expect(seen.length).toBeGreaterThan(0);
  for (const request of seen) expect(request.redirect).toBe('manual');
  expect(timeout).toHaveBeenCalledTimes(seen.length);
  for (const [ms] of timeout.mock.calls) expect(ms).toBe(5000);
}

describe('the three calls', () => {
  it('waits 5 s at most', () => {
    expect(TIMEOUT_MS).toBe(5000);
  });

  it('healthz sends GET {api}/healthz with no bearer', async () => {
    stubFetch(healthy);

    expect(await healthz(API)).toEqual({
      kind: 'answered',
      status: 200,
      redirected: false,
      body: { status: 'ok', version: '1.0.0-beta.14' },
    });
    expect(seen).toEqual([
      { url: `${API}/healthz`, method: 'GET', redirect: 'manual', bearer: null },
    ]);
    expectEveryRequestBounded();
  });

  it('overview sends GET {api}/api/v1/overview with the bearer', async () => {
    stubFetch(healthy);

    const result = await overview(API, TOKEN);

    expect(result).toMatchObject({ kind: 'answered', status: 200, body: OVERVIEW });
    expect(seen).toEqual([
      {
        url: `${API}/api/v1/overview`,
        method: 'GET',
        redirect: 'manual',
        bearer: `Bearer ${TOKEN}`,
      },
    ]);
    expectEveryRequestBounded();
  });

  it('ping sends GET {api}/api/v1/ping with the bearer', async () => {
    stubFetch(healthy);

    expect(await ping(API, TOKEN)).toMatchObject({ kind: 'answered', status: 403 });
    expect(seen).toEqual([
      { url: `${API}/api/v1/ping`, method: 'GET', redirect: 'manual', bearer: `Bearer ${TOKEN}` },
    ]);
    expectEveryRequestBounded();
  });

  it('keeps a path prefix of the api_url', async () => {
    stubFetch(healthy);

    await healthz('https://h.example/orchestrator');

    expect(seen.map((request) => request.url)).toEqual(['https://h.example/orchestrator/healthz']);
  });

  it('tells a timeout from no answer by the error name', async () => {
    stubFetch(() => Promise.reject(new DOMException('t', 'TimeoutError')));
    expect(await healthz(API)).toEqual({ kind: 'timeout' });

    stubFetch(() => Promise.reject(new DOMException('a', 'AbortError')));
    expect(await overview(API, TOKEN)).toEqual({ kind: 'timeout' });

    stubFetch(() => Promise.reject(new TypeError('fetch failed')));
    expect(await ping(API, TOKEN)).toEqual({ kind: 'no_answer' });
  });

  it('marks a 3xx as redirected and does not follow it', async () => {
    stubFetch(
      () => new Response(null, { status: 302, headers: { Location: 'http://elsewhere.example/' } }),
    );

    expect(await healthz(API)).toMatchObject({ kind: 'answered', status: 302, redirected: true });
    expect(seen).toHaveLength(1);
  });

  it('keeps the status of a 2xx whose body does not parse', async () => {
    stubFetch(() => new Response('<html>not json</html>', { status: 200 }));

    const result = await healthz(API);

    expect(result).toMatchObject({ kind: 'answered', status: 200, redirected: false });
    expect(result.kind === 'answered' && typeof result.body).toBe('symbol');
  });

  it('treats an empty 2xx body as unreadable', async () => {
    stubFetch(() => new Response(null, { status: 204 }));

    const result = await healthz(API);

    expect(result).toMatchObject({ kind: 'answered', status: 204 });
    expect(result.kind === 'answered' && typeof result.body).toBe('symbol');
  });
});

describe('readInstance', () => {
  it('reads healthz then the overview and classifies', async () => {
    stubFetch(healthy);

    const result = await readInstance('id-1', API, TOKEN, () => AT);

    expect(result).toEqual({
      instance_id: 'id-1',
      outcome: 'connected',
      version: '1.0.0-beta.14',
      overview: OVERVIEW,
      checked_at: AT.toISOString(),
      failure: null,
    });
    expect(seen.map((request) => [request.url, request.bearer])).toEqual([
      [`${API}/healthz`, null],
      [`${API}/api/v1/overview`, `Bearer ${TOKEN}`],
    ]);
    expectEveryRequestBounded();
  });

  it('skips the overview when healthz did not answer', async () => {
    stubFetch((url) =>
      url.pathname === '/healthz' ? Promise.reject(new TypeError('fetch failed')) : healthy(url),
    );

    const result = await readInstance('id-1', API, TOKEN);

    expect(result.outcome).toBe('not_answering');
    expect(result.failure).toEqual({ call: 'healthz', kind: 'no_answer', status: null });
    expect(seen.map((request) => request.url)).toEqual([`${API}/healthz`]);
    expect(Number.isNaN(Date.parse(result.checked_at))).toBe(false);
  });

  it('skips the overview when healthz answered unreadable', async () => {
    stubFetch((url) =>
      url.pathname === '/healthz' ? new Response('nope', { status: 200 }) : healthy(url),
    );

    const result = await readInstance('id-1', API, TOKEN, () => AT);

    expect(result.failure).toEqual({ call: 'healthz', kind: 'unreadable', status: 200 });
    expect(seen.map((request) => request.url)).toEqual([`${API}/healthz`]);
  });

  it('reports a refused token as received', async () => {
    stubFetch((url) =>
      url.pathname === '/api/v1/overview' ? Response.json({}, { status: 401 }) : healthy(url),
    );

    const result = await readInstance('id-1', API, TOKEN, () => AT);

    expect(result.outcome).toBe('token_refused');
    expect(result.failure).toEqual({ call: 'overview', kind: 'status', status: 401 });
  });
});

describe('probe', () => {
  it.each([200, 403, 500])('returns the ping status %i', async (status) => {
    stubFetch(() => new Response(null, { status }));

    expect(await probe(API, TOKEN)).toEqual({ status });
    expect(seen).toEqual([
      { url: `${API}/api/v1/ping`, method: 'GET', redirect: 'manual', bearer: `Bearer ${TOKEN}` },
    ]);
    expectEveryRequestBounded();
  });

  it('returns the failure kind', async () => {
    stubFetch(() => new Response(null, { status: 307, headers: { Location: '/elsewhere' } }));
    expect(await probe(API, TOKEN)).toEqual({ failure: 'redirect' });

    stubFetch(() => Promise.reject(new DOMException('t', 'TimeoutError')));
    expect(await probe(API, TOKEN)).toEqual({ failure: 'timeout' });

    stubFetch(() => Promise.reject(new TypeError('fetch failed')));
    expect(await probe(API, TOKEN)).toEqual({ failure: 'no_answer' });
  });

  it('is what instanceClient exposes, with readInstance', () => {
    expect(instanceClient.probe).toBe(probe);
    expect(instanceClient.readInstance).toBe(readInstance);
  });
});

describe('only_gets', () => {
  it('sends GET and nothing else from every entry point', async () => {
    stubFetch(healthy);

    await healthz(API);
    await overview(API, TOKEN);
    await ping(API, TOKEN);
    await readInstance('id-1', API, TOKEN);
    await probe(API, TOKEN);
    await instanceClient.readInstance('id-1', API, TOKEN);
    await instanceClient.probe(API, TOKEN);

    // 1 + 1 + 1 + 2 + 1 + 2 + 1
    expect(seen.length).toBe(9);
    expect(new Set(seen.map((request) => request.method))).toEqual(new Set(['GET']));
    expect(new Set(seen.map((request) => new URL(request.url).pathname))).toEqual(
      new Set(['/healthz', '/api/v1/overview', '/api/v1/ping']),
    );
    expectEveryRequestBounded();
  });
});
