import { useState, type RefObject } from 'react';

import { showsCancel } from '../../lib/initiative/actions';
import type { InitiativeDetail } from '../../lib/initiative/page';
import '../../styles/run-page.css';
import '../../styles/workspace.css';

interface Props {
  detail: InitiativeDetail;
  /** The "Cancel initiative…" button: the dialog returns focus to it. */
  cancelRef: RefObject<HTMLButtonElement | null>;
  onCancel(): void;
}

function detailsRows(detail: InitiativeDetail): [string, string][] {
  return [
    ['hub folder', detail.folder],
    ['package', detail.package],
    ['created', detail.created_at.slice(0, 10)],
    ['workflows', detail.workflows.map((w) => `${w.workflow} (${w.type})`).join(' · ')],
  ];
}

export default function WorkspaceHeader({ detail, cancelRef, onCancel }: Props) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  return (
    <header className="rp-head ws-head">
      <nav className="rp-crumb" aria-label="Breadcrumb">
        <a href="/initiatives">Initiatives</a>
        <span className="rp-crumb-sep" aria-hidden="true">
          ›
        </span>
        <span aria-current="page">{detail.slug}</span>
      </nav>
      <div className="rp-title-row">
        <h1 className="rp-title">{detail.slug}</h1>
        <span className="ws-project">{detail.project_name}</span>
        <span className="rp-title-right">
          <span className="rp-details">
            <button
              type="button"
              className="rp-btn rp-btn-quiet"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen(!detailsOpen)}
            >
              Details
            </button>
            {detailsOpen ? (
              <div
                className="rp-popover"
                role="dialog"
                aria-label="Initiative details"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setDetailsOpen(false);
                }}
              >
                <table className="rp-details-table">
                  <tbody>
                    {detailsRows(detail).map(([key, value]) => (
                      <tr key={key}>
                        <th scope="row">{key}</th>
                        <td>{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </span>
          {showsCancel(detail.status) ? (
            <span className="rp-apart">
              <button
                ref={cancelRef}
                type="button"
                className="rp-btn rp-btn-danger"
                data-testid="ini-cancel"
                onClick={onCancel}
              >
                Cancel initiative…
              </button>
            </span>
          ) : null}
        </span>
      </div>
    </header>
  );
}
