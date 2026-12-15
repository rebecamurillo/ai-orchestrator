/**
 * The workspace main area under the run bar: History, the files-by-step view, or the interim
 * body of the selection, headed by the not-started sentence when the bar holds no run.
 */
import type { ReactNode } from 'react';

import FilesByStep from '../initiative/FilesByStep';
import InitiativeBody from '../initiative/InitiativeBody';
import type { InitiativeDetail, Selection } from '../../lib/initiative/page';
import WorkspaceHistory from './WorkspaceHistory';
import type { WorkspaceView } from './WorkspaceMap';

interface Props {
  detail: InitiativeDetail;
  selection: Selection;
  view: WorkspaceView;
  runId: string | null;
  notStarted: string;
  onSelect(selection: Selection): void;
  onOpenRun(runId: string): void;
  reopen?: ReactNode;
}

export default function WorkspaceMain(props: Props) {
  const { detail, selection, view, runId } = props;
  return (
    <div className="ws-main" data-testid="ws-main" data-run-id={runId ?? undefined}>
      {view.kind === 'history' ? (
        <WorkspaceHistory initiativeId={detail.id} onOpenRun={props.onOpenRun} />
      ) : view.kind === 'files' ? (
        <FilesByStep detail={detail} selection={selection} />
      ) : (
        <>
          {runId === null ? (
            <p className="ws-not-started" data-testid="ws-not-started">
              {props.notStarted}
            </p>
          ) : null}
          <InitiativeBody
            detail={detail}
            selection={selection}
            onSelect={props.onSelect}
            reopen={props.reopen}
          />
        </>
      )}
    </div>
  );
}
