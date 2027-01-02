// @vitest-environment jsdom
/**
 * Search in `FilesTree` (epic 4 story 2, EXPERIENCE § 6.3 Search, § 11 `/`; AC-4.1, AC-4.6):
 * names and titles only, the story-id boundary, groups opened by a match, working files
 * counted but folded, the foot, the no-match line with its clear, and the `/` key.
 * Modules covered: `src/components/files/FilesSearch.tsx`, `src/components/files/FilesTree.tsx`,
 * `src/components/files/FilesGroup.tsx`.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));

import FilesTree from '../../src/components/files/FilesTree';
import { $filesSearchPending } from '../../src/stores/files-search';
import {
  FOLDER,
  files129ByEpic,
  files129Detail,
  files129Tree,
  type RunFilesByEpicOut,
} from './fixtures/files-129';

const ok = (data: unknown) => ({ data, error: undefined, response: { status: 200 } });

function route(over: { detail?: unknown; byEpic?: unknown } = {}) {
  GET.mockImplementation(async (url: string) => {
    if (url === '/initiatives/{initiative_id}') return over.detail ?? ok(files129Detail());
    if (url === '/runs/{run_id}/files-by-epic') return over.byEpic ?? ok(files129ByEpic());
    if (url === '/runs/{run_id}/files') return ok(files129Tree());
    throw new Error(`unexpected ${url}`);
  });
}

const INITIATIVE = { kind: 'initiative', initiativeId: 'ini-129' } as const;

async function mount() {
  render(createElement(FilesTree, { scope: INITIATIVE }));
  await screen.findByRole('tree', { name: 'Files' });
  return screen.getByRole('searchbox', { name: 'Find a file' }) as HTMLInputElement;
}

const type = (field: HTMLInputElement, text: string) =>
  fireEvent.change(field, { target: { value: text } });
const groupToggles = () => screen.queryAllByRole('button', { name: /\d+ files$/ });

function press(key: string, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => route());
afterEach(() => {
  cleanup();
  GET.mockReset();
  $filesSearchPending.set(false);
});

describe('FilesTree · search', () => {
  it('"3.4" lists only 3.4 payout order, underlined, in its open epic, its working files folded', async () => {
    const field = await mount();
    expect(field.placeholder).toBe('Find a file in this initiative (3.4)…');
    type(field, '3.4');

    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['3.4 payout order']);
    expect(links[0]!.querySelector('mark.ft-hit')?.textContent).toBe('3.4');

    expect(groupToggles().map((b) => b.getAttribute('aria-expanded'))).toEqual(['true']);
    const epic3 = screen.getByRole('group', { name: 'Epic 3 · contributions' });
    expect(within(epic3).getByRole('link', { name: '3.4 payout order' })).toBeTruthy();
    expect(
      within(epic3).getByRole('button', { name: 'agent working files (4) — show' }),
    ).toBeTruthy();
    expect(document.body.innerHTML).not.toContain('.auto/');
    expect(screen.queryByRole('group', { name: 'Planning · Spec workflow' })).toBeNull();
    expect(screen.getByText('1 shown · names and titles')).toBeTruthy();
  });

  it('"zzz" renders no group and the no-match line; clear restores the tree and focuses the field', async () => {
    const field = await mount();
    const before = groupToggles().map((b) => [b.textContent, b.getAttribute('aria-expanded')]);
    type(field, 'zzz');

    expect(groupToggles()).toHaveLength(0);
    expect(screen.getByText('No file name or title contains “zzz”.')).toBeTruthy();
    expect(screen.queryByText(/shown · names and titles/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'clear' }));
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    expect(groupToggles().map((b) => [b.textContent, b.getAttribute('aria-expanded')])).toEqual(
      before,
    );
    expect(screen.queryByText(/No file name or title/)).toBeNull();
  });

  it('opens a Mockups fold that holds a match and counts its files', async () => {
    const field = await mount();
    type(field, 'board');
    const planning = screen.getByRole('group', { name: 'Planning · Spec workflow' });
    const fold = within(planning).getByRole('button', { name: 'Mockups (1)' });
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(within(planning).getByRole('link', { name: 'Mockup · board' })).toBeTruthy();
    expect(screen.getByText('1 shown · names and titles')).toBeTruthy();
  });

  it('does not match folder segments', async () => {
    const field = await mount();
    type(field, 'familio');
    expect(groupToggles()).toHaveLength(0);
  });

  it('3.4 excludes 13.4 and 3.40', async () => {
    const d = files129Detail();
    const byEpic: RunFilesByEpicOut = files129ByEpic();
    const extra = [
      { index: 12, title: 'later', slug: 'epic-13-later', id: '13.4', story: 'thirteen four' },
      { index: 13, title: 'other', slug: 'epic-14-other', id: '3.40', story: 'three forty' },
    ];
    for (const e of extra) {
      const folder = `${FOLDER}/${e.slug}`;
      const path = `${folder}/stories/${e.id}-${e.story.replace(/ /g, '-')}.md`;
      byEpic.epics.push({
        ...byEpic.epics[0]!,
        index: e.index,
        title: e.title,
        folder,
        files: [],
        stories: [{ id: e.id, title: e.story, started: false, story_file: path, changed: [] }],
      });
      const build = d.workflows[1]!;
      build.files = [...build.files, { ...build.files[0]!, path }];
    }
    route({ detail: ok(d), byEpic: ok(byEpic) });
    const field = await mount();
    type(field, '3.4');
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(['3.4 payout order']);
    expect(screen.queryByRole('group', { name: 'Epic 13 · later' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Epic 14 · other' })).toBeNull();

    type(field, '13.4');
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(['13.4 thirteen four']);
  });

  it.each(['3.4', 'zzz', 'search', ''])(
    'never offers to search inside files (query "%s")',
    async (q) => {
      const field = await mount();
      type(field, q);
      expect(document.body.textContent).not.toMatch(/search inside files/i);
      expect(screen.queryByRole('link', { name: /search inside files/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /search inside files/i })).toBeNull();
    },
  );
});

describe('FilesTree · the / key', () => {
  // Issue #123 (2026-12-31): the `/` listener is bound in a passive effect (FilesTree.tsx), which
  // may run after the tree is in the DOM, so the case waits for it; no assertion is relaxed.
  it('focuses the search from the page body without typing the /', async () => {
    const bound = vi.spyOn(document, 'addEventListener');
    const field = await mount();
    await waitFor(() => expect(bound).toHaveBeenCalledWith('keydown', expect.any(Function)));
    bound.mockRestore();
    const event = press('/');
    expect(document.activeElement).toBe(field);
    expect(event.defaultPrevented).toBe(true);
    expect(field.value).toBe('');
  });

  it('does nothing when / is typed inside a text field', async () => {
    const field = await mount();
    const area = document.createElement('textarea');
    document.body.append(area);
    area.focus();
    const event = press('/', area);
    expect(document.activeElement).toBe(area);
    expect(event.defaultPrevented).toBe(false);
    expect(field.value).toBe('');
    area.remove();
  });

  // Issue #123 (reported 2026-12-29): the focus moves in a passive effect that may run after the
  // tree is in the DOM, so it is awaited; no assertion is removed or relaxed.
  it('a pending search is taken on mount: the field is focused and the flag cleared', async () => {
    $filesSearchPending.set(true);
    const field = await mount();
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect($filesSearchPending.get()).toBe(false);
  });

  it('a failed read spends a pending search: Read again does not take focus', async () => {
    route({ detail: { data: undefined, error: { status: 500 }, response: { status: 500 } } });
    $filesSearchPending.set(true);
    render(createElement(FilesTree, { scope: INITIATIVE }));
    await screen.findByText(/^Files could not be read\./);
    // The flag is cleared in an effect, after the commit that shows the text
    // (issue #176, 2027-01-02).
    await waitFor(() => expect($filesSearchPending.get()).toBe(false));
    route();
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    const field = await screen.findByRole('searchbox', { name: 'Find a file' });
    expect(document.activeElement).not.toBe(field);
  });

  it('inside the run page’s panes the tree binds no / of its own', async () => {
    const holder = document.createElement('div');
    holder.className = 'rp-panes';
    document.body.append(holder);
    render(createElement(FilesTree, { scope: INITIATIVE }), { container: holder });
    await screen.findByRole('tree', { name: 'Files' });
    const event = press('/');
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).not.toBe(screen.getByRole('searchbox'));
    holder.remove();
  });

  it('shows the run-scope placeholder', async () => {
    render(
      createElement(FilesTree, {
        scope: { kind: 'run', runId: '0193a7b2-5c4d-7e8f-9a0b-1c2d3e4f5a6b' },
      }),
    );
    await screen.findByRole('tree', { name: 'Files' });
    expect((screen.getByRole('searchbox') as HTMLInputElement).placeholder).toBe(
      'Find a file of this run (3.4)…',
    );
  });
});
