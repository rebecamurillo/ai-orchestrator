import type { ReactNode } from 'react';

import type { HistoryRow as Row } from '../../lib/run/history-tab';

interface Props {
  row: Row;
  /** Cells between the time and who, where a row carries more than the run's own facts. */
  extra?: ReactNode;
  /** Cells after the event. */
  end?: ReactNode;
}

/** One History row: time, who (`rp-you` for the operator) and the event. */
export default function HistoryRow({ row, extra, end }: Props) {
  return (
    <tr data-row={row.id}>
      <td className="rp-history-time">{row.time}</td>
      {extra}
      <td className={row.you ? 'rp-you' : undefined}>{row.who}</td>
      <td>{row.event}</td>
      {end}
    </tr>
  );
}
