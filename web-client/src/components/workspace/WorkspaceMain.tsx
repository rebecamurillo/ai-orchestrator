/**
 * The workspace main area under the run bar (EXPERIENCE § 5 Main area): History, the
 * files-by-step view, or the run body of the run the bar names (§ 4.2–4.7), mounted with host
 * `workspace`; the not-started sentence when the bar holds no run.
 */
import type { ReactNode } from 'react';

import RunPage from '../../islands/RunPage';
import FilesByStep from '../initiative/FilesByStep';
import type { InitiativeDetail, Selection } from '../../lib/initiative/page';
import WorkspaceHistory from './WorkspaceHistory';
import type { WorkspaceView } from './WorkspaceMap';

interface Props {
  detail: InitiativeDetail;
  selection: Selection;
  view: WorkspaceView;
  runId: string | null;
  notStarted: string;
  newer: string | null;
  onOpenNewer(): void;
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
          {props.newer !== null ? (
            <p className="ws-newer" role="status">
              A newer run started:{' '}
              <button type="button" data-testid="ws-newer-run" onClick={props.onOpenNewer}>
                open it
              </button>
            </p>
          ) : null}
          {props.reopen !== undefined ? (
            <div className="ws-main-actions">{props.reopen}</div>
          ) : null}
          {runId === null ? (
            <p className="ws-not-started" data-testid="ws-not-started">
              {props.notStarted}
            </p>
          ) : (
            <RunPage key={runId} runId={runId} host="workspace" />
          )}
        </>
      )}
    </div>
  );
}
