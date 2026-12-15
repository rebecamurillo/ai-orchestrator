/**
 * The workspace map (EXPERIENCE § 5 Map): every shown workflow in order with its state, cost,
 * runs and duration, its steps, the selected auto workflow's epics, then Files and History.
 */
import { forceTarget } from '../../lib/initiative/actions';
import { showNow, type InitiativeDetail, type Selection } from '../../lib/initiative/page';
import type { WorkflowRuns } from '../../lib/initiative/workflow-runs';
import { filesCount, mapItems, workflowSelection, type EpicRow } from '../../lib/workspace/map';
import StateBadge from '../state/StateBadge';

export type WorkspaceView =
  { kind: 'workflow' } | { kind: 'run'; runId: string } | { kind: 'history' } | { kind: 'files' };

interface Props {
  detail: InitiativeDetail;
  groups: readonly WorkflowRuns[];
  selection: Selection;
  view: WorkspaceView;
  epics: EpicRow[];
  historyTotal: number | null;
  onSelectWorkflow(selection: Selection): void;
  onSelectStep(selection: Selection): void;
  onForce(): void;
  onOpen(view: WorkspaceView): void;
}

function Epics({ rows }: { rows: EpicRow[] }) {
  return (
    <ul className="ws-epics" data-testid="ws-epics">
      {rows.map((e) => (
        <li key={e.index}>
          <span className="ws-epic">
            {e.label}
            <span className="ws-meta">
              {e.done}/{e.total}
            </span>
          </span>
          <ul className="ws-stories">
            {e.stories.map((s) => (
              <li key={s.id} className="ws-story">
                <StateBadge shown={s.shown} wordHidden />
                {s.id}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export default function WorkspaceMap(props: Props) {
  const { detail, groups, selection, view, epics, historyTotal } = props;
  const items = mapItems(detail, groups, selection.position);
  const current = detail.workflows.find((w) => w.position === detail.current_position);
  const forceStepId = current ? forceTarget(detail, current) : null;
  const now = showNow(detail.status);

  return (
    <nav className="ws-map" aria-label="Map of the initiative" data-testid="ini-workflows">
      <ul className="ws-map-list">
        {items.map((item) => {
          const isCurrent = item.position === detail.current_position;
          return (
            <li key={item.position} className="ws-map-wf">
              <button
                type="button"
                className="ws-map-item"
                data-testid={`ini-workflow-${item.name}`}
                aria-pressed={item.selected}
                data-selected={item.selected ? 'true' : undefined}
                onClick={() => props.onSelectWorkflow(workflowSelection(detail, item.position))}
              >
                <StateBadge shown={item.shown} wordHidden />
                <span className="ws-map-name">
                  {item.position} {item.name}
                </span>
                <span className="ws-meta">{item.cost}</span>
              </button>
              <p className="ws-map-line">{item.line}</p>
              {item.steps.length > 0 ? (
                <ul className="ws-map-steps" data-testid={`ws-steps-${item.position}`}>
                  {item.steps.map((s) => (
                    <li key={`${item.position}-${s.id}`} className="ws-map-step-row">
                      <button
                        type="button"
                        className="ws-map-step"
                        data-testid={`ini-step-${s.id}`}
                        aria-current={
                          now && isCurrent && s.id === detail.current_step ? 'step' : undefined
                        }
                        data-selected={
                          item.selected && selection.stepId === s.id ? 'true' : undefined
                        }
                        onClick={() =>
                          props.onSelectStep({ position: item.position, stepId: s.id })
                        }
                      >
                        <StateBadge shown={s.shown} wordHidden />
                        <span className="ws-map-step-id">{s.id}</span>
                        {s.line ? <span className="ws-meta">{s.line}</span> : null}
                      </button>
                      {isCurrent && s.id === forceStepId ? (
                        <button
                          type="button"
                          className="ws-map-force"
                          data-testid={`ini-force-${s.id}`}
                          onClick={props.onForce}
                        >
                          Start now
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {item.selected && item.type !== 'interactive' && epics.length > 0 ? (
                <Epics rows={epics} />
              ) : null}
            </li>
          );
        })}
        <li className="ws-map-sep" aria-hidden="true" />
        <li>
          <button
            type="button"
            className="ws-map-item"
            data-testid="ws-map-files"
            aria-pressed={view.kind === 'files'}
            onClick={() => props.onOpen({ kind: 'files' })}
          >
            Files <span className="ws-meta">({filesCount(detail)})</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            className="ws-map-item"
            data-testid="ws-map-history"
            aria-pressed={view.kind === 'history'}
            onClick={() => props.onOpen({ kind: 'history' })}
          >
            History
            {historyTotal === null ? null : <span className="ws-meta"> ({historyTotal})</span>}
          </button>
        </li>
      </ul>
    </nav>
  );
}
