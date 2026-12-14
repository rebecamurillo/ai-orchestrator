/**
 * The initiative workspace (orchestrator-ui-rebuild epic 3; EXPERIENCE § 5): header, state
 * block and totals line from `GET /initiatives/{id}`, the current workflow's run from
 * `GET /runs/{id}/detail`, both re-read on the one `$poll` loop, then the interim body. Only the
 * initiative read records the visit, with `opened=true` until one answer lands; the run read
 * never does (ARCHITECTURE.md § 5 "Opened marks"). A failed run read keeps the page.
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';

import { api } from '../api/client';
import type { components } from '../api/schema';
import FailedFetch from '../components/FailedFetch';
import ForceStartModal from '../components/initiative/ForceStartModal';
import InitiativeBody from '../components/initiative/InitiativeBody';
import ReopenStepModal from '../components/initiative/ReopenStepModal';
import { refusal } from '../components/run-page/run-page-actions';
import CancelInitiativeDialog from '../components/workspace/CancelInitiativeDialog';
import TotalsLine from '../components/workspace/TotalsLine';
import WorkspaceHeader from '../components/workspace/WorkspaceHeader';
import WorkspaceStateBlock from '../components/workspace/WorkspaceStateBlock';
import { forceParkSeq, forceTarget } from '../lib/initiative/actions';
import {
  defaultSelection,
  pollFast,
  type InitiativeDetail,
  type Selection,
} from '../lib/initiative/page';
import {
  reopenPlacement,
  reopenRunId,
  specWorkflow,
  type ReopenOrigin,
} from '../lib/initiative/reopen';
import type { RunDetailOut } from '../lib/run/detail';
import { signalBody, signalsRequestPath, withStop, type SignalKind } from '../lib/run/signals';
import { workspaceBlock } from '../lib/workspace/state-block';
import { $poll, configurePolling, forceTick, stopPolling } from '../stores/poll';
import '../styles/initiatives.css';
import '../styles/initiative.css';
import '../styles/workspace.css';

type ProblemDetail = components['schemas']['ProblemDetail'];

interface Props {
  initiativeId: string;
  initialWorkflow: number | null;
}

interface ForceValues {
  current: string;
  next: string;
  parkSeq: number;
  workflow: string;
  nextWorkflow: string | null;
}

interface ReopenValues {
  origin: ReopenOrigin;
  runId: string | null;
}

type Phase = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; status: number | null };

const runMoving = (run: RunDetailOut | null): boolean =>
  run !== null && (run.run.status === 'running' || run.run.status === 'queued');

function currentRunId(d: InitiativeDetail): string | null {
  return d.workflows.find((w) => w.position === d.current_position)?.run_id ?? null;
}

export default function Workspace({ initiativeId, initialWorkflow }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [detail, setDetail] = useState<InitiativeDetail | null>(null);
  const [run, setRun] = useState<RunDetailOut | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [problem, setProblem] = useState<ProblemDetail | null>(null);
  // A poll never closes an open modal: the values are captured when it opens.
  const [modal, setModal] = useState<'force' | 'cancel' | 'reopen' | null>(null);
  const forceRef = useRef<ForceValues | null>(null);
  const reopenRef = useRef<ReopenValues | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const pollTick = useStore($poll);
  const requestSeqRef = useRef(0);
  const mountedTickRef = useRef(pollTick);
  // A Retry after a failed load must still record the view, so `opened` rides until one answer lands.
  const loadedRef = useRef(false);

  async function fetchRun(runId: string | null, seq: number, fast: boolean): Promise<void> {
    if (runId === null) {
      setRun(null);
      configurePolling(fast);
      return;
    }
    try {
      const { data } = await api.GET('/runs/{run_id}/detail', {
        params: { path: { run_id: runId } },
      });
      if (seq !== requestSeqRef.current) return;
      // a refused read keeps the last answer for this run
      const next = data ?? null;
      setRun((last) => next ?? (last?.run.id === runId ? last : null));
      configurePolling(fast || runMoving(next));
    } catch {
      if (seq !== requestSeqRef.current) return;
      setRun((last) => (last?.run.id === runId ? last : null));
      configurePolling(fast);
    }
  }

  async function fetchDetail(opened: boolean): Promise<void> {
    const seq = ++requestSeqRef.current;
    try {
      const {
        data: out,
        error,
        response,
      } = await api.GET('/initiatives/{initiative_id}', {
        params: {
          path: { initiative_id: initiativeId },
          ...(opened ? { query: { opened: true } } : {}),
        },
      });
      if (seq !== requestSeqRef.current) return;
      if (error || !out) {
        stopPolling();
        setPhase({ kind: 'error', status: response.status });
        return;
      }
      loadedRef.current = true;
      setDetail(out);
      setSelection((current) => current ?? defaultSelection(out, initialWorkflow));
      setPhase({ kind: 'ready' });
      await fetchRun(currentRunId(out), seq, pollFast(out));
    } catch {
      if (seq !== requestSeqRef.current) return;
      stopPolling();
      setPhase({ kind: 'error', status: null });
    }
  }

  useEffect(() => {
    void fetchDetail(true);
    return () => stopPolling();
    // fires once on mount; later fetches come from the `$poll` effect
  }, []);

  useEffect(() => {
    if (pollTick === mountedTickRef.current) return;
    void fetchDetail(!loadedRef.current);
  }, [pollTick]);

  // Until the current workflow's run answers, the last run read belongs to the previous workflow.
  const currentRun = detail && run?.run.id === currentRunId(detail) ? run : null;

  async function sendSignal(kind: SignalKind): Promise<void> {
    if (!currentRun) return;
    const run = currentRun;
    const runId = run.run.id;
    setProblem(null);
    try {
      const { error } = await api.POST('/runs/{run_id}/signals', {
        params: { path: { run_id: runId } },
        body: withStop(signalBody(kind), run.run.park_seq),
      });
      if (error) setProblem(error);
    } catch {
      setProblem({
        status: 0,
        title: 'the request failed',
        type: 'about:blank',
        detail: `POST ${signalsRequestPath(runId)} → network error`,
      });
    }
    await fetchDetail(false);
  }

  if (phase.kind === 'error') {
    return (
      <FailedFetch
        method="GET"
        path={`/api/initiatives/${initiativeId}`}
        status={phase.status}
        onRetry={forceTick}
      />
    );
  }
  if (!detail || !selection) return null;

  const d = detail;
  const selectedRunId = d.workflows.find((w) => w.position === selection.position)?.run_id ?? null;
  const currentWorkflow = d.workflows.find((w) => w.position === d.current_position);

  function openForce(): void {
    const next = currentWorkflow ? forceTarget(d, currentWorkflow) : null;
    const parkSeq = currentWorkflow ? forceParkSeq(d, currentWorkflow) : null;
    if (!currentWorkflow || !next || parkSeq === null || !d.current_step) return;
    forceRef.current = {
      current: d.current_step,
      next,
      parkSeq,
      workflow: currentWorkflow.workflow,
      nextWorkflow:
        d.workflows.find((w) => w.position === d.current_position + 1)?.workflow ?? null,
    };
    setModal('force');
  }

  function openReopen(origin: ReopenOrigin): void {
    reopenRef.current = { origin, runId: reopenRunId(d, origin, selectedRunId) };
    setModal('reopen');
  }

  function reopened(stepId: string): void {
    const spec = specWorkflow(d);
    setModal(null);
    if (spec) setSelection({ position: spec.position, stepId });
  }

  const reopenButton = (origin: ReopenOrigin) => (
    <button type="button" data-testid="ini-reopen" onClick={() => openReopen(origin)}>
      Reopen step …
    </button>
  );
  const block = workspaceBlock(d, currentRun, new Date());

  return (
    <div className="ws-page" data-testid="initiative-page">
      <WorkspaceHeader detail={d} cancelRef={cancelRef} onCancel={() => setModal('cancel')} />
      <WorkspaceStateBlock
        detail={d}
        block={block}
        runId={currentRunId(d)}
        onSignal={(kind) => void sendSignal(kind)}
        reopen={
          reopenPlacement(d, d.current_position) === 'banner' ? reopenButton('advance') : undefined
        }
      />
      {problem !== null ? (
        <p className="rp-signal-error" role="alert">
          {refusal(problem)}
        </p>
      ) : null}
      <TotalsLine detail={d} now={new Date()} />
      <InitiativeBody
        detail={d}
        selection={selection}
        onSelect={setSelection}
        onForce={openForce}
        reopen={
          reopenPlacement(d, selection.position) === 'summary' ? reopenButton('build') : undefined
        }
      />
      {modal === 'force' && forceRef.current ? (
        <ForceStartModal
          initiativeId={d.id}
          slug={d.slug}
          {...forceRef.current}
          onClose={() => setModal(null)}
        />
      ) : null}
      {modal === 'reopen' && reopenRef.current ? (
        <ReopenStepModal
          detail={d}
          {...reopenRef.current}
          onClose={() => setModal(null)}
          onReopened={reopened}
        />
      ) : null}
      {modal === 'cancel' ? (
        <CancelInitiativeDialog detail={d} opener={cancelRef} onClose={() => setModal(null)} />
      ) : null}
    </div>
  );
}
