/**
 * The only place a workflow's runs are found (ARCHITECTURE.md § 3 T-11, § 16 R4-C1). Runs are
 * grouped by the `workflow` number the back end serves on each run; the current run is the one
 * `workflows[].run_id` names, and nothing else. The raw `DetailRunOut.position` is never read:
 * a run at a sequence entry shown as a step carries the preceding shown workflow's number.
 */
import type { components } from '../../api/schema';

type DetailRunOut = components['schemas']['DetailRunOut'];
type DetailWorkflowOut = components['schemas']['DetailWorkflowOut'];

/** Every field the mapping reads; the input types below admit no other. */
export const MAPPING_FIELDS = {
  runs: ['workflow', 'id', 'round', 'created_at'],
  workflows: ['position', 'run_id'],
} as const;

export type RunRef = Pick<DetailRunOut, (typeof MAPPING_FIELDS.runs)[number]>;
export type WorkflowRef = Pick<DetailWorkflowOut, (typeof MAPPING_FIELDS.workflows)[number]>;

export interface WorkflowRuns {
  position: number;
  currentId: string | null;
  current: RunRef | null;
  /** Every run with this workflow number, newest first (round, then creation time). */
  runs: RunRef[];
  /** `runs` without the current one; empty when the workflow has no current run. */
  earlier: RunRef[];
}

function newestFirst(a: RunRef, b: RunRef): number {
  if (a.round !== b.round) return b.round - a.round;
  if (a.created_at === b.created_at) return 0;
  return a.created_at < b.created_at ? 1 : -1;
}

export function workflowRuns(input: {
  runs: readonly RunRef[];
  workflows: readonly WorkflowRef[];
}): WorkflowRuns[] {
  return input.workflows.map((w) => {
    const position = w.position;
    const currentId = w.run_id;
    const runs = input.runs.filter((r) => r.workflow === position).sort(newestFirst);
    const current = currentId === null ? null : (runs.find((r) => r.id === currentId) ?? null);
    const earlier = currentId === null ? [] : runs.filter((r) => r !== current);
    return { position, currentId, current, runs, earlier };
  });
}

export function runsOf(groups: readonly WorkflowRuns[], position: number): WorkflowRuns | null {
  return groups.find((g) => g.position === position) ?? null;
}

export function workflowOfRun(groups: readonly WorkflowRuns[], runId: string): number | null {
  return groups.find((g) => g.runs.some((r) => r.id === runId))?.position ?? null;
}
