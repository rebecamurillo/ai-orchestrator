/**
 * Garden's own routes as the browser calls them (G-1): same origin, the session cookie, never
 * an instance. eslint forbids `fetch` in `src/stores/**`, so the store reaches Garden only here.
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

const NO_ANSWER: GardenCall<never> = {
  kind: 'failed',
  failure: { call: 'garden', kind: 'no_answer', status: null },
};

async function get<T>(path: string): Promise<GardenCall<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    return NO_ANSWER;
  }
  if (response.status === 401) return { kind: 'session_ended' };
  if (!response.ok) {
    return { kind: 'failed', failure: { call: 'garden', kind: 'status', status: response.status } };
  }
  try {
    return { kind: 'ok', body: (await response.json()) as T };
  } catch {
    return NO_ANSWER;
  }
}

export function readInstanceRoute(id: string): Promise<GardenCall<ReadResult>> {
  return get<ReadResult>(`/api/instances/${encodeURIComponent(id)}/read`);
}

export function listInstances(): Promise<GardenCall<RegistryItem[]>> {
  return get<RegistryItem[]>('/api/instances');
}
