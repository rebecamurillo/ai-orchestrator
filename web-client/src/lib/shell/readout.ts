/**
 * The shell's view of the two counts it reads, and the words the readout and the failure
 * sentences make of it (ARCHITECTURE UI-7). Figures are printed as read; nothing is summed.
 */
import type { components } from '../../api/schema';

type BoardCountsOut = components['schemas']['BoardCountsOut'];
type ListCountsOut = components['schemas']['ListCountsOut'];

export type ReadError = { status: number | null; at: number };

export type ShellView = {
  board: { counts: BoardCountsOut; generated_at: string } | null;
  boardError: ReadError | null;
  initiatives: ListCountsOut | null;
  initiativesError: ReadError | null;
  lastOkAt: number | null;
  startedAt: number;
};

export const STALE_MS = 60_000;

const NOT_ANSWERING = ' — the instance is not answering';

export function emptyView(startedAt: number): ShellView {
  return {
    board: null,
    boardError: null,
    initiatives: null,
    initiativesError: null,
    lastOkAt: null,
    startedAt,
  };
}

export function ageWords(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h`;
}

export function readoutText(
  view: ShellView,
  nowMs: number,
): { figures: string; age: string; stale: boolean } {
  const counts = view.board?.counts;
  const figures = counts
    ? `${counts.running} running · ${counts.queued} queued · ${counts.needs_you} waiting on you`
    : '— running · — queued · — waiting on you';
  const stale = nowMs - (view.lastOkAt ?? view.startedAt) > STALE_MS;
  const base = view.board
    ? `updated ${ageWords((nowMs - Date.parse(view.board.generated_at)) / 1000)} ago`
    : 'not read yet';
  return { figures, age: stale ? base + NOT_ANSWERING : base, stale };
}

const pad = (n: number) => String(n).padStart(2, '0');

export function failureSentence(region: 'Initiatives' | 'Runs', error: ReadError): string {
  const at = new Date(error.at);
  const clock = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const answer =
    error.status === null
      ? `The orchestrator did not answer at ${clock}.`
      : `The orchestrator answered ${error.status} at ${clock}.`;
  return `${region} counts could not be read. ${answer}`;
}
