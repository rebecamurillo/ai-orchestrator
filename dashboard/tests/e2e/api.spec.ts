/**
 * Garden's own routes on the built server against stub instances (epic 2, CAP-2, CAP-3, CAP-4;
 * stories 2.2, 2.3, 2.4): the session and Origin guard, the registry that saves only a checked
 * read-only token, and the stateless read route.
 */
import { expect, test } from '@playwright/test';

import pkg from '../../package.json' with { type: 'json' };
import { READ_TOKEN, WRITE_TOKEN, instanceUrl } from './config';
import {
  SAME_ORIGIN,
  clearRegistry,
  clearStubLog,
  listInstances,
  logIn,
  register,
  setInstanceDown,
  stubLog,
} from './garden';

test.describe('without a session', () => {
  test('the health check answers and the registry does not', async ({ request }) => {
    const health = await request.get('/api/health');
    expect(health.status()).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok', version: pkg.version });

    const instances = await request.get('/api/instances');
    expect(instances.status()).toBe(401);
    expect(await instances.json()).toEqual({ title: 'unauthorized' });
  });
});

test.describe('with a session', () => {
  test.beforeEach(async ({ request }) => {
    await logIn(request);
    await clearRegistry(request);
    await setInstanceDown(request, 'flaky', false);
    await clearStubLog(request);
  });

  test('a write with a foreign Origin, or none, is refused and writes nothing', async ({
    request,
  }) => {
    const data = {
      name: 'east',
      api_url: instanceUrl('connected'),
      web_url: 'http://127.0.0.1:4999/east',
      token: READ_TOKEN,
    };
    const foreign: Record<string, string>[] = [{ Origin: 'http://evil.example' }, {}];
    for (const headers of foreign) {
      const response = await request.post('/api/instances', { data, headers });
      expect(response.status()).toBe(403);
      expect(await response.json()).toEqual({ title: 'forbidden origin' });
    }
    expect(await listInstances(request)).toEqual([]);
    expect(await stubLog(request)).toEqual([]);
  });

  test('a writing token is refused and nothing is saved', async ({ request }) => {
    const response = await register(request, 'east', 'connected', WRITE_TOKEN);

    expect(response.status()).toBe(422);
    const body = await response.json();
    expect(body.field).toBe('token');
    expect(body.message).toBe('This token can change the instance. Use its read-only token.');
    expect(body.read.instance_id).toBe('');
    expect(JSON.stringify(body)).not.toContain(WRITE_TOKEN);
    expect(await listInstances(request)).toEqual([]);
  });

  for (const [scenario, field, message] of [
    ['silent', 'api_url', 'No answer from this address.'],
    ['old', 'api_url', 'This instance runs 0.9.0, too old for Garden. Upgrade it to connect.'],
    ['unconfirmed', 'token', 'Garden could not confirm this token is read-only.'],
  ] as const) {
    test(`registering the ${scenario} instance is refused on ${field}`, async ({ request }) => {
      const response = await register(request, 'east', scenario);
      expect(response.status()).toBe(422);
      expect(await response.json()).toMatchObject({ field, message });
      expect(await listInstances(request)).toEqual([]);
    });
  }

  test('a token the instance refuses is not saved', async ({ request }) => {
    const response = await register(request, 'east', 'connected', 'some-other-token');
    expect(response.status()).toBe(422);
    expect(await response.json()).toMatchObject({
      field: 'token',
      message: 'The instance refused this token.',
    });
    expect(await listInstances(request)).toEqual([]);
  });

  test('a checked read token is saved, never returned, and read back as connected', async ({
    request,
  }) => {
    const created = await register(request, 'east');
    expect(created.status()).toBe(201);
    const { instance, read } = await created.json();
    expect(instance).toEqual({
      id: expect.any(String),
      name: 'east',
      api_url: instanceUrl('connected'),
      web_url: 'http://127.0.0.1:4999/east',
      has_token: true,
    });
    expect(read).toMatchObject({
      instance_id: instance.id,
      outcome: 'connected',
      version: '1.0.0-beta.14',
      failure: null,
    });

    const list = await request.get('/api/instances');
    expect(await list.text()).not.toContain(READ_TOKEN);
    expect(await list.json()).toEqual([instance]);

    const answer = await request.get(`/api/instances/${instance.id}/read`);
    expect(answer.status()).toBe(200);
    const body = await answer.text();
    expect(body).not.toContain(READ_TOKEN);
    expect(JSON.parse(body)).toMatchObject({
      instance_id: instance.id,
      outcome: 'connected',
      version: '1.0.0-beta.14',
      overview: { overview_contract: 1, instance: { name: 'served-east' } },
      failure: null,
    });

    // AC-12: Garden only ever GETs, and sends the token to that instance's address alone
    const calls = await stubLog(request);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.method).toBe('GET');
      expect(call.path.startsWith('/i/connected/')).toBe(true);
      // `/healthz` is public: it never carries the token
      if (call.path.endsWith('/healthz')) expect(call.authorization).toBeNull();
    }
  });

  test('an instance that stops answering reads as not answering, with its cause', async ({
    request,
  }) => {
    const created = await register(request, 'flaky-east', 'flaky');
    expect(created.status()).toBe(201);
    const { instance } = await created.json();

    await setInstanceDown(request, 'flaky', true);
    const answer = await request.get(`/api/instances/${instance.id}/read`);
    expect(answer.status()).toBe(200);
    expect(await answer.json()).toMatchObject({
      outcome: 'not_answering',
      version: null,
      overview: null,
      failure: { call: 'healthz', kind: 'status', status: 503 },
    });
  });

  test('an unknown instance is 404 and calls no instance', async ({ request }) => {
    const answer = await request.get('/api/instances/0190a000-0000-7000-8000-000000000000/read');
    expect(answer.status()).toBe(404);
    expect(await stubLog(request)).toEqual([]);
  });

  test('an Edit that changes the API address asks for the token again', async ({ request }) => {
    const { instance } = await (await register(request, 'east')).json();

    const moved = await request.put(`/api/instances/${instance.id}`, {
      headers: SAME_ORIGIN,
      data: { name: 'east', api_url: instanceUrl('flaky'), web_url: instance.web_url },
    });
    expect(moved.status()).toBe(422);
    expect(await moved.json()).toEqual({
      field: 'token',
      message: 'Paste the read-only token again: the API address changed.',
    });

    // a trailing slash is the same address: the saved token reads it
    const renamed = await request.put(`/api/instances/${instance.id}`, {
      headers: SAME_ORIGIN,
      data: { name: 'east-renamed', api_url: `${instance.api_url}/`, web_url: instance.web_url },
    });
    expect(renamed.status()).toBe(200);
    expect((await renamed.json()).instance.name).toBe('east-renamed');
    expect((await listInstances(request)).map((entry) => entry.name)).toEqual(['east-renamed']);
  });

  test('Remove deletes the entry once', async ({ request }) => {
    const { instance } = await (await register(request, 'east')).json();

    const removed = await request.delete(`/api/instances/${instance.id}`, { headers: SAME_ORIGIN });
    expect(removed.status()).toBe(204);
    expect(await listInstances(request)).toEqual([]);

    const again = await request.delete(`/api/instances/${instance.id}`, { headers: SAME_ORIGIN });
    expect(again.status()).toBe(404);
  });
});
