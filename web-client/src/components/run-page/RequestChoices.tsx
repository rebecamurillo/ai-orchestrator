/**
 * The request's cards (EXPERIENCE § 4.5 item 5): one per offered choice, none checked until the
 * operator chooses. What today's boxes asked beside their button is asked under the chosen card:
 * the delivery mode of a retry or an answer, the new budget, the files an accept covers.
 */
import { hitMark, offersAccept, protectedHits } from '../../lib/run/accept';
import { BUDGET_FIELD_LABEL, budgetRatio } from '../../lib/run/budget';
import type { RunDetailOut } from '../../lib/run/detail';
import type { Choice } from '../../lib/run/request';
import type { ChoiceKind } from '../../lib/run/request-copy';
import { NO_CAPABILITY_REASON, NO_SESSION_REASON } from '../run/RetryBox';

interface Props {
  detail: RunDetailOut;
  choices: Choice[];
  chosen: ChoiceKind | null;
  onChoose: (kind: ChoiceKind) => void;
  mode: string;
  onMode: (mode: string) => void;
  amount: string;
  onAmount: (amount: string) => void;
}

const MODE_WORDS = { restart: 'Restart', session: 'Session' } as const;

function Modes({ mode, onMode, session }: Pick<Props, 'mode' | 'onMode'> & { session: boolean }) {
  const modes = session ? (['restart', 'session'] as const) : (['restart'] as const);
  return (
    <div className="rp-choice-extra" role="radiogroup" aria-label="Delivery">
      {modes.map((m) => (
        <label key={m} className="rp-choice-mode">
          <input
            type="radio"
            name="request-mode"
            value={m}
            checked={mode === m}
            onChange={() => onMode(m)}
          />{' '}
          {MODE_WORDS[m]}
        </label>
      ))}
    </div>
  );
}

function unavailableReason(detail: RunDetailOut): string | null {
  const reason = detail.resume_unavailable_reason ?? null;
  if (reason === 'no_session') return NO_SESSION_REASON;
  if (reason === 'no_capability') return NO_CAPABILITY_REASON;
  return null;
}

function Extra({
  detail,
  kind,
  mode,
  onMode,
  amount,
  onAmount,
}: Omit<Props, 'choices' | 'chosen' | 'onChoose'> & { kind: ChoiceKind }) {
  const park = detail.alert?.park_kind ?? null;
  const session = detail.reply_available ?? false;
  if (kind === 'retry') {
    const reason = session ? null : unavailableReason(detail);
    return (
      <>
        <Modes mode={mode} onMode={onMode} session={session} />
        {reason !== null ? <p className="rp-choice-causes">{reason}</p> : null}
      </>
    );
  }
  if (kind === 'answer' && session && park !== 'checkpoint') {
    return <Modes mode={mode} onMode={onMode} session />;
  }
  if (kind === 'budget_raise') {
    return (
      <div className="rp-choice-extra">
        <span className="rp-choice-causes">spent / budget: {budgetRatio(detail.cost)}</span>
        <label className="rp-choice-mode">
          {BUDGET_FIELD_LABEL}{' '}
          <input
            type="number"
            min="0"
            step="0.01"
            value={amount}
            onChange={(event) => onAmount(event.target.value)}
          />
        </label>
      </div>
    );
  }
  if (kind === 'continue' && offersAccept(detail, park)) {
    return (
      <ul className="rp-choice-extra" aria-label="Files accepted">
        {protectedHits(detail.alert).map((hit) => (
          <li key={hit.path}>
            <span aria-hidden="true">{hitMark(hit.kind)}</span> {hit.path}
          </li>
        ))}
      </ul>
    );
  }
  return null;
}

export default function RequestChoices({ detail, choices, chosen, onChoose, ...rest }: Props) {
  return (
    <>
      {choices.map((choice) => (
        <div key={choice.kind} className="rp-choice-card">
          <label className="rp-choice">
            <input
              type="radio"
              name="request-choice"
              value={choice.kind}
              checked={chosen === choice.kind}
              onChange={() => onChoose(choice.kind)}
            />
            <span className="rp-choice-label">{choice.label}</span>
            <span className="rp-choice-causes">{choice.causes}</span>
          </label>
          {chosen === choice.kind ? <Extra detail={detail} kind={choice.kind} {...rest} /> : null}
        </div>
      ))}
    </>
  );
}
