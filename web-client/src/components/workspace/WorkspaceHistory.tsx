/**
 * The initiative's History in the main area (EXPERIENCE § 5 History, ARCHITECTURE.md § 4b): the
 * items of `GET /initiatives/{id}/history`, 50 at a time in served order; "show all" follows
 * `next_cursor` to the end. Nothing is sorted, merged or counted here.
 */
import { useEffect, useRef, useState } from 'react';

import { api } from '../../api/client';
import { HISTORY_PAGE, historyFooter } from '../../lib/run/history-tab';
import type { ReadFailure } from '../../lib/run/read-failed';
import { historyLine, historyRequest, type HistoryLine } from '../../lib/workspace/history';
import HistoryRow from '../run-page/HistoryRow';
import ReadFailed from '../run-page/ReadFailed';

interface Props {
  initiativeId: string;
  onOpenRun(runId: string): void;
}

interface Page {
  lines: HistoryLine[];
  next: string | null;
  total: number;
}

export default function WorkspaceHistory({ initiativeId, onOpenRun }: Props) {
  const [page, setPage] = useState<Page | null>(null);
  const [failure, setFailure] = useState<ReadFailure | null>(null);
  const seqRef = useRef(0);

  // A read superseded by a newer one (or by unmount) neither fills the page nor raises the banner.
  async function read(cursor: string | null, seq: number): Promise<Page | null> {
    let failed: ReadFailure;
    try {
      const { data, response } = await api.GET(
        '/initiatives/{initiative_id}/history',
        historyRequest(initiativeId, cursor, HISTORY_PAGE),
      );
      if (seq !== seqRef.current) return null;
      if (data) {
        return { lines: data.items.map(historyLine), next: data.next_cursor, total: data.total };
      }
      failed = { status: response.status, at: new Date() };
    } catch {
      if (seq !== seqRef.current) return null;
      failed = { status: null, at: new Date() };
    }
    setFailure(failed);
    return null;
  }

  async function first(): Promise<void> {
    const seq = ++seqRef.current;
    setFailure(null);
    const got = await read(null, seq);
    if (got) setPage(got);
  }

  async function showAll(): Promise<void> {
    const seq = ++seqRef.current;
    setFailure(null);
    let acc = page;
    while (acc && acc.next !== null) {
      const got = await read(acc.next, seq);
      if (!got) return;
      acc = { lines: [...acc.lines, ...got.lines], next: got.next, total: got.total };
      setPage(acc);
    }
  }

  useEffect(() => {
    void first();
    return () => {
      seqRef.current += 1;
    };
  }, [initiativeId]);

  return (
    <section className="ws-history" data-testid="ws-history" aria-label="History">
      {failure ? (
        <ReadFailed
          what="History"
          status={failure.status}
          at={failure.at}
          onReadAgain={() => void first()}
        />
      ) : null}
      {page ? (
        <>
          <table className="rp-history ws-history-table">
            <thead>
              <tr>
                <th scope="col">time</th>
                <th scope="col">workflow</th>
                <th scope="col">round</th>
                <th scope="col">what</th>
                <th scope="col">event</th>
                <th scope="col">run</th>
              </tr>
            </thead>
            <tbody>
              {page.lines.map((line) => (
                <HistoryRow
                  key={line.id}
                  row={line}
                  extra={
                    <>
                      <td>{line.workflow}</td>
                      <td>{line.round ?? ''}</td>
                    </>
                  }
                  end={
                    <td>
                      <button
                        type="button"
                        data-testid="ws-history-run"
                        onClick={() => onOpenRun(line.runId)}
                      >
                        run ›
                      </button>
                    </td>
                  }
                />
              ))}
            </tbody>
          </table>
          <p className="rp-history-more">
            <span>{historyFooter(page.lines.length, page.total)}</span>
            {page.next !== null ? (
              <button type="button" onClick={() => void showAll()}>
                show all
              </button>
            ) : null}
          </p>
        </>
      ) : null}
    </section>
  );
}
