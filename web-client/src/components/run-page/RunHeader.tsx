import { Fragment, useRef, useState } from 'react';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import type { RunDetailOut } from '../../lib/run/detail';
import { labelPayload, runTitle } from '../../lib/run/label';
import { crumb, detailsRows, titleText } from '../../lib/run/run-header';
import RunTitle from '../run/RunTitle';
import CancelRunDialog from './CancelRunDialog';

type ProblemDetail = components['schemas']['ProblemDetail'];
import '../../styles/run-page.css';

interface Props {
  detail: RunDetailOut;
  cancelPosting: boolean;
  onConfirmCancel: () => void;
  /** Closes the cancel dialog from outside, once the cancel signal applied. */
  cancelDoneSeq: number;
  /** Re-reads the run once a label save applied. */
  onSaved?: () => Promise<void>;
}

function copy(text: string): void {
  if (navigator.clipboard) void navigator.clipboard.writeText(text);
}

export default function RunHeader({
  detail,
  cancelPosting,
  onConfirmCancel,
  cancelDoneSeq,
  onSaved = () => Promise.resolve(),
}: Props) {
  const [cancelOpenAt, setCancelOpenAt] = useState<number | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const parts = crumb(detail);
  const runId = detail.run.id;
  const cancelOpen = cancelOpenAt !== null && cancelOpenAt === cancelDoneSeq;

  /** Saves the label (`null` restores the default); returns the problem a refusal carried. */
  async function saveLabel(label: string | null): Promise<ProblemDetail | null> {
    try {
      const { error } = await api.PATCH('/runs/{run_id}', {
        params: { path: { run_id: runId } },
        body: labelPayload(label ?? ''),
      });
      if (error) return error;
      await onSaved();
      return null;
    } catch {
      return {
        status: 0,
        title: 'the request failed',
        type: 'about:blank',
        detail: `PATCH /api/runs/${runId} → network error`,
      };
    }
  }

  return (
    <header className="rp-head">
      <nav className="rp-crumb" aria-label="Breadcrumb">
        {parts.map((part, i) => (
          <Fragment key={part.href}>
            {i > 0 ? (
              <span className="rp-crumb-sep" aria-hidden="true">
                ›
              </span>
            ) : null}
            <a href={part.href} aria-current={i === parts.length - 1 ? 'page' : undefined}>
              {part.label}
            </a>
          </Fragment>
        ))}
        <button
          type="button"
          className="rp-btn rp-btn-quiet rp-btn-sm"
          aria-label="copy the run id"
          onClick={() => copy(runId)}
        >
          copy id
        </button>
      </nav>
      <div className="rp-title-row">
        <h1 className="rp-title">{titleText(detail)}</h1>
        <span className="rp-branch">{detail.run.branch}</span>
        <button
          type="button"
          className="rp-btn rp-btn-quiet rp-btn-sm"
          aria-label="copy the branch"
          onClick={() => copy(detail.run.branch)}
        >
          copy
        </button>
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
                aria-label="Run details"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setDetailsOpen(false);
                }}
              >
                <table className="rp-details-table">
                  <tbody>
                    {detailsRows(detail).map(([key, value]) => (
                      <tr key={key}>
                        <th scope="row">{key}</th>
                        <td>
                          {key === 'label' ? (
                            <RunTitle
                              label={runTitle(detail.run)}
                              byOperator={detail.run.label_set_by_operator ?? false}
                              onSave={saveLabel}
                            />
                          ) : (
                            value
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </span>
          {detail.admitted_signals.includes('cancel') ? (
            <span className="rp-apart">
              <button
                ref={cancelRef}
                type="button"
                className="rp-btn rp-btn-danger"
                onClick={() => setCancelOpenAt(cancelDoneSeq)}
              >
                Cancel run…
              </button>
            </span>
          ) : null}
        </span>
      </div>
      {cancelOpen ? (
        <CancelRunDialog
          runId={runId}
          opener={cancelRef}
          posting={cancelPosting}
          onConfirm={onConfirmCancel}
          onClose={() => setCancelOpenAt(null)}
        />
      ) : null}
    </header>
  );
}
