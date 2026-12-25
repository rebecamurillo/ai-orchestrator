// @vitest-environment jsdom
/**
 * The run page header (orchestrator-ui-rebuild 2-1, AC9): crumb, copy id, Details, and Pause
 * posted with no confirmation. The old page's header keeps its own `run-header.test.ts`.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST, PATCH } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST, PATCH } }));

import RunHeader from '../../src/components/run-page/RunHeader';
import RunPage from '../../src/islands/RunPage';
import { crumb, detailsRows, isRunId, shortRunId, titleText } from '../../src/lib/run/run-header';
import { stopPolling } from '../../src/stores/poll';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

const INITIATIVE = {
  id: '0193b000-0000-7000-8000-000000000001',
  position: 2,
  slug: 'familio-savings-cycles',
  step: null,
  workflow_count: 2,
};

const inInitiative = () =>
  runDetail([], {
    initiative: INITIATIVE,
    template_type: 'spec-and-build',
    run: { label: 'savings build', worktree_path: '/work/app/01a0', inputs: { mode: 'auto' } },
  });

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
  PATCH.mockReset();
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
  vi.unstubAllGlobals();
});

function props(detail = inInitiative()) {
  return { detail, cancelPosting: false, onConfirmCancel: vi.fn(), cancelDoneSeq: 0 };
}

describe('the run page header', () => {
  it('crumb, copy id and pause', async () => {
    expect(crumb(inInitiative())).toEqual([
      { label: 'Initiatives', href: '/initiatives' },
      { label: 'familio-savings-cycles', href: `/initiatives/${INITIATIVE.id}` },
      { label: '2 workflow', href: `/initiatives/${INITIATIVE.id}?workflow=2` },
      { label: 'run 01a06887', href: `/runs/${RUN_ID}` },
    ]);
    expect(crumb(runDetail([]))).toEqual([
      { label: 'Runs', href: '/runs' },
      { label: 'run 01a06887', href: `/runs/${RUN_ID}` },
    ]);

    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(createElement(RunHeader, props()));
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Initiatives', '/initiatives'],
      ['familio-savings-cycles', `/initiatives/${INITIATIVE.id}`],
      ['2 workflow', `/initiatives/${INITIATIVE.id}?workflow=2`],
      ['run 01a06887', `/runs/${RUN_ID}`],
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'copy the run id' }));
    expect(writeText).toHaveBeenCalledWith(RUN_ID);
    fireEvent.click(screen.getByRole('button', { name: 'copy the branch' }));
    expect(writeText).toHaveBeenLastCalledWith('epics/4');

    // Pause: today's signal, posted at once, with no confirmation step
    cleanup();
    const running = runDetail([], { admitted_signals: ['pause', 'cancel'] });
    GET.mockImplementation((path: string) =>
      Promise.resolve(
        path === '/runs/{run_id}/detail'
          ? { data: running, response: { status: 200 } }
          : { data: undefined, response: { status: 404 } },
      ),
    );
    POST.mockResolvedValue({ data: {}, response: { status: 202 } });
    render(createElement(RunPage, { runId: RUN_ID, host: 'page' }));
    const pause = await screen.findByRole('button', { name: 'Pause' });
    await act(async () => {
      fireEvent.click(pause);
    });
    expect(POST).toHaveBeenCalledTimes(1);
    expect(POST.mock.calls[0]![0]).toBe('/runs/{run_id}/signals');
    expect(POST.mock.calls[0]![1].body).toEqual({ kind: 'pause' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('copies nothing when the browser offers no clipboard', () => {
    vi.stubGlobal('navigator', {});
    render(createElement(RunHeader, props()));
    expect(() =>
      fireEvent.click(screen.getByRole('button', { name: 'copy the run id' })),
    ).not.toThrow();
  });

  it('reads Runs › run {short} for a run in no initiative', () => {
    render(createElement(RunHeader, props(runDetail([]))));
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Runs', 'run 01a06887']);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('initiative');
    expect(document.querySelector('.kind-chip')).toBeNull();
  });

  it('opens Details with the run facts and closes it on Esc', () => {
    render(createElement(RunHeader, props()));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'initiative · familio-savings-cycles',
    );
    // no API type records a kind in slice 1 (ARCH-2): the chip is mounted nowhere
    expect(document.querySelector('.kind-chip')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const pop = screen.getByRole('dialog', { name: 'Run details' });
    expect(pop.textContent).toContain('/work/app/01a0');
    expect(pop.textContent).toContain('auto · harness claude');
    fireEvent.keyDown(pop, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Run details' })).toBeNull();
  });

  it('opens the cancel dialog from "Cancel run…" and closes it once the cancel applied', () => {
    const p = props();
    const { rerender } = render(createElement(RunHeader, p));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel run…' }));
    expect(screen.getByRole('dialog', { name: 'Cancel run' })).toBeTruthy();
    rerender(createElement(RunHeader, { ...p, cancelDoneSeq: 1 }));
    expect(screen.queryByRole('dialog', { name: 'Cancel run' })).toBeNull();
  });

  // Operator answer, story 2-7 park 7 (2026-12-14, BR-5): Cancel run… only when cancel is admitted
  it('offers Cancel run… only when the run admits cancel', () => {
    const detail = inInitiative();
    const { rerender } = render(createElement(RunHeader, props(detail)));
    expect(screen.getByRole('button', { name: 'Cancel run…' })).toBeTruthy();
    rerender(createElement(RunHeader, props({ ...detail, admitted_signals: ['pause'] })));
    expect(screen.queryByRole('button', { name: 'Cancel run…' })).toBeNull();
  });

  // story 2-7, 2026-12-14 (BR-5, Operator ruling (2)): the old header's label editor
  it('Details holds the label editor; a save patches the run and calls onSaved', async () => {
    PATCH.mockResolvedValue({ data: {}, response: { status: 200 } });
    const onSaved = vi.fn(() => Promise.resolve());
    render(createElement(RunHeader, { ...props(), onSaved }));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const pop = screen.getByRole('dialog', { name: 'Run details' });
    expect(within(pop).getByTestId('wf-title').textContent).toBe('savings build');
    fireEvent.click(within(pop).getByTestId('wf-label-edit'));
    fireEvent.change(within(pop).getByRole('textbox', { name: 'Run label' }), {
      target: { value: '  new name  ' },
    });
    await act(async () => {
      fireEvent.click(within(pop).getByTestId('wf-label-edit'));
    });
    expect(PATCH).toHaveBeenCalledWith('/runs/{run_id}', {
      params: { path: { run_id: RUN_ID } },
      body: { label: 'new name' },
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(within(pop).getByTestId('wf-title').textContent).toBe('new name');
  });

  it('a refused label save shows the problem and keeps the editor open', async () => {
    PATCH.mockResolvedValue({
      error: { status: 422, title: 'invalid', detail: 'label too long' },
      response: { status: 422 },
    });
    const onSaved = vi.fn(() => Promise.resolve());
    render(createElement(RunHeader, { ...props(), onSaved }));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const pop = screen.getByRole('dialog', { name: 'Run details' });
    fireEvent.click(within(pop).getByTestId('wf-label-edit'));
    await act(async () => {
      fireEvent.click(within(pop).getByTestId('wf-label-edit'));
    });
    expect(pop.textContent).toContain('label too long');
    expect(within(pop).getByRole('textbox', { name: 'Run label' })).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('a label save that cannot be sent names the request', async () => {
    PATCH.mockRejectedValue(new Error('offline'));
    render(createElement(RunHeader, props()));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const pop = screen.getByRole('dialog', { name: 'Run details' });
    fireEvent.click(within(pop).getByTestId('wf-label-edit'));
    await act(async () => {
      fireEvent.click(within(pop).getByTestId('wf-label-edit'));
    });
    expect(pop.textContent).toContain(`PATCH /api/runs/${RUN_ID} → network error`);
  });
});

describe('run header facts', () => {
  it('isRunId accepts a UUID of any version and nothing else', () => {
    expect(isRunId(RUN_ID)).toBe(true);
    expect(isRunId('0193A000-0000-7000-8000-0000000000C4')).toBe(true);
    expect(isRunId('11111111-1111-4111-8111-111111111111')).toBe(true);
    for (const bad of ['not-a-uuid', '', `${RUN_ID}x`, RUN_ID.slice(1), undefined]) {
      expect(isRunId(bad)).toBe(false);
    }
  });

  it('shortRunId is the first eight characters', () => {
    expect(shortRunId(RUN_ID)).toBe('01a06887');
  });

  it('detailsRows lists project, repository, worktree, template, mode and harness, model, label', () => {
    expect(detailsRows(inInitiative())).toEqual([
      ['project', 'Mixed Signals'],
      ['repository', 'orchestrator'],
      ['worktree', '/work/app/01a0'],
      ['template', 'initiative v1'],
      ['mode', 'auto · harness claude'],
      ['model', '—'],
      ['label', 'savings build'],
    ]);
    const bare = runDetail([], { template_type: 'fix' });
    bare.header.meta.harness = null;
    expect(detailsRows(bare)).toEqual([
      ['project', 'Mixed Signals'],
      ['repository', 'orchestrator'],
      ['worktree', '—'],
      ['template', 'initiative v1'],
      ['mode', 'fix · harness —'],
      ['model', '—'],
      ['label', '—'],
    ]);
    expect(detailsRows(runDetail([]))[4]).toEqual(['mode', '— · harness claude']);
  });

  it('titles a run in no initiative by its template alone', () => {
    expect(titleText(runDetail([]))).toBe('initiative');
  });
});
