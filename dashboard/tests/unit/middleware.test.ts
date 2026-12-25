/**
 * The guard (story 2.2; G-6, ARCHITECTURE.md § 14 A-9): the Origin check on every write runs
 * first, then the session check; a page without a session is sent to `/login`, an `/api/*`
 * call is refused 401 JSON, and `GET /api/health` is open.
 */
import { describe, expect, it, vi } from 'vitest';

import { SESSION_COOKIE, sign, tokenHash } from '../../src/lib/session';
import { createGuard } from '../../src/middleware';
import { GET as health } from '../../src/pages/api/health';
import pkg from '../../package.json';

const TOKEN = 'unit-guard-token';
const SECRET = 'unit-guard-secret';
const NOW = 1_800_000_000_000;
const BASE = 'http://127.0.0.1:4380';

const valid = () => sign({ iat: NOW, token_sha256: tokenHash(TOKEN) }, SECRET);

type Options = { method?: string; cookie?: string; origin?: string | null; json?: boolean };

/** The parts of Astro's `APIContext` the guard reads. */
function context(
  url: string,
  { method = 'GET', cookie, origin = null, json = false }: Options = {},
) {
  const headers: Record<string, string> = {};
  if (origin !== null) headers.Origin = origin;
  if (json) headers['Content-Type'] = 'application/json';
  const request = new Request(url, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : json ? '{}' : '',
  });
  return {
    request,
    url: new URL(url),
    cookies: {
      get: (name: string) => (name === SESSION_COOKIE && cookie ? { value: cookie } : undefined),
    },
  };
}

function guard(publicOrigin?: string) {
  return createGuard({ token: TOKEN, sessionSecret: SECRET, publicOrigin, now: () => NOW });
}

const served = () => new Response('served', { status: 200 });

async function run(
  handler: ReturnType<typeof guard>,
  ctx: ReturnType<typeof context>,
  next: () => Promise<Response> = () => Promise.resolve(served()),
) {
  const spy = vi.fn(next);
  const response = (await handler(ctx as never, spy as never)) as Response;
  return { response, next: spy };
}

describe('redirects_without_session', () => {
  it.each(['/', '/instances', '/anything?x=1'])('sends %s to /login with a 302', async (path) => {
    const { response, next } = await run(guard(), context(`${BASE}${path}`));

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/login');
    expect(response.headers.get('vary')).toContain('Cookie');
    expect(next).not.toHaveBeenCalled();
  });

  it('treats an invalid or stale cookie as no session', async () => {
    const stale = sign({ iat: NOW - 31 * 86_400_000, token_sha256: tokenHash(TOKEN) }, SECRET);
    const otherToken = sign({ iat: NOW, token_sha256: tokenHash('previous') }, SECRET);
    for (const cookie of ['garbage', stale, otherToken]) {
      const { response, next } = await run(guard(), context(`${BASE}/`, { cookie }));
      expect(response.status).toBe(302);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it('lets /login through without a session, GET and same-origin POST', async () => {
    const get = await run(guard(), context(`${BASE}/login`));
    expect(get.next).toHaveBeenCalledOnce();
    expect(get.response.headers.get('vary')).toContain('Cookie');

    const post = await run(guard(), context(`${BASE}/login`, { method: 'POST', origin: BASE }));
    expect(post.next).toHaveBeenCalledOnce();
  });

  it('adds Vary: Cookie to a route answer whose headers are immutable', async () => {
    const { response } = await run(guard(), context(`${BASE}/`, { cookie: valid() }), () =>
      Promise.resolve(Response.redirect(`${BASE}/elsewhere`, 302)),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`${BASE}/elsewhere`);
    expect(response.headers.get('vary')).toContain('Cookie');
  });

  it('lets a page through with a valid session', async () => {
    const { response, next } = await run(guard(), context(`${BASE}/`, { cookie: valid() }));
    expect(next).toHaveBeenCalledOnce();
    expect(await response.text()).toBe('served');
  });
});

describe('api_needs_a_session', () => {
  it('refuses /api/instances with 401 JSON and never runs the route', async () => {
    const { response, next } = await run(guard(), context(`${BASE}/api/instances`));

    expect(response.status).toBe(401);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toContain('Cookie');
    expect(await response.json()).toEqual({ title: 'unauthorized' });
    expect(next).not.toHaveBeenCalled();
  });

  it('runs GET /api/health without a session', async () => {
    const { response, next } = await run(guard(), context(`${BASE}/api/health`), () =>
      Promise.resolve(health({} as never)),
    );

    expect(next).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', version: pkg.version });
  });

  it('runs HEAD /api/health without a session', async () => {
    const { next } = await run(guard(), context(`${BASE}/api/health`, { method: 'HEAD' }));
    expect(next).toHaveBeenCalledOnce();
  });

  it('does not exempt a write to /api/health', async () => {
    const { response, next } = await run(
      guard(),
      context(`${BASE}/api/health`, { method: 'POST', origin: BASE, json: true }),
    );
    expect(response.status).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('lets an /api/* call through with a valid session', async () => {
    const { next } = await run(guard(), context(`${BASE}/api/instances`, { cookie: valid() }));
    expect(next).toHaveBeenCalledOnce();
  });
});

describe('refuses_foreign_origin_writes', () => {
  const writes: [string, string][] = [
    ['POST', '/api/instances'],
    ['PUT', '/api/instances/x'],
    ['DELETE', '/api/instances/x'],
  ];

  it.each(writes)('refuses a JSON %s %s from a foreign or absent Origin', async (method, path) => {
    for (const origin of ['http://evil.example', null]) {
      const { response, next } = await run(
        guard(),
        context(`${BASE}${path}`, { method, origin, json: true, cookie: valid() }),
      );

      expect(response.status).toBe(403);
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(response.headers.get('vary')).toContain('Cookie');
      expect(await response.json()).toEqual({ title: 'forbidden origin' });
      expect(next).not.toHaveBeenCalled();
    }
  });

  it.each(['/login', '/logout'])('refuses a cross-origin POST %s', async (path) => {
    for (const origin of ['http://evil.example', null]) {
      const { response, next } = await run(
        guard(),
        context(`${BASE}${path}`, { method: 'POST', origin }),
      );
      expect(response.status).toBe(403);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it.each(writes)('lets a same-origin JSON %s %s through', async (method, path) => {
    const { next } = await run(
      guard(),
      context(`${BASE}${path}`, { method, origin: BASE, json: true, cookie: valid() }),
    );
    expect(next).toHaveBeenCalledOnce();
  });
});

describe('public_origin_setting', () => {
  const handler = guard('https://garden.example');

  it('accepts a write from GARDEN_PUBLIC_ORIGIN', async () => {
    const { next } = await run(
      handler,
      context(`${BASE}/api/instances`, {
        method: 'POST',
        origin: 'https://garden.example',
        json: true,
        cookie: valid(),
      }),
    );
    expect(next).toHaveBeenCalledOnce();
  });

  it('refuses a write from the request’s own origin when the public origin differs', async () => {
    const { response, next } = await run(
      handler,
      context(`${BASE}/api/instances`, {
        method: 'POST',
        origin: BASE,
        json: true,
        cookie: valid(),
      }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ title: 'forbidden origin' });
    expect(next).not.toHaveBeenCalled();
  });
});

describe('public_origin_is_normalized', () => {
  it('accepts the origin of a value with a trailing slash', async () => {
    const { next } = await run(
      guard('https://garden.example/'),
      context(`${BASE}/api/instances`, {
        method: 'POST',
        origin: 'https://garden.example',
        json: true,
        cookie: valid(),
      }),
    );
    expect(next).toHaveBeenCalledOnce();
  });

  it.each(['garden.example', 'ftp://garden.example'])('refuses to build from %s', (value) => {
    expect(() => guard(value)).toThrow(
      'GARDEN_PUBLIC_ORIGIN must be an absolute http or https URL',
    );
  });

  it('treats a blank value as unset', async () => {
    const { next } = await run(
      guard(''),
      context(`${BASE}/api/instances`, {
        method: 'POST',
        origin: BASE,
        json: true,
        cookie: valid(),
      }),
    );
    expect(next).toHaveBeenCalledOnce();
  });
});

describe('onRequest', () => {
  it('loads with the vitest settings and guards with them', async () => {
    const { onRequest } = await import('../../src/middleware');
    const response = (await onRequest(
      context(`${BASE}/`) as never,
      (() => Promise.resolve(served())) as never,
    )) as Response;
    expect(response.status).toBe(302);
  });

  it('uses the clock when none is given', async () => {
    const handler = createGuard({ token: TOKEN, sessionSecret: SECRET, publicOrigin: undefined });
    const cookie = sign({ iat: Date.now(), token_sha256: tokenHash(TOKEN) }, SECRET);
    const { next } = await run(handler, context(`${BASE}/`, { cookie }));
    expect(next).toHaveBeenCalledOnce();
  });
});
