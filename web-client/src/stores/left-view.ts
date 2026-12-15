/**
 * What the run page's left pane shows (ARCHITECTURE.md UI-3; EXPERIENCE § 4.7). `$leftHost`
 * is the run id of the run body that shows steps and files in its left pane; where no body
 * hosts them it stays `null` and every opener opens the step drawer. The initiative workspace
 * registers its run as host in place (`$leftInPlace`): views change, no address is pushed.
 */
import { atom } from 'nanostores';

import { fileAddress, filePathOf } from '../lib/run/file-path';
import { runAddress, stepAddress, type LeftView, type StepTab } from '../lib/run/left-address';
import { openStepDrawer } from './step-drawer';

export const $leftView = atom<LeftView>({ kind: 'diagram' });
export const $leftHost = atom<string | null>(null);
export const $leftInPlace = atom(false);

/** Counts opens: a second open of the same view must still bring the left pane on screen. */
export const $leftRequest = atom(0);

/** The id of the control that opened the step view, set when the view closes for it to take
 * focus back once the diagram is drawn again. */
export const $returnFocus = atom<string | null>(null);

let opener: string | null = null;

function addressOf(runId: string, view: LeftView): string | null {
  if (view.kind === 'diagram') return runAddress(runId);
  if (view.kind === 'step') return stepAddress(runId, view.path);
  if (view.kind === 'file') return fileAddress(runId, view.path, view.diff);
  return null;
}

export function showLeft(view: LeftView, push = true): void {
  const host = $leftHost.get();
  opener = null;
  $returnFocus.set(null);
  const address = host === null || $leftInPlace.get() ? null : addressOf(host, view);
  if (push && address !== null) history.pushState(null, '', address);
  $leftView.set(view);
  if (view.kind !== 'diagram') $leftRequest.set($leftRequest.get() + 1);
}

export interface StepOpen {
  path: string;
  seq: number;
  n: number;
  openerId: string;
  tab?: StepTab;
}

export function openStep({ path, seq, n, openerId, tab }: StepOpen): void {
  if ($leftHost.get() === null) {
    openStepDrawer(seq, n, openerId);
    return;
  }
  showLeft(tab === undefined ? { kind: 'step', path } : { kind: 'step', path, tab });
  opener = openerId;
}

/** A path from a click goes through the address rule too: nothing refused is ever read. */
export function openFile(path: string, diff: boolean): void {
  const parsed = filePathOf(path.split('/').map(encodeURIComponent).join('/'));
  showLeft('refused' in parsed ? { kind: 'refused' } : { kind: 'file', path: parsed.path, diff });
}

export function backToDiagram(): void {
  const from = opener;
  showLeft({ kind: 'diagram' });
  if (from !== null) $returnFocus.set(from);
}
