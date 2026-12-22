/**
 * The registry routes (story 2.3 AC4–AC7, AC9, AC10; G-1, G-5 Registration, § 14 A-6) with the
 * real instance client against a stubbed `fetch`: a token is saved only after a connected read
 * and a ping answered 403, and never comes back out.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { open } from '../../src/lib/crypto';
import { registryPath } from '../../src/lib/registry';
import { createRegistryRoutes } from '../../src/lib/registry-routes';
import { SESSION_COOKIE, sign, tokenHash } from '../../src/lib/session';
import { createGuard } from '../../src/middleware';

const env = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  return {
    GARDEN_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'garden-pages-')),
    GARDEN_SECRET_KEY: Buffer.alloc(32, 2).toString('base64'),
    GARDEN_TOKEN: 'unit-placeholder-garden-token',
    GARDEN_SESSION_SECRET: 'unit-placeholder-garden-session-secret',
    GARDEN_PUBLIC_ORIGIN: undefined,
  };
});

vi.mock('astro:env/server', () => env);

const KEY = Buffer.alloc(32, 7);
const TOKEN = 'unit-read-token';
const NEW_TOKEN = 'unit-new-read-token';
const BASE = 'http://127.0.0.1:4380';
const API = 'http://127.0.0.1:8010';
const VERSION = '1.0.0-beta.14';
const OVERVIEW = {
  overview_contract: 1,
  instance: { name: 'unit' },
  projects: [],
  initiatives: [],
  runs: [],
  read_at: '2026-12-22T10:00:00Z',
};

type Instance = {
  healthz: 'ok' | 'down';
  overview: 200 | 401 | 403 | 404;
  ping: 200 | 403 | 500 | 'down';
};
type Seen = { path: string; host: string; bearer: string | null };

let instance: Instance;
let seen: Seen[];
let dataDir: string;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'garden-routes-'));
  instance = { healthz: 'ok', overview: 200, ping: 403 };
  seen = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      seen.push({
        path: url.pathname,
        host: url.host,
        bearer: request.headers.get('authorization'),
      });
      if (url.pathname === '/healthz') {
        if (instance.healthz === 'down') throw new TypeError('fetch failed');
        return Response.json({ status: 'ok', version: VERSION });
      }
      if (url.pathname === '/api/v1/overview') {
        return instance.overview === 200
          ? Response.json(OVERVIEW)
          : Response.json({ title: 'no' }, { status: instance.overview });
      }
      if (url.pathname === '/api/v1/ping') {
        if (instance.ping === 'down') throw new TypeError('fetch failed');
        return Response.json({}, { status: instance.ping });
      }
      return new Response(null, { status: 599 });
    }),
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(dataDir, { recursive: true, force: true });
});

function routes() {
  return createRegistryRoutes({ dataDir, key: KEY });
}

function ctx(method: string, body?: unknown, id?: string) {
  const url = id === undefined ? `${BASE}/api/instances` : `${BASE}/api/instances/${id}`;
  return {
    request: new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: BASE },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    params: { id },
  };
}

function fields(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Home lab',
    api_url: API,
    web_url: 'http://127.0.0.1:4396',
    token: TOKEN,
    ...overrides,
  };
}

const file = () => registryPath(dataDir);
const bytes = () => readFile(file());

async function saved() {
  return JSON.parse(await readFile(file(), 'utf8')) as Array<Record<string, string>>;
}

async function createOne(overrides: Record<string, unknown> = {}) {
  const response = await routes().create(ctx('POST', fields(overrides)));
  expect(response.status).toBe(201);
  const body = (await response.json()) as { instance: { id: string } };
  seen = [];
  return body.instance.id;
}

const bearers = (path: string) =>
  seen.filter((request) => request.path === path).map((request) => request.bearer);

describe('never_returns_a_token', () => {
  it('lists each entry with exactly the public keys', async () => {
    await createOne();
    await createOne({ name: 'Second', token: NEW_TOKEN });

    const response = await routes().list(ctx('GET'));
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const items = JSON.parse(text) as Array<Record<string, unknown>>;
    expect(items.map((item) => item.name)).toEqual(['Home lab', 'Second']);
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(['api_url', 'has_token', 'id', 'name', 'web_url']);
      expect(item.has_token).toBe(true);
    }
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(NEW_TOKEN);
    for (const entry of await saved()) expect(text).not.toContain(entry.token_enc);
    expect(text).not.toContain('token_enc');
  });

  it('answers a save without the token either', async () => {
    const response = await routes().create(ctx('POST', fields()));
    const text = await response.text();

    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('token_enc');
    const { instance: entry } = JSON.parse(text) as { instance: Record<string, unknown> };
    expect(Object.keys(entry).sort()).toEqual(['api_url', 'has_token', 'id', 'name', 'web_url']);
  });
});

describe('saves_only_a_checked_read_token', () => {
  it('answers 201 {instance, read} after a connected read and a ping answered 403', async () => {
    const response = await routes().create(ctx('POST', fields({ api_url: `${API}/` })));

    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = (await response.json()) as {
      instance: Record<string, unknown>;
      read: Record<string, unknown>;
    };
    expect(body.instance).toMatchObject({
      name: 'Home lab',
      api_url: API,
      web_url: 'http://127.0.0.1:4396',
      has_token: true,
    });
    expect(body.instance.id).toMatch(/^[0-9a-f-]{8}-[0-9a-f]{4}-7/);
    expect(body.read).toMatchObject({
      instance_id: body.instance.id,
      outcome: 'connected',
      version: VERSION,
      overview: OVERVIEW,
      failure: null,
    });
    expect(bearers('/api/v1/overview')).toEqual([`Bearer ${TOKEN}`]);
    expect(bearers('/api/v1/ping')).toEqual([`Bearer ${TOKEN}`]);
    expect(bearers('/healthz')).toEqual([null]);
    expect(new Set(seen.map((request) => request.host))).toEqual(new Set(['127.0.0.1:8010']));
    expect((await saved()).map((entry) => entry.id)).toEqual([body.instance.id]);
  });

  const REFUSALS: Array<[string, Partial<Instance>, string, string, string]> = [
    [
      'a ping answered 200',
      { ping: 200 },
      'token',
      'This token can change the instance. Use its read-only token.',
      'connected',
    ],
    [
      'a ping answered 500',
      { ping: 500 },
      'token',
      'Garden could not confirm this token is read-only.',
      'connected',
    ],
    [
      'a ping with no answer',
      { ping: 'down' },
      'token',
      'Garden could not confirm this token is read-only.',
      'connected',
    ],
    [
      'a read not_answering',
      { healthz: 'down' },
      'api_url',
      'No answer from this address.',
      'not_answering',
    ],
    [
      'a read token_refused',
      { overview: 401 },
      'token',
      'The instance refused this token.',
      'token_refused',
    ],
    [
      'a read too_old',
      { overview: 404 },
      'api_url',
      `This instance runs ${VERSION}, too old for Garden. Upgrade it to connect.`,
      'too_old',
    ],
    [
      'a read refused and a writing token together',
      { overview: 403, ping: 200 },
      'token',
      'The instance refused this token.',
      'token_refused',
    ],
  ];

  it.each(REFUSALS)('POST with %s writes nothing', async (_, answers, field, message, outcome) => {
    Object.assign(instance, answers);

    const response = await routes().create(ctx('POST', fields()));

    expect(response.status).toBe(422);
    const body = (await response.json()) as { field: string; message: string; read: never };
    expect(body).toMatchObject({ field, message, read: { instance_id: '', outcome } });
    expect(JSON.stringify(body)).not.toContain(TOKEN);
    await expect(readFile(file())).rejects.toThrow();
  });

  it.each(REFUSALS)(
    'PUT with a new token and %s writes nothing',
    async (_, answers, field, message, outcome) => {
      const id = await createOne();
      const before = await bytes();
      Object.assign(instance, answers);

      const response = await routes().update(ctx('PUT', fields({ token: NEW_TOKEN }), id));

      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        field,
        message,
        read: { instance_id: '', outcome },
      });
      expect((await bytes()).equals(before)).toBe(true);
    },
  );
});

describe('empty_token_keeps_the_saved_one', () => {
  it.each([undefined, ''])('PUT with the token %j reads with the saved one', async (token) => {
    const id = await createOne();

    const response = await routes().update(
      ctx('PUT', fields({ name: 'Renamed', web_url: 'http://127.0.0.1:4397/', token }), id),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { instance: unknown; read: { instance_id: string } };
    expect(body.instance).toEqual({
      id,
      name: 'Renamed',
      api_url: API,
      web_url: 'http://127.0.0.1:4397',
      has_token: true,
    });
    expect(body.read.instance_id).toBe(id);
    expect(bearers('/api/v1/overview')).toEqual([`Bearer ${TOKEN}`]);
    expect(bearers('/api/v1/ping')).toEqual([]);
    const [entry] = await saved();
    expect(entry).toMatchObject({ id, name: 'Renamed' });
    expect(open(entry!.token_enc!, KEY)).toBe(TOKEN);
  });

  it('PUT with a new token probes it and replaces the saved one', async () => {
    const id = await createOne();

    const response = await routes().update(ctx('PUT', fields({ token: NEW_TOKEN }), id));

    expect(response.status).toBe(200);
    expect(bearers('/api/v1/overview')).toEqual([`Bearer ${NEW_TOKEN}`]);
    expect(bearers('/api/v1/ping')).toEqual([`Bearer ${NEW_TOKEN}`]);
    const [entry] = await saved();
    expect(open(entry!.token_enc!, KEY)).toBe(NEW_TOKEN);
  });

  it('PUT keeps the registry order', async () => {
    const first = await createOne({ name: 'one' });
    await createOne({ name: 'two' });

    expect((await routes().update(ctx('PUT', fields({ name: 'uno' }), first))).status).toBe(200);

    expect((await saved()).map((entry) => entry.name)).toEqual(['uno', 'two']);
  });

  it('answers 422 when the saved token cannot be opened, with no instance call', async () => {
    const id = await createOne();
    const before = await bytes();

    const response = await createRegistryRoutes({ dataDir, key: Buffer.alloc(32, 9) }).update(
      ctx('PUT', fields({ token: '' }), id),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      field: 'token',
      message: 'Garden cannot decrypt the token saved for this instance. Paste it again.',
    });
    expect(seen).toEqual([]);
    expect((await bytes()).equals(before)).toBe(true);
  });

  it('PUT refuses a name another entry holds', async () => {
    await createOne({ name: 'one' });
    const second = await createOne({ name: 'two' });
    const before = await bytes();

    const response = await routes().update(ctx('PUT', fields({ name: 'ONE' }), second));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ field: 'name' });
    expect((await bytes()).equals(before)).toBe(true);
  });

  it('PUT answers 404 for an unknown id', async () => {
    await createOne();

    const response = await routes().update(ctx('PUT', fields(), 'no-such-id'));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ title: 'instance not found' });
  });

  it('PUT validates its fields and its body first', async () => {
    const id = await createOne();

    const bad = await routes().update(ctx('PUT', fields({ api_url: 'ftp://x' }), id));
    expect(bad.status).toBe(422);
    expect(await bad.json()).toMatchObject({ field: 'api_url' });

    const request = new Request(`${BASE}/api/instances/${id}`, { method: 'PUT', body: '[]' });
    expect((await routes().update({ request, params: { id } })).status).toBe(400);
    expect(seen).toEqual([]);
  });

  it('PUT answers 404 when the entry is removed while its checks run', async () => {
    const id = await createOne();
    const all = routes();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) => {
        await gate;
        return original(request);
      }),
    );

    const pending = all.update(ctx('PUT', fields({ token: '' }), id));
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect((await all.remove(ctx('DELETE', undefined, id))).status).toBe(204);
    release();

    expect((await pending).status).toBe(404);
    expect(await saved()).toEqual([]);
  });
});

describe('address_change_asks_for_the_token', () => {
  it.each([undefined, ''])('PUT with a new api_url and token %j is refused', async (token) => {
    const id = await createOne();
    const before = await bytes();

    const response = await routes().update(
      ctx('PUT', fields({ api_url: 'http://127.0.0.1:8011', token }), id),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      field: 'token',
      message: 'Paste the read-only token again: the API address changed.',
    });
    expect(seen).toEqual([]);
    expect((await bytes()).equals(before)).toBe(true);
  });

  it('counts a trailing slash on the saved api_url as unchanged', async () => {
    const id = await createOne();

    const response = await routes().update(
      ctx('PUT', fields({ api_url: `${API}/`, token: '' }), id),
    );

    expect(response.status).toBe(200);
    expect(bearers('/api/v1/overview')).toEqual([`Bearer ${TOKEN}`]);
    expect((await saved())[0]!.api_url).toBe(API);
  });

  it('refuses a token-less PUT whose entry moved to another address while its checks ran', async () => {
    const id = await createOne();
    const all = routes();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) => {
        if (new URL(request.url).host === '127.0.0.1:8010') await gate;
        return original(request);
      }),
    );

    const stale = all.update(ctx('PUT', fields({ token: '' }), id));
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    const moved = await all.update(
      ctx('PUT', fields({ api_url: 'http://127.0.0.1:8011', token: NEW_TOKEN }), id),
    );
    expect(moved.status).toBe(200);
    const after = await bytes();
    release();

    const response = await stale;
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      field: 'token',
      message: 'Paste the read-only token again: the API address changed.',
    });
    expect((await bytes()).equals(after)).toBe(true);
    const [entry] = await saved();
    expect(entry).toMatchObject({ api_url: 'http://127.0.0.1:8011' });
    expect(open(entry!.token_enc!, KEY)).toBe(NEW_TOKEN);
  });

  it('accepts a new api_url with a new token, probed there', async () => {
    const id = await createOne();

    const response = await routes().update(
      ctx('PUT', fields({ api_url: 'http://127.0.0.1:8011/', token: NEW_TOKEN }), id),
    );

    expect(response.status).toBe(200);
    expect(new Set(seen.map((request) => request.host))).toEqual(new Set(['127.0.0.1:8011']));
    expect((await saved())[0]!.api_url).toBe('http://127.0.0.1:8011');
  });
});

describe('removes', () => {
  it('answers 204 and drops the entry with its token_enc', async () => {
    const keep = await createOne({ name: 'keep' });
    const drop = await createOne({ name: 'drop', token: NEW_TOKEN });
    const dropped = (await saved()).find((entry) => entry.id === drop)!.token_enc!;

    const response = await routes().remove(ctx('DELETE', undefined, drop));

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    const text = await readFile(file(), 'utf8');
    expect(text).not.toContain(drop);
    expect(text).not.toContain(dropped);
    expect((await saved()).map((entry) => entry.id)).toEqual([keep]);
    expect(seen).toEqual([]);
  });

  it('answers 404 for an unknown id and writes nothing', async () => {
    await createOne();
    const before = await bytes();

    const response = await routes().remove(ctx('DELETE', undefined, 'no-such-id'));

    expect(response.status).toBe(404);
    expect((await bytes()).equals(before)).toBe(true);
  });
});

describe('refuses_cross_origin_writes', () => {
  const NOW = 1_800_000_000_000;
  const guard = createGuard({
    token: env.GARDEN_TOKEN,
    sessionSecret: env.GARDEN_SESSION_SECRET,
    publicOrigin: undefined,
    now: () => NOW,
  });
  const cookie = sign(
    { iat: NOW, token_sha256: tokenHash(env.GARDEN_TOKEN) },
    env.GARDEN_SESSION_SECRET,
  );

  function guarded(method: string, path: string, origin: string | null, body?: unknown) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (origin !== null) headers.Origin = origin;
    const request = new Request(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      request,
      url: new URL(request.url),
      params: { id: path.split('/')[3] },
      cookies: {
        get: (name: string) => (name === SESSION_COOKIE ? { value: cookie } : undefined),
      },
    };
  }

  it.each(['http://evil.example', null])('refuses writes from origin %j', async (origin) => {
    const id = await createOne();
    const before = await bytes();
    const all = routes();

    for (const [method, path, run] of [
      ['POST', '/api/instances', all.create],
      ['PUT', `/api/instances/${id}`, all.update],
      ['DELETE', `/api/instances/${id}`, all.remove],
    ] as const) {
      const context = guarded(
        method,
        path,
        origin,
        method === 'DELETE' ? undefined : fields({ name: 'x' }),
      );
      const next = vi.fn(() => run(context));

      const response = (await guard(context as never, next as never)) as Response;

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ title: 'forbidden origin' });
      expect(next).not.toHaveBeenCalled();
    }
    expect(seen).toEqual([]);
    expect((await bytes()).equals(before)).toBe(true);
  });

  it('lets a same-origin write with a session reach the route', async () => {
    const context = guarded('POST', '/api/instances', BASE, fields());

    const response = (await guard(
      context as never,
      (() => routes().create(context)) as never,
    )) as Response;

    expect(response.status).toBe(201);
    expect(await saved()).toHaveLength(1);
  });
});

describe('the pages', () => {
  afterEach(async () => {
    await rm(env.GARDEN_DATA_DIR, { recursive: true, force: true });
  });

  it('wire GET and POST at /api/instances, PUT and DELETE at /api/instances/{id}', async () => {
    const index = await import('../../src/pages/api/instances/index');
    const byId = await import('../../src/pages/api/instances/[id]');

    expect(index.prerender).toBe(false);
    expect(byId.prerender).toBe(false);

    const empty = await index.GET(ctx('GET') as never);
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual([]);

    const created = await index.POST(ctx('POST', fields()) as never);
    expect(created.status).toBe(201);
    const { instance: entry } = (await created.json()) as { instance: { id: string } };
    const stored = JSON.parse(await readFile(registryPath(env.GARDEN_DATA_DIR), 'utf8')) as Array<{
      token_enc: string;
    }>;
    expect(open(stored[0]!.token_enc, Buffer.from(env.GARDEN_SECRET_KEY, 'base64'))).toBe(TOKEN);

    const updated = await byId.PUT(
      ctx('PUT', fields({ name: 'Renamed', token: '' }), entry.id) as never,
    );
    expect(updated.status).toBe(200);

    const removed = await byId.DELETE(ctx('DELETE', undefined, entry.id) as never);
    expect(removed.status).toBe(204);
  });
});
