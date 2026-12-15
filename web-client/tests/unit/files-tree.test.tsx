// @vitest-environment jsdom
/**
 * `FilesTree` (epic 4 story 1, EXPERIENCE § 6.3): both scopes from today's reads, the § 6.3
 * order, working files folded per group, the current epic open, the filters and the failed read.
 * Modules covered: `src/components/files/FilesTree.tsx`, `src/components/files/FilesGroup.tsx`,
 * `src/components/files/FilesFilters.tsx`, `src/components/files/useFilesSource.ts`.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import FilesTree from '../../src/components/files/FilesTree';
import { $poll } from '../../src/stores/poll';
import {
  BUILD_RUN_ID,
  FOLDER,
  PLANNING_NAMED,
  allPaths,
  files129ByEpic,
  files129Detail,
  files129Tree,
} from './fixtures/files-129';

const ok = (data: unknown) => ({ data, error: undefined, response: { status: 200 } });
const fail = (status: number) => ({ data: undefined, error: { status }, response: { status } });

function route(over: { detail?: unknown; byEpic?: unknown; tree?: unknown } = {}) {
  GET.mockImplementation(async (url: string) => {
    if (url === '/initiatives/{initiative_id}') return over.detail ?? ok(files129Detail());
    if (url === '/runs/{run_id}/files-by-epic') return over.byEpic ?? ok(files129ByEpic());
    if (url === '/runs/{run_id}/files') return over.tree ?? ok(files129Tree());
    throw new Error(`unexpected ${url}`);
  });
}

const INITIATIVE = { kind: 'initiative', initiativeId: 'ini-129' } as const;
const RUN = { kind: 'run', runId: BUILD_RUN_ID } as const;

async function mount(scope: typeof INITIATIVE | typeof RUN, initiativeId?: string) {
  render(createElement(FilesTree, { scope, initiativeId }));
  return screen.findByRole('tree', { name: 'Files' });
}

const groupToggles = () => screen.getAllByRole('button', { name: /\d+ files$/ });
const openAll = () =>
  groupToggles().forEach((b) => {
    if (b.getAttribute('aria-expanded') === 'false') fireEvent.click(b);
  });
const workingToggles = () =>
  screen.queryAllByRole('button', { name: /agent working files \(\d+\)/ });
const workingCount = (b: HTMLElement) => Number(/\((\d+)\)/.exec(b.textContent ?? '')![1]);

beforeEach(() => route());
afterEach(() => {
  cleanup();
  GET.mockReset();
});

describe('the 129-file fixture', () => {
  it('129-file fixture', () => {
    const paths = allPaths();
    expect(paths).toHaveLength(129);
    expect(new Set(paths).size).toBe(129);
    expect(paths.filter((p) => p.split('/').includes('.auto'))).toHaveLength(73);
    expect(paths.filter((p) => /\/\.auto\/3\.4-/.test(p))).toHaveLength(4);
  });
});

describe('FilesTree · initiative scope', () => {
  it('reads groups in § 6.3 order, Planning by name, mockups behind one fold, 73 working files folded', async () => {
    const tree = await mount(INITIATIVE);
    expect(GET).toHaveBeenCalledWith('/initiatives/{initiative_id}', {
      params: { path: { initiative_id: 'ini-129' } },
    });
    expect(GET).toHaveBeenCalledWith('/runs/{run_id}/files-by-epic', {
      params: { path: { run_id: BUILD_RUN_ID } },
    });
    const headings = within(tree)
      .getAllByText(/^(Planning · |Build workflow · run |Epic \d · )/)
      .map((el) => el.textContent);
    expect(headings).toEqual([
      'Planning · Spec workflow',
      'Build workflow · run 0193a7b2',
      'Epic 1 · cycles',
      'Epic 2 · members',
      'Epic 3 · contributions',
      'Epic 4 · reports',
    ]);
    openAll();
    const planning = screen.getByRole('group', { name: 'Planning · Spec workflow' });
    const names = within(planning)
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(names).toEqual(PLANNING_NAMED.map(([, name]) => name));
    expect(within(planning).getAllByRole('button', { name: 'Mockups (7)' })).toHaveLength(1);
    expect(workingToggles().reduce((n, b) => n + workingCount(b), 0)).toBe(73);
    expect(document.body.textContent).not.toContain('.auto/');
    for (const link of screen.getAllByRole('link'))
      expect(link.getAttribute('href')).not.toContain('.auto');
  });

  it('opens the current epic by default and shows each group’s count', async () => {
    await mount(INITIATIVE);
    const toggles = groupToggles();
    expect(toggles.map((b) => b.getAttribute('aria-expanded'))).toEqual([
      'false',
      'false',
      'false',
      'true',
      'false',
    ]);
    expect(toggles[0]!.textContent).toContain('20 files');
    expect(toggles[3]!.textContent).toContain('Epic 3 · contributions');
    expect(screen.getByRole('link', { name: '3.4 payout order' }).getAttribute('href')).toBe(
      `/initiatives/ini-129/files/${FOLDER}/epic-3-contributions/stories/3.4-payout-order.md`,
    );
  });

  it('spec workflow files come from steps[].files', async () => {
    await mount(INITIATIVE);
    openAll();
    const planning = screen.getByRole('group', { name: 'Planning · Spec workflow' });
    expect(within(planning).getByRole('link', { name: 'Requirements (PRD)' })).toBeTruthy();
    expect(within(planning).getAllByRole('link', { name: 'Intake' })).toHaveLength(1);
    const epic1 = screen.getByRole('group', { name: 'Epic 1 · cycles' });
    expect(within(epic1).getByRole('link', { name: '1.1 cycle model' })).toBeTruthy();
    expect(within(planning).queryByRole('link', { name: 'SPEC' })).toBeNull();
  });

  it('Build files come from workflows[].files only: a path the files-by-epic read names but the workflow does not is not listed', async () => {
    const d = files129Detail();
    d.workflows[1]!.files = d.workflows[1]!.files.filter(
      (f) => !f.path.endsWith('/epic-2-members/SPEC.md'),
    );
    route({ detail: ok(d) });
    await mount(INITIATIVE);
    openAll();
    const epic2 = screen.getByRole('group', { name: 'Epic 2 · members' });
    expect(within(epic2).queryByRole('link', { name: 'SPEC' })).toBeNull();
    expect(
      within(screen.getByRole('group', { name: 'Epic 1 · cycles' })).getByRole('link', {
        name: 'SPEC',
      }),
    ).toBeTruthy();
  });

  it('filters: Spec shows only Planning, Build · run shows only Build, Retros only Retrospective files', async () => {
    await mount(INITIATIVE);
    fireEvent.click(screen.getByRole('button', { name: 'Spec' }));
    expect(screen.getByRole('button', { name: 'Spec' }).getAttribute('aria-pressed')).toBe('true');
    expect(groupToggles().map((b) => b.textContent)).toEqual([
      expect.stringContaining('Planning · Spec workflow'),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Build · run 0193a7b2' }));
    expect(groupToggles()).toHaveLength(4);
    expect(screen.queryByText('Planning · Spec workflow')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'All workflows' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retros' }));
    openAll();
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Retrospective',
      'Retrospective',
      'Retrospective',
      'Retrospective',
    ]);
    expect(workingToggles()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Retros' }));
    expect(groupToggles()).toHaveLength(5);
  });

  it('re-reads on each poll tick', async () => {
    await mount(INITIATIVE);
    const before = GET.mock.calls.length;
    await act(async () => $poll.set($poll.get() + 1));
    expect(GET.mock.calls.length).toBeGreaterThan(before);
  });
});

describe('FilesTree · run scope', () => {
  it('lists only the epics files-by-epic names, stories by "{id} {title}", and links to the whole initiative', async () => {
    const tree = files129Tree();
    tree.entries.push({
      path: `${FOLDER}/epic-9-other/SPEC.md`,
      kind: 'file',
      size: 1,
      mtime: 1,
      changed: false,
    });
    route({ tree: ok(tree) });
    await mount(RUN, 'ini-129');
    expect(GET).toHaveBeenCalledWith('/runs/{run_id}/files', {
      params: { path: { run_id: BUILD_RUN_ID } },
    });
    openAll();
    expect(groupToggles().map((b) => b.textContent)).toEqual([
      expect.stringContaining('Epic 1 · cycles'),
      expect.stringContaining('Epic 2 · members'),
      expect.stringContaining('Epic 3 · contributions'),
      expect.stringContaining('Epic 4 · reports'),
    ]);
    expect(screen.queryByRole('link', { name: 'Intake' })).toBeNull();
    expect(screen.queryByText(/epic-9-other/)).toBeNull();
    expect(screen.getByRole('link', { name: '2.3 leave' }).getAttribute('href')).toBe(
      `/runs/${BUILD_RUN_ID}/files/${FOLDER}/epic-2-members/stories/2.3-leave.md`,
    );
    expect(screen.getByRole('button', { name: 'This run' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('link', { name: 'Whole initiative ›' }).getAttribute('href')).toBe(
      '/initiatives/ini-129/files',
    );
  });

  it('renders no Whole initiative link without an initiative', async () => {
    await mount(RUN);
    expect(screen.queryByRole('link', { name: 'Whole initiative ›' })).toBeNull();
  });
});

describe('FilesTree · agent working files', () => {
  it('shows a group’s working files on one click and folds them on the next', async () => {
    await mount(INITIATIVE);
    const epic3 = screen.getByRole('group', { name: 'Epic 3 · contributions' });
    const show = within(epic3).getByRole('button', { name: 'agent working files (17) — show' });
    expect(within(epic3).queryByText(/3\.4-01-plan\.md/)).toBeNull();
    fireEvent.click(show);
    expect(show.textContent).toBe('hide agent working files (17)');
    expect(within(epic3).getByRole('link', { name: 'stories/.auto/3.4-01-plan.md' })).toBeTruthy();
    fireEvent.click(show);
    expect(show.textContent).toBe('agent working files (17) — show');
    expect(within(epic3).queryByText(/3\.4-01-plan\.md/)).toBeNull();
  });
});

describe('FilesTree · failed read', () => {
  it('shows the failed sentence and Read again, no list; Read again renders the tree', async () => {
    route({ detail: fail(500) });
    render(createElement(FilesTree, { scope: INITIATIVE }));
    const sentence = await screen.findByText(
      /^Files could not be read\. The orchestrator answered 500 at /,
    );
    expect(sentence.textContent).toMatch(/at \d{4}-\d{2}-\d{2} \d{2}:\d{2}Z\.$/);
    expect(screen.queryByRole('tree')).toBeNull();
    route();
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    expect(await screen.findByRole('tree', { name: 'Files' })).toBeTruthy();
    expect(screen.queryByText(/Files could not be read/)).toBeNull();
  });

  it('a failed files-by-epic read fails the whole tree, never an empty list', async () => {
    route({ byEpic: fail(503) });
    render(createElement(FilesTree, { scope: RUN }));
    expect(await screen.findByText(/answered 503 at/)).toBeTruthy();
    expect(screen.queryByRole('tree')).toBeNull();
  });

  it('a read with no answer says nothing answered', async () => {
    route({ tree: { data: undefined, error: new Error('network'), response: undefined } });
    render(createElement(FilesTree, { scope: RUN }));
    expect(await screen.findByText(/answered nothing at/)).toBeTruthy();
  });
});
