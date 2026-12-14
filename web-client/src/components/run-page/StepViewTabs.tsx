/**
 * The step view's five tab panels (EXPERIENCE § 4.7): Log · Prompt · Files read / written ·
 * Result · Attempts, for the selected attempt. States only through `state-map.ts`; money only
 * through `money.ts`.
 */
import type { components } from '../../api/schema';
import type { RunDetailOut } from '../../lib/run/detail';
import type { StepTab } from '../../lib/run/left-address';
import { notRunLine } from '../../lib/run/log-state';
import { formatMoney } from '../../lib/money';
import { drawerRequestPath, filesReadLines, filesWrittenLines } from '../../lib/run/step-drawer';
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
  if (attempt.command !== null) {
    return (
      <p className="rp-step-line">
        <code>{attempt.command}</code> exit {attempt.exit_code ?? '—'}
      </p>
    );
  }
  if (attempt.result === null) return <>No result was recorded for this attempt.</>;
  return <pre>{attempt.result}</pre>;
}

function Files({ runId, step, attempt, drawer }: Omit<Props, 'detail' | 'tab' | 'onSelect'>) {
  if (attempt === null) return <>{notRunLine(null)}</>;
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

function Attempts({ step, attempt, onSelect }: Pick<Props, 'step' | 'attempt' | 'onSelect'>) {
  return (
    <ul className="rp-step-attempts">
      {step.attempts.map((a) => (
        <li key={a.id}>
          <button
            type="button"
            className="rp-btn rp-btn-quiet"
            aria-pressed={a.n === attempt?.n}
            onClick={() => onSelect(a.n)}
          >
            <span>attempt {a.n}</span> <StateBadge shown={stateOfString(a.status)} />{' '}
            <span>{a.model ?? a.harness ?? '—'}</span>{' '}
            <span>{a.seconds === null ? '—' : `${Math.round(a.seconds)}s`}</span>{' '}
            <span>{a.cost_usd === null ? '—' : formatMoney(a.cost_usd)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function StepViewTabs(props: Props) {
  const { runId, detail, attempt, tab } = props;
  if (tab === 'attempts') return <Attempts {...props} />;
  if (tab === 'files') return <Files {...props} />;
  if (attempt === null) return <>{notRunLine(null)}</>;
  if (tab === 'prompt') return <Prompt attempt={attempt} />;
  if (tab === 'result') return <Result attempt={attempt} />;
  return (
    <StepLog
      key={attempt.id}
      runId={runId}
      detail={detail}
      attemptId={attempt.id}
      live={attempt.status === 'running'}
      exitCode={attempt.exit_code}
      seconds={attempt.seconds}
    />
  );
}
