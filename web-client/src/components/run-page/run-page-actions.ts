/** The run page's refusal line and the state block's Answer, kept out of the island. */
import type { components } from '../../api/schema';
import { requestAnswer, takeAnswerFocus } from '../../stores/answer-focus';

type ProblemDetail = components['schemas']['ProblemDetail'];

export function refusal(error: ProblemDetail): string {
  // a request that never reached the API names itself, as the failed-read readout does
  if (error.status === 0 && error.detail) return error.detail;
  return `The signal was not recorded: ${error.detail ?? error.title}.`;
}

/** The state block's Answer: Now shows (another tab, the phone's diagram pane) and the request's
 * first choice takes focus — here when it is already on the page, else when it mounts. */
export function focusAnswer(): void {
  requestAnswer();
  const now = document.getElementById('now');
  const target =
    document.querySelector<HTMLElement>('#request input[name="request-choice"]') ??
    document.querySelector<HTMLElement>('#request textarea') ??
    now;
  if (!target) return;
  takeAnswerFocus();
  now?.scrollIntoView({ block: 'nearest' });
  target.focus();
  // at phone width the panel is hidden until this click's render shows it
  if (document.activeElement !== target) setTimeout(() => target.focus(), 0);
}
