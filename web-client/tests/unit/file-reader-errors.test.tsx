// @vitest-environment jsdom
/**
 * The initiative-scope reader when the serving run's read fails, and the files mode's `/` key
 * (orchestrator-ui-rebuild 4-3, AC8 AC9; ARCHITECTURE.md § 3 T-3, T-15, UI-3). Modules covered:
 * `src/components/files/InitiativeFileView.tsx`, `src/components/files/useFileRead.ts`,
 * `src/components/workspace/WorkspaceFiles.tsx`, `src/components/files/FileEditing.tsx`.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, PUT } = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, PUT } }));

import type { components } from '../../src/api/schema';
import InitiativeFileView from '../../src/components/files/InitiativeFileView';
import WorkspaceFiles from '../../src/components/workspace/WorkspaceFiles';
import type { RunDetailOut } from '../../src/lib/run/detail';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { detail, workflow, type Detail } from './initiative-fixtures';
import { files129ByEpic, files129Detail, files129Tree } from './fixtures/files-129';

type GateRecordOut = components['schemas']['GateRecordOut'];

const FOLDER = 'docs/initiative';
const STORY = `${FOLDER}/epic-1-x/stories/1.2-login.md`;
const ok = (data: unknown) => ({ data, error: undefined, response: { status: 200 } });
const fail = (status: number) => ({ data: undefined, error: { status }, response: { status } });

function initiative(): Detail {
  return detail({
    id: 'ini-9',
    folder: FOLDER,
    runs: [
      {
        id: RUN_ID,
        position: 1,
        round: 1,
        workflow: 2,
        created_at: '2026-12-01T10:00:00Z',
        status: 'done',
        template_name: 'initiative-hub-epic',
        template_version: 1,
        cost_usd: null,
        cost_partial_m: null,
        cost_partial_n: null,
        wall_clock_seconds: null,
      },
    ],
    workflows: [
      workflow('spec', 1),
      workflow('build', 2, {
        type: 'auto',
        files: [{ path: STORY, run_id: RUN_ID, working: false, epic: 0 }],
      }),
    ],
  });
}

function ended(daysAgo: number): RunDetailOut {
  const at = new Date(Date.now() - daysAgo * 24 * 3600 * 1000).toISOString();
  const record: GateRecordOut = {
    id: 'g9',
    at,
    path: null,
    event: 'done',
    actor: 'machine',
    text: '',
    attempt_n: null,
  };
  return runDetail([], { run: { status: 'done' }, gate_record: [record] });
}

function blocked(): RunDetailOut {
  return runDetail([], {
    run: { status: 'needs_you', park_seq: 2 },
    alert: { token: 'BLK', reason: 'q', park_kind: 'blocked', attribution: null },
    admitted_signals: ['answer', 'cancel'],
  });
}

function route(runDetailAnswer: unknown, fileAnswer: unknown): void {
  GET.mockImplementation(async (url: string) => {
    if (url === '/runs/{run_id}/detail') return runDetailAnswer;
    if (url === '/runs/{run_id}/files') return fileAnswer;
    throw new Error(`unexpected ${url}`);
  });
}

const fileCalls = () => GET.mock.calls.filter(([p]) => p === '/runs/{run_id}/files');

async function mount(path: string, d: Detail = initiative()) {
  await act(async () => {
    render(createElement(InitiativeFileView, { detail: d, file: { kind: 'file', path } }));
  });
}

beforeEach(() => {
  GET.mockReset();
  PUT.mockReset();
});
afterEach(cleanup);

describe('InitiativeFileView errors', () => {
  it('serving-run errors, refused paths and / key', async () => {
    route(ok(runDetail([])), fail(403));
    await mount(STORY);
    expect(fileCalls()[0]![1]).toEqual({
      params: { path: { run_id: RUN_ID }, query: { path: STORY } },
    });
    expect(screen.getByRole('status').textContent).toContain(
      `${STORY} could not be read from run ${RUN_ID}: the orchestrator answered 403.`,
    );
    expect(screen.getByRole('link', { name: /run / }).getAttribute('href')).toBe(`/runs/${RUN_ID}`);
    expect(screen.queryByTestId('file-reader')).toBeNull();
    cleanup();

    const old = ended(8);
    route(ok(old), fail(404));
    await mount(STORY);
    expect(screen.getByText(/This file is no longer kept on the instance/).textContent).toContain(
      `run ${RUN_ID} ended on ${old.gate_record[0]!.at.slice(0, 10)}`,
    );
    expect(screen.queryByTestId('file-reader')).toBeNull();
    cleanup();

    route(ok(ended(2)), fail(404));
    await mount(STORY);
    expect(screen.getByRole('status').textContent).toContain(
      `${STORY} could not be read from run ${RUN_ID}: the orchestrator answered 404.`,
    );
    cleanup();

    route(ok(runDetail([])), fail(500));
    await mount(STORY);
    expect(screen.getByRole('status').textContent).toContain('File could not be read');
    route(ok(runDetail([])), ok({ path: STORY, content: '# Back', size: 6, mtime: 0 }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Back' })).toBeTruthy();
    cleanup();

    GET.mockReset();
    await act(async () => {
      render(
        createElement(InitiativeFileView, { detail: initiative(), file: { kind: 'refused' } }),
      );
    });
    expect(screen.getByText('This address does not name one file.')).toBeTruthy();
    expect(GET).not.toHaveBeenCalled();
    cleanup();

    GET.mockImplementation(async (url: string) => {
      if (url === '/initiatives/{initiative_id}') return ok(files129Detail());
      if (url === '/runs/{run_id}/files-by-epic') return ok(files129ByEpic());
      if (url === '/runs/{run_id}/files') return ok(files129Tree());
      throw new Error(`unexpected ${url}`);
    });
    await act(async () => {
      render(createElement(WorkspaceFiles, { detail: files129Detail(), file: { kind: 'list' } }));
    });
    await screen.findByRole('tree', { name: 'Files' });
    expect(screen.getByRole('link', { name: '‹ Map' }).getAttribute('href')).toBe(
      '/initiatives/ini-129',
    );
    expect(screen.getByText('Open a file from the tree.')).toBeTruthy();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(document.querySelector('input[data-files-search]'));
  });

  it('a file read from its serving run, with written by and Edit while the run waits', async () => {
    route(
      ok(blocked()),
      ok({ path: STORY, content: '---\nstatus: done\n---\n# Login', size: 1, mtime: 0 }),
    );
    PUT.mockResolvedValue({ data: { path: STORY, sha: 'abc' }, response: { status: 200 } });
    const d = initiative();
    d.runs[0]!.status = 'needs_you';
    await mount(STORY, d);
    expect(screen.getByRole('heading', { level: 1, name: 'Login' })).toBeTruthy();
    const props = screen.getByTestId('fr-props');
    expect(props.textContent).toContain('written by Build › story 1.2');
    expect(
      screen.getByRole('link', { name: `run ${RUN_ID.slice(0, 8)}` }).getAttribute('href'),
    ).toBe(`/runs/${RUN_ID}`);
    expect(screen.getByText(`/initiatives/ini-9/files/${STORY}`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '⋯' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '# Login v2' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(PUT).toHaveBeenCalledWith('/runs/{run_id}/files', {
      params: { path: { run_id: RUN_ID } },
      body: { path: STORY, content: '# Login v2' },
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Login v2' })).toBeTruthy();
  });

  it('the run detail is read again when the polled status moves, and Edit follows it', async () => {
    let answer: unknown = ok(blocked());
    GET.mockImplementation(async (url: string) =>
      url === '/runs/{run_id}/detail'
        ? answer
        : ok({ path: STORY, content: '# Login', size: 1, mtime: 0 }),
    );
    const d = initiative();
    d.runs[0]!.status = 'needs_you';
    let view: ReturnType<typeof render> | undefined;
    await act(async () => {
      view = render(
        createElement(InitiativeFileView, { detail: d, file: { kind: 'file', path: STORY } }),
      );
    });
    fireEvent.click(screen.getByRole('button', { name: '⋯' }));
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeTruthy();
    answer = ok(ended(1));
    const moved = initiative();
    await act(async () => {
      view!.rerender(
        createElement(InitiativeFileView, { detail: moved, file: { kind: 'file', path: STORY } }),
      );
    });
    expect(GET.mock.calls.filter(([p]) => p === '/runs/{run_id}/detail')).toHaveLength(2);
    expect(fileCalls()).toHaveLength(1);
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull();
  });

  it('a failed run detail read still reads the file and offers no Edit', async () => {
    route(fail(500), ok({ path: STORY, content: '# Login', size: 1, mtime: 0 }));
    await mount(STORY);
    expect(screen.getByRole('heading', { level: 1, name: 'Login' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '⋯' }));
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull();
  });
});
