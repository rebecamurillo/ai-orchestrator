/**
 * The login page (story 2.2 AC1 render half, AC2, AC3): it handles its own `POST`, sets the
 * signed `garden_session` on the right token and re-renders "Token not accepted." otherwise.
 * The right token is the vitest placeholder from `astro:env/server`, never a literal.
 */
import { GARDEN_SESSION_SECRET, GARDEN_TOKEN } from 'astro:env/server';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, describe, expect, it } from 'vitest';

import { attemptLogin, logoutResponse } from '../../src/lib/login';
import { SESSION_COOKIE, verify } from '../../src/lib/session';
import Login from '../../src/pages/login.astro';

const NOW = 1_800_000_000_000;
const SETTINGS = { token: GARDEN_TOKEN, sessionSecret: GARDEN_SESSION_SECRET };

let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

function post(fields: Record<string, string>, base = 'http://127.0.0.1:4380'): Request {
  return new Request(`${base}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: base },
    body: new URLSearchParams(fields),
  });
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

/** `name=value` of the first cookie pair, and its attributes lower-cased. */
function parseCookie(header: string) {
  const [pair, ...attributes] = header.split(';').map((part) => part.trim());
  const at = pair!.indexOf('=');
  return {
    name: pair!.slice(0, at),
    value: pair!.slice(at + 1),
    attributes: attributes.map((attribute) => attribute.toLowerCase()),
  };
}

describe('the blank login page', () => {
  it('shows the form alone', async () => {
    const response = await container.renderToResponse(Login, {
      request: new Request('http://127.0.0.1:4380/login'),
    });
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain('Log in to Garden');
    expect(html).toContain('Paste the Garden token. Everyone who views Garden uses the same one.');
    expect(html).toMatch(/<label[^>]*for="garden-token"[^>]*>Garden token<\/label>/);
    expect(html).toMatch(/<input[^>]*type="password"[^>]*>/);
    expect(html).toMatch(/<input[^>]*name="token"[^>]*>/);
    expect(html).toMatch(/<form[^>]*method="post"[^>]*action="\/login"/);
    expect(html).toMatch(/<button[^>]*>\s*Log in\s*<\/button>/);
    expect(html).not.toContain('<header');
    expect(html).not.toContain('<nav');
    expect(html).not.toContain('Log out');
    expect(html).not.toContain('Token not accepted.');
  });
});

describe('sets_the_session', () => {
  it('redirects to / with a signed HttpOnly SameSite=Strict cookie over http', async () => {
    const response = await container.renderToResponse(Login, {
      request: post({ token: GARDEN_TOKEN }),
    });

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/');
    const cookie = parseCookie(response.headers.get('set-cookie') ?? '');
    expect(cookie.name).toBe(SESSION_COOKIE);
    expect(cookie.attributes).toEqual(
      expect.arrayContaining(['httponly', 'samesite=strict', 'path=/', 'max-age=2592000']),
    );
    expect(cookie.attributes).not.toContain('secure');
    expect(
      verify(cookie.value, GARDEN_SESSION_SECRET, { token: GARDEN_TOKEN, now: Date.now() }),
    ).toBe(true);
  });

  it('marks the cookie Secure when the request is https', async () => {
    const response = await container.renderToResponse(Login, {
      request: post({ token: GARDEN_TOKEN }, 'https://garden.example'),
    });

    expect(response.status).toBe(302);
    expect(parseCookie(response.headers.get('set-cookie') ?? '').attributes).toContain('secure');
  });

  it('attemptLogin signs the issue time and the token hash', () => {
    const response = attemptLogin(
      form({ token: GARDEN_TOKEN }),
      new Request('http://127.0.0.1:4380/login', { method: 'POST' }),
      SETTINGS,
      NOW,
    );

    expect(response?.status).toBe(302);
    expect(response?.headers.get('location')).toBe('/');
    const value = parseCookie(response?.headers.get('set-cookie') ?? '').value;
    expect(verify(value, GARDEN_SESSION_SECRET, { token: GARDEN_TOKEN, now: NOW })).toBe(true);
    expect(verify(value, GARDEN_SESSION_SECRET, { token: 'changed', now: NOW })).toBe(false);
  });
});

describe('refuses_a_wrong_token', () => {
  it.each([
    ['a wrong token', { token: 'not-the-garden-token' }],
    ['an empty token', { token: '' }],
    ['no token field', {}],
  ])('re-renders with "Token not accepted." on %s', async (_name, fields) => {
    const response = await container.renderToResponse(Login, { request: post(fields) });
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(html).toMatch(/role="alert"[^>]*>[\s\S]*<svg[\s\S]*Token not accepted\./);
    expect(html).not.toContain('not-the-garden-token');
  });

  it('re-renders with "Token not accepted." on a body that is not a form', async () => {
    const request = new Request('http://127.0.0.1:4380/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:4380' },
      body: JSON.stringify({ token: GARDEN_TOKEN }),
    });
    const response = await container.renderToResponse(Login, { request });

    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(await response.text()).toContain('Token not accepted.');
  });

  it('attemptLogin answers null for a wrong, empty or missing token', () => {
    const request = new Request('http://127.0.0.1:4380/login', { method: 'POST' });
    expect(attemptLogin(form({ token: 'wrong' }), request, SETTINGS, NOW)).toBeNull();
    expect(attemptLogin(form({ token: '' }), request, SETTINGS, NOW)).toBeNull();
    expect(attemptLogin(form({}), request, SETTINGS, NOW)).toBeNull();
  });

  it('attemptLogin refuses a file in the token field', () => {
    const data = new FormData();
    data.set('token', new Blob([GARDEN_TOKEN]), 'token.txt');
    const request = new Request('http://127.0.0.1:4380/login', { method: 'POST' });
    expect(attemptLogin(data, request, SETTINGS, NOW)).toBeNull();
  });

  it('attemptLogin refuses everything when GARDEN_TOKEN is empty', () => {
    const request = new Request('http://127.0.0.1:4380/login', { method: 'POST' });
    expect(
      attemptLogin(form({ token: '' }), request, { token: '', sessionSecret: 's' }, NOW),
    ).toBeNull();
  });
});

describe('logoutResponse', () => {
  it('clears the cookie and redirects to /login', () => {
    const response = logoutResponse(
      new Request('http://127.0.0.1:4380/logout', { method: 'POST' }),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/login');
    const cookie = parseCookie(response.headers.get('set-cookie') ?? '');
    expect(cookie.name).toBe(SESSION_COOKIE);
    expect(cookie.value).toBe('');
    expect(cookie.attributes).toContain('max-age=0');
    expect(cookie.attributes).not.toContain('secure');
  });

  it('keeps Secure over https', () => {
    const response = logoutResponse(
      new Request('https://garden.example/logout', { method: 'POST' }),
    );
    expect(parseCookie(response.headers.get('set-cookie') ?? '').attributes).toContain('secure');
  });

  it('the logout route answers POST only', async () => {
    const route = await import('../../src/pages/logout');
    expect(route.prerender).toBe(false);
    expect('GET' in route).toBe(false);
    const response = await route.POST({
      request: new Request('http://127.0.0.1:4380/logout', { method: 'POST' }),
    } as never);
    expect(response.headers.get('location')).toBe('/login');
  });
});
