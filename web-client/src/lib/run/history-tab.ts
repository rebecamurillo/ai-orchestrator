/**
 * The History tab's rows (EXPERIENCE § 4.6): exactly the gate-record lines, newest first. The
 * API sends them oldest first (`gate_records.py::list_for_run`). No row is made up from step
 * names (Operator decision 2026-09-30: no template content in product code).
 */
import { calculatedAt } from '../metrics/format';
import { stepAt, type RunDetailOut } from './detail';

export const HISTORY_PAGE = 50;

export type HistoryRow = { id: string; time: string; who: string; you: boolean; event: string };

export function historyRows(detail: RunDetailOut): HistoryRow[] {
  return detail.gate_record
    .map((line) => {
      const you = line.actor === 'operator';
      const label =
        line.path === null ? null : (stepAt(detail.steps, line.path)?.label ?? line.path);
      const word = line.event.replaceAll('_', ' ');
      let event = you && label !== null ? `${word} ${label}` : word;
      if (line.text !== '' && line.text !== word) event += ` — ${line.text}`;
      if (line.attempt_n != null) event += ` · attempt ${line.attempt_n}`;
      if (line.mode) event += ` · ${line.mode}`;
      return {
        id: line.id,
        time: calculatedAt(line.at),
        who: you ? 'you' : (label ?? 'run'),
        you,
        event,
      };
    })
    .reverse();
}

export function historyFooter(shown: number, total: number): string {
  return `newest first · ${shown} shown of ${total}`;
}
