/**
 * The panel's Now tab: what each run state shows (EXPERIENCE § 4.4) — the live step and its
 * log, the stopped step's last lines, the failure and its command, the done line — beside
 * today's stop zone, session and command block, mounted as they are until story 4 rebuilds
 * the request (UI-9). Each signal goes through the island's `onSignal`, which carries the
 * rendered `park_seq` as `stop` (AD-24).
 */
import { useEffect, useState } from 'react';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import CommandBlock from '../run/CommandBlock';
import SessionPanel from '../run/SessionPanel';
import StopBody from '../run/StopBody';
import NowLog from './NowLog';
import NowStepHead from './NowStepHead';
import { acceptBody } from '../../lib/run/accept';
import { answerBody } from '../../lib/run/answer';
import { isFile } from '../../lib/run/artifacts';
import { budgetRaiseBody } from '../../lib/run/budget';
import { isSpecCheckpoint, plannedFilePath } from '../../lib/run/checkpoint';
import { runToken, stopKind, type RunDetailOut } from '../../lib/run/detail';
import { metricsHref } from '../../lib/run/headline-figures';
import { nowView, type NowView } from '../../lib/run/now';
import { messageBody, messagesRequestPath, type SessionOut } from '../../lib/run/session';
import { retryBody, type SignalIn, type SignalKind } from '../../lib/run/signals';
import { terminalBlock, TERMINAL_RELEASE, TERMINAL_START } from '../../lib/run/terminal';
import '../../styles/run-detail.css';

type ProblemDetail = components['schemas']['ProblemDetail'];
type RunFileOut = components['schemas']['RunFileOut'];

export interface PanelNowProps {
  runId: string;
  detail: RunDetailOut;
  session: SessionOut | null;
  posting: SignalKind | null;
  /** The last refused signal, shown in the stop's own error slot. */
  error: ProblemDetail | null;
  onSignal: (kind: SignalKind, body?: SignalIn) => Promise<ProblemDetail | null>;
  /** The header's "Cancel run…": one cancel dialog on the page. */
  onCancelClick: () => void;
  /** Re-reads the detail after a session message. */
  onRefresh: () => Promise<void>;
}

export default function PanelNow({
  runId,
  detail,
  session,
  posting,
  error,
  onSignal,
  onCancelClick,
  onRefresh,
}: PanelNowProps) {
  const [plannedFile, setPlannedFile] = useState<RunFileOut | null>(null);
  const [sending, setSending] = useState(false);
  const [messageError, setMessageError] = useState<ProblemDetail | null>(null);
  const [jump, setJump] = useState(0);
  const token = runToken(detail.run, detail.alert);
  const terminal = terminalBlock(detail);
  const kind = stopKind(detail, token);
  const plannedPath = isSpecCheckpoint(detail, kind) ? plannedFilePath(detail) : null;

  // the planned story file a spec checkpoint shows inline: `run_detail` never reads a
  // workspace, so it is a second read beside the polled detail
  useEffect(() => {
    // cleared first: the next stop's Accept must never show the previous checkpoint's file
    setPlannedFile(null);
    if (!plannedPath) return;
    let cancelled = false;
    void (async () => {
      const { data } = await api.GET('/runs/{run_id}/files', {
        params: { path: { run_id: runId }, query: { path: plannedPath } },
      });
      if (!cancelled) setPlannedFile(data && isFile(data) ? data : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [plannedPath, runId]);

  async function sendMessage(text: string): Promise<ProblemDetail | null> {
    setSending(true);
    setMessageError(null);
    try {
      const { error: refused } = await api.POST('/runs/{run_id}/session/messages', {
        params: { path: { run_id: runId } },
        body: messageBody(text),
      });
      if (refused) {
        setMessageError(refused);
        if (refused.status === 409) await onRefresh();
        return refused;
      }
      await onRefresh();
      return null;
    } catch {
      const failed: ProblemDetail = {
        status: 0,
        title: 'the request failed',
        type: 'about:blank',
        detail: `POST ${messagesRequestPath(runId)} → network error`,
      };
      setMessageError(failed);
      return failed;
    } finally {
      setSending(false);
    }
  }

  const stop = detail.run.park_seq ?? 0;
  const view = nowView(detail);
  const now = new Date();

  function stateBody(v: NowView) {
    if (v.kind === 'running') {
      if (v.step === null)
        return <p className="rp-now-quiet">No step is running at this moment.</p>;
      return (
        <>
          {v.answered !== null ? (
            <p className="rp-notice" role="status">
              {v.answered}
            </p>
          ) : null}
          <NowStepHead step={v.step} now={now} />
          <NowLog runId={runId} detail={detail} step={v.step} live jump={0} />
        </>
      );
    }
    if (v.kind === 'waiting') {
      if (!v.step?.latest) return null;
      return (
        <details className="rp-now-tail">
          <summary>Last lines of {v.step.path}</summary>
          <pre>{v.step.latest.log_tail.join('\n')}</pre>
        </details>
      );
    }
    if (v.kind === 'failed') {
      const canRetry = detail.admitted_signals.includes('retry');
      const hasLog = v.step?.latest != null;
      return (
        <>
          {v.step !== null ? <NowStepHead step={v.step} now={now} /> : null}
          <div className="rp-notice" data-state="failed">
            <p>{v.notice}</p>
            <div className="rp-now-actions">
              {hasLog ? (
                <button type="button" className="rp-btn" onClick={() => setJump((j) => j + 1)}>
                  Jump to first error
                </button>
              ) : null}
              {/* named after its step: the state block carries the run's own "Retry step" */}
              {canRetry && v.step !== null ? (
                <button
                  type="button"
                  className="rp-btn rp-btn-primary"
                  aria-label={`Retry step ${v.step.path}`}
                  disabled={posting !== null}
                  onClick={() => void onSignal('retry')}
                >
                  Retry step
                </button>
              ) : null}
            </div>
          </div>
          {hasLog && v.step !== null ? (
            <NowLog runId={runId} detail={detail} step={v.step} live={false} jump={jump} />
          ) : null}
        </>
      );
    }
    if (v.kind === 'done') {
      return (
        <>
          <p className="rp-notice">
            {v.line} <a href={metricsHref(runId)}>To review in the change ›</a>
          </p>
          {v.lines.length > 0 ? <pre className="rp-now-last">{v.lines.join('\n')}</pre> : null}
        </>
      );
    }
    return null;
  }

  return (
    <div id="now" className="rp-now" tabIndex={-1}>
      {/* off a stop, StopBody holds only Pause and Cancel, which the state block and the
          header already carry (BR-5, BR-18); a failed run is Now's own failed body; keyed so
          a draft written for one stop can never be sent as the answer to the next */}
      {view.kind !== 'waiting' ? stateBody(view) : null}
      {kind === null || kind === 'failed' ? null : (
        <StopBody
          key={`stop-${stop}`}
          detail={detail}
          token={token}
          onSignal={(kind) => void onSignal(kind)}
          onCancelClick={onCancelClick}
          posting={posting}
          error={error ?? messageError}
          onAnswer={(text, mode) => void onSignal('answer', answerBody(text, mode))}
          onRetry={(mode, text) => void onSignal('retry', retryBody(mode, text))}
          replyAvailable={detail.reply_available ?? false}
          resumeUnavailableReason={detail.resume_unavailable_reason ?? null}
          onRaiseBudget={(amount) => void onSignal('budget_raise', budgetRaiseBody(amount))}
          onAccept={(paths) => void onSignal('continue', acceptBody(paths))}
          runId={runId}
          plannedFile={plannedFile}
        />
      )}
      {view.kind === 'waiting' ? stateBody(view) : null}
      <SessionPanel
        key={`session-${stop}`}
        runId={runId}
        session={session}
        admitted={detail.admitted_signals}
        posting={posting}
        sending={sending}
        onStart={(body) => onSignal('session_start', body)}
        onEnd={(body) => onSignal('session_end', body)}
        onMessage={sendMessage}
      />
      {terminal !== null ? (
        <CommandBlock
          terminal={terminal}
          onCopy={() => void onSignal(TERMINAL_START)}
          onRelease={() => void onSignal(TERMINAL_RELEASE)}
          canRelease={(detail.admitted_signals as readonly string[]).includes(TERMINAL_RELEASE)}
          disabled={posting !== null}
        />
      ) : null}
    </div>
  );
}
