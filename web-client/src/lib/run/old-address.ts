/**
 * The beta.7 run addresses and what they still mean (ARCHITECTURE.md UI-4, BR-21, P-2): the one
 * module allowed to name `/workflows/{id}`, and the one mapping `/workflows/{id}?tab=metrics` and
 * `/runs/{id}?tab=metrics` to the metrics page. The redirects are permanent — the back end itself
 * still writes `/workflows/{id}` links (`notify/format.py`, `chat_message.py`).
 *
 * The fragment (`#step-{seq}`) never reaches the server; the browser keeps it across a 3xx whose
 * `Location` has none (RFC 9110 § 10.2.2).
 */
import { metricsAddress, runAddress } from './left-address';

export const TAB_MEANING: Record<string, 'steps' | 'history' | 'now'> = {
  steps: 'steps',
  gate: 'history',
  session: 'now',
};

export function newSearch(search: string): string {
  const q = new URLSearchParams(search);
  const tab = q.get('tab');
  if (tab !== null) {
    const meaning = Object.hasOwn(TAB_MEANING, tab) ? TAB_MEANING[tab] : undefined;
    if (meaning === undefined) q.delete('tab');
    else q.set('tab', meaning);
  }
  const text = q.toString();
  return text === '' ? '' : `?${text}`;
}

export function isMetricsSearch(search: string): boolean {
  return new URLSearchParams(search).get('tab') === 'metrics';
}

/** The metrics page with `tab` dropped and every other parameter kept in order. */
export function metricsRedirect(id: string, search: string): string {
  const q = new URLSearchParams(search);
  q.delete('tab');
  const text = q.toString();
  return metricsAddress(id) + (text === '' ? '' : `?${text}`);
}

export function runRedirect(id: string, search: string): string {
  if (isMetricsSearch(search)) return metricsRedirect(id, search);
  return runAddress(id) + newSearch(search);
}

/** `rest` is the still-encoded remainder after `/workflows/{id}/steps/`, passed through as is. */
export function stepRedirect(id: string, rest: string, search: string): string {
  return `${runAddress(id)}/steps/${rest}${newSearch(search)}`;
}

export function redirect(location: string): Response {
  return new Response(null, {
    status: 308,
    // a cached 308 would outlive a rollback to beta.7 and strand the link on /runs/{id}
    headers: { Location: location, 'Cache-Control': 'no-store' },
  });
}
