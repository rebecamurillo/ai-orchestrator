/**
 * The step view's log (EXPERIENCE § 4.7; ARCHITECTURE.md UI-7): its own cursor, apart from
 * Now's (`$nowLog`), because both logs show at once. The first page on mount, then one page per
 * `$poll` tick while the attempt runs; no timer of its own.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import type { RunDetailOut } from '../../lib/run/detail';
import { logWords, showsDownload } from '../../lib/run/log-state';
import {
  atLogEnd,
  firstErrorIndex,
  freedLogText,
  isFreedLog,
  logReadFailedText,
} from '../../lib/run/now';
import { $poll } from '../../stores/poll';

type LogPageOut = components['schemas']['LogPageOut'];
type Meta = Pick<LogPageOut, 'state' | 'reason' | 'removed_at'>;

interface Props {
  runId: string;
  detail: RunDetailOut;
  attemptId: string;
  live: boolean;
  exitCode?: number | null;
  seconds?: number | null;
}

interface Log {
  lines: string[];
  cursor: number;
  eof: boolean;
  meta: Meta | null;
  error: { code: number | null; at: Date } | null;
}

/** Lines per read; a full page means more is already written. */
const PAGE = 200;

const EMPTY: Log = { lines: [], cursor: 0, eof: false, meta: null, error: null };

export default function StepLog({ runId, detail, attemptId, live, exitCode, seconds }: Props) {
  const [log, setLog] = useState<Log>(EMPTY);
  const [following, setFollowing] = useState(true);
  const [marked, setMarked] = useState<number | null>(null);
  const logRef = useRef<Log>(EMPTY);
  const reading = useRef(false);
  // a read asked while one is in flight runs after it: the last read of an ended attempt
  const again = useRef(false);
  const boxRef = useRef<HTMLDivElement>(null);
  // a page that lands after the attempt changed belongs to the previous attempt
  const attemptRef = useRef(attemptId);
  attemptRef.current = attemptId;

  function put(next: Log): void {
    logRef.current = next;
    setLog(next);
  }

  async function readPage(): Promise<void> {
    if (reading.current) {
      again.current = true;
      return;
    }
    reading.current = true;
    const mine = attemptId;
    const from = logRef.current.cursor;
    let page: LogPageOut | undefined;
    let code: number | null = null;
    try {
      const { data, response } = await api.GET('/runs/{run_id}/attempts/{attempt_id}/log', {
        params: { path: { run_id: runId, attempt_id: mine }, query: { cursor: from, limit: PAGE } },
      });
      page = data;
      code = response.status;
    } catch {
      // a request that never reached the API: no status to name
    }
    reading.current = false;
    if (mine !== attemptRef.current) return;
    const pending = again.current;
    again.current = false;
    const s = logRef.current;
    if (page === undefined) {
      put({ ...s, error: { code, at: new Date() } });
      return;
    }
    put({
      lines: [...s.lines, ...page.lines],
      cursor: page.next_cursor,
      eof: page.eof,
      meta: { state: page.state, reason: page.reason, removed_at: page.removed_at },
      error: null,
    });
    const full = !page.eof && page.lines.length >= PAGE && page.next_cursor > from;
    if (pending || full) void readPage();
  }

  useEffect(() => {
    put(EMPTY);
    setMarked(null);
    setFollowing(true);
    reading.current = false;
    again.current = false;
    void readPage();
  }, [runId, attemptId]);

  // `eof` only means "caught up" while the attempt runs; once it ends, one more read takes
  // the lines written since the last tick
  useEffect(() => {
    if (!live) {
      if (logRef.current.meta !== null) void readPage();
      return undefined;
    }
    return $poll.listen(() => void readPage());
  }, [runId, attemptId, live]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (following && box) box.scrollTop = box.scrollHeight;
  }, [log.lines, following]);

  function jumpToFirstError(): void {
    const index = firstErrorIndex(logRef.current.lines);
    if (index === null) return;
    setFollowing(false);
    setMarked(index);
    boxRef.current?.querySelector(`[data-line="${index}"]`)?.scrollIntoView?.({ block: 'center' });
  }

  function jumpToLatest(): void {
    setFollowing(true);
    const box = boxRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }

  const words =
    log.meta !== null
      ? logWords({ ...log.meta, lines: log.lines }, exitCode ?? null, seconds ?? null)
      : null;
  const download =
    log.meta !== null && showsDownload(log.meta)
      ? `/api/runs/${runId}/attempts/${attemptId}/log?download=true`
      : null;
  const hasError = words === null && firstErrorIndex(log.lines) !== null;

  return (
    <div className="rp-step-log">
      {log.error !== null ? (
        isFreedLog(detail, log.error.code, Date.now()) ? (
          <p className="rp-notice">{freedLogText(detail)}</p>
        ) : (
          <div className="rp-notice" role="alert">
            <p>{logReadFailedText(log.error.code, log.error.at)}</p>
            <button type="button" className="rp-btn" onClick={() => void readPage()}>
              Read again
            </button>
          </div>
        )
      ) : null}
      <div className="rp-step-log-bar">
        {hasError ? (
          <button
            type="button"
            className="rp-btn rp-btn-quiet rp-btn-sm"
            onClick={jumpToFirstError}
          >
            jump to first error
          </button>
        ) : null}
        {download !== null ? (
          <a className="rp-log-download" href={download}>
            download raw
          </a>
        ) : null}
      </div>
      <div
        ref={boxRef}
        className="rp-log"
        role="log"
        aria-label="Log of this attempt"
        tabIndex={0}
        onScroll={() => boxRef.current && setFollowing(atLogEnd(boxRef.current))}
      >
        {words !== null ? (
          <div className="rp-log-line">{words}</div>
        ) : (
          log.lines.map((line, i) => (
            <div
              key={i}
              className="rp-log-line"
              data-line={i}
              data-first-error={marked === i ? '' : undefined}
              aria-label={marked === i ? `first error: ${line}` : undefined}
            >
              {line}
            </div>
          ))
        )}
      </div>
      {!following ? (
        <button type="button" className="rp-follow" onClick={jumpToLatest}>
          following paused — jump to latest
        </button>
      ) : null}
    </div>
  );
}
