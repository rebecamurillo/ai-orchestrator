/**
 * The step view's tab panels (EXPERIENCE § 4.7): Log · Prompt · Files read / written · Result ·
 * Reach agent · Attempts, for the selected attempt. The tabs follow the step's kind: only an
 * agent step has a prompt, a result and an agent to reach (Operator answer, story 2-7,
 * 2026-12-14). States only through `state-map.ts`; money only through `money.ts`.
 */
import { Fragment } from 'react';

import type { components } from '../../api/schema';
import type { RunDetailOut } from '../../lib/run/detail';
import type { StepTab } from '../../lib/run/left-address';
import { notRunLine } from '../../lib/run/log-state';
import { formatMoney } from '../../lib/money';
import { calculatedAt } from '../../lib/metrics/format';
import { drawerRequestPath, filesReadLines, filesWrittenLines } from '../../lib/run/step-drawer';
import { TERMINAL_SESSION_LINE, sessionLifetimeLine } from '../../lib/run/terminal';
import { stateOfString } from '../../lib/state-map';
import StateBadge from '../state/StateBadge';
import StepLog from './StepLog';

type StepDetailOut = components['schemas']['StepDetailOut'];
type AttemptDetailOut = components['schemas']['AttemptDetailOut'];
type StepDrawerOut = components['schemas']['StepDrawerOut'];

export const STEP_TABS: readonly [StepTab, string][] = [
  ['log', 'Log'],
  ['prompt', 'Prompt'],
  ['files', 'Files read / written'],
  ['result', 'Result'],
  ['attempts', 'Attempts'],
];

const REACH_TAB: [StepTab, string] = ['reach', 'Reach agent'];
const AGENT_ONLY: readonly StepTab[] = ['prompt', 'result'];
export const ATTEMPT_COLUMNS = ['seq', 'n', 'started', 'duration', 'exit', 'cost'];

const PAST_SESSION_NOTE =
  'A past session opens for interrogation; only the current stop’s session moves the run.';

/** The tabs a step offers: prompt and result for an agent step, and its agent when reachable. */
export function stepTabs(
  step: StepDetailOut,
  attempt: AttemptDetailOut | null,
): readonly [StepTab, string][] {
  if (step.kind !== 'agent') return STEP_TABS.filter(([key]) => !AGENT_ONLY.includes(key));
  if (attempt?.resume_command == null) return STEP_TABS;
  return [...STEP_TABS.slice(0, -1), REACH_TAB, STEP_TABS.at(-1)!];
}

export type DrawerRead = { key: string; out: StepDrawerOut } | { key: string; error: true } | null;

interface Props {
  runId: string;
  detail: RunDetailOut;
  step: StepDetailOut;
  attempt: AttemptDetailOut | null;
  drawer: DrawerRead;
  tab: StepTab;
  onSelect: (n: number) => void;
}

function copy(text: string): void {
  if (navigator.clipboard) void navigator.clipboard.writeText(text);
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((line, i) => (
        <p key={i} className="rp-step-line">
          {line}
        </p>
      ))}
    </>
  );
}

function Prompt({ attempt }: { attempt: AttemptDetailOut }) {
  if (attempt.dispatch_prompt === null && attempt.retry_prompt === null) {
    return <>No prompt was recorded for this attempt.</>;
  }
  return (
    <>
      {attempt.dispatch_prompt !== null ? <pre>{attempt.dispatch_prompt}</pre> : null}
      {attempt.retry_prompt !== null ? (
        <>
          <h3 className="rp-request-label">Retry prompt</h3>
          <pre>{attempt.retry_prompt}</pre>
        </>
      ) : null}
    </>
  );
}

function Result({ attempt }: { attempt: AttemptDetailOut }) {
  if (attempt.result === null) return <>No result was recorded for this attempt.</>;
  return <pre>{attempt.result}</pre>;
}

function Reach({ attempt }: { attempt: AttemptDetailOut }) {
  const command = attempt.resume_command ?? '';
  const lifetime = sessionLifetimeLine(attempt.session_lifetime_ends_at);
  return (
    <div data-testid="rp-step-reach">
      <pre>{command}</pre>
      <button
        type="button"
        className="rp-btn rp-btn-quiet rp-btn-sm"
        aria-label="copy resume command"
        onClick={() => copy(command)}
      >
        copy
      </button>
      {lifetime ? <p className="rp-step-line">{lifetime}</p> : null}
      <p className="rp-step-line">{TERMINAL_SESSION_LINE}</p>
      <p className="rp-step-line">{PAST_SESSION_NOTE}</p>
    </div>
  );
}

function Files({ runId, step, attempt, drawer }: Omit<Props, 'detail' | 'tab' | 'onSelect'>) {
  if (attempt === null) return <>{notRunLine(step.reason)}</>;
  if (drawer === null || drawer.key !== `${step.seq}/${attempt.n}`) return null;
  if ('error' in drawer) {
    return (
      <p className="rp-step-line">could not read {drawerRequestPath(runId, step.seq, attempt.n)}</p>
    );
  }
  return (
    <>
      <h3 className="rp-request-label">Files read</h3>
      <Lines lines={filesReadLines(drawer.out.files_read)} />
      <h3 className="rp-request-label">Files written</h3>
      <Lines lines={filesWrittenLines(drawer.out.files_written)} />
    </>
  );
}

/** The step's attempts in run order; the retry prompt sits under the attempt it started. */
function Attempts({ step, attempt, onSelect }: Pick<Props, 'step' | 'attempt' | 'onSelect'>) {
  const ordered = [...step.attempts].sort((a, b) => a.n - b.n);
  return (
    <table className="rp-step-attempts" data-testid="rp-step-attempts">
      <thead>
        <tr>
          {ATTEMPT_COLUMNS.map((column) => (
            <th key={column} scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {ordered.map((a) => (
          <Fragment key={a.id}>
            <tr data-selected={a.n === attempt?.n} data-testid={`rp-attempt-${a.n}`}>
              <td>{step.seq}</td>
              <td>
                <button
                  type="button"
                  className="rp-btn rp-btn-quiet"
                  aria-pressed={a.n === attempt?.n}
                  onClick={() => onSelect(a.n)}
                >
                  attempt {a.n}
                </button>{' '}
                <StateBadge shown={stateOfString(a.status)} />{' '}
                <span>{a.model ?? a.harness ?? '—'}</span>
              </td>
              <td>{a.started_at ? calculatedAt(a.started_at) : '—'}</td>
              <td>{a.seconds === null ? '—' : `${Math.round(a.seconds)}s`}</td>
              <td>{a.exit_code ?? '—'}</td>
              <td>{a.cost_usd === null ? '—' : formatMoney(a.cost_usd)}</td>
            </tr>
            {a.retry_prompt !== null ? (
              <tr className="rp-step-retry">
                <td colSpan={ATTEMPT_COLUMNS.length} data-testid={`rp-attempt-${a.n}-retry-prompt`}>
                  <span className="rp-request-label">Retry prompt</span>
                  <pre>{a.retry_prompt}</pre>
                </td>
              </tr>
            ) : null}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

export default function StepViewTabs(props: Props) {
  const { runId, detail, step, attempt, tab } = props;
  if (tab === 'attempts') return <Attempts {...props} />;
  if (tab === 'files') return <Files {...props} />;
  if (attempt === null) return <>{notRunLine(step.reason)}</>;
  if (tab === 'prompt') return <Prompt attempt={attempt} />;
  if (tab === 'result') return <Result attempt={attempt} />;
  if (tab === 'reach') return <Reach attempt={attempt} />;
  return (
    <>
      {attempt.command !== null ? (
        <p className="rp-step-line">
          <code>{attempt.command}</code> exit {attempt.exit_code ?? '—'}
        </p>
      ) : null}
      <StepLog
        key={attempt.id}
        runId={runId}
        detail={detail}
        attemptId={attempt.id}
        live={attempt.status === 'running'}
        exitCode={attempt.exit_code}
        seconds={attempt.seconds}
      />
    </>
  );
}
