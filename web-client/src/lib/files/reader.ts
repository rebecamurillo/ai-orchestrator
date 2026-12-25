/**
 * The reader's title and crumb (EXPERIENCE § 6.4): group › kind › id over the path below the
 * initiative folder. Pure.
 */
import { isMarkdown } from '../run/artifacts';
import { below, isWorking } from './names';

const EPIC_FOLDER = /^epic-\d+/;
const STORY_ID = /^(\d+(?:\.\d+)*)-/;
const H1 = /^#\s+(.*)$/;

export function readerTitle(
  fields: Record<string, string>,
  body: string,
  path: string,
): { title: string; body: string } {
  if (fields.title) return { title: fields.title, body };
  const lines = body.split('\n');
  let fenced = false;
  const at = lines.findIndex((line) => {
    if (line.startsWith('```')) fenced = !fenced;
    return !fenced && H1.test(line);
  });
  if (at !== -1) {
    const title = H1.exec(lines[at]!)![1]!.trim();
    return { title, body: [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n') };
  }
  return { title: path.split('/').at(-1) ?? path, body };
}

export function readerCrumb(folder: string, path: string): string[] {
  const segments = below(folder, path).split('/');
  const name = segments.at(-1) ?? path;
  const group = segments.length > 1 && EPIC_FOLDER.test(segments[0]!) ? segments[0]! : 'Planning';
  const kind = isWorking(path)
    ? 'agent working files'
    : segments.includes('stories')
      ? 'Stories'
      : null;
  const id = kind === 'Stories' ? (STORY_ID.exec(name)?.[1] ?? name) : name;
  return kind ? [group, kind, id] : [group, id];
}

export const isSource = (path: string): boolean => !isMarkdown(path);
