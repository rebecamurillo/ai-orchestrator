/** The diagram's *Files* button hands a node path (`epics[0]`, `epics[0].stories[1]`) to the files panel. */
import { atom } from 'nanostores';

export const $filesFocus = atom<string | null>(null);

/** Counts *Files* clicks: nanostores does not notify an equal value, and a second click on the
 * same node must still open the run panel's Files tab. */
export const $filesRequest = atom(0);

export function focusFiles(path: string): void {
  $filesFocus.set(path);
  requestFilesTab();
}

/** Opens the run panel's Files tab without moving its focus. */
export function requestFilesTab(): void {
  $filesRequest.set($filesRequest.get() + 1);
}
