import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createStubInstances } from '../e2e/stub-instances.mjs';
import type { components } from '../../src/api/schema';

type Overview = components['schemas']['OverviewOut'];

const READ = 'r';
const WRITE = 'w';
let server: Server;
let base: string;

beforeAll(async () => {
  server = createStubInstances({ readToken: READ, writeToken: WRITE });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await fetch(`${base}/control/b/up`, { method: 'POST' });
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const get = (path: string, token?: string) =>
  fetch(`${base}${path}`, token ? { headers: { Authorization: `Bearer ${token}` } } : {});

async function overview(prefix: string): Promise<Overview> {
  const response = await get(`${prefix}/api/v1/overview`, READ);
  expect(response.status).toBe(200);
  return (await response.json()) as Overview;
}

describe('the three demo instances', () => {
  it.each(['/a', '/b', '/c'])('%s answers /healthz with a status and a version', async (prefix) => {
    const response = await get(`${prefix}/healthz`);

    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string; version: string };
    expect(body.status).toBe('ok');
    expect(typeof body.version).toBe('string');
  });

  it.each(['/a', '/b'])('%s overview is contract 1 with no initiative status', async (prefix) => {
    const body = await overview(prefix);

    expect(body.overview_contract).toBe(1);
    expect(body.initiatives.length).toBeGreaterThan(0);
    expect(body.initiatives.every((initiative) => !('status' in initiative))).toBe(true);
  });

  it('a holds a running run on an initiative with a cost, and one outside any with none', async () => {
    const body = await overview('/a');

    const onInitiative = body.runs.find((run) => run.initiative_id !== null);
    expect(onInitiative?.status).toBe('running');
    expect(onInitiative?.cost_usd).not.toBeNull();
    expect(body.initiatives.map((i) => i.id)).toContain(onInitiative?.initiative_id);

    const outside = body.runs.find((run) => run.initiative_id === null);
    expect(outside).toBeDefined();
    expect(outside?.cost_usd).toBeNull();
  });

  it('b holds a run waiting on the operator with a reason and a step address', async () => {
    const body = await overview('/b');

    const waiting = body.runs.find((run) => run.status === 'needs_you');
    expect(waiting?.park?.reason).not.toBeNull();
    expect(waiting?.park?.step_path).not.toBeNull();
  });

  it('c answers the overview 404, as an instance too old for Garden', async () => {
    expect((await get('/c/api/v1/overview', READ)).status).toBe(404);
  });

  it('an overview without a known token answers 401', async () => {
    expect((await get('/a/api/v1/overview')).status).toBe(401);
    expect((await get('/a/api/v1/overview', 'unknown')).status).toBe(401);
  });

  it.each(['/a', '/b', '/c'])(
    '%s ping refuses the read token and accepts the write token',
    async (prefix) => {
      expect((await get(`${prefix}/api/v1/ping`, READ)).status).toBe(403);
      expect((await get(`${prefix}/api/v1/ping`, WRITE)).status).toBe(200);
    },
  );

  it('b stops answering on control, a keeps answering, and b comes back', async () => {
    expect((await fetch(`${base}/control/b/down`, { method: 'POST' })).status).toBe(204);

    await expect(get('/b/healthz')).rejects.toThrow();
    await expect(get('/b/api/v1/overview', READ)).rejects.toThrow();
    expect((await get('/a/healthz')).status).toBe(200);

    expect((await fetch(`${base}/control/b/up`, { method: 'POST' })).status).toBe(204);
    expect((await get('/b/healthz')).status).toBe(200);
  });
});

describe('the scenario instances the other specs read', () => {
  it('keeps /i/connected and the request log', async () => {
    await fetch(`${base}/control/log`, { method: 'DELETE' });

    expect((await get('/i/connected/healthz')).status).toBe(200);
    expect((await get('/i/old/api/v1/overview', READ)).status).toBe(404);

    const log = (await (await get('/control/log')).json()) as { path: string }[];
    expect(log.map((entry) => entry.path)).toEqual([
      '/i/connected/healthz',
      '/i/old/api/v1/overview',
    ]);
  });
});
