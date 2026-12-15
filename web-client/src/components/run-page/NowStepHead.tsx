/**
 * The head of the step Now shows: name, state, model · attempt · time · cost, and the three
 * ways into the step, each opening the step view on its own tab.
 */
import type { StepRowOut } from '../../lib/run/detail';
import { stepHeadMeta } from '../../lib/run/now';
import { stateOfString } from '../../lib/state-map';
import { openStep } from '../../stores/left-view';
import StateBadge from '../state/StateBadge';

interface Props {
  step: StepRowOut;
  now: Date;
}

const OPENERS = [
  ['attempts', 'attempts', 'attempts'],
  ['prompt', 'prompt', 'prompt'],
  ['open', 'open step', 'log'],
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
        {OPENERS.map(([key, word, tab]) => {
          const id = `rp-now-${key}-${step.seq}`;
          return (
            <button
              key={key}
              id={id}
              type="button"
              className="rp-btn rp-btn-quiet"
              onClick={() => openStep({ path: step.path, seq: step.seq, n, openerId: id, tab })}
            >
              {word}
            </button>
          );
        })}
      </div>
    </div>
  );
}
