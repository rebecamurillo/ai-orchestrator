/**
 * File addresses of the run page (ARCHITECTURE.md § 3 T-3; EXPERIENCE § 4.7, § 6.1). A file
 * address names one file of the run's tree: the rest is refused after URL-decoding and before
 * any read when it could name several (`*`, `?`, `[`), climb out (`..`) or start at the root.
 */
import { protectedHits } from './accept';
import { stateEnteredAt, type RunDetailOut } from './detail';

export const REFUSED_FILE_TEXT = 'This address does not name one file.';

const NOT_ONE_FILE = /[*?[\\]/;

/** `rest` is what follows `/runs/{id}/files/` in the pathname, still percent-encoded. */
export function filePathOf(rest: string): { path: string } | { refused: true } {
  let path: string;
  try {
    path = rest.split('/').map(decodeURIComponent).join('/');
  } catch {
    return { refused: true };
  }
  if (path === '' || path.startsWith('/') || NOT_ONE_FILE.test(path)) return { refused: true };
  const segments = path.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return { refused: true };
  return { path };
}

export function fileAddress(runId: string, path: string, diff = false): string {
  const rest = path.split('/').map(encodeURIComponent).join('/');
  return `/runs/${runId}/files/${rest}${diff ? '?diff=1' : ''}`;
}

/** The freed-worktree sentence; whether it applies is `isFreedLog`'s rule (`now.ts`). */
export function freedFileText(detail: RunDetailOut): string {
  const day = stateEnteredAt(detail).slice(0, 10);
  return `This file is no longer kept on the instance: run ${detail.run.id} ended on ${day} and its working copy was freed after 7 days. The committed version is on branch ${detail.run.branch}.`;
}

/** The API answers 403 to a diff of any path the stopped run did not record as protected. */
export function offersDiff(detail: RunDetailOut, path: string): boolean {
  return (
    detail.run.status === 'needs_you' &&
    detail.alert?.park_kind === 'protected_path' &&
    protectedHits(detail.alert).some((hit) => hit.path === path)
  );
}
