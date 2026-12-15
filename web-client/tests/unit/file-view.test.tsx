// @vitest-environment jsdom
/**
 * The file view in the left pane (orchestrator-ui-rebuild 2-6, AC4 AC5 AC9 AC10; ARCHITECTURE.md
 * § 3 T-3): a refused address reads nothing; `diff=1` is asked only for a protected hit of the
 * current stop; Rendered · Source; Edit behind "⋯" while the run waits on you; the freed-worktree
 * sentence and the failed read with Read again; "Whole initiative ›" (4-3).
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, PUT } = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, PUT } }));

import type { components } from '../../src/api/schema';
import FileView from '../../src/components/run-page/FileView';
import type { RunDetailOut } from '../../src/lib/run/detail';
import type { LeftView } from '../../src/lib/run/left-address';
import { $leftHost, $leftView } from '../../src/stores/left-view';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

type GateRecordOut = components['schemas']['GateRecordOut'];

const FILES = '/runs/{run_id}/files';
const SPEC = 'docs/initiative/stories/2-1-login.md';
const HIT = 'tests/a.test.ts';

function protectedStop(): RunDetailOut {
  return runDetail([], {
    run: { status: 'needs_you', park_seq: 4 },
    alert: {
      token: 'BLK',
      reason: `protected: ${HIT}`,
      park_kind: 'protected_path',
      attribution: null,
      payload: { hits: [{ path: HIT, kind: 'modified' }] },
    },
    admitted_signals: ['continue', 'cancel'],
  });
}

function blockedStop(): RunDetailOut {
  return runDetail([], {
    run: { status: 'needs_you', park_seq: 2 },
    alert: { token: 'BLK', reason: 'q', park_kind: 'blocked', attribution: null },
    admitted_signals: ['answer', 'cancel'],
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

const fileReply = (path: string, content: string) => ({
  data: { path, content, size: content.length, mtime: 0 },
  response: { status: 200 },
});

async function mount(view: LeftView, detail: RunDetailOut = runDetail([])) {
  await act(async () => {
    render(
      createElement(FileView, {
        runId: RUN_ID,
        detail,
        view: view as Extract<LeftView, { kind: 'file' } | { kind: 'refused' }>,
        paneControls: createElement('span', null, 'controls'),
      }),
    );
  });
}

const fileCalls = () => GET.mock.calls.filter(([p]) => p === FILES);

function openEdit(): void {
  fireEvent.click(screen.getByRole('button', { name: '⋯' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
}

function expectNoEdit(): void {
  fireEvent.click(screen.getByRole('button', { name: '⋯' }));
  expect(screen.getByRole('menu')).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
}

beforeEach(() => {
  GET.mockReset();
  PUT.mockReset();
  $leftHost.set(RUN_ID);
});

afterEach(() => {
  cleanup();
  $leftHost.set(null);
  $leftView.set({ kind: 'diagram' });
});

describe('FileView', () => {
  it('a refused address says so and reads nothing', async () => {
    await mount({ kind: 'refused' });
    expect(screen.getByRole('status').textContent).toBe('This address does not name one file.');
    expect(fileCalls()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '‹ Diagram' }));
    expect($leftView.get()).toEqual({ kind: 'diagram' });
  });

  it('a protected hit of the current stop reads its diff and shows it', async () => {
    GET.mockResolvedValue({
      data: { path: HIT, diff: '--- a\n+++ b\n+added', from_sha: 'abc' },
      response: { status: 200 },
    });
    await mount({ kind: 'file', path: HIT, diff: true }, protectedStop());
    expect(fileCalls()[0]![1]).toEqual({
      params: { path: { run_id: RUN_ID }, query: { path: HIT, diff: true } },
    });
    expect(screen.getByTestId('rp-file-view').querySelector('pre')!.textContent).toBe(
      '--- a\n+++ b\n+added',
    );
    expect(screen.getByRole('button', { name: 'Diff' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rendered' })).toBeNull();
    expect(screen.getByText(`/runs/${RUN_ID}/files/tests/a.test.ts?diff=1`)).toBeTruthy();
  });

  it('keeps the diff on screen and reads nothing more once the stop is resolved', async () => {
    GET.mockResolvedValue({
      data: { path: HIT, diff: '+added', from_sha: 'abc' },
      response: { status: 200 },
    });
    const props = {
      runId: RUN_ID,
      view: { kind: 'file', path: HIT, diff: true } as const,
      paneControls: createElement('span', null, 'controls'),
    };
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(createElement(FileView, { ...props, detail: protectedStop() }));
    });
    await act(async () => {
      view.rerender(
        createElement(FileView, {
          ...props,
          detail: runDetail([], { run: { status: 'running' } }),
        }),
      );
    });
    expect(fileCalls()).toHaveLength(1);
    expect(screen.getByTestId('rp-file-view').querySelector('pre')!.textContent).toBe('+added');
  });

  it('diff=1 on a path that is not a protected hit reads the file and never offers Diff', async () => {
    GET.mockResolvedValue(fileReply('tests/b.test.ts', 'b'));
    await mount({ kind: 'file', path: 'tests/b.test.ts', diff: true }, protectedStop());
    expect(fileCalls()[0]![1]).toEqual({
      params: { path: { run_id: RUN_ID }, query: { path: 'tests/b.test.ts' } },
    });
    cleanup();
    GET.mockClear();
    await mount({ kind: 'file', path: HIT, diff: true }, blockedStop());
    expect(fileCalls()[0]![1].params.query).toEqual({ path: HIT });
    expect(screen.queryByRole('button', { name: 'Diff' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Rendered' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Source' })).toBeTruthy();
  });

  it('Rendered renders Markdown and Source shows the text', async () => {
    GET.mockResolvedValue(fileReply(SPEC, '# Login\n\nbody'));
    await mount({ kind: 'file', path: SPEC, diff: false });
    expect(screen.getByRole('heading', { name: 'Login' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rendered' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(screen.queryByRole('heading', { name: 'Login' })).toBeNull();
    expect(screen.getByTestId('rp-file-view').querySelector('pre')!.textContent).toBe(
      '# Login\n\nbody',
    );
  });

  // orchestrator-ui-rebuild 4-3, 2026-12-15: Edit moved behind "⋯" (EXPERIENCE § 6.4)
  it('offers Edit while the run waits on you and saves through PUT', async () => {
    GET.mockResolvedValue(fileReply(SPEC, '# Login'));
    PUT.mockResolvedValue({ data: { path: SPEC, sha: 'abc' }, response: { status: 200 } });
    await mount({ kind: 'file', path: SPEC, diff: false }, blockedStop());
    openEdit();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '# Login v2' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(PUT).toHaveBeenCalledWith('/runs/{run_id}/files', {
      params: { path: { run_id: RUN_ID } },
      body: { path: SPEC, content: '# Login v2' },
    });
    expect(screen.getByRole('heading', { name: 'Login v2' })).toBeTruthy();
  });

  // orchestrator-ui-rebuild 4-3, 2026-12-15: Edit moved behind "⋯"
  it('a refused save shows the API text verbatim and keeps the editor', async () => {
    GET.mockResolvedValue(fileReply(SPEC, '# Login'));
    PUT.mockResolvedValue({
      error: { status: 409, title: 'conflict', type: 'about:blank', detail: 'git: rejected' },
      response: { status: 409 },
    });
    await mount({ kind: 'file', path: SPEC, diff: false }, blockedStop());
    openEdit();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(screen.getByText('git: rejected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  // orchestrator-ui-rebuild 4-3, 2026-12-15: the "⋯" menu holds no Edit where Edit was absent
  it('offers no Edit on a run not waiting on you, and the read-only line on a list file', async () => {
    GET.mockResolvedValue(fileReply(SPEC, '# Login'));
    await mount({ kind: 'file', path: SPEC, diff: false }, runDetail([]));
    expectNoEdit();
    cleanup();
    GET.mockResolvedValue(fileReply('docs/initiative/stories.yaml', 'a: 1'));
    await mount({ kind: 'file', path: 'docs/initiative/stories.yaml', diff: false }, blockedStop());
    expectNoEdit();
    expect(screen.getByText(/start a new run to change the list/)).toBeTruthy();
  });

  // orchestrator-ui-rebuild 4-3, 2026-12-15: the reader's testid is `file-reader`
  it('a 404 on a run ended more than 7 days ago shows the freed-worktree sentence', async () => {
    GET.mockResolvedValue({ response: { status: 404 } });
    const detail = ended(8);
    await mount({ kind: 'file', path: SPEC, diff: false }, detail);
    const day = detail.gate_record[0]!.at.slice(0, 10);
    expect(screen.getByText(/This file is no longer kept on the instance/).textContent).toBe(
      `This file is no longer kept on the instance: run ${RUN_ID} ended on ${day} and its working copy was freed after 7 days. The committed version is on branch epics/4.`,
    );
    expect(screen.queryByRole('button', { name: 'Read again' })).toBeNull();
    expect(screen.queryByTestId('file-reader')).toBeNull();
  });

  it('a 404 on a recent run, or another refusal, says the file could not be read', async () => {
    GET.mockResolvedValue({ response: { status: 404 } });
    await mount({ kind: 'file', path: SPEC, diff: false }, ended(2));
    expect(screen.getByRole('status').textContent).toContain(
      'File could not be read. The orchestrator answered 404 at',
    );
    expect(screen.getByRole('status').textContent).toContain(
      'The run itself is not affected: it keeps running, and Now still follows its log.',
    );
    GET.mockResolvedValue(fileReply(SPEC, '# Back'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    });
    expect(screen.getByRole('heading', { name: 'Back' })).toBeTruthy();
    cleanup();
    GET.mockRejectedValue(new Error('offline'));
    await mount({ kind: 'file', path: SPEC, diff: false });
    expect(screen.getByRole('status').textContent).toContain('answered nothing');
  });

  it('copy link copies the file address, and download saves the text', async () => {
    GET.mockResolvedValue(fileReply(SPEC, '# Login'));
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    await mount({ kind: 'file', path: SPEC, diff: false });
    fireEvent.click(screen.getByRole('button', { name: 'copy link' }));
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/runs/${RUN_ID}/files/${SPEC}`);
    fireEvent.click(screen.getByRole('button', { name: 'download' }));
    expect(URL.createObjectURL).toHaveBeenCalled();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
  // orchestrator-ui-rebuild 4-3, 2026-12-15 (AC3): run scope switches to the initiative scope
  it('a run in an initiative offers "Whole initiative ›" keeping the file; a run in none does not', async () => {
    GET.mockResolvedValue(fileReply(SPEC, '# Login'));
    const inInitiative = runDetail([], {
      initiative: { id: 'ini-7', slug: 'familio', position: 2, workflow_count: 2 },
    } as never);
    await mount({ kind: 'file', path: SPEC, diff: false }, inInitiative);
    expect(screen.getByRole('link', { name: 'Whole initiative ›' }).getAttribute('href')).toBe(
      `/initiatives/ini-7/files/${SPEC}`,
    );
    cleanup();
    await mount({ kind: 'file', path: SPEC, diff: false }, runDetail([]));
    expect(screen.queryByRole('link', { name: 'Whole initiative ›' })).toBeNull();
  });
});
