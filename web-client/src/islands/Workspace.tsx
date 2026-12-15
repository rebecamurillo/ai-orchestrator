/**
 * The initiative workspace (orchestrator-ui-rebuild epic 3; EXPERIENCE § 5): header, state block
 * and totals from `GET /initiatives/{id}` (the only read sent with `opened=true`, until one answer
 * lands — ARCHITECTURE.md § 5 "Opened marks"), the current workflow's run, then the map, the run
 * bar and the run body of the run the bar names. This island owns the loop's timer (UI-7).
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';

import { api } from '../api/client';
import type { components } from '../api/schema';
import FailedFetch from '../components/FailedFetch';
import { refusal } from '../components/run-page/run-page-actions';
import RunBar from '../components/workspace/RunBar';
import TotalsLine from '../components/workspace/TotalsLine';
import useHistoryCount from '../components/workspace/useHistoryCount';
import useMainRun from '../components/workspace/useMainRun';
import useMapRun from '../components/workspace/useMapRun';
import WorkspaceHeader from '../components/workspace/WorkspaceHeader';
import WorkspaceMain from '../components/workspace/WorkspaceMain';
import WorkspaceMap, { type WorkspaceView } from '../components/workspace/WorkspaceMap';
import WorkspaceModals, {
  type ForceValues,
  type ModalKind,
  type ReopenValues,
} from '../components/workspace/WorkspaceModals';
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
import { workflowOfRun, workflowRuns } from '../lib/initiative/workflow-runs';
import type { RunDetailOut } from '../lib/run/detail';
import { signalBody, signalsRequestPath, withStop, type SignalKind } from '../lib/run/signals';
import { epicRows, notStartedSentence, runBarView, workflowSelection } from '../lib/workspace/map';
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
  const [modal, setModal] = useState<ModalKind>(null);
  const [view, setView] = useState<WorkspaceView>({ kind: 'workflow' });
  const forceRef = useRef<ForceValues | null>(null);
  const reopenRef = useRef<ReopenValues | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const pollTick = useStore($poll);
  const requestSeqRef = useRef(0);
  const mountedTickRef = useRef(pollTick);
  // A Retry after a failed load must still record the view, so `opened` rides until one answer lands.
  const loadedRef = useRef(false);
  const historyTotal = useHistoryCount(initiativeId);
  const selected = detail?.workflows.find((w) => w.position === selection?.position);
  const mapRun = useMapRun(selected);
  const main = useMainRun(selection?.position ?? null, selected?.run_id ?? null);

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
    reopenRef.current = { origin, runId: reopenRunId(d, origin, selected?.run_id ?? null) };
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
  const groups = workflowRuns(d);
  const shown = view.kind === 'run' ? view.runId : main.runId;
  const bar = runBarView(d, groups, { position: selection.position, runId: shown });
  const summary = reopenPlacement(d, selection.position) === 'summary';
  const summaryReopen = summary ? reopenButton('build') : undefined;

  function select(next: Selection): void {
    setSelection(next);
    setView({ kind: 'workflow' });
    window.history.replaceState(null, '', `?workflow=${next.position}`);
  }

  function openRun(runId: string): void {
    const position = workflowOfRun(groups, runId);
    if (position !== null) select(workflowSelection(d, position));
    setView({ kind: 'run', runId });
  }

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
      <div className="ws-body">
        <WorkspaceMap
          detail={d}
          groups={groups}
          selection={selection}
          view={view}
          epics={mapRun ? epicRows(mapRun.stories, mapRun.status, mapRun.epics) : []}
          historyTotal={historyTotal}
          onSelectWorkflow={select}
          onSelectStep={select}
          onForce={openForce}
          onOpen={setView}
        />
        <div className="ws-maincol">
          <RunBar key={selection.position} view={bar} onOpenRun={openRun} />
          <WorkspaceMain
            detail={d}
            selection={selection}
            view={view}
            runId={bar.run?.id ?? null}
            notStarted={notStartedSentence(d, selection.position)}
            newer={view.kind === 'run' ? null : main.newer}
            onOpenNewer={main.openNewer}
            onOpenRun={openRun}
            reopen={summaryReopen}
          />
        </div>
      </div>
      <WorkspaceModals
        detail={d}
        modal={modal}
        force={forceRef.current}
        reopen={reopenRef.current}
        cancelRef={cancelRef}
        onClose={() => setModal(null)}
        onReopened={reopened}
      />
    </div>
  );
}
