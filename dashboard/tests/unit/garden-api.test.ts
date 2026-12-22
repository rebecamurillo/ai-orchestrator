/**
 * The store's only way to Garden's own routes (story 2.5 AC10; G-1): relative same-origin
 * calls, 401 as the end of the Garden session, any other failure as a `garden` failure.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { listInstances, readInstanceRoute } from '../../src/lib/garden-api';

const STORE_SOURCE = fileURLToPath(new URL('../../src/stores/instances.ts', import.meta.url));

function answer(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const READ = {
  instance_id: 'a/b',
  outcome: 'connected',
  version: '1.0.0-beta.14',
  overview: null,
  checked_at: '2026-12-22T10:00:00Z',
  failure: null,
};

describe('garden api', () => {
  it('reads one instance through Garden’s read route, same origin', async () => {
    const fetch = answer(200, READ);
    vi.stubGlobal('fetch', fetch);
    expect(await readInstanceRoute('a/b')).toEqual({ kind: 'ok', body: READ });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/instances/a%2Fb/read');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
    expect(init.cache).toBe('no-store');
  });

  it('lists the registry through Garden’s own route', async () => {
    const items = [
      { id: 'x', name: 'n', api_url: 'http://a', web_url: 'http://w', has_token: true },
    ];
    const fetch = answer(200, items);
    vi.stubGlobal('fetch', fetch);
    expect(await listInstances()).toEqual({ kind: 'ok', body: items });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/instances');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
  });

  it('reports a 401 as the end of the Garden session', async () => {
    vi.stubGlobal('fetch', answer(401, {}));
    expect(await readInstanceRoute('x')).toEqual({ kind: 'session_ended' });
    expect(await listInstances()).toEqual({ kind: 'session_ended' });
  });

  it('reports any other answer as a garden status failure', async () => {
    vi.stubGlobal('fetch', answer(503, {}));
    expect(await readInstanceRoute('x')).toEqual({
      kind: 'failed',
      failure: { call: 'garden', kind: 'status', status: 503 },
    });
    vi.stubGlobal('fetch', answer(404, {}));
    expect(await listInstances()).toEqual({
      kind: 'failed',
      failure: { call: 'garden', kind: 'status', status: 404 },
    });
  });

  it('reports a network error or an unreadable body as no answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network');
      }),
    );
    const noAnswer = {
      kind: 'failed',
      failure: { call: 'garden', kind: 'no_answer', status: null },
    };
    expect(await readInstanceRoute('x')).toEqual(noAnswer);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not json', { status: 200 })),
    );
    expect(await listInstances()).toEqual(noAnswer);
  });

  it('is the only way the store reaches Garden: the store source has no fetch', () => {
    expect(readFileSync(STORE_SOURCE, 'utf8')).not.toMatch(/\bfetch\b/);
  });
});
