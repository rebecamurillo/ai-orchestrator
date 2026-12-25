/**
 * What the run page's left pane shows, read off its address (ARCHITECTURE.md UI-3, § 3 T-12;
 * EXPERIENCE § 4.7). A step path goes through `step-path.ts`'s `decode`, so an old dot-index
 * address and a bracket one name the same step; the file rule of `file-path.ts` never applies
 * to a step path, whose brackets are part of its name.
 */
import { decode } from '../step-path';
import { filePathOf } from './file-path';

export type StepTab = 'log' | 'prompt' | 'files' | 'result' | 'reach' | 'attempts';

export type LeftView =
  | { kind: 'diagram' }
  | { kind: 'step'; path: string; tab?: StepTab }
  | { kind: 'file'; path: string; diff: boolean }
  | { kind: 'refused' };

export function runAddress(runId: string): string {
  return `/runs/${runId}`;
}

export function metricsAddress(runId: string): string {
  return `${runAddress(runId)}/metrics`;
}

export function stepAddress(runId: string, path: string): string {
  return `/runs/${runId}/steps/${encodeURIComponent(path)}`;
}

function stepPathOf(rest: string): string {
  try {
    return decode(decodeURIComponent(rest));
  } catch {
    return rest;
  }
}

export function leftViewOf(pathname: string, search: string, runId: string): LeftView {
  const base = runAddress(runId);
  if (pathname === base || pathname === `${base}/`) return { kind: 'diagram' };
  const steps = `${base}/steps/`;
  if (pathname.startsWith(steps)) {
    return { kind: 'step', path: stepPathOf(pathname.slice(steps.length)) };
  }
  const files = `${base}/files/`;
  if (pathname.startsWith(files)) {
    const parsed = filePathOf(pathname.slice(files.length));
    if ('refused' in parsed) return { kind: 'refused' };
    const diff = new URLSearchParams(search).get('diff') === '1';
    return { kind: 'file', path: parsed.path, diff };
  }
  return { kind: 'diagram' };
}

export function leftName(view: LeftView, label: string | null): string {
  if (view.kind === 'diagram') return 'Diagram';
  if (view.kind === 'step') return `Step ${label ?? view.path}`;
  if (view.kind === 'file') return `File ${view.path.split('/').at(-1) ?? view.path}`;
  return 'File';
}
