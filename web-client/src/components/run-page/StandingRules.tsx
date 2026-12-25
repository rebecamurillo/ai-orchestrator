/**
 * The Run's standing rules (issue #99) in the Now tab: each kept answer, where it was given,
 * and a Revoke button while the Run admits `revoke_rule`. Nothing renders for a Run that
 * holds none.
 */
import {
  REVOKE_LABEL,
  STANDING_HEADING,
  STANDING_NOTE,
  type StandingRuleOut,
} from '../../lib/run/standing';

interface Props {
  rules: StandingRuleOut[];
  canRevoke: boolean;
  posting: boolean;
  onRevoke: (ruleId: string) => void;
}

export default function StandingRules({ rules, canRevoke, posting, onRevoke }: Props) {
  if (rules.length === 0) return null;
  return (
    <section className="rp-request-sec" aria-label={STANDING_HEADING}>
      <span className="rp-request-label">{STANDING_HEADING}</span>
      <p className="rp-choice-causes">{STANDING_NOTE}</p>
      <ul className="rp-request-material">
        {rules.map((rule) => (
          <li key={rule.id}>
            {rule.text}
            {rule.path ? <span className="rp-choice-causes"> · given at {rule.path}</span> : null}
            {canRevoke ? (
              <>
                {' '}
                <button
                  type="button"
                  className="rp-btn"
                  aria-label={`${REVOKE_LABEL} standing rule: ${rule.text}`}
                  disabled={posting}
                  onClick={() => onRevoke(rule.id)}
                >
                  {REVOKE_LABEL}
                </button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
