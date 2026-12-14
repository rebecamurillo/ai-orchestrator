/**
 * The stop of the initiative, stated where it happened: one banner under the workflow track
 * with the answers its facts call for. Which banner, and every line, is `lib/initiative/stops`.
 */
import type { ReactNode } from 'react';

import type { InitiativeDetail } from '../../lib/initiative/page';
import { stopBanner } from '../../lib/initiative/stops';
import BudgetStop from './BudgetStop';
import RestartButton from './RestartButton';

interface Props {
  detail: InitiativeDetail;
  selectedPosition: number;
  onCancel(): void;
  reopen?: ReactNode;
}

export default function StopBanner({ detail, selectedPosition, onCancel, reopen }: Props) {
  const b = stopBanner(detail, selectedPosition);
  if (!b) return null;
  return (
    <section
      className="ini-stop"
      data-testid="ini-stop"
      data-signal={b.tone === 'red' ? 'failed' : 'needs-you'}
      aria-live="polite"
    >
      <p className="ini-stop-head">{b.head}</p>
      {b.body ? <p className="ini-stop-body">{b.body}</p> : null}
      <div className="ini-stop-actions">
        {b.kind === 'budget' ? (
          <BudgetStop projectId={detail.project?.id ?? detail.project_id} />
        ) : null}
        {b.restart ? (
          <RestartButton
            key={b.restart.kind === 'retry' ? b.restart.runId : b.restart.step}
            detail={detail}
            restart={b.restart}
          />
        ) : null}
        {b.kind === 'advance' ? reopen : null}
        <button type="button" className="danger" data-testid="ini-cancel" onClick={onCancel}>
          Cancel initiative
        </button>
      </div>
    </section>
  );
}
