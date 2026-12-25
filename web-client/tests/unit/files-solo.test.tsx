// @vitest-environment jsdom
/**
 * The Files tab of a run in no initiative (orchestrator-ui-rebuild 4-4, AC3; EXPERIENCE § 6.5):
 * the sentence instead of a list, the pull request clause only with a pull request, the search
 * disabled, nothing read. Replaces `initiative-files.test.ts` and `artifact-modal.test.ts` with
 * `FilesByStep` and `ArtifactModal` deleted.
 * Modules covered: `src/lib/files/solo.ts`, `src/components/files/FilesSolo.tsx`,
 * `src/components/files/RunFiles.tsx`, `src/components/files/FilesSearch.tsx`.
 */
import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST: vi.fn() } }));

import FilesSolo from '../../src/components/files/FilesSolo';
import RunFiles from '../../src/components/files/RunFiles';
import { SOLO_HEAD, soloBody, soloOpenNow } from '../../src/lib/files/solo';
import { $filesSearchPending } from '../../src/stores/files-search';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

const PR = 'https://github.com/acme/orchestrator/pull/42';

const summary = (links: string[]) => ({ links, progress: null, skipped: [] });

beforeEach(() => {
  GET.mockResolvedValue({ data: undefined, error: { status: 404 }, response: { status: 404 } });
});

afterEach(() => {
  cleanup();
  GET.mockReset();
  $filesSearchPending.set(false);
});

describe('solo.ts', () => {
  it('says the § 6.5 sentence, naming the repository', () => {
    expect(SOLO_HEAD).toBe('Files of this run cannot be listed yet.');
    expect(soloBody('orchestrator')).toBe(
      "This run belongs to no initiative and has no spec folder. The orchestrator lists a run's files from that folder, so the paths it changed in orchestrator and the files its steps wrote are not shown here yet.",
    );
    expect(soloOpenNow(false)).toBe(
      "What you can open now: each step's files read / written, from the step view.",
    );
    expect(soloOpenNow(true)).toBe(
      "What you can open now: each step's files read / written, from the step view; the change itself, on ",
    );
  });
});

describe('RunFiles of a run in no initiative (AC3)', () => {
  function expectSolo() {
    const solo = screen.getByTestId('files-solo');
    expect(solo.getAttribute('role')).toBe('status');
    expect(solo.querySelector('strong')?.textContent).toBe(SOLO_HEAD);
    expect(solo.textContent).toContain(soloBody('orchestrator'));
    const search = screen.getByRole('searchbox', { name: 'Find a file' }) as HTMLInputElement;
    expect(search.disabled).toBe(true);
    expect(search.placeholder).toBe('Find a file of this run (3.4)…');
    expect(document.querySelector('[role="tree"]')).toBeNull();
    expect(document.querySelector('ul, ol, [role="list"]')).toBeNull();
    expect(GET).not.toHaveBeenCalled();
    return solo;
  }

  it('initiative null, with a pull request: the clause links to it', () => {
    render(
      createElement(RunFiles, {
        runId: RUN_ID,
        detail: runDetail([], { initiative: null, summary: summary([PR]) }),
      }),
    );
    const solo = expectSolo();
    expect(solo.textContent).toMatch(/the change itself, on pull request #42\.$/);
    const link = screen.getByRole('link', { name: 'pull request #42' });
    expect(link.getAttribute('href')).toBe(PR);
  });

  it('initiative absent, no pull request: no clause, no link', () => {
    const detail = runDetail([], { summary: summary(['https://example.com/compare/a...b']) });
    delete detail.initiative;
    render(createElement(RunFiles, { runId: RUN_ID, detail }));
    const solo = expectSolo();
    expect(solo.textContent?.endsWith(soloOpenNow(false))).toBe(true);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('the disabled field takes and drops a pending `/`', () => {
    $filesSearchPending.set(true);
    render(createElement(FilesSolo, { detail: runDetail([], { summary: null }) }));
    expect($filesSearchPending.get()).toBe(false);
    expect(document.activeElement).not.toBe(screen.getByRole('searchbox'));
  });

  it('a `/` pressed while the tab is shown is dropped, never left pending', () => {
    render(createElement(FilesSolo, { detail: runDetail([], { summary: null }) }));
    act(() => $filesSearchPending.set(true));
    expect($filesSearchPending.get()).toBe(false);
  });
});
