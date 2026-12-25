/** Restart step: retries the open session, or reopens the step whose spec run ended. */
import { useState } from 'react';

import { api } from '../../api/client';
import type { InitiativeDetail } from '../../lib/initiative/page';
import type { Restart } from '../../lib/initiative/stops';
import { forceTick } from '../../stores/poll';

export default function RestartButton({
  detail,
  restart,
}: {
  detail: InitiativeDetail;
  restart: Restart;
}) {
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function restartStep(): Promise<void> {
    if (posting) return;
    setPosting(true);
    try {
      const { error: problem } =
        restart.kind === 'retry'
          ? await api.POST('/runs/{run_id}/session/retry', {
              params: { path: { run_id: restart.runId } },
            })
          : await api.POST('/initiatives/{initiative_id}/reopen', {
              params: { path: { initiative_id: detail.id } },
              body: { step: restart.step, reason: restart.reason },
            });
      if (problem) {
        const p = problem as { detail?: string; title?: string };
        setError(p.detail ?? p.title ?? 'The step was not restarted.');
        setPosting(false);
        return;
      }
      setError(null);
      // Stays disabled until the poll replaces this stop: a second post would restart twice.
      forceTick();
    } catch {
      setError('The step was not restarted.');
      setPosting(false);
    }
  }

  return (
    <>
      {error ? <p role="alert">{error}</p> : null}
      <button
        type="button"
        className="primary"
        data-testid="ini-restart"
        disabled={posting}
        onClick={() => void restartStep()}
      >
        Restart step
      </button>
    </>
  );
}
