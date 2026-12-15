// @vitest-environment jsdom
/**
 * The serving run of an initiative file (orchestrator-ui-rebuild 4-3, AC5 AC7; ARCHITECTURE.md
 * § 3 T-15) and the initiative file address. Modules covered: `src/lib/files/serving-run.ts`,
 * `src/lib/files/address.ts`, `src/components/files/InitiativeFileView.tsx`.
 */
import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, PUT } = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, PUT } }));

import type { components } from '../../src/api/schema';
import InitiativeFileView from '../../src/components/files/InitiativeFileView';
import { initiativeFileAddress, initiativeFileOf } from '../../src/lib/files/address';
import {
  hasFiles,
  NO_FILES_TEXT,
  notAFileText,
  servingFailedText,
  servingRun,
  writtenByText,
} from '../../src/lib/files/serving-run';
import { detail, step, workflow, type Detail } from './initiative-fixtures';

type DetailRunOut = components['schemas']['DetailRunOut'];

const FOLDER = 'initiatives/familio-dessin-v2';
const STORY = `${FOLDER}/epic-1-cycles/stories/1.2-cycle-list.md`;
const PRD = `${FOLDER}/PRD.md`;
const A = '0193a000-0000-7000-8000-00000000000a';
const B = '0193a000-0000-7000-8000-00000000000b';
const C = '0193a000-0000-7000-8000-00000000000c';

function runRow(id: string, over: Partial<DetailRunOut> = {}): DetailRunOut {
  return {
    id,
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
    ...over,
  };
}

const buildFile = (path: string, run_id: string) => ({ path, run_id, working: false, epic: 0 });
const stepFile = (path: string, run_id: string | null) => ({
  path,
  run_id,
  draft: false,
  changed: false,
  time: null,
});

function withBuild(runs: DetailRunOut[], files: { path: string; run_id: string }[]): Detail {
  return detail({
    folder: FOLDER,
    runs,
    workflows: [
      workflow('spec', 1, { steps: [] }),
      workflow('build', 2, { type: 'auto', files: files.map((f) => buildFile(f.path, f.run_id)) }),
    ],
  });
}

describe('servingRun (T-15)', () => {
  it('the greater round serves, then the greater position, then the later created_at', () => {
    const files = [
      { path: STORY, run_id: A },
      { path: STORY, run_id: B },
    ];
    expect(
      servingRun(
        withBuild([runRow(A, { round: 2 }), runRow(B, { round: 1, position: 9 })], files),
        STORY,
      )?.runId,
    ).toBe(A);
    expect(
      servingRun(withBuild([runRow(A, { position: 3 }), runRow(B, { position: 2 })], files), STORY)
        ?.runId,
    ).toBe(A);
    expect(
      servingRun(
        withBuild(
          [
            runRow(A, { created_at: '2026-12-01T10:00:00Z' }),
            runRow(B, { created_at: '2026-12-02T10:00:00Z' }),
          ],
          files,
        ),
        STORY,
      )?.runId,
    ).toBe(B);
  });

  it('created_at is compared as a time, not as text (a zero fraction is left out)', () => {
    const files = [
      { path: STORY, run_id: A },
      { path: STORY, run_id: B },
    ];
    const runs = [
      runRow(A, { created_at: '2026-12-01T10:00:30Z' }),
      runRow(B, { created_at: '2026-12-01T10:00:30.500000Z' }),
    ];
    expect(servingRun(withBuild(runs, files), STORY)?.runId).toBe(B);
  });

  it('counts step files and workflow files, skips a run_id null or absent from runs[]', () => {
    const d = detail({
      folder: FOLDER,
      runs: [runRow(A, { workflow: 1, round: 1 }), runRow(B, { workflow: 2, round: 1 })],
      workflows: [
        workflow('spec', 1, {
          steps: [
            step('prd', { files: [stepFile(PRD, A), stepFile(PRD, null)] } as never),
            step('later', { files: [stepFile(PRD, C)] } as never),
          ],
        }),
        workflow('build', 2, { type: 'auto', files: [buildFile(STORY, B)] }),
      ],
    });
    expect(servingRun(d, PRD)).toEqual({ runId: A, workflow: 'Spec', step: 'prd', story: null });
    expect(servingRun(d, STORY)).toEqual({ runId: B, workflow: 'Build', step: null, story: '1.2' });
    expect(servingRun(d, `${FOLDER}/nothing.md`)).toBeNull();
    expect(hasFiles(d)).toBe(true);
    expect(hasFiles(detail({ workflows: [workflow('spec', 1)] }))).toBe(false);
  });

  it('a run whose workflow position has no workflow names no workflow', () => {
    const d = withBuild([runRow(A, { workflow: 7 })], [{ path: STORY, run_id: A }]);
    expect(servingRun(d, STORY)).toEqual({ runId: A, workflow: null, step: null, story: '1.2' });
  });

  it('texts', () => {
    expect(NO_FILES_TEXT).toBe('No files yet: the first workflow has not written any.');
    expect(notAFileText('a/b.md')).toBe('a/b.md is not a file of this initiative.');
    expect(servingFailedText('a/b.md', A, 403)).toBe(
      `a/b.md could not be read from run ${A}: the orchestrator answered 403.`,
    );
    expect(writtenByText({ runId: A, workflow: 'Build', story: '1.2', step: 'implement' })).toBe(
      'written by Build › story 1.2 › implement',
    );
    expect(writtenByText({ runId: A, workflow: 'Spec', story: null, step: 'prd' })).toBe(
      'written by Spec › prd',
    );
    expect(writtenByText({ runId: A, workflow: null, story: null, step: null })).toBe('written by');
  });
});

describe('initiative file address', () => {
  it('builds and reads back an address, encoding each segment', () => {
    expect(initiativeFileAddress('ini-1')).toBe('/initiatives/ini-1/files');
    expect(initiativeFileAddress('ini-1', 'a b/c#d.md')).toBe(
      '/initiatives/ini-1/files/a%20b/c%23d.md',
    );
    expect(initiativeFileOf(initiativeFileAddress('ini-1', 'a b/c#d.md'), 'ini-1')).toEqual({
      kind: 'file',
      path: 'a b/c#d.md',
    });
  });

  it('the list address, and refusals', () => {
    expect(initiativeFileOf('/initiatives/ini-1/files', 'ini-1')).toEqual({ kind: 'list' });
    expect(initiativeFileOf('/initiatives/ini-1/files/', 'ini-1')).toEqual({ kind: 'list' });
    for (const bad of ['a/*.md', 'a/../b.md', 'a%3F.md', 'a/%5B1%5D.md', '%E0%A4%A'])
      expect(initiativeFileOf(`/initiatives/ini-1/files/${bad}`, 'ini-1')).toEqual({
        kind: 'refused',
      });
    expect(initiativeFileOf('/elsewhere', 'ini-1')).toEqual({ kind: 'refused' });
  });
});

describe('InitiativeFileView', () => {
  beforeEach(() => {
    GET.mockReset();
    PUT.mockReset();
  });
  afterEach(cleanup);

  const fileCalls = () => GET.mock.calls.filter(([p]) => p === '/runs/{run_id}/files');

  it('path with no serving run and empty initiative', async () => {
    const d = withBuild([runRow(A)], [{ path: STORY, run_id: B }]);
    await act(async () => {
      render(createElement(InitiativeFileView, { detail: d, file: { kind: 'file', path: STORY } }));
    });
    expect(screen.getByText(`${STORY} is not a file of this initiative.`)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /files of this initiative/ }).getAttribute('href'),
    ).toBe(`/initiatives/${d.id}/files`);
    cleanup();
    await act(async () => {
      render(
        createElement(InitiativeFileView, {
          detail: withBuild([runRow(A)], []),
          file: { kind: 'file', path: STORY },
        }),
      );
    });
    expect(screen.getByText('No files yet: the first workflow has not written any.')).toBeTruthy();
    expect(fileCalls()).toHaveLength(0);
    expect(GET).not.toHaveBeenCalled();
  });

  it('the list address asks for a file from the tree', async () => {
    await act(async () => {
      render(
        createElement(InitiativeFileView, {
          detail: withBuild([runRow(A)], [{ path: STORY, run_id: A }]),
          file: { kind: 'list' },
        }),
      );
    });
    expect(screen.getByText('Open a file from the tree.')).toBeTruthy();
    expect(GET).not.toHaveBeenCalled();
  });
});
