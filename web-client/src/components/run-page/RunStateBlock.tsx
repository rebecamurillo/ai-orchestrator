import type { RunDetailOut, SignalKind } from '../../lib/run/detail';
import { stateBlock, type StateBlock } from '../../lib/run/state-block';
import StateBadge from '../state/StateBadge';
import '../../styles/run-page.css';

interface Props {
  detail: RunDetailOut;
  now: Date;
  onSignal: (kind: SignalKind) => void;
  onAnswer: () => void;
}

function Action({
  block,
  onSignal,
  onAnswer,
}: Omit<Props, 'detail' | 'now'> & { block: StateBlock }) {
  switch (block.button) {
    case 'pause':
      return (
        <button type="button" className="rp-btn" onClick={() => onSignal('pause')}>
          Pause
        </button>
      );
    case 'retry':
      return (
        <button type="button" className="rp-btn rp-btn-primary" onClick={() => onSignal('retry')}>
          Retry step
        </button>
      );
    case 'answer':
      return (
        <button type="button" className="rp-btn rp-btn-primary" onClick={onAnswer}>
          Answer
        </button>
      );
    case 'open-pr':
      return (
        <a className="rp-btn rp-btn-primary" href={block.prUrl} target="_blank" rel="noopener">
          {`Open pull request #${block.prNumber} ↗`}
        </a>
      );
    default:
      return null;
  }
}

/** The one place the run's state is said in full (EXPERIENCE § 4.1). */
export default function RunStateBlock({ detail, now, onSignal, onAnswer }: Props) {
  const block = stateBlock(detail, now);
  return (
    <section className="rp-state" data-state={block.shown} aria-label="State">
      <span
        className="state state-rule rp-state-rule"
        data-state={block.shown}
        aria-hidden="true"
      />
      <StateBadge shown={block.shown} size="block" />
      <div className="rp-state-text">
        <div className="rp-state-reason" data-testid="state-reason">
          {block.reason}
        </div>
        {block.next !== null ? (
          <div className="rp-state-next" data-testid="state-next">
            {block.next}
          </div>
        ) : null}
      </div>
      <div className="rp-state-act">
        <Action block={block} onSignal={onSignal} onAnswer={onAnswer} />
      </div>
    </section>
  );
}
