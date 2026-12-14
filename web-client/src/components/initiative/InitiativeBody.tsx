/**
 * The workspace's interim body: the workflow track, the steps strip and the main column of the
 * selected workflow, with files and sessions beside it. Stories 3 and 4 replace it.
 */
import type { ReactNode } from 'react';

import {
  isInteractive,
  previousWorkflowName,
  showNow,
  type InitiativeDetail,
  type Selection,
} from '../../lib/initiative/page';
import { forceTarget } from '../../lib/initiative/actions';
import { isMergeConflict } from '../../lib/initiative/stops';
import { logHref } from '../../lib/run/session';
import AutoWorkflowSummary from './AutoWorkflowSummary';
import Conversation from './Conversation';
import FilesByStep from './FilesByStep';
import SessionsAndRuns from './SessionsAndRuns';
import StepsStrip from './StepsStrip';
import WorkflowTrack from './WorkflowTrack';

interface Props {
  detail: InitiativeDetail;
  selection: Selection;
  onSelect(selection: Selection): void;
  onForce(): void;
  /** The reopen button, when it belongs in the selected auto workflow's summary. */
  reopen?: ReactNode;
}

export default function InitiativeBody({ detail, selection, onSelect, onForce, reopen }: Props) {
  const workflow = detail.workflows.find((w) => w.position === selection.position);
  const isCurrent = selection.position === detail.current_position;
  const step = workflow?.steps.find((s) => s.id === selection.stepId) ?? null;
  const lastTurn = step && step.kind === 'automatic' ? (step.turns.at(-1) ?? null) : null;
  const currentWorkflow = detail.workflows.find((w) => w.position === detail.current_position);
  const forceStepId = currentWorkflow ? forceTarget(detail, currentWorkflow) : null;

  function selectWorkflow(position: number): void {
    const target = detail.workflows.find((w) => w.position === position);
    const stepId =
      position === detail.current_position &&
      target?.steps.some((s) => s.id === detail.current_step)
        ? detail.current_step
        : null;
    onSelect({ position, stepId });
  }

  return (
    <>
      <WorkflowTrack
        workflows={detail.workflows}
        currentPosition={detail.current_position}
        showNow={showNow(detail.status)}
        selected={selection.position}
        onSelect={selectWorkflow}
      />
      {workflow && isInteractive(workflow) ? (
        <StepsStrip
          workflow={workflow}
          currentStepId={isCurrent ? detail.current_step : null}
          selectedStepId={selection.stepId}
          onSelect={(stepId) => onSelect({ position: selection.position, stepId })}
          forceStepId={isCurrent ? forceStepId : null}
          onForce={onForce}
        />
      ) : null}
      <div className="ini-body">
        <main className="ini-main">
          {workflow && !isInteractive(workflow) ? (
            <AutoWorkflowSummary
              workflow={workflow}
              previous={previousWorkflowName(detail.workflows, workflow.position)}
              projectId={detail.project?.id ?? detail.project_id}
              reopen={reopen}
            />
          ) : step && step.kind === 'automatic' && !isMergeConflict(step) ? (
            <section className="ini-auto-step" data-testid="ini-auto-step">
              <p>{step.line}</p>
              {lastTurn ? (
                <a data-testid="ini-step-log" href={logHref(lastTurn.run_id, lastTurn.attempt_id)}>
                  log
                </a>
              ) : null}
            </section>
          ) : (
            <section className="ini-conversation" data-testid="ini-conversation">
              {step && workflow ? (
                <Conversation
                  key={step.id}
                  detail={detail}
                  workflow={workflow}
                  step={step}
                  isCurrent={isCurrent && step.id === detail.current_step}
                  onSelectStep={(id) => onSelect({ position: selection.position, stepId: id })}
                />
              ) : null}
            </section>
          )}
        </main>
        <aside className="ini-side">
          <FilesByStep detail={detail} selection={selection} />
          <SessionsAndRuns sessions={detail.sessions ?? []} />
        </aside>
      </div>
    </>
  );
}
