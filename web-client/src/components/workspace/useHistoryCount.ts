/**
 * "History (n)": `total` of `GET /initiatives/{id}/history?limit=1`, read on mount and on each
 * `$poll` tick while the tab is visible. No timer of its own; a failed read keeps the last total.
 */
import { useEffect, useState } from 'react';
import { useStore } from '@nanostores/react';

import { api } from '../../api/client';
import { HISTORY_COUNT_LIMIT, historyRequest } from '../../lib/workspace/history';
import { $poll } from '../../stores/poll';

export default function useHistoryCount(initiativeId: string): number | null {
  const tick = useStore($poll);
  const [total, setTotal] = useState<number | null>(null);

  useEffect(() => {
    if (document.visibilityState === 'hidden') return;
    let live = true;
    api
      .GET(
        '/initiatives/{initiative_id}/history',
        historyRequest(initiativeId, null, HISTORY_COUNT_LIMIT),
      )
      .then(({ data }) => {
        if (live && typeof data?.total === 'number') setTotal(data.total);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [initiativeId, tick]);

  return total;
}
