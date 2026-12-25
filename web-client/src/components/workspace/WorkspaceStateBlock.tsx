import type { ReactNode } from 'react';

import type { InitiativeDetail } from '../../lib/initiative/page';
import type { SignalKind } from '../../lib/run/signals';
import type { WorkspaceBlock } from '../../lib/workspace/state-block';
import BudgetStop from '../initiative/BudgetStop';
import RestartButton from '../initiative/RestartButton';
import { StateAction } from '../run-page/RunStateBlock';
import StateBadge from '../state/StateBadge';
import '../../styles/run-page.css';
import '../../styles/workspace.css';

interface Props {
  detail: InitiativeDetail;
  block: WorkspaceBlock;
  /** The current workflow's run, whose page holds the request until story 4. */
  runId: string | null;
  onSignal(kind: SignalKind): void;
  /** The reopen button, when an advance stop calls for it here. */
  reopen?: ReactNode;
}

function Actions({ detail, block, runId, onSignal, reopen }: Props) {
  const stop = block.stop;
  if (stop) {
    return (
      <>
        {stop.kind === 'budget' ? (
          <BudgetStop projectId={detail.project?.id ?? detail.project_id} />
        ) : null}
        {stop.restart ? (
          <RestartButton
            key={stop.restart.kind === 'retry' ? stop.restart.runId : stop.restart.step}
            detail={detail}
            restart={stop.restart}
          />
        ) : null}
        {stop.kind === 'advance' ? reopen : null}
      </>
    );
  }
  if (block.button === 'answer') {
    return runId ? (
      <a className="rp-btn rp-btn-primary" href={`/runs/${runId}`}>
        Answer
      </a>
    ) : null;
  }
  return <StateAction block={block} onSignal={onSignal} onAnswer={() => undefined} />;
}

/** The one place the initiative's state is said in full (EXPERIENCE § 5). */
export default function WorkspaceStateBlock(props: Props) {
  const { block } = props;
  return (
    <section
      className="rp-state"
      data-state={block.shown}
      data-testid="ws-state"
      aria-label="State"
      aria-live="polite"
    >
      <span
        className="state state-rule rp-state-rule"
        data-state={block.shown}
        aria-hidden="true"
      />
      <StateBadge shown={block.shown} size="block" />
      <div className="rp-state-text">
        <div className="rp-state-reason" data-testid="state-reason">
          <span className="ws-state-pos">{block.prefix}</span>
          {block.reason}
        </div>
        {block.next !== null ? (
          <div className="rp-state-next" data-testid="state-next">
            {block.next}
          </div>
        ) : null}
      </div>
      <div className="rp-state-act">
        <Actions {...props} />
      </div>
    </section>
  );
}
