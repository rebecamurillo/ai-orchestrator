/**
 * Initiative-scope file addresses (EXPERIENCE § 6.1; ARCHITECTURE.md UI-3, ARCH-5): the rest
 * after `/initiatives/{id}/files/` is refused by the run page's own rule (`filePathOf`) before
 * any read.
 */
import { filePathOf } from '../run/file-path';

export type InitiativeFileAddress =
  { kind: 'list' } | { kind: 'file'; path: string } | { kind: 'refused' };

export function initiativeFileAddress(initiativeId: string, path?: string): string {
  const base = `/initiatives/${initiativeId}/files`;
  if (path === undefined) return base;
  return `${base}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** `pathname` is still percent-encoded. */
export function initiativeFileOf(pathname: string, initiativeId: string): InitiativeFileAddress {
  const base = `/initiatives/${initiativeId}/files`;
  if (pathname === base || pathname === `${base}/`) return { kind: 'list' };
  if (!pathname.startsWith(`${base}/`)) return { kind: 'refused' };
  const read = filePathOf(pathname.slice(base.length + 1));
  return 'path' in read ? { kind: 'file', path: read.path } : { kind: 'refused' };
}
