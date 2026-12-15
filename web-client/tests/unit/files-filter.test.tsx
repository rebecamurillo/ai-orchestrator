// @vitest-environment jsdom
/**
 * The diagram's *Files* focus on F1 at run scope (orchestrator-ui-rebuild 4-4, AC2; EXPERIENCE
 * § 6.3): an epic node keeps its epic, a story node keeps its story's files by file-name prefix,
 * a chip names the focus and "This run" clears it; a Files tab click clears it too; a plain
 * click on a file opens it in the left pane. Replaces `files-by-epic.test.tsx` and
 * `artifacts-tree-changed.test.tsx` with `FilesByEpic` and `ArtifactsTree` deleted.
 * Modules covered: `src/lib/files/focus.ts`, `src/components/files/RunFiles.tsx`,
 * `src/components/files/FilesTree.tsx`, `src/components/files/FilesFilters.tsx`,
 * `src/components/files/FilesGroup.tsx`.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST: vi.fn() } }));

import type { components } from '../../src/api/schema';
import FilesTree from '../../src/components/files/FilesTree';
import RunFiles from '../../src/components/files/RunFiles';
import RunPanel from '../../src/components/run-page/RunPanel';
import { focusGroups, nodeFocusOf } from '../../src/lib/files/focus';
import { runTree } from '../../src/lib/files/tree';
import { $filesFocus } from '../../src/stores/files-focus';
import { $leftView } from '../../src/stores/left-view';
import { $panelTab, startPrefs } from '../../src/stores/prefs';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

type RunFilesByEpicOut = components['schemas']['RunFilesByEpicOut'];
type RunFilesTreeChangedOut = components['schemas']['RunFilesTreeChangedOut'];

const INITIATIVE_ID = '0193a000-0000-7000-8000-00000000f004';
const E1 = 'specs/epic-1-setup';
const E2 = 'specs/epic-2-views';

function byEpic(): RunFilesByEpicOut {
  return {
    epics: [
      {
        index: 0,
        title: 'setup',
        folder: E1,
        files: [`${E1}/SPEC.md`],
        stories: [
          {
            id: '9',
            title: 'scaffold',
            started: true,
            story_file: `${E1}/stories/9-scaffold.md`,
            changed: [],
          },
        ],
      },
      {
        index: 1,
        title: 'views',
        folder: E2,
        files: [`${E2}/SPEC.md`],
        stories: [
          {
            id: '1',
            title: 'list view',
            started: true,
            story_file: `${E2}/stories/1-list-view.md`,
            changed: [],
          },
          {
            id: '12',
            title: 'detail view',
            started: false,
            story_file: `${E2}/stories/12-detail-view.md`,
            changed: [],
          },
        ],
      },
    ],
  };
}

const PATHS = [
  `${E1}/SPEC.md`,
  `${E1}/stories/9-scaffold.md`,
  `${E2}/SPEC.md`,
  `${E2}/stories.yaml`,
  `${E2}/stories/1-list-view.md`,
  `${E2}/stories/12-detail-view.md`,
  `${E2}/stories/.auto/1-plan.md`,
  `${E2}/stories/.auto/1-02-implement.md`,
  `${E2}/stories/.auto/12-plan.md`,
  `${E2}/stories/.auto/1.2-plan.md`,
];

function tree(): RunFilesTreeChangedOut {
  return {
    root: 'specs',
    entries: PATHS.map((path) => ({ path, kind: 'file', size: 1, mtime: 0, changed: false })),
  };
}

const ok = (data: unknown) => ({ data, error: undefined, response: { status: 200 } });

beforeEach(() => {
  localStorage.clear();
  $panelTab.set('now');
  GET.mockImplementation(async (url: string) => {
    if (url === '/runs/{run_id}/files') return ok(tree());
    if (url === '/runs/{run_id}/files-by-epic') return ok(byEpic());
    return { data: undefined, error: { status: 404 }, response: { status: 404 } };
  });
});

afterEach(() => {
  cleanup();
  GET.mockReset();
  $filesFocus.set(null);
  $leftView.set({ kind: 'diagram' });
  startPrefs()();
  localStorage.clear();
});

const inInitiative = () =>
  runDetail([], {
    initiative: {
      id: INITIATIVE_ID,
      position: 2,
      slug: 'ui',
      step: null,
      workflow_count: 3,
    },
  });

const groupLabels = () => screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'));
const fileNames = (group: HTMLElement) =>
  within(group)
    .queryAllByRole('link')
    .map((a) => a.textContent);

describe('nodeFocusOf', () => {
  it('reads epic, nested story and top-level story bracket paths', () => {
    expect(nodeFocusOf('epics[1]')).toEqual({ epic: 1, story: null });
    expect(nodeFocusOf('epics[1].stories[0]')).toEqual({ epic: 1, story: 0 });
    expect(nodeFocusOf('build.epics[0].stories[2]')).toEqual({ epic: 0, story: 2 });
    expect(nodeFocusOf('stories[3]')).toEqual({ epic: 0, story: 3 });
    expect(nodeFocusOf('plan')).toBeNull();
    expect(nodeFocusOf(null)).toBeNull();
  });
});

describe('focusGroups', () => {
  const groups = () => runTree(tree(), byEpic());

  it('an epic keeps its group and names it', () => {
    const out = focusGroups(groups(), byEpic().epics, { epic: 1, story: null })!;
    expect(out.label).toBe('Epic 2 · views');
    expect(out.groups.map((g) => g.key)).toEqual(['run:epic-1']);
    expect(out.groups[0]!.count).toBe(8);
  });

  it('a story keeps its story file and the files named {id}-…, never 12- or 1.2-', () => {
    const out = focusGroups(groups(), byEpic().epics, { epic: 1, story: 0 })!;
    expect(out.label).toBe('Story 1 · list view');
    const [g] = out.groups;
    expect(g!.files.map((f) => f.path)).toEqual([`${E2}/stories/1-list-view.md`]);
    expect(g!.working.map((f) => f.path).sort()).toEqual([
      `${E2}/stories/.auto/1-02-implement.md`,
      `${E2}/stories/.auto/1-plan.md`,
    ]);
    expect(g!.count).toBe(3);
    expect(g!.mockupsAt).toBe(0);
  });

  it('a focus outside the epics or stories, or no focus, filters nothing', () => {
    expect(focusGroups(groups(), byEpic().epics, { epic: 5, story: null })).toBeNull();
    expect(focusGroups(groups(), byEpic().epics, { epic: 1, story: 9 })).toBeNull();
    expect(focusGroups(groups(), byEpic().epics, null)).toBeNull();
    expect(focusGroups([], byEpic().epics, { epic: 0, story: null })).toBeNull();
  });
});

describe('FilesTree at run scope with a focus (AC2)', () => {
  async function mount(focus: string | null, onClearFocus = vi.fn()) {
    render(
      createElement(FilesTree, {
        scope: { kind: 'run', runId: RUN_ID },
        initiativeId: INITIATIVE_ID,
        focus,
        onClearFocus,
      }),
    );
    await screen.findByRole('tree', { name: 'Files' });
    return onClearFocus;
  }

  it('a story node lists only its epic, open, with its file and its working files folded', async () => {
    await mount('epics[1].stories[0]');
    expect(groupLabels()).toEqual(['Epic 2 · views']);
    const group = screen.getByRole('group', { name: 'Epic 2 · views' });
    expect(
      within(group)
        .getByRole('button', { name: /3 files$/ })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    expect(fileNames(group)).toEqual(['1 list view']);
    const working = within(group).getByRole('button', { name: 'agent working files (2) — show' });
    fireEvent.click(working);
    expect(fileNames(group)).toEqual([
      '1 list view',
      'stories/.auto/1-02-implement.md',
      'stories/.auto/1-plan.md',
    ]);
    const chip = screen.getByTestId('ft-focus');
    expect(chip.textContent).toBe('Story 1 · list view');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'This run' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('an epic node lists only that epic and names it; "This run" asks to clear', async () => {
    const onClear = await mount('epics[1]');
    expect(groupLabels()).toEqual(['Epic 2 · views']);
    expect(screen.getByTestId('ft-focus').textContent).toBe('Epic 2 · views');
    fireEvent.click(screen.getByRole('button', { name: 'This run' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('no focus: every epic, "This run" pressed, no focus chip', async () => {
    await mount(null);
    expect(groupLabels()).toEqual(['Epic 1 · setup', 'Epic 2 · views']);
    expect(screen.queryByTestId('ft-focus')).toBeNull();
    expect(screen.getByRole('button', { name: 'This run' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('link', { name: 'Whole initiative ›' }).getAttribute('href')).toBe(
      `/initiatives/${INITIATIVE_ID}/files`,
    );
  });

  it('a focus that names no epic of the run lists every epic', async () => {
    await mount('epics[7]');
    expect(groupLabels()).toEqual(['Epic 1 · setup', 'Epic 2 · views']);
    expect(screen.queryByTestId('ft-focus')).toBeNull();
  });
});

describe('RunFiles (AC1, AC2)', () => {
  it('mounts F1 at run scope on the focus store; "This run" clears it and every epic lists', async () => {
    $filesFocus.set('epics[1].stories[0]');
    render(createElement(RunFiles, { runId: RUN_ID, detail: inInitiative() }));
    await screen.findByRole('tree', { name: 'Files' });
    expect(screen.getByPlaceholderText('Find a file of this run (3.4)…')).toBeTruthy();
    expect(groupLabels()).toEqual(['Epic 2 · views']);
    fireEvent.click(screen.getByRole('button', { name: 'This run' }));
    expect($filesFocus.get()).toBeNull();
    expect(groupLabels()).toEqual(['Epic 1 · setup', 'Epic 2 · views']);
  });

  it('a plain click opens the file in the left pane; a ctrl-click leaves it to the browser', async () => {
    $filesFocus.set('epics[1]');
    render(createElement(RunFiles, { runId: RUN_ID, detail: inInitiative() }));
    await screen.findByRole('tree', { name: 'Files' });
    const link = screen.getByRole('link', { name: 'SPEC' });
    expect(link.getAttribute('href')).toBe(`/runs/${RUN_ID}/files/${E2}/SPEC.md`);
    const ctrl = fireEvent.click(link, { ctrlKey: true });
    expect(ctrl).toBe(true);
    expect($leftView.get()).toEqual({ kind: 'diagram' });
    const plain = fireEvent.click(link);
    expect(plain).toBe(false);
    expect($leftView.get()).toEqual({ kind: 'file', path: `${E2}/SPEC.md`, diff: false });
  });
});

describe('RunPanel Files tab and the focus', () => {
  it('a Files tab click clears the focus a node set', async () => {
    render(
      createElement(RunPanel, {
        runId: RUN_ID,
        detail: inInitiative(),
        now: createElement('p', null, 'now body'),
        paneControls: null,
      }),
    );
    act(() => $filesFocus.set('epics[1]'));
    fireEvent.click(screen.getByRole('tab', { name: 'Files' }));
    expect($filesFocus.get()).toBeNull();
    await screen.findByRole('tree', { name: 'Files' });
    expect(groupLabels()).toEqual(['Epic 1 · setup', 'Epic 2 · views']);
  });

  it('a panel unmount (the workspace switching runs) clears the focus', () => {
    const { unmount } = render(
      createElement(RunPanel, {
        runId: RUN_ID,
        detail: inInitiative(),
        now: createElement('p', null, 'now body'),
        paneControls: null,
      }),
    );
    act(() => $filesFocus.set('epics[1].stories[0]'));
    expect($filesFocus.get()).toBe('epics[1].stories[0]');
    unmount();
    expect($filesFocus.get()).toBeNull();
  });
});
