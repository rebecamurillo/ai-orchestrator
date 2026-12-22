/**
 * The read route (story 2.4 AC1–AC8; SPEC CAP-4; G-1, G-5, § 14 A-7) with the real instance
 * client against a stubbed `fetch`: one stateless read of one registered instance, one of four
 * outcomes, the token kept server side and out of every log line.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { seal } from '../../src/lib/crypto';
import { createReadRoute } from '../../src/lib/read-route';
import { registryPath } from '../../src/lib/registry';
import { SESSION_COOKIE, sign, tokenHash } from '../../src/lib/session';
import { createGuard } from '../../src/middleware';

const env = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  return {
    GARDEN_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'garden-read-pages-')),
    GARDEN_SECRET_KEY: Buffer.alloc(32, 3).toString('base64'),
    GARDEN_TOKEN: 'unit-placeholder-garden-token',
    GARDEN_SESSION_SECRET: 'unit-placeholder-garden-session-secret',
    GARDEN_PUBLIC_ORIGIN: undefined,
  };
});

vi.mock('astro:env/server', () => env);

const KEY = Buffer.alloc(32, 7);
const OTHER_KEY = Buffer.alloc(32, 9);
const BASE = 'http://127.0.0.1:4380';
const VERSION = '1.0.0-beta.14';
const OVERVIEW_MARK = 'unit-overview-body-marker';
const OVERVIEW = {
  overview_contract: 1,
  instance: { name: OVERVIEW_MARK },
  projects: [],
  initiatives: [],
  runs: [],
  read_at: '2026-12-22T10:00:00Z',
};

const HOME = {
  id: '0193f000-0000-7000-8000-000000000001',
  api: 'http://127.0.0.1:8010',
  token: 'unit-home-read-token',
};
const LAB = {
  id: '0193f000-0000-7000-8000-000000000002',
  api: 'http://127.0.0.1:8020',
  token: 'unit-lab-read-token',
};

type Answer = 'ok' | 'timeout';
type Seen = { path: string; host: string; bearer: string | null };

let healthzAnswer: Answer;
let overviewAnswers: number[];
let seen: Seen[];
let dataDir: string;
let sealed: Record<string, string>;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'garden-read-'));
  healthzAnswer = 'ok';
  overviewAnswers = [200];
  seen = [];
  sealed = {};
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
        if (healthzAnswer === 'timeout') {
          return Promise.reject(new DOMException('t', 'TimeoutError'));
        }
        return Response.json({ status: 'ok', version: VERSION });
      }
      if (url.pathname === '/api/v1/overview') {
        const status = overviewAnswers.length > 1 ? overviewAnswers.shift()! : overviewAnswers[0]!;
        return status === 200
          ? Response.json(OVERVIEW)
          : Response.json({ title: 'no' }, { status });
      }
      return new Response(null, { status: 599 });
    }),
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await rm(dataDir, { recursive: true, force: true });
});

async function register(
  instances: Array<{ id: string; api: string; token: string; key?: Buffer }>,
  key: Buffer = KEY,
) {
  const entries = instances.map(({ id, api, token, key: own }) => {
    const token_enc = seal(token, own ?? key);
    sealed[id] = token_enc;
    return { id, name: `name-${id}`, api_url: api, web_url: 'http://127.0.0.1:4396', token_enc };
  });
  await writeFile(registryPath(dataDir), `${JSON.stringify(entries, null, 2)}\n`);
}

const route = (log?: (line: string) => void) =>
  createReadRoute(log === undefined ? { dataDir, key: KEY } : { dataDir, key: KEY, log });

function ctx(id: string) {
  return {
    request: new Request(`${BASE}/api/instances/${id}/read`, { method: 'GET' }),
    params: { id },
  };
}

async function read(id: string, log?: (line: string) => void) {
  const response = await route(log)(ctx(id));
  const text = await response.text();
  return { response, text, body: JSON.parse(text) as Record<string, unknown> };
}

const bytes = () => readFile(registryPath(dataDir));

describe('unknown_id', () => {
  it('answers 404 and calls no instance', async () => {
    await register([HOME]);
    const log = vi.fn();

    const { response, body } = await read('no-such-id', log);

    expect(response.status).toBe(404);
    expect(body).toEqual({ title: 'instance not found' });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(fetch).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('answers 404 when no registry exists yet', async () => {
    const { response, body } = await read(HOME.id);

    expect(response.status).toBe(404);
    expect(body).toEqual({ title: 'instance not found' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers 404 when the route has no id', async () => {
    await register([HOME]);

    const response = await route()({ request: ctx('').request, params: {} });

    expect(response.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('outcomes', () => {
  beforeEach(async () => {
    await register([HOME]);
  });

  it('answers too_old with the version when the overview is 404', async () => {
    overviewAnswers = [404];

    const { response, body } = await read(HOME.id);

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/json');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(body).toMatchObject({
      instance_id: HOME.id,
      outcome: 'too_old',
      version: VERSION,
      overview: null,
    });
  });

  it('answers token_refused with the overview failure when the overview is 401', async () => {
    overviewAnswers = [401];

    const { response, body } = await read(HOME.id);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      instance_id: HOME.id,
      outcome: 'token_refused',
      overview: null,
      failure: { call: 'overview', kind: 'status', status: 401 },
    });
  });

  it('answers connected with the overview and no failure', async () => {
    const { response, body } = await read(HOME.id);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      instance_id: HOME.id,
      outcome: 'connected',
      version: VERSION,
      overview: OVERVIEW,
      failure: null,
    });
    expect(Number.isNaN(Date.parse(body.checked_at as string))).toBe(false);
  });

  it('answers not_answering with a healthz timeout', async () => {
    healthzAnswer = 'timeout';

    const { response, body } = await read(HOME.id);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      instance_id: HOME.id,
      outcome: 'not_answering',
      overview: null,
      failure: { call: 'healthz', kind: 'timeout', status: null },
    });
    expect(seen.map((request) => request.path)).toEqual(['/healthz']);
  });
});

describe('token_stays_server_side', () => {
  it('sends only this instance its own token and returns no token', async () => {
    await register([HOME, LAB]);

    const { text } = await read(LAB.id);

    const labHost = new URL(LAB.api).host;
    expect(seen.length).toBeGreaterThan(0);
    for (const request of seen) expect(request.host).toBe(labHost);
    expect(seen.find((request) => request.path === '/api/v1/overview')?.bearer).toBe(
      `Bearer ${LAB.token}`,
    );
    expect(seen.find((request) => request.path === '/healthz')?.bearer).toBeNull();
    for (const request of seen) expect(request.bearer ?? '').not.toContain(HOME.token);
    for (const secret of [LAB.token, HOME.token, sealed[LAB.id]!, sealed[HOME.id]!]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('unreadable_token', () => {
  it('answers token_refused with the garden failure and calls no instance', async () => {
    await register([HOME], OTHER_KEY);

    const { response, body, text } = await read(HOME.id);

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const { checked_at, ...rest } = body;
    expect(rest).toEqual({
      instance_id: HOME.id,
      outcome: 'token_refused',
      version: null,
      overview: null,
      failure: { call: 'garden', kind: 'unreadable', status: null },
    });
    expect(new Date(checked_at as string).toISOString()).toBe(checked_at);
    expect(fetch).not.toHaveBeenCalled();
    expect(text).not.toContain(sealed[HOME.id]!);
  });

  it('stamps checked_at from the injected clock', async () => {
    await register([HOME], OTHER_KEY);
    const at = new Date('2026-12-22T10:00:00.000Z');

    const response = await createReadRoute({ dataDir, key: KEY, now: () => at })(ctx(HOME.id));

    expect(((await response.json()) as { checked_at: string }).checked_at).toBe(at.toISOString());
  });
});

describe('logs_no_secret', () => {
  it('writes one debug line per read and never a token, its seal or a body', async () => {
    await register([HOME, { ...LAB, key: OTHER_KEY }]);
    const channels = (['debug', 'log', 'info', 'warn', 'error'] as const).map((name) => ({
      name,
      spy: vi.spyOn(console, name).mockImplementation(() => undefined),
    }));

    await read(HOME.id);
    overviewAnswers = [401];
    await read(HOME.id);
    await read(LAB.id);

    const debug = channels.find((channel) => channel.name === 'debug')!.spy;
    expect(debug).toHaveBeenCalledTimes(3);
    const lines = debug.mock.calls.map((args) => args.map(String).join(' '));
    expect(lines[0]).toContain(HOME.id);
    expect(lines[0]).toContain('connected');
    expect(lines[0]).toContain(VERSION);
    expect(lines[1]).toContain(HOME.id);
    expect(lines[1]).toContain('token_refused');
    expect(lines[1]).toContain(VERSION);
    expect(lines[2]).toContain(LAB.id);
    expect(lines[2]).toContain('token_refused');
    expect(lines[2]).toContain('version=-');

    const captured = channels.flatMap(({ spy }) =>
      spy.mock.calls.map((args) => args.map(String).join(' ')),
    );
    expect(captured).toHaveLength(3);
    for (const line of captured) {
      for (const secret of [HOME.token, LAB.token, sealed[HOME.id]!, sealed[LAB.id]!]) {
        expect(line).not.toContain(secret);
      }
      expect(line).not.toContain(OVERVIEW_MARK);
      expect(line).not.toContain('overview_contract');
    }
  });

  it('writes exactly the id, outcome and version through an injected log', async () => {
    await register([HOME]);
    const log = vi.fn();

    await read(HOME.id, log);

    expect(log.mock.calls).toEqual([
      [`garden read instance=${HOME.id} outcome=connected version=${VERSION}`],
    ]);
  });
});

describe('logs_no_forged_line', () => {
  it('keeps an instance version with a newline on the one log line', async () => {
    await register([HOME]);
    const log = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) =>
        new URL(request.url).pathname === '/healthz'
          ? Response.json({
              status: 'ok',
              version: '1.0\ngarden read instance=x outcome=connected',
            })
          : Response.json(OVERVIEW),
      ),
    );

    await read(HOME.id, log);

    expect(log.mock.calls).toEqual([
      [
        `garden read instance=${HOME.id} outcome=connected version=1.0?garden read instance=x outcome=connected`,
      ],
    ]);
  });
});

describe('stateless', () => {
  it('writes nothing and caches no result', async () => {
    await register([HOME]);
    overviewAnswers = [200, 401];
    const before = await bytes();
    const handler = route();

    const first = (await (await handler(ctx(HOME.id))).json()) as { outcome: string };
    const second = (await (await handler(ctx(HOME.id))).json()) as { outcome: string };

    expect(first.outcome).toBe('connected');
    expect(second.outcome).toBe('token_refused');
    expect((await bytes()).equals(before)).toBe(true);
  });
});

describe('session_required', () => {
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

  function guarded(withSession: boolean) {
    const request = new Request(`${BASE}/api/instances/${HOME.id}/read`, { method: 'GET' });
    return {
      request,
      url: new URL(request.url),
      params: { id: HOME.id },
      cookies: {
        get: (name: string) =>
          withSession && name === SESSION_COOKIE ? { value: cookie } : undefined,
      },
    };
  }

  it('refuses a read without a session', async () => {
    await register([HOME]);
    const context = guarded(false);
    const next = vi.fn(() => route()(context));

    const response = (await guard(context as never, next as never)) as Response;

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ title: 'unauthorized' });
    expect(next).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('lets a read with a session reach the route', async () => {
    await register([HOME]);
    const context = guarded(true);
    const next = vi.fn(() => route()(context));

    const response = (await guard(context as never, next as never)) as Response;

    expect(response.status).toBe(200);
    expect(next).toHaveBeenCalledTimes(1);
    expect(((await response.json()) as { outcome: string }).outcome).toBe('connected');
  });
});

describe('registry_unreadable', () => {
  it('answers 500, calls no instance and leaves the file as it is', async () => {
    await writeFile(registryPath(dataDir), '{ not json');
    const before = await bytes();

    const { response, body } = await read(HOME.id);

    expect(response.status).toBe(500);
    expect(body).toMatchObject({ title: 'registry unreadable' });
    expect(typeof body.detail).toBe('string');
    expect(fetch).not.toHaveBeenCalled();
    expect((await bytes()).equals(before)).toBe(true);
  });

  it('rethrows an error that is not an unreadable registry', async () => {
    const failing = createReadRoute({ dataDir: 42 as unknown as string, key: KEY });

    await expect(failing(ctx(HOME.id))).rejects.toBeInstanceOf(TypeError);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('the page', () => {
  afterEach(async () => {
    await rm(env.GARDEN_DATA_DIR, { recursive: true, force: true });
  });

  it('wires GET at /api/instances/{id}/read', async () => {
    const page = await import('../../src/pages/api/instances/[id]/read');
    const key = Buffer.from(env.GARDEN_SECRET_KEY, 'base64');
    await writeFile(
      registryPath(env.GARDEN_DATA_DIR),
      JSON.stringify([
        {
          id: HOME.id,
          name: 'Home',
          api_url: HOME.api,
          web_url: 'http://127.0.0.1:4396',
          token_enc: seal(HOME.token, key),
        },
      ]),
    );
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);

    expect(page.prerender).toBe(false);
    const response = await page.GET(ctx(HOME.id) as never);

    expect(response.status).toBe(200);
    expect(((await response.json()) as { outcome: string }).outcome).toBe('connected');
  });
});
