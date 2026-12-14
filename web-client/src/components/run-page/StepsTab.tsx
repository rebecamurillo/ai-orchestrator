/**
 * The Steps tab (EXPERIENCE § 4.6): the run's steps grouped by epic, one row per story or step.
 * Titles come from one `files-by-epic` read per run; when it fails the table still draws, without
 * them. A `#step-{seq}` fragment marks the row holding that step for as long as the tab stays up.
 */
import { Fragment, useEffect, useRef, useState } from 'react';

import { api } from '../../api/client';
import type { RunDetailOut } from '../../lib/run/detail';
import type { ReadFailure } from '../../lib/run/read-failed';
import {
  rowOfSeq,
  stepMissingText,
  stepsSections,
  stepsTitles,
  type StepsTitles,
} from '../../lib/run/steps-tab';
import { openStep } from '../../stores/left-view';
import StateBadge from '../state/StateBadge';
import ReadFailed from './ReadFailed';

interface Props {
  runId: string;
  detail: RunDetailOut;
  fragment: { seq: number } | { raw: string } | null;
  failure: ReadFailure | null;
  onReadAgain: () => void;
}

const COLUMNS = ['#', 'story', 'state', 'time', 'cost'];

export default function StepsTab({ runId, detail, fragment, failure, onReadAgain }: Props) {
  const [titles, setTitles] = useState<StepsTitles | null>(null);
  const [titlesFailure, setTitlesFailure] = useState<ReadFailure | null>(null);
  const [reads, setReads] = useState(0);
  const sections = stepsSections(detail, titles);
  const [marked] = useState(() =>
    fragment !== null && 'seq' in fragment ? rowOfSeq(sections, fragment.seq) : null,
  );
  const markedRef = useRef<HTMLTableRowElement | null>(null);

  useEffect(() => {
    let live = true;
    const fail = (status: number | null) => {
      if (!live) return;
      setTitlesFailure({ status, at: new Date() });
    };
    api
      .GET('/runs/{run_id}/files-by-epic', { params: { path: { run_id: runId } } })
      .then(({ data, response }) => {
        if (!data) return fail(response.status);
        if (!live) return;
        setTitles(stepsTitles(data));
        setTitlesFailure(null);
      })
      .catch(() => fail(null));
    return () => {
      live = false;
    };
  }, [runId, reads]);

  useEffect(() => {
    markedRef.current?.scrollIntoView?.({ block: 'center' });
  }, []);

  const shownFailure = failure ?? titlesFailure;
  const missing =
    fragment === null
      ? null
      : 'raw' in fragment
        ? fragment.raw
        : marked === null
          ? String(fragment.seq)
          : null;

  return (
    <div className="rp-steps-tab">
      {shownFailure ? (
        <ReadFailed
          what="Steps"
          status={shownFailure.status}
          at={shownFailure.at}
          onReadAgain={() => {
            onReadAgain();
            setReads((n) => n + 1);
          }}
        />
      ) : null}
      {missing !== null ? <p role="status">{stepMissingText(missing)}</p> : null}
      <div className="rp-steps-scroll">
        <table className="rp-steps" data-testid="wf-steps">
          <thead>
            <tr>
              {COLUMNS.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sections.map((section, i) => (
              <Fragment key={`${section.epic ?? 'run'}-${i}`}>
                {section.head !== null ? (
                  <tr className="rp-steps-group">
                    <th colSpan={COLUMNS.length} scope="colgroup">
                      {section.head}
                    </th>
                  </tr>
                ) : null}
                {section.rows.map((row) => (
                  <tr
                    key={row.key}
                    ref={row.key === marked ? markedRef : undefined}
                    data-row={row.key}
                    data-current={row.current}
                    data-marked={row.key === marked}
                    aria-current={row.current ? 'step' : undefined}
                  >
                    <td className="rp-steps-id">
                      {row.open ? (
                        <button
                          type="button"
                          id={`rp-steps-open-${row.key}`}
                          className="rp-btn rp-btn-quiet rp-btn-sm rp-steps-open"
                          title={`Open step ${row.open.path}`}
                          onClick={() =>
                            openStep({ ...row.open!, openerId: `rp-steps-open-${row.key}` })
                          }
                        >
                          {row.id}
                        </button>
                      ) : (
                        row.id
                      )}
                    </td>
                    <td>
                      {row.title}
                      {row.live !== null ? <div className="rp-steps-live">{row.live}</div> : null}
                      {row.note ? (
                        <div className="rp-steps-live" data-testid="rp-steps-note">
                          {row.note}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <StateBadge shown={row.shown} />
                    </td>
                    <td className="rp-steps-num">{row.time}</td>
                    <td className="rp-steps-num">{row.cost}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
