/**
 * The run page body (orchestrator-ui-rebuild epic 2; EXPERIENCE § 4): header, state block and
 * headline figures from `GET /runs/{id}/detail` and `GET /runs/{id}/metrics`, both re-read on
 * the one `$poll` loop. Mounted by `/runs/{id}` with host `page`, and by the initiative
 * workspace with host `workspace` (epic 3) — only `page` records a visit with `opened=true`
 * (ARCHITECTURE.md § 5 "Opened marks").
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';

import { api } from '../api/client';
import type { components } from '../api/schema';
import FailedFetch from '../components/FailedFetch';
import HeadlineFigures from '../components/run-page/HeadlineFigures';
import RunHeader from '../components/run-page/RunHeader';
import RunStateBlock from '../components/run-page/RunStateBlock';
import { detailRequestPath, type RunDetailOut } from '../lib/run/detail';
import { signalBody, signalsRequestPath, withStop, type SignalKind } from '../lib/run/signals';
import { $poll, configurePolling, stopPolling } from '../stores/poll';
import { $runMetrics, loadRunMetrics, resetRunMetrics } from '../stores/run-metrics';
import '../styles/run-page.css';

type ProblemDetail = components['schemas']['ProblemDetail'];

interface Props {
  runId: string;
  host: 'page' | 'workspace';
}

type Phase = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; status: number | null };

export default function RunPage({ runId, host }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [detail, setDetail] = useState<RunDetailOut | null>(null);
  const [posting, setPosting] = useState<SignalKind | null>(null);
  const [signalError, setSignalError] = useState<string | null>(null);
  const [cancelDoneSeq, setCancelDoneSeq] = useState(0);
  const pollTick = useStore($poll);
  const metrics = useStore($runMetrics);
  const requestSeqRef = useRef(0);
  const mountedTickRef = useRef(pollTick);
  const openedRef = useRef(false);
  const lastStatusRef = useRef<string | null>(null);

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
        stopPolling();
        setPhase({ kind: 'error', status: response.status });
        return;
      }
      setDetail(data);
      setPhase({ kind: 'ready' });
      const status = data.run.status;
      const wasRunning = lastStatusRef.current === 'running';
      lastStatusRef.current = status;
      configurePolling(status === 'running' || status === 'queued');
      // One more read on the tick a run leaves running: its last attempt's cost lands then.
      if (onTick && (status === 'running' || wasRunning)) void loadRunMetrics(runId);
    } catch {
      if (seq !== requestSeqRef.current) return;
      stopPolling();
      setPhase({ kind: 'error', status: null });
    }
  }

  useEffect(() => {
    openedRef.current = false;
    lastStatusRef.current = null;
    resetRunMetrics();
    void fetchDetail(false);
    void loadRunMetrics(runId);
    return () => stopPolling();
  }, [runId]);

  useEffect(() => {
    if (pollTick === mountedTickRef.current) return;
    void fetchDetail(true);
  }, [pollTick]);

  async function sendSignal(kind: SignalKind): Promise<void> {
    setPosting(kind);
    setSignalError(null);
    try {
      const { error } = await api.POST('/runs/{run_id}/signals', {
        params: { path: { run_id: runId } },
        body: withStop(signalBody(kind), detail?.run.park_seq),
      });
      if (error) {
        setSignalError(refusal(error));
        if (error.status === 409) await fetchDetail(false);
        return;
      }
      if (kind === 'cancel') setCancelDoneSeq((n) => n + 1);
      await fetchDetail(false);
    } catch {
      setSignalError(`POST ${signalsRequestPath(runId)} → network error`);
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

  return (
    <div className="rp-frame" data-testid="run-page">
      <RunHeader
        detail={detail}
        cancelPosting={posting === 'cancel'}
        onConfirmCancel={() => void sendSignal('cancel')}
        cancelDoneSeq={cancelDoneSeq}
      />
      <RunStateBlock
        detail={detail}
        now={new Date()}
        onSignal={(kind) => void sendSignal(kind)}
        onAnswer={focusNow}
      />
      {signalError !== null ? (
        <p className="rp-signal-error" role="alert">
          {signalError}
        </p>
      ) : null}
      <HeadlineFigures runId={runId} detail={detail} items={items} />
    </div>
  );
}

function refusal(error: ProblemDetail): string {
  return `The signal was not recorded: ${error.detail ?? error.title}.`;
}

/** Answer opens Now and focuses the request; Now arrives with story 4. */
function focusNow(): void {
  const now = document.getElementById('now');
  if (!now) return;
  now.scrollIntoView({ block: 'nearest' });
  now.focus();
}
