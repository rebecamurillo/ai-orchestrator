/**
 * The step's log in Now (ARCHITECTURE.md UI-7): the attempt id from one drawer read per
 * `(seq, n)`, then exactly one incremental log read per `$poll` tick while the step runs and
 * the panel is shown. Mounted only while Now is the selected tab, so another tab reads nothing.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';

import type { RunDetailOut, StepRowOut } from '../../lib/run/detail';
import { logWords } from '../../lib/run/log-state';
import {
  atLogEnd,
  firstErrorIndex,
  freedLogText,
  isFreedLog,
  logReadFailedText,
} from '../../lib/run/now';
import {
  $nowLog,
  readAgain,
  readNextPage,
  resetNowLog,
  resolveAttempt,
} from '../../stores/now-log';
import { $poll } from '../../stores/poll';
import { $panes } from '../../stores/prefs';

interface Props {
  runId: string;
  detail: RunDetailOut;
  step: StepRowOut;
  /** The step runs: each tick reads the next page. */
  live: boolean;
  /** Bumped by "Jump to first error"; 0 never jumps. */
  jump: number;
}

export default function NowLog({ runId, detail, step, live, jump }: Props) {
  const log = useStore($nowLog);
  const boxRef = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const [marked, setMarked] = useState<number | null>(null);
  const n = step.latest?.n ?? step.attempts;

  useEffect(() => {
    if ($nowLog.get().runId !== runId) resetNowLog();
    setMarked(null);
    void resolveAttempt(runId, step.seq, n);
  }, [runId, step.seq, n]);

  useEffect(() => {
    if (!live) return undefined;
    return $poll.listen(() => {
      if ($panes.get() !== 'left') void readNextPage(runId);
    });
  }, [runId, live]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (following && box) box.scrollTop = box.scrollHeight;
  }, [log.lines, following]);

  useEffect(() => {
    if (jump === 0) return;
    const index = firstErrorIndex($nowLog.get().lines);
    if (index === null) return;
    setFollowing(false);
    setMarked(index);
    boxRef.current?.querySelector(`[data-line="${index}"]`)?.scrollIntoView?.({ block: 'center' });
  }, [jump]);

  function onScroll(): void {
    const box = boxRef.current;
    if (box) setFollowing(atLogEnd(box));
  }

  function jumpToLatest(): void {
    setFollowing(true);
    const box = boxRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }

  const latest = step.latest;
  const words =
    log.state === 'no_output' || log.state === 'removed'
      ? logWords(
          { state: log.state, reason: log.reason, removed_at: log.removedAt, lines: log.lines },
          latest?.exit_code ?? null,
          latest?.seconds ?? null,
        )
      : null;
  const download =
    !live && log.attemptId !== null && !log.eof && log.state === 'text'
      ? `/api/runs/${runId}/attempts/${log.attemptId}/log?download=true`
      : null;

  return (
    <div className="rp-now-log">
      {log.error !== null ? (
        isFreedLog(detail, log.error.code, Date.now()) ? (
          <p className="rp-notice">{freedLogText(detail)}</p>
        ) : (
          <div className="rp-notice" role="alert">
            <p>{logReadFailedText(log.error.code, new Date(log.error.at))}</p>
            <button
              type="button"
              className="rp-btn"
              onClick={() => void readAgain(runId, step.seq, n)}
            >
              Read again
            </button>
          </div>
        )
      ) : null}
      <div
        ref={boxRef}
        className="rp-log"
        role="log"
        aria-label={`Log of ${step.path}`}
        tabIndex={0}
        onScroll={onScroll}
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
      {download !== null ? (
        <a className="rp-log-download" href={download}>
          download raw
        </a>
      ) : null}
    </div>
  );
}
