/**
 * The panel's Now tab: what each run state shows (EXPERIENCE § 4.4) — the live step and its
 * log, the stopped step's last lines, the failure and its command, the done line — and, at a
 * stop, the request (§ 4.5) with the session and command block beside it.
 */
import { useEffect, useState } from 'react';
import { useStore } from '@nanostores/react';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import CommandBlock from '../run/CommandBlock';
import SessionPanel from '../run/SessionPanel';
import NowLog from './NowLog';
import NowNotices from './NowNotices';
import NowStepHead from './NowStepHead';
import Request from './Request';
import StandingRules from './StandingRules';
import { isFile } from '../../lib/run/artifacts';
import { isSpecCheckpoint, plannedFilePath } from '../../lib/run/checkpoint';
import { runToken, stopKind, type RunDetailOut } from '../../lib/run/detail';
import { metricsHref } from '../../lib/run/headline-figures';
import { nowView, type NowView } from '../../lib/run/now';
import { messageBody, messagesRequestPath, type SessionOut } from '../../lib/run/session';
import type { SignalIn, SignalKind } from '../../lib/run/signals';
import { canRevoke, revokeRuleBody, standingRules } from '../../lib/run/standing';
import { terminalBlock, TERMINAL_RELEASE, TERMINAL_START } from '../../lib/run/terminal';
import { $requestDraft } from '../../stores/request-draft';
import '../../styles/run-detail.css';

type ProblemDetail = components['schemas']['ProblemDetail'];
type RunFileOut = components['schemas']['RunFileOut'];

export interface PanelNowProps {
  runId: string;
  detail: RunDetailOut;
  session: SessionOut | null;
  posting: SignalKind | null;
  /** The last refused signal, shown under the request. */
  error: ProblemDetail | null;
  onSignal: (kind: SignalKind, body?: SignalIn) => Promise<ProblemDetail | null>;
  /** Posts the request's body as given: it already carries the stop it was chosen at. */
  onAnswer: (body: SignalIn) => Promise<ProblemDetail | null>;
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
  onAnswer,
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
  const parked = kind !== null && kind !== 'failed';
  const conversation = detail.alert?.park_kind === 'conversation';
  const shownError = error ?? messageError;
  const draft = useStore($requestDraft);
  const sent = draft.runId === runId ? draft.sent : null;
  // park_seq only grows: once the run has parked again, the sent answer belongs to an earlier
  // stop, whatever answered the later one
  const sentShown = sent !== null && stop === sent.stop;
  // while a send is in flight a poll may already show the run moving on before the answer is
  // marked sent; the note is not "unsent" then
  const inFlight = posting !== null || sending;
  const unsent = view.kind !== 'waiting' && !inFlight && draft.runId === runId ? draft.note : '';

  function stateBody(v: NowView) {
    if (v.kind === 'running') {
      if (v.step === null)
        return <p className="rp-now-quiet">No step is running at this moment.</p>;
      return (
        <>
          {v.answered !== null && !sentShown ? (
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
      <NowNotices sent={sentShown ? sent!.text : null} unsent={unsent} />
      {view.kind !== 'waiting' ? stateBody(view) : null}
      {parked ? (
        <Request
          runId={runId}
          detail={detail}
          session={session}
          plannedFile={plannedFile}
          posting={posting !== null || sending}
          onAnswer={onAnswer}
          onMessage={sendMessage}
        />
      ) : null}
      <StandingRules
        rules={standingRules(detail)}
        canRevoke={canRevoke(detail)}
        posting={posting !== null}
        onRevoke={(ruleId) => void onSignal('revoke_rule', revokeRuleBody(ruleId))}
      />
      {shownError !== null ? (
        <p className="rp-signal-error">{shownError.detail ?? shownError.title}</p>
      ) : null}
      {view.kind === 'waiting' ? stateBody(view) : null}
      {/* on a conversation stop the request's composer is the one that sends */}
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
        composer={!conversation}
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
