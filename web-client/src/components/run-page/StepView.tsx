/**
 * The step view in the run page's left pane (EXPERIENCE § 4.7; ARCHITECTURE.md § 3 T-12): the
 * step read `GET /runs/{id}/steps/{step_path}` as the old step page makes it, and the drawer
 * read keyed on `(seq, n)` of the selected attempt (AD-40). Both re-read once per `$poll` tick
 * while the step runs; the island owns the loop.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { stepAt, type RunDetailOut } from '../../lib/run/detail';
import { rovingIndex } from '../../lib/run/keys';
import { stepAddress, type StepTab } from '../../lib/run/left-address';
import { stateOfString } from '../../lib/state-map';
import { backToDiagram } from '../../stores/left-view';
import { $poll } from '../../stores/poll';
import StateBadge from '../state/StateBadge';
import ReadFailed from './ReadFailed';
import StepViewTabs, { STEP_TABS, stepTabs, type DrawerRead } from './StepViewTabs';

type StepDetailOut = components['schemas']['StepDetailOut'];

interface Props {
  runId: string;
  detail: RunDetailOut;
  path: string;
  tab?: StepTab;
  paneControls: ReactNode;
}

type Read =
  | { kind: 'loading' }
  | { kind: 'ok'; out: StepDetailOut }
  | { kind: 'missing' }
  | { kind: 'failed'; status: number | null; at: Date };

/** The head of a step or file view; a refused address has nothing to copy. */
export function LeftHead({ address, children }: { address: string | null; children?: ReactNode }) {
  function copy(): void {
    if (address !== null) void navigator.clipboard?.writeText(location.origin + address);
  }
  return (
    <>
      <div className="rp-left-head">
        <button type="button" className="rp-btn rp-btn-quiet rp-btn-sm" onClick={backToDiagram}>
          ‹ Diagram
        </button>
        {children}
        {address !== null ? (
          <button type="button" className="rp-btn rp-btn-quiet rp-btn-sm" onClick={copy}>
            copy link
          </button>
        ) : null}
      </div>
      {address !== null ? (
        <p className="rp-left-addr">
          <code className="rp-addr">{address}</code>
        </p>
      ) : null}
    </>
  );
}

export default function StepView({ runId, detail, path, tab, paneControls }: Props) {
  const [read, setRead] = useState<Read>({ kind: 'loading' });
  const [selectedN, setSelectedN] = useState<number | null>(null);
  const [shown, setShown] = useState<StepTab>(tab ?? 'log');
  const [drawer, setDrawer] = useState<DrawerRead>(null);
  // a failed re-read keeps the step already on screen and says so above it
  const [failure, setFailure] = useState<{ status: number | null; at: Date } | null>(null);
  const shownRef = useRef(false);
  const reads = useRef(0);
  const drawerReads = useRef(0);

  async function readStep(): Promise<void> {
    const mine = ++reads.current;
    try {
      const { data, response } = await api.GET('/runs/{run_id}/steps/{step_path}', {
        params: { path: { run_id: runId, step_path: encodeURIComponent(path) } },
      });
      if (mine !== reads.current) return;
      if (response.status === 404) settle({ kind: 'missing' });
      else if (!data) fail(response.status);
      else settle({ kind: 'ok', out: data });
    } catch {
      if (mine === reads.current) fail(null);
    }
  }

  function settle(next: Read): void {
    shownRef.current = next.kind === 'ok';
    setFailure(null);
    setRead(next);
  }

  function fail(status: number | null): void {
    if (shownRef.current) setFailure({ status, at: new Date() });
    else setRead({ kind: 'failed', status, at: new Date() });
  }

  async function readDrawer(seq: number, n: number): Promise<void> {
    const mine = ++drawerReads.current;
    const key = `${seq}/${n}`;
    try {
      const { data } = await api.GET('/runs/{run_id}/steps/{seq}/attempts/{n}/drawer', {
        params: { path: { run_id: runId, seq, n } },
      });
      if (mine === drawerReads.current) setDrawer(data ? { key, out: data } : { key, error: true });
    } catch {
      if (mine === drawerReads.current) setDrawer({ key, error: true });
    }
  }

  useEffect(() => {
    shownRef.current = false;
    setRead({ kind: 'loading' });
    setFailure(null);
    setSelectedN(null);
    setDrawer(null);
    void readStep();
  }, [runId, path]);

  useEffect(() => {
    setShown(tab ?? 'log');
  }, [path, tab]);

  const step = read.kind === 'ok' ? read.out : null;
  // the API sends attempts newest first
  const attempt = step?.attempts.find((a) => a.n === selectedN) ?? step?.attempts[0] ?? null;
  const running = step?.status === 'running';
  const seq = step?.seq;
  const n = attempt?.n;

  useEffect(() => {
    if (seq !== undefined && n !== undefined) void readDrawer(seq, n);
  }, [runId, seq, n]);

  // the island's own re-read sees a step start or end: a step opened before it ran, or a
  // drawer read raced by the step's last tick, is read again then
  const rowStatus = stepAt(detail.steps, path)?.status;
  const rowStatusRef = useRef(rowStatus);
  useEffect(() => {
    if (rowStatusRef.current === rowStatus) return;
    rowStatusRef.current = rowStatus;
    void readStep();
    if (seq !== undefined && n !== undefined) void readDrawer(seq, n);
  }, [rowStatus]);

  useEffect(() => {
    if (!running) return undefined;
    return $poll.listen(() => {
      void readStep();
      if (seq !== undefined && n !== undefined) void readDrawer(seq, n);
    });
  }, [runId, path, running, seq, n]);

  const tabs = step ? stepTabs(step, attempt) : STEP_TABS;
  // a tab this step does not offer (an address naming one, or another attempt) opens Log
  const current: StepTab = tabs.some(([key]) => key === shown) ? shown : 'log';

  function onTabKey(event: KeyboardEvent, index: number): void {
    const next = rovingIndex(index, event.key, tabs.length);
    if (next === index) return;
    event.preventDefault();
    setShown(tabs[next]![0]);
    document.getElementById(`rp-step-tab-${tabs[next]![0]}`)?.focus();
  }

  const address = stepAddress(runId, path);
  return (
    <div className="rp-step-view" data-testid="rp-step-view">
      <LeftHead address={address}>
        <span className="rp-left-name">{step?.label ?? path}</span>
        {step ? <StateBadge shown={stateOfString(step.status)} /> : null}
        {step ? (
          <span className="rp-left-meta">
            {`${attempt?.model ?? attempt?.harness ?? '—'} · attempt ${attempt?.n ?? 0} of ${step.attempts.length}`}
          </span>
        ) : null}
        {paneControls}
      </LeftHead>
      {step && detail.cost.trace_url ? (
        <p className="rp-left-addr">
          <a href={detail.cost.trace_url} data-testid="wf-trace">
            open in Langfuse
          </a>
        </p>
      ) : null}
      {read.kind === 'missing' ? (
        <p className="rp-notice" role="status">
          This run has no step {path}.
        </p>
      ) : null}
      {read.kind === 'failed' || failure !== null ? (
        <ReadFailed
          what="Step"
          status={read.kind === 'failed' ? read.status : failure!.status}
          at={read.kind === 'failed' ? read.at : failure!.at}
          onReadAgain={() => void readStep()}
        />
      ) : null}
      {step ? (
        <>
          <div className="rp-step-tabs" role="tablist" aria-label="Step">
            {tabs.map(([key, word], index) => (
              <button
                key={key}
                id={`rp-step-tab-${key}`}
                type="button"
                role="tab"
                className="rp-tab"
                aria-selected={current === key}
                aria-controls="rp-step-panel"
                tabIndex={current === key ? 0 : -1}
                onClick={() => setShown(key)}
                onKeyDown={(event) => onTabKey(event, index)}
              >
                {word}
              </button>
            ))}
          </div>
          <div
            id="rp-step-panel"
            className="rp-step-panel"
            role="tabpanel"
            aria-labelledby={`rp-step-tab-${current}`}
          >
            <StepViewTabs
              runId={runId}
              detail={detail}
              step={step}
              attempt={attempt}
              drawer={drawer}
              tab={current}
              onSelect={setSelectedN}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}
