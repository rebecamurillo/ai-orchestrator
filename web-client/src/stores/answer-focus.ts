/** The state block's *Answer* hands focus to the request, which may not be mounted yet (another
 * panel tab, or the phone's diagram pane): the pending flag lets it take focus when it mounts. */
import { atom } from 'nanostores';

/** Counts requests: nanostores does not notify an equal value. */
export const $answerRequest = atom(0);
export const $answerPending = atom(false);

export function requestAnswer(): void {
  $answerPending.set(true);
  $answerRequest.set($answerRequest.get() + 1);
}

/** Whether a request is waiting for focus; reading it clears it. */
export function takeAnswerFocus(): boolean {
  const pending = $answerPending.get();
  $answerPending.set(false);
  return pending;
}
