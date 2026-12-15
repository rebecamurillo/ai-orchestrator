/**
 * The run page body (orchestrator-ui-rebuild epic 2; EXPERIENCE § 4): header, state block and
 * headline figures from `GET /runs/{id}/detail` and `GET /runs/{id}/metrics`, both re-read on
 * the one `$poll` loop, then the left pane (the diagram, or the step or file view its address
 * names, § 4.7) and the run panel side by side (§ 4.2). Mounted by `/runs/{id}` with host
 * `page`, and by the initiative workspace with host `workspace` (epic 3) — only `page` records
 * a visit with `opened=true` (ARCHITECTURE.md § 5 "Opened marks"). With host `workspace` the
 * workspace's header, state block and totals stand in for the frame (§ 4.1 "one per page"), and
 * the workspace island owns the loop's timer (UI-7): a body unmounted on a switch never stops it.
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';

import { api } from '../api/client';
import type { components } from '../api/schema';
import FailedFetch from '../components/FailedFetch';
import OriginDrawer from '../components/metrics/OriginDrawer';
import HeadlineFigures from '../components/run-page/HeadlineFigures';
import LeftPane from '../components/run-page/LeftPane';
import PanelNow from '../components/run-page/PanelNow';
import RunHeader from '../components/run-page/RunHeader';
import RunPanel from '../components/run-page/RunPanel';
import RunPanes, { PaneControls } from '../components/run-page/RunPanes';
import RunStateBlock from '../components/run-page/RunStateBlock';
import { focusAnswer, refusal } from '../components/run-page/run-page-actions';
import { detailRequestPath, stepAt, type RunDetailOut } from '../lib/run/detail';
import { leftName, type LeftView } from '../lib/run/left-address';
import type { ReadFailure } from '../lib/run/read-failed';
import { keepsFastPoll, type SessionOut } from '../lib/run/session';
import {
  signalBody,
  signalsRequestPath,
  withStop,
  type SignalIn,
  type SignalKind,
} from '../lib/run/signals';
import useLeftHost from '../components/run-page/useLeftHost';
import { $leftView } from '../stores/left-view';
import { $poll, configurePolling, forceTick, stopPolling } from '../stores/poll';
import { resetRequestDraft } from '../stores/request-draft';
import {
  $runMetrics,
  calcActive,
  loadRunMetrics,
  pollCalculation,
  resetRunMetrics,
} from '../stores/run-metrics';
import '../styles/run-page.css';

type ProblemDetail = components['schemas']['ProblemDetail'];

interface Props {
  runId: string;
  host: 'page' | 'workspace';
  /** The view the address names; only the run page's own addresses name one. */
  initialLeft?: LeftView;
}

const DIAGRAM: LeftView = { kind: 'diagram' };

type Phase = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; status: number | null };

export default function RunPage({ runId, host, initialLeft = DIAGRAM }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [detail, setDetail] = useState<RunDetailOut | null>(null);
  const [session, setSession] = useState<SessionOut | null>(null);
  const [posting, setPosting] = useState<SignalKind | null>(null);
  const [problem, setProblem] = useState<ProblemDetail | null>(null);
  const [cancelDoneSeq, setCancelDoneSeq] = useState(0);
  const [readFailure, setReadFailure] = useState<ReadFailure | null>(null);
  const pollTick = useStore($poll);
  const metrics = useStore($runMetrics);
  const left = useStore($leftView);
  const requestSeqRef = useRef(0);
  const mountedTickRef = useRef(pollTick);
  const openedRef = useRef(false);
  const lastStatusRef = useRef<string | null>(null);
  // `fetchDetail` closes over the render it was made in, so whether a detail is held is a ref
  const detailRef = useRef<RunDetailOut | null>(null);

  /** A re-read that fails once the page holds a detail keeps the page and the poll. */
  function readFailed(status: number | null): void {
    if (detailRef.current !== null) {
      setReadFailure({ status, at: new Date() });
      return;
    }
    if (host === 'page') stopPolling();
    setPhase({ kind: 'error', status });
  }

  async function fetchDetail(onTick: boolean): Promise<void> {
    const seq = ++requestSeqRef.current;
    const opened = host === 'page' && !openedRef.current;
    if (opened) openedRef.current = true;
    try {
      const { data, error, response } = await api.GET('/runs/{run_id}/detail', {
        params: { path: { run_id: runId }, query: opened ? { opened: true } : undefined },
      });
      if (seq !== requestSeqRef.current) return;
      if (error || !data) {
        readFailed(response.status);
        return;
      }
      // only a parked run holds a session; a failed read leaves Now without the offer
      const read = data.run.status === 'needs_you' ? await fetchSession() : null;
      if (seq !== requestSeqRef.current) return;
      detailRef.current = data;
      setDetail(data);
      setReadFailure(null);
      setSession(read);
      setPhase({ kind: 'ready' });
      const status = data.run.status;
      const wasRunning = lastStatusRef.current === 'running';
      lastStatusRef.current = status;
      if (host === 'page')
        configurePolling(
          status === 'running' ||
            status === 'queued' ||
            keepsFastPoll(status, read) ||
            calcActive($runMetrics.get()),
        );
      // One more read on the tick a run leaves running: its last attempt's cost lands then.
      if (onTick && (status === 'running' || wasRunning)) void loadRunMetrics(runId);
    } catch {
      if (seq !== requestSeqRef.current) return;
      readFailed(null);
    }
  }

  async function fetchSession(): Promise<SessionOut | null> {
    try {
      const { data } = await api.GET('/runs/{run_id}/session', {
        params: { path: { run_id: runId } },
      });
      return data ?? null;
    } catch {
      return null;
    }
  }

  useEffect(() => {
    openedRef.current = false;
    lastStatusRef.current = null;
    detailRef.current = null;
    setReadFailure(null);
    resetRunMetrics();
    resetRequestDraft(runId);
    void fetchDetail(false);
    void loadRunMetrics(runId);
    return () => {
      // a read still in flight for the run left behind must not write over the next one's
      requestSeqRef.current += 1;
      if (host === 'page') stopPolling();
    };
  }, [runId]);

  useLeftHost(runId, host, initialLeft);

  useEffect(() => {
    if (pollTick === mountedTickRef.current) return;
    // whatever tab is open: a calculation left running would hold the fast poll for good
    if (calcActive($runMetrics.get())) void pollCalculation(runId);
    void fetchDetail(true);
  }, [pollTick]);

  async function reread(): Promise<void> {
    await fetchDetail(false);
    if (host === 'workspace') forceTick();
  }

  /** Posts one signal; returns the problem it was refused with, or `null` when it applied. */
  async function sendSignal(kind: SignalKind, body?: SignalIn): Promise<ProblemDetail | null> {
    setPosting(kind);
    setProblem(null);
    try {
      const { error } = await api.POST('/runs/{run_id}/signals', {
        params: { path: { run_id: runId } },
        body: withStop(body ?? signalBody(kind), detail?.run.park_seq),
      });
      if (error) {
        setProblem(error);
        if (error.status === 409) await fetchDetail(false);
        return error;
      }
      if (kind === 'cancel') setCancelDoneSeq((n) => n + 1);
      await reread();
      return null;
    } catch {
      const failed: ProblemDetail = {
        status: 0,
        title: 'the request failed',
        type: 'about:blank',
        detail: `POST ${signalsRequestPath(runId)} → network error`,
      };
      setProblem(failed);
      return failed;
    } finally {
      setPosting(null);
    }
  }

  /** Posts the request's body as given — it carries the stop the card was chosen at, so it
   * never passes through `withStop`. A refusal stays with the request, whose form is kept; the
   * next poll brings any new stop. */
  async function sendAnswer(body: SignalIn): Promise<ProblemDetail | null> {
    setPosting(body.kind);
    try {
      const { error } = await api.POST('/runs/{run_id}/signals', {
        params: { path: { run_id: runId } },
        body,
      });
      if (error) return error;
      await reread();
      return null;
    } catch {
      return {
        status: 0,
        title: 'the request failed',
        type: 'about:blank',
        detail: `POST ${signalsRequestPath(runId)} → network error`,
      };
    } finally {
      setPosting(null);
    }
  }

  if (phase.kind === 'error') {
    return (
      <FailedFetch
        method="GET"
        path={detailRequestPath(runId)}
        status={phase.status}
        onRetry={() => void fetchDetail(false)}
      />
    );
  }
  if (!detail) return null;

  const items = metrics.runId === runId ? (metrics.metrics?.items ?? null) : null;
  const page = host === 'page';

  return (
    <div className="rp-frame" data-testid="run-page" data-host={host}>
      {page ? (
        <RunHeader
          detail={detail}
          cancelPosting={posting === 'cancel'}
          onConfirmCancel={() => void sendSignal('cancel')}
          cancelDoneSeq={cancelDoneSeq}
          onSaved={() => fetchDetail(false)}
        />
      ) : null}
      {page ? (
        <RunStateBlock
          detail={detail}
          now={new Date()}
          onSignal={(kind) => void sendSignal(kind)}
          onAnswer={focusAnswer}
        />
      ) : null}
      {problem !== null ? (
        <p className="rp-signal-error" role="alert">
          {refusal(problem)}
        </p>
      ) : null}
      {page ? <HeadlineFigures runId={runId} detail={detail} items={items} /> : null}
      <RunPanes
        leftName={leftName(
          left,
          left.kind === 'step' ? (stepAt(detail.steps, left.path)?.label ?? null) : null,
        )}
        left={
          <LeftPane runId={runId} detail={detail} paneControls={<PaneControls side="left" />} />
        }
        panel={(controls) => (
          <RunPanel
            runId={runId}
            detail={detail}
            paneControls={controls}
            failure={readFailure}
            onReadAgain={() => void fetchDetail(false)}
            now={
              <PanelNow
                runId={runId}
                detail={detail}
                session={session}
                posting={posting}
                error={problem}
                onSignal={sendSignal}
                onAnswer={sendAnswer}
                onRefresh={reread}
              />
            }
          />
        )}
      />
      <OriginDrawer />
    </div>
  );
}
