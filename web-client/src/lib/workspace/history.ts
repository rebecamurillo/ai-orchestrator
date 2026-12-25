/**
 * The workspace History rows (EXPERIENCE § 5 History; ARCHITECTURE.md § 4b): the items of
 * `GET /initiatives/{id}/history` as served, newest first. The browser merges, sorts and counts
 * nothing; no run detail is read, so a row names its step by the served `path`.
 */
import type { components } from '../../api/schema';
import { calculatedAt } from '../metrics/format';
import { gateRow, type HistoryRow } from '../run/history-tab';

type HistoryItem = components['schemas']['InitiativeHistoryItemOut'];

export const HISTORY_COUNT_LIMIT = 1;

export interface HistoryLine extends HistoryRow {
  workflow: string;
  round: string | null;
  runId: string;
}

export function historyLine(item: HistoryItem): HistoryLine {
  return {
    id: item.id,
    time: calculatedAt(item.at),
    workflow: `workflow ${item.workflow} · ${item.workflow_name}`,
    round: item.round > 1 ? `round ${item.round}` : null,
    runId: item.run_id,
    ...gateRow(item, item.path),
  };
}

export function historyRequest(initiativeId: string, cursor: string | null, limit: number) {
  return {
    params: {
      path: { initiative_id: initiativeId },
      query: cursor === null ? { limit } : { limit, cursor },
    },
  };
}
