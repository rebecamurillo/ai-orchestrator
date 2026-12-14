import type { InitiativeDetail } from '../../lib/initiative/page';
import { costPhrase, sharePhrase, totalsLine } from '../../lib/workspace/totals';
import '../../styles/workspace.css';

interface Props {
  detail: InitiativeDetail;
  now: Date;
}

/** The four totals across workflows, each a payload field as read (EXPERIENCE § 5). */
export default function TotalsLine({ detail, now }: Props) {
  const t = totalsLine(detail, now);
  const cost = costPhrase(t);
  return (
    <div className="ws-totals" aria-label="Totals across workflows" data-testid="ws-totals">
      <span className="ws-total" data-testid="ws-total-cost">
        {detail.runs.length === 0 ? (
          cost
        ) : (
          <>
            <button type="button" className="ws-total-cost" aria-describedby="ws-shares">
              {cost}
            </button>
            <ul id="ws-shares" role="tooltip" className="ws-shares">
              {t.shares.map((share, i) => (
                // two workflows may share a name; the order is the payload's
                <li key={i}>{sharePhrase(share)}</li>
              ))}
            </ul>
          </>
        )}
      </span>
      <span className="ws-total">{`${t.since} since start`}</span>
      <span className="ws-total">{t.items}</span>
      <span className="ws-total">{t.waiting}</span>
    </div>
  );
}
