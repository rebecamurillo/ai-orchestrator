/**
 * The instance client (G-1, G-5): the only module that calls an instance, server side. It
 * sends exactly `GET /healthz`, `GET /api/v1/overview` and `GET /api/v1/ping`, never follows a
 * redirect (a token must not travel to another host) and waits 5 s at most. It never logs.
 */
import createClient from 'openapi-fetch';

import type { paths } from '../api/schema';
import { type CallResult, UNREADABLE, classify, healthAnswered } from '../lib/classify';
import type { ReadResult } from '../lib/read-result';

export const TIMEOUT_MS = 5000;

export type ProbeResult = { status: number } | { failure: 'timeout' | 'no_answer' | 'redirect' };

export type InstanceClient = {
  readInstance: (instance_id: string, api_url: string, token: string) => Promise<ReadResult>;
  probe: (api_url: string, token: string) => Promise<ProbeResult>;
};

type InstancePath = '/healthz' | '/api/v1/overview' | '/api/v1/ping';

function parse(text: unknown): unknown {
  if (typeof text !== 'string' || text === '') return UNREADABLE;
  try {
    return JSON.parse(text);
  } catch {
    return UNREADABLE;
  }
}

async function call(api_url: string, path: InstancePath, token?: string): Promise<CallResult> {
  const client = createClient<paths>({ baseUrl: api_url });
  try {
    const { data, response } = await client.GET(path, {
      // read at call time, so a test's stubbed global is the one used
      fetch: (request: Request) => globalThis.fetch(request),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // text, so an unparsable 2xx body keeps its status
      parseAs: 'text',
      ...(token === undefined ? {} : { headers: { Authorization: `Bearer ${token}` } }),
    });
    const redirected =
      (response.status >= 300 && response.status < 400) || response.type === 'opaqueredirect';
    return {
      kind: 'answered',
      status: response.status,
      redirected,
      body: response.ok ? parse(data) : UNREADABLE,
    };
  } catch (error) {
    const name = (error as { name?: unknown } | null)?.name;
    return { kind: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'no_answer' };
  }
}

export function healthz(api_url: string): Promise<CallResult> {
  return call(api_url, '/healthz');
}

export function overview(api_url: string, token: string): Promise<CallResult> {
  return call(api_url, '/api/v1/overview', token);
}

export function ping(api_url: string, token: string): Promise<CallResult> {
  return call(api_url, '/api/v1/ping', token);
}

export async function readInstance(
  instance_id: string,
  api_url: string,
  token: string,
  now: () => Date = () => new Date(),
): Promise<ReadResult> {
  const health = await healthz(api_url);
  const answer = healthAnswered(health) ? await overview(api_url, token) : null;
  return classify(instance_id, health, answer, now().toISOString());
}

export async function probe(api_url: string, token: string): Promise<ProbeResult> {
  const result = await ping(api_url, token);
  if (result.kind !== 'answered') return { failure: result.kind };
  return result.redirected ? { failure: 'redirect' } : { status: result.status };
}

export const instanceClient: InstanceClient = { readInstance, probe };
