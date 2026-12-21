import { expect, test } from '@playwright/test';

import { SESSION_COOKIE } from '../../src/lib/session';

import { ORCHESTRATOR_TOKEN, PREVIEW_URL } from './config';
import { NO_SESSION } from './session';

/**
 * Issue #81 (2026-12-21): the login form behind a TLS-terminating reverse proxy. The proxy
 * speaks HTTPS to the browser and plain HTTP to web-client, keeps the browser's `Host` and
 * adds `X-Forwarded-Proto: https`; the browser sends `Origin: https://<host>`. Here the
 * request is made the way the proxy forwards it, since the preview server has no TLS.
 *
 * Every case submits the right token: a refusal must come from the origin check, never from
 * the token, and a wrong one would also feed the per-IP lockout `login-lockout.spec.ts` reads.
 */
test.use({ storageState: NO_SESSION });

const HOST = new URL(PREVIEW_URL).host;
const LOGIN_ACTION = '/login?_action=login';

function submit(
  request: import('@playwright/test').APIRequestContext,
  headers: Record<string, string>,
) {
  return request.post(LOGIN_ACTION, {
    form: { token: ORCHESTRATOR_TOKEN },
    headers,
    maxRedirects: 0,
  });
}

test('the browser origin https://<host> behind the proxy logs in, with a Secure cookie', async ({
  request,
}) => {
  const response = await submit(request, {
    Origin: `https://${HOST}`,
    'X-Forwarded-Proto': 'https',
    'X-Forwarded-Host': HOST,
  });

  expect(response.status()).toBe(302);
  expect(response.headers()['location']).toBe('/');
  const setCookie = response.headers()['set-cookie'] ?? '';
  expect(setCookie).toContain(`${SESSION_COOKIE}=`);
  // the browser reached the instance over HTTPS, so the session cookie can be Secure
  expect(setCookie).toContain('Secure');
});

test('a cross-site origin is still refused behind the proxy', async ({ request }) => {
  const response = await submit(request, {
    Origin: 'https://evil.example',
    'X-Forwarded-Proto': 'https',
    'X-Forwarded-Host': HOST,
  });

  expect(response.status()).toBe(403);
  expect(response.headers()['set-cookie']).toBeUndefined();
});

test('a forwarded host naming the cross-site origin is not trusted', async ({ request }) => {
  const response = await submit(request, {
    Origin: 'https://evil.example',
    'X-Forwarded-Proto': 'https',
    'X-Forwarded-Host': 'evil.example',
  });

  expect(response.status()).toBe(403);
  expect(response.headers()['set-cookie']).toBeUndefined();
});

test('an https origin with no forwarded scheme is refused, as before', async ({ request }) => {
  const response = await submit(request, { Origin: `https://${HOST}` });

  expect(response.status()).toBe(403);
});

test('plain HTTP with no proxy logs in as before, with no Secure cookie', async ({ request }) => {
  const response = await submit(request, { Origin: `http://${HOST}` });

  expect(response.status()).toBe(302);
  expect(response.headers()['set-cookie'] ?? '').not.toContain('Secure');
});
