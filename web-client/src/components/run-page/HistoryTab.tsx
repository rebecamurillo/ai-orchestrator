/** The History tab (EXPERIENCE § 4.6): the gate record as rows, newest first, 50 at a time. */
import { useState } from 'react';

import type { RunDetailOut } from '../../lib/run/detail';
import { HISTORY_PAGE, historyFooter, historyRows } from '../../lib/run/history-tab';
import type { ReadFailure } from '../../lib/run/read-failed';
import ReadFailed from './ReadFailed';

interface Props {
  detail: RunDetailOut;
  failure: ReadFailure | null;
  onReadAgain: () => void;
}

export default function HistoryTab({ detail, failure, onReadAgain }: Props) {
  const [showAll, setShowAll] = useState(false);
  const rows = historyRows(detail);
  const shown = showAll ? rows : rows.slice(0, HISTORY_PAGE);

  return (
    <div className="rp-history-tab">
      {failure ? (
        <ReadFailed
          what="History"
          status={failure.status}
          at={failure.at}
          onReadAgain={onReadAgain}
        />
      ) : null}
      <section className="rp-steps-scroll" data-testid="wf-gate-record" aria-label="History">
        <table className="rp-history">
          <thead>
            <tr>
              <th scope="col">time</th>
              <th scope="col">what</th>
              <th scope="col">event</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.id} data-row={row.id}>
                <td className="rp-history-time">{row.time}</td>
                <td className={row.you ? 'rp-you' : undefined}>{row.who}</td>
                <td>{row.event}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="rp-history-more">
          <span>{historyFooter(shown.length, rows.length)}</span>
          {shown.length < rows.length ? (
            <button type="button" onClick={() => setShowAll(true)}>
              show all
            </button>
          ) : null}
        </p>
      </section>
    </div>
  );
}
