/**
 * The serving run of an initiative file (ARCHITECTURE.md § 3 T-15): among the runs that wrote
 * the path, by `workflows[].steps[].files` and `workflows[].files`, the one with the greatest
 * `(round, position, created_at)` of its `runs[]` row. An entry whose run is in no `runs[]` row
 * is not a candidate. Pure.
 */
import type { components } from '../../api/schema';

type InitiativeDetailOut = components['schemas']['InitiativeDetailOut'];
type DetailRunOut = components['schemas']['DetailRunOut'];

export interface ServedFile {
  runId: string;
  workflow: string | null;
  step: string | null;
  story: string | null;
}

export const NO_FILES_TEXT = 'No files yet: the first workflow has not written any.';

export const notAFileText = (path: string): string => `${path} is not a file of this initiative.`;

export const servingFailedText = (path: string, runId: string, code: number | null): string =>
  `${path} could not be read from run ${runId}: the orchestrator answered ${code ?? 'nothing'}.`;

const STORY_FILE = /\/stories\/(\d+(?:\.\d+)*)-[^/]*$/;

const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function writers(detail: InitiativeDetailOut, path: string): string[] {
  return detail.workflows
    .flatMap((wf) => [
      ...wf.steps.flatMap((s) => s.files.filter((f) => f.path === path).map((f) => f.run_id)),
      ...wf.files.filter((f) => f.path === path).map((f) => f.run_id),
    ])
    .filter((id): id is string => id !== null);
}

function later(a: DetailRunOut, b: DetailRunOut): boolean {
  if (a.round !== b.round) return a.round > b.round;
  if (a.position !== b.position) return a.position > b.position;
  // parsed, not compared as text: the API leaves out a zero fraction of a second
  return Date.parse(a.created_at) > Date.parse(b.created_at);
}

export function servingRun(detail: InitiativeDetailOut, path: string): ServedFile | null {
  const ids = new Set(writers(detail, path));
  let best: DetailRunOut | null = null;
  for (const run of detail.runs)
    if (ids.has(run.id) && (best === null || later(run, best))) best = run;
  if (best === null) return null;
  const runId = best.id;
  const wf = detail.workflows.find((w) => w.position === best.workflow);
  const step = detail.workflows
    .flatMap((w) => w.steps)
    .find((s) => s.files.some((f) => f.path === path && f.run_id === runId));
  return {
    runId,
    workflow: wf ? capitalised(wf.workflow) : null,
    step: step?.id ?? null,
    story: STORY_FILE.exec(path)?.[1] ?? null,
  };
}

export function hasFiles(detail: InitiativeDetailOut): boolean {
  return detail.workflows.some(
    (wf) => wf.files.length > 0 || wf.steps.some((s) => s.files.length > 0),
  );
}

export function writtenByText(served: ServedFile): string {
  const parts = [served.workflow, served.story ? `story ${served.story}` : null, served.step];
  const named = parts.filter((p): p is string => p !== null);
  return named.length > 0 ? `written by ${named.join(' › ')}` : 'written by';
}
