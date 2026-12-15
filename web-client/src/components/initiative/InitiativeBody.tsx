/**
 * The workspace's interim main column for the selection: the auto workflow's summary, an
 * automatic step's line, or the conversation. Story 4 replaces it with the run body.
 */
import type { ReactNode } from 'react';

import {
  isInteractive,
  previousWorkflowName,
  type InitiativeDetail,
  type Selection,
} from '../../lib/initiative/page';
import { isMergeConflict } from '../../lib/initiative/stops';
import { logHref } from '../../lib/run/session';
import AutoWorkflowSummary from './AutoWorkflowSummary';
import Conversation from './Conversation';

interface Props {
  detail: InitiativeDetail;
  selection: Selection;
  onSelect(selection: Selection): void;
  /** The reopen button, when it belongs in the selected auto workflow's summary. */
  reopen?: ReactNode;
}

export default function InitiativeBody({ detail, selection, onSelect, reopen }: Props) {
  const workflow = detail.workflows.find((w) => w.position === selection.position);
  const isCurrent = selection.position === detail.current_position;
  const step = workflow?.steps.find((s) => s.id === selection.stepId) ?? null;
  const lastTurn = step && step.kind === 'automatic' ? (step.turns.at(-1) ?? null) : null;

  return (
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
    </div>
  );
}
