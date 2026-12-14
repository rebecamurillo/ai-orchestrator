/**
 * The head of the step Now shows: name, state, model · attempt · time · cost, and the three
 * ways into the step. Each opens today's step drawer until story 6 gives the step its address.
 */
import type { StepRowOut } from '../../lib/run/detail';
import { stepHeadMeta } from '../../lib/run/now';
import { stateOfString } from '../../lib/state-map';
import { openStepDrawer } from '../../stores/step-drawer';
import StateBadge from '../state/StateBadge';

interface Props {
  step: StepRowOut;
  now: Date;
}

const OPENERS = [
  ['attempts', 'attempts'],
  ['prompt', 'prompt'],
  ['open', 'open step'],
] as const;

export default function NowStepHead({ step, now }: Props) {
  const n = step.latest?.n ?? step.attempts;
  return (
    <div className="rp-now-head">
      <div className="rp-now-title">
        <span className="rp-now-name">{step.label}</span>
        <code className="rp-now-path">{step.path}</code>
        <StateBadge shown={stateOfString(step.status)} />
      </div>
      <p className="rp-now-meta">{stepHeadMeta(step, now)}</p>
      <div className="rp-now-open">
        {OPENERS.map(([key, word]) => {
          const id = `rp-now-${key}-${step.seq}`;
          return (
            <button
              key={key}
              id={id}
              type="button"
              className="rp-btn rp-btn-quiet"
              onClick={() => openStepDrawer(step.seq, n, id)}
            >
              {word}
            </button>
          );
        })}
      </div>
    </div>
  );
}
