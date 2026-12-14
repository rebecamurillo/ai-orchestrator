/**
 * The beta.7 run addresses and what they still mean (ARCHITECTURE.md UI-4, BR-21, P-2): the one
 * module allowed to name `/workflows/{id}`. The redirects are permanent — the back end itself
 * still writes `/workflows/{id}` links (`notify/format.py`, `chat_message.py`).
 *
 * The fragment (`#step-{seq}`) never reaches the server; the browser keeps it across a 3xx whose
 * `Location` has none (RFC 9110 § 10.2.2).
 */
import { runAddress } from './left-address';

export const TAB_MEANING: Record<string, 'steps' | 'history' | 'now' | 'metrics'> = {
  steps: 'steps',
  gate: 'history',
  session: 'now',
  metrics: 'metrics',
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

export function runRedirect(id: string, search: string): string {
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
