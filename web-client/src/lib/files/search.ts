/**
 * Search over the files tree (EXPERIENCE § 6.3 Search; ARCHITECTURE.md ARCH-4): names and
 * titles only, never file content. A story-id-shaped text never matches inside a longer
 * number, so "3.4" finds 3.4 but not 13.4, 2.3.4 or 3.40. Pure.
 */
import type { NamedFile } from './names';
import type { FilesGroup } from './tree';

export function normaliseQuery(s: string): string {
  return s.trim().toLowerCase();
}

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';

/** The first occurrence of `q` (already normalised) in `text` that sits on a number boundary. */
export function findMatch(text: string, q: string): [number, number] | null {
  if (q === '') return null;
  const hay = text.toLowerCase();
  const startsDigit = isDigit(q[0]);
  const endsDigit = isDigit(q[q.length - 1]);
  for (let at = hay.indexOf(q); at !== -1; at = hay.indexOf(q, at + 1)) {
    const before = hay[at - 1];
    const after = hay[at + q.length];
    if (startsDigit && (isDigit(before) || before === '.')) continue;
    if (endsDigit && isDigit(after)) continue;
    return [at, at + q.length];
  }
  return null;
}

/** Matches the human name or the file's own name — never a folder segment of its path. */
export function fileMatches(file: NamedFile, q: string): boolean {
  const own = file.path.slice(file.path.lastIndexOf('/') + 1);
  return findMatch(file.name, q) !== null || findMatch(own, q) !== null;
}

export function searchGroups(
  groups: FilesGroup[],
  q: string,
): { groups: FilesGroup[]; shown: number } {
  if (q === '') {
    return { groups, shown: groups.reduce((n, g) => n + g.files.length + g.mockups.length, 0) };
  }
  const keep = (list: NamedFile[]) => list.filter((f) => fileMatches(f, q));
  const out = groups
    .map((g) => {
      const files = keep(g.files);
      const mockups = keep(g.mockups);
      const working = keep(g.working);
      const mockupsAt = files.filter((f) => f.rank < (mockups[0]?.rank ?? Infinity)).length;
      return {
        ...g,
        files,
        mockups,
        working,
        mockupsAt,
        count: files.length + mockups.length + working.length,
      };
    })
    .filter((g) => g.count > 0);
  return { groups: out, shown: out.reduce((n, g) => n + g.files.length + g.mockups.length, 0) };
}

export function highlight(text: string, q: string): { text: string; hit: boolean }[] {
  const hit = findMatch(text, q);
  if (!hit) return [{ text, hit: false }];
  const [start, end] = hit;
  return [
    { text: text.slice(0, start), hit: false },
    { text: text.slice(start, end), hit: true },
    { text: text.slice(end), hit: false },
  ].filter((piece) => piece.text !== '');
}

export function searchFootText(n: number): string {
  return `${n} shown · names and titles`;
}

export function noMatchText(text: string): string {
  return `No file name or title contains “${text}”.`;
}
