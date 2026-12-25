/**
 * Which run the workspace main area holds (EXPERIENCE § 5 Main area): the run pinned when the
 * workflow was selected, else the workflow's current run. A new round never swaps the open run;
 * the current run is offered as `newer` instead.
 */
export interface MainRun {
  runId: string | null;
  newer: string | null;
}

export function mainRun(pin: string | null, current: string | null): MainRun {
  return {
    runId: pin ?? current,
    newer: pin !== null && current !== null && current !== pin ? current : null,
  };
}
