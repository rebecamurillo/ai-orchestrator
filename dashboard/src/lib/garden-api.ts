/**
 * Garden's own routes as the browser calls them (G-1): same origin, the session cookie, never
 * an instance. eslint forbids `fetch` in `src/stores/**` and `src/islands/**`, so the store and
 * the islands reach Garden only here.
 */
import type { Failure, ReadResult } from './read-result';

export type RegistryItem = {
  id: string;
  name: string;
  api_url: string;
  web_url: string;
  has_token: boolean;
};

export type GardenCall<T> =
  { kind: 'ok'; body: T } | { kind: 'session_ended' } | { kind: 'failed'; failure: Failure };

export type InstanceFields = { name: string; api_url: string; web_url: string; token: string };

export type WriteCall<T> = GardenCall<T> | { kind: 'refused'; field: string; message: string };

export type SavedInstance = { instance: RegistryItem; read: ReadResult };

const NO_ANSWER: GardenCall<never> = {
  kind: 'failed',
  failure: { call: 'garden', kind: 'no_answer', status: null },
};

function statusFailure(status: number): GardenCall<never> {
  return { kind: 'failed', failure: { call: 'garden', kind: 'status', status } };
}

async function send(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<Response | null> {
  const init: RequestInit = { method, credentials: 'same-origin', cache: 'no-store' };
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  try {
    return await fetch(path, init);
  } catch {
    return null;
  }
}

async function okBody<T>(response: Response): Promise<GardenCall<T>> {
  if (response.status === 204) return { kind: 'ok', body: null as T };
  try {
    return { kind: 'ok', body: (await response.json()) as T };
  } catch {
    return NO_ANSWER;
  }
}

async function get<T>(path: string): Promise<GardenCall<T>> {
  const response = await send('GET', path);
  if (response === null) return NO_ANSWER;
  if (response.status === 401) return { kind: 'session_ended' };
  if (!response.ok) return statusFailure(response.status);
  return okBody<T>(response);
}

async function refusal(response: Response): Promise<WriteCall<never> | null> {
  if (response.status < 400 || response.status >= 500) return null;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null) return null;
  const { field, message } = body as Record<string, unknown>;
  if (typeof field !== 'string' || typeof message !== 'string') return null;
  return { kind: 'refused', field, message };
}

async function write<T>(
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<WriteCall<T>> {
  const response = await send(method, path, body);
  if (response === null) return NO_ANSWER;
  if (response.status === 401) return { kind: 'session_ended' };
  if (!response.ok) return (await refusal(response)) ?? statusFailure(response.status);
  return okBody<T>(response);
}

const instancePath = (id: string) => `/api/instances/${encodeURIComponent(id)}`;

export function readInstanceRoute(id: string): Promise<GardenCall<ReadResult>> {
  return get<ReadResult>(`${instancePath(id)}/read`);
}

export function listInstances(): Promise<GardenCall<RegistryItem[]>> {
  return get<RegistryItem[]>('/api/instances');
}

export function createInstance(fields: InstanceFields): Promise<WriteCall<SavedInstance>> {
  return write<SavedInstance>('POST', '/api/instances', fields);
}

/** An empty token keeps the saved one: the key is left out, so it never travels. */
export function updateInstance(
  id: string,
  fields: InstanceFields,
): Promise<WriteCall<SavedInstance>> {
  const { token, ...rest } = fields;
  return write<SavedInstance>('PUT', instancePath(id), token.trim() === '' ? rest : fields);
}

export function removeInstance(id: string): Promise<WriteCall<null>> {
  return write<null>('DELETE', instancePath(id));
}
