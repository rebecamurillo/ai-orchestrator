/** The dense list of initiatives: status maps to its state, rows sort by last change, fields are joined. */
import { AGED_THRESHOLD_S, ageText } from '../../lib/board/format';
import {
  ageSecondsSince,
  byLastChange,
  workflowCellText,
  type InitiativeRow,
} from '../../lib/initiatives/format';
import { initiativeState } from '../../lib/state-map';
import StateBadge from '../state/StateBadge';

interface Props {
  rows: InitiativeRow[];
  showProject: boolean;
}

export default function InitiativesTable({ rows, showProject }: Props) {
  const nowMs = Date.now();
  return (
    <table className="ini-table" data-testid="initiatives-list">
      <thead>
        <tr>
          <th>Status</th>
          {showProject ? <th>Project</th> : null}
          <th>Repository</th>
          <th>Initiative</th>
          <th>Workflow</th>
          <th>Current step</th>
          <th>Last change</th>
        </tr>
      </thead>
      <tbody>
        {byLastChange(rows).map((row) => {
          const age = ageSecondsSince(row.updated_at, nowMs);
          const waiting = row.status === 'waiting for her';
          return (
            <tr key={row.id} data-testid={`initiatives-row-${row.slug}`}>
              <td>
                <StateBadge shown={initiativeState(row.status)} />
              </td>
              {showProject ? <td className="ini-table-sub">{row.project_name}</td> : null}
              <td className="ini-table-sub">{row.repo_tag.join(', ')}</td>
              <td>
                <a href={`/initiatives/${row.id}`}>{row.name}</a>
              </td>
              <td className="ini-table-sub">{workflowCellText(row)}</td>
              <td data-signal={waiting ? 'needs-you' : undefined}>{row.line}</td>
              <td
                className="ini-table-age"
                data-signal={waiting && age > AGED_THRESHOLD_S ? 'needs-you' : undefined}
              >
                {ageText(age)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
