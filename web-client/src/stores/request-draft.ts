/** The request's note and its last sent answer, outside the component: Now unmounts on a tab
 * switch, and a note typed while the run waited must survive the run moving on unanswered. */
import { atom } from 'nanostores';

export interface RequestDraft {
  runId: string | null;
  note: string;
  sent: { at: string; text: string; stop: number } | null;
}

const EMPTY: RequestDraft = { runId: null, note: '', sent: null };

export const $requestDraft = atom<RequestDraft>(EMPTY);

export function setNote(runId: string, note: string): void {
  const draft = $requestDraft.get();
  $requestDraft.set(draft.runId === runId ? { ...draft, note } : { runId, note, sent: null });
}

export function dismissNote(): void {
  $requestDraft.set({ ...$requestDraft.get(), note: '' });
}

export function markSent(runId: string, text: string, stop: number): void {
  $requestDraft.set({ runId, note: '', sent: { at: new Date().toISOString(), text, stop } });
}

/** On a run-id change: a draft written for another run never shows on this one. */
export function resetRequestDraft(runId: string | null): void {
  if ($requestDraft.get().runId !== runId) $requestDraft.set({ ...EMPTY, runId });
}
