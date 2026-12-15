/**
 * The `/` key's search request (EXPERIENCE § 11). With an F1 search on the page, `/` focuses
 * it; otherwise the run page opens its Files tab and the search stays pending until the next
 * F1 mount takes it — taking clears it, so a later mount never steals focus from an old `/`.
 */
import { atom } from 'nanostores';

import { requestFilesTab } from './files-focus';

export const $filesSearchPending = atom(false);

export function openFilesSearch(doc: Document = document): void {
  const field = doc.querySelector<HTMLInputElement>('input[data-files-search]:not(:disabled)');
  // a field in a collapsed pane (display:none) refuses focus: ask for the tab instead
  field?.focus();
  if (field && doc.activeElement === field) return;
  $filesSearchPending.set(true);
  requestFilesTab();
}

export function takePendingSearch(): boolean {
  const pending = $filesSearchPending.get();
  if (pending) $filesSearchPending.set(false);
  return pending;
}
