/**
 * Binds `$shell` to the server-rendered rail, readout and top bar (`AppRail.astro`,
 * `FooterReadout.astro`, `Shell.astro`): sets text and toggles `hidden`/`data-stale` only — no
 * element is created and nothing is styled inline. Every figure is a field as read.
 */
import { $poll } from '../../stores/poll';
import { $shell } from '../../stores/shell';
import { failureSentence, readoutText, type ReadError, type ShellView } from './readout';

function find(root: ParentNode, testId: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

function setCount(el: HTMLElement | null, figure: number | null): void {
  if (el) el.textContent = figure !== null && figure > 0 ? String(figure) : '';
}

function setWaiting(el: HTMLElement | null, figure: number | null): void {
  if (!el) return;
  const shown = figure !== null && figure > 0;
  el.hidden = !shown;
  const n = el.querySelector<HTMLElement>('[data-role="n"]');
  if (n) n.textContent = shown ? String(figure) : '';
}

function setError(
  el: HTMLElement | null,
  region: 'Initiatives' | 'Runs',
  error: ReadError | null,
): void {
  if (!el) return;
  el.hidden = error === null;
  el.textContent = error === null ? '' : failureSentence(region, error);
}

export function applyShell(root: ParentNode, view: ShellView, nowMs: number): void {
  const initiatives = view.initiativesError ? null : view.initiatives;
  setCount(find(root, 'nav-initiatives-count'), initiatives?.ongoing ?? null);
  setWaiting(find(root, 'nav-initiatives-waiting'), initiatives?.need_you ?? null);
  setError(find(root, 'rail-initiatives-error'), 'Initiatives', view.initiativesError);

  const runs = view.boardError ? null : (view.board?.counts ?? null);
  setCount(find(root, 'nav-runs-count'), runs?.running ?? null);
  setWaiting(find(root, 'nav-runs-waiting'), runs?.needs_you ?? null);
  setWaiting(find(root, 'topbar-runs-waiting'), runs?.needs_you ?? null);
  setError(find(root, 'rail-runs-error'), 'Runs', view.boardError);

  const readout = find(root, 'footer-readout');
  if (!readout) return;
  const text = readoutText(view, nowMs);
  const figures = readout.querySelector<HTMLElement>('[data-role="figures"]');
  const age = readout.querySelector<HTMLElement>('[data-role="age"]');
  if (figures) figures.textContent = text.figures;
  if (age) {
    age.textContent = text.age;
    age.toggleAttribute('data-stale', text.stale);
  }
}

export function bindShell(root: ParentNode): () => void {
  const apply = (): void => applyShell(root, $shell.get(), Date.now());
  const offShell = $shell.subscribe(apply);
  const offPoll = $poll.listen(apply);
  return () => {
    offShell();
    offPoll();
  };
}
