/**
 * The diagram's *Files* focus on the run-scope tree (EXPERIENCE § 6.3; ARCHITECTURE.md § 5
 * Files F1): an epic node keeps its epic's group, a story node keeps only that story's files.
 * A story's files are its story file and the paths whose file name starts with `{id}-`, so
 * story "1" keeps `1-plan.md`, never `12-x.md` or `1.2-x.md`. Pure.
 */
import type { components } from '../../api/schema';
import type { NamedFile } from './names';
import type { FilesGroup } from './tree';

type EpicFilesOut = components['schemas']['EpicFilesOut'];

export interface NodeFocus {
  /** Position in `files-by-epic`'s `epics`. */
  epic: number;
  /** Position in that epic's `stories`, or null for the epic itself. */
  story: number | null;
}

const EPIC_PATH = /(?:^|\.)epics\[(\d+)\](?:\.stories\[(\d+)\])?$/;
const STORY_PATH = /^stories\[(\d+)\]$/;

export function nodeFocusOf(nodePath: string | null): NodeFocus | null {
  if (nodePath === null) return null;
  const epic = EPIC_PATH.exec(nodePath);
  if (epic) return { epic: Number(epic[1]), story: epic[2] === undefined ? null : Number(epic[2]) };
  const story = STORY_PATH.exec(nodePath);
  return story ? { epic: 0, story: Number(story[1]) } : null;
}

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export function focusGroups(
  groups: readonly FilesGroup[],
  epics: readonly EpicFilesOut[],
  focus: NodeFocus | null,
): { groups: FilesGroup[]; label: string } | null {
  const epic = focus ? epics[focus.epic] : undefined;
  if (!focus || !epic) return null;
  const group = groups.find((g) => g.key === `run:epic-${epic.index}`);
  if (!group) return null;
  if (focus.story === null)
    return { groups: [group], label: `Epic ${epic.index + 1} · ${epic.title}` };
  const story = epic.stories[focus.story];
  if (!story) return null;
  const own = (f: NamedFile) => fileName(f.path).startsWith(`${story.id}-`);
  const files = group.files.filter((f) => f.path === story.story_file || own(f));
  const working = group.working.filter(own);
  return {
    groups: [
      {
        ...group,
        files,
        working,
        mockups: [],
        mockupsAt: 0,
        count: files.length + working.length,
      },
    ],
    label: `Story ${story.id} · ${story.title}`,
  };
}
