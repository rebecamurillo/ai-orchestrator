/**
 * The store's only way to Garden's own routes (story 2.5 AC10; G-1): relative same-origin
 * calls, 401 as the end of the Garden session, any other failure as a `garden` failure.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createInstance,
  listInstances,
  readInstanceRoute,
  removeInstance,
  updateInstance,
} from '../../src/lib/garden-api';

const STORE_SOURCE = fileURLToPath(new URL('../../src/stores/instances.ts', import.meta.url));
const ISLAND_SOURCE = fileURLToPath(
  new URL('../../src/islands/InstancesPage.tsx', import.meta.url),
);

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

// story 2.6 (2026-12-22): the registry writes join `src/lib/garden-api.ts` (gate carry-over C51)
describe('registry_writes', () => {
  const FIELDS = {
    name: 'client-south',
    api_url: 'http://127.0.0.1:8040',
    web_url: 'http://127.0.0.1:4351',
    token: 'unit-placeholder-read-token',
  };
  const SAVED = {
    instance: {
      id: 'a/b',
      name: 'client-south',
      api_url: FIELDS.api_url,
      web_url: FIELDS.web_url,
      has_token: true,
    },
    read: READ,
  };

  function call(fetch: ReturnType<typeof vi.fn>, at = 0): [string, RequestInit] {
    return fetch.mock.calls[at] as unknown as [string, RequestInit];
  }

  it('creates through POST /api/instances with a JSON body, same origin', async () => {
    const fetch = answer(201, SAVED);
    vi.stubGlobal('fetch', fetch);
    expect(await createInstance(FIELDS)).toEqual({ kind: 'ok', body: SAVED });
    const [url, init] = call(fetch);
    expect(url).toBe('/api/instances');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.cache).toBe('no-store');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual(FIELDS);
  });

  it('updates through PUT /api/instances/{id}, with the token when one is pasted', async () => {
    const fetch = answer(200, SAVED);
    vi.stubGlobal('fetch', fetch);
    expect(await updateInstance('a/b', FIELDS)).toEqual({ kind: 'ok', body: SAVED });
    const [url, init] = call(fetch);
    expect(url).toBe('/api/instances/a%2Fb');
    expect(init.method).toBe('PUT');
    expect(init.credentials).toBe('same-origin');
    expect(init.cache).toBe('no-store');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual(FIELDS);
  });

  it('sends no token key in a PUT whose token is empty', async () => {
    const fetch = answer(200, SAVED);
    vi.stubGlobal('fetch', fetch);
    await updateInstance('x', { ...FIELDS, token: '  ' });
    const body = JSON.parse(call(fetch)[1].body as string) as Record<string, unknown>;
    expect(body).toEqual({ name: FIELDS.name, api_url: FIELDS.api_url, web_url: FIELDS.web_url });
    expect('token' in body).toBe(false);
  });

  it('removes through DELETE /api/instances/{id}; a 204 is ok with no body', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    expect(await removeInstance('a/b')).toEqual({ kind: 'ok', body: null });
    const [url, init] = call(fetch);
    expect(url).toBe('/api/instances/a%2Fb');
    expect(init.method).toBe('DELETE');
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBeUndefined();
  });

  it('reports a 4xx carrying a field and a message as refused', async () => {
    const refusal = {
      field: 'token',
      message: 'This token can change the instance. Use its read-only token.',
    };
    vi.stubGlobal('fetch', answer(422, { ...refusal, read: READ }));
    expect(await createInstance(FIELDS)).toEqual({ kind: 'refused', ...refusal });
    vi.stubGlobal('fetch', answer(400, { field: 'body', message: 'Send a JSON object.' }));
    expect(await updateInstance('x', FIELDS)).toEqual({
      kind: 'refused',
      field: 'body',
      message: 'Send a JSON object.',
    });
  });

  it('reports a 401 as the end of the Garden session', async () => {
    vi.stubGlobal('fetch', answer(401, {}));
    expect(await createInstance(FIELDS)).toEqual({ kind: 'session_ended' });
    expect(await updateInstance('x', FIELDS)).toEqual({ kind: 'session_ended' });
    expect(await removeInstance('x')).toEqual({ kind: 'session_ended' });
  });

  it('reports any other answer as a garden status failure', async () => {
    vi.stubGlobal('fetch', answer(404, { title: 'instance not found' }));
    const notFound = { kind: 'failed', failure: { call: 'garden', kind: 'status', status: 404 } };
    expect(await updateInstance('x', FIELDS)).toEqual(notFound);
    expect(await removeInstance('x')).toEqual(notFound);
    vi.stubGlobal('fetch', answer(500, { title: 'registry unreadable' }));
    expect(await createInstance(FIELDS)).toEqual({
      kind: 'failed',
      failure: { call: 'garden', kind: 'status', status: 500 },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not json', { status: 422 })),
    );
    expect(await createInstance(FIELDS)).toEqual({
      kind: 'failed',
      failure: { call: 'garden', kind: 'status', status: 422 },
    });
  });

  it('reports a network error or an unreadable body as no answer', async () => {
    const noAnswer = {
      kind: 'failed',
      failure: { call: 'garden', kind: 'no_answer', status: null },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network');
      }),
    );
    expect(await removeInstance('x')).toEqual(noAnswer);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not json', { status: 201 })),
    );
    expect(await createInstance(FIELDS)).toEqual(noAnswer);
  });

  it('is the only way the island writes: no fetch, and a registry refresh after writes', () => {
    const source = readFileSync(ISLAND_SOURCE, 'utf8');
    expect(source).not.toMatch(/\bfetch\b/);
    expect(source).toMatch(/\brefreshRegistry\b/);
    for (const write of ['createInstance', 'updateInstance', 'removeInstance']) {
      expect(source).toContain(write);
    }
  });
});
