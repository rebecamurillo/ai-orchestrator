import { type APIRequestContext, expect } from '@playwright/test';

import { GARDEN_TOKEN, GARDEN_URL, READ_TOKEN, STUB_URL, instanceUrl } from './config';

/** Garden refuses a write without its own Origin (§ 14 A-9); a browser sends it, a request context does not. */
export const SAME_ORIGIN = { Origin: GARDEN_URL };

/** Opens a Garden session in this request context (and the browser context it belongs to). */
export async function logIn(request: APIRequestContext): Promise<void> {
  const response = await request.post('/login', {
    form: { token: GARDEN_TOKEN },
    headers: SAME_ORIGIN,
    maxRedirects: 0,
  });
  expect(response.status()).toBe(302);
}

export type PublicEntry = {
  id: string;
  name: string;
  api_url: string;
  web_url: string;
  has_token: boolean;
};

export async function listInstances(request: APIRequestContext): Promise<PublicEntry[]> {
  const response = await request.get('/api/instances');
  expect(response.status()).toBe(200);
  return (await response.json()) as PublicEntry[];
}

/** Empties the registry through Garden's own routes, so every spec starts from no instance. */
export async function clearRegistry(request: APIRequestContext): Promise<void> {
  for (const entry of await listInstances(request)) {
    const response = await request.delete(`/api/instances/${entry.id}`, { headers: SAME_ORIGIN });
    expect(response.status()).toBe(204);
  }
}

export async function register(
  request: APIRequestContext,
  name: string,
  scenario = 'connected',
  token = READ_TOKEN,
) {
  return request.post('/api/instances', {
    headers: SAME_ORIGIN,
    data: { name, api_url: instanceUrl(scenario), web_url: `http://127.0.0.1:4999/${name}`, token },
  });
}

export type StubRequest = { method: string; path: string; authorization: string | null };

export async function stubLog(request: APIRequestContext): Promise<StubRequest[]> {
  return (await (await request.get(`${STUB_URL}/control/log`)).json()) as StubRequest[];
}

export async function clearStubLog(request: APIRequestContext): Promise<void> {
  await request.delete(`${STUB_URL}/control/log`);
}

export async function setInstanceDown(
  request: APIRequestContext,
  scenario: string,
  isDown: boolean,
): Promise<void> {
  await request.post(`${STUB_URL}/control/${scenario}/${isDown ? 'down' : 'up'}`);
}
