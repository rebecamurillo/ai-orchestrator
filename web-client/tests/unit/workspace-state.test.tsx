// @vitest-environment jsdom
/**
 * The workspace state block (orchestrator-ui-rebuild 3-2, AC2; EXPERIENCE § 5, UI-1): the state
 * is the initiative's alone; the run's lines are lent only when its state agrees.
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import WorkspaceStateBlock from '../../src/components/workspace/WorkspaceStateBlock';
import type { RunDetailOut } from '../../src/lib/run/detail';
import {
  CANCELLED_NEXT,
  currentStop,
  workspaceBlock,
  type WorkspaceBlock,
} from '../../src/lib/workspace/state-block';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { detail, step, workflow, type Detail } from './initiative-fixtures';

afterEach(cleanup);

const NOW = new Date('2026-11-21T11:30:00Z');

const run = (status: RunDetailOut['run']['status'], over: Partial<RunDetailOut> = {}) =>
  runDetail([], { ...over, run: { status } });

const waiting = (over: Partial<Detail> = {}) =>
  detail({ status: 'waiting for her', attention: 'blocked', reason: '', ...over });

function mount(d: Detail, block: WorkspaceBlock, extra: Record<string, unknown> = {}) {
  const onSignal = vi.fn();
  render(
    createElement(WorkspaceStateBlock, {
      detail: d,
      block,
      runId: RUN_ID,
      onSignal,
      ...extra,
    }),
  );
  return onSignal;
}

describe('workspaceBlock', () => {
  it('AC2: the word and mark of waiting on you, the reason prefixed by its workflow', () => {
    const d = waiting();
    const block = workspaceBlock(d, null, NOW);
    expect(block.shown).toBe('waiting');
    expect(block.prefix).toBe('workflow 1 of 2 · spec — ');
    mount(d, block);
    const section = screen.getByTestId('ws-state');
    expect(section.getAttribute('aria-label')).toBe('State');
    expect(section.textContent).toContain('waiting on you');
    expect(section.querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('state-reason').textContent).toMatch(/^workflow 1 of 2 · spec — /);
  });

  it('a stop at the current workflow gives its head and body', () => {
    const steps = [
      step('ux', {
        status: 'waiting for her',
        park_kind: 'merge_conflict',
        conflict_files: ['a.md'],
      } as never),
    ];
    const d = waiting({
      current_step: 'ux',
      workflows: [workflow('spec', 1, { steps }), workflow('build', 2, { type: 'auto' })],
    });
    const block = workspaceBlock(d, run('needs_you'), NOW);
    expect(block.stop?.kind).toBe('merge');
    expect(block.reason).toBe('merge conflict · a.md');
    expect(block.next).toContain('could not resolve 1 file(s)');
    expect(block.button).toBeNull();
  });

  it('finds the budget stop of a later workflow that has not started', () => {
    const d = waiting({
      reason: 'no project budget',
      current_position: 1,
      workflows: [
        workflow('spec', 1, { run_id: 'r-spec', status: 'done' }),
        workflow('build', 2, { type: 'auto' }),
      ],
    });
    expect(currentStop(d)?.kind).toBe('budget');
    const block = workspaceBlock(d, null, NOW);
    expect(block.reason).toBe('build not started: project Familio has no default budget');
    mount(d, block);
    expect(screen.getByTestId('ini-budget')).toBeTruthy();
  });

  it('cancelled: the cancelled line and what cancel did', () => {
    const d = detail({ status: 'cancelled', cancelled_at: null });
    const block = workspaceBlock(d, run('cancelled'), NOW);
    expect(block.shown).toBe('cancelled');
    expect(block.reason).toBe('cancelled at ux');
    expect(block.next).toBe(CANCELLED_NEXT);
  });

  it('merged: the merge date, nothing next', () => {
    const d = detail({ status: 'done', pr_merged_at: '2026-11-25T10:00:00Z' });
    const block = workspaceBlock(d, null, NOW);
    expect(block.reason).toBe('done · pull request merged 2026-11-25');
    expect(block.next).toBeNull();
    expect(block.shown).toBe('done');
  });

  it('a run that agrees lends its reason, next and button', () => {
    const d = waiting();
    const r = run('needs_you', { admitted_signals: ['answer'] } as never);
    const block = workspaceBlock(d, r, NOW);
    expect(block.button).toBe('answer');
    expect(block.next).toContain('Answer in Now');
    expect(block.prUrl).toBeUndefined();
    mount(d, block);
    const answer = screen.getByRole('link', { name: 'Answer' });
    expect(answer.getAttribute('href')).toBe(`/runs/${RUN_ID}`);
  });

  it('a done run with a pull request lends its link', () => {
    const d = detail({ status: 'done', pr_merged_at: null });
    const r = run('done', {
      summary: {
        links: ['https://github.com/o/r/pull/12'],
        progress: null,
        skipped: [],
      },
    } as never);
    const block = workspaceBlock(d, r, NOW);
    expect(block.button).toBe('open-pr');
    expect(block.prNumber).toBe(12);
    mount(d, block);
    expect(screen.getByRole('link', { name: 'Open pull request #12 ↗' })).toBeTruthy();
  });

  it('a run that disagrees is not read: the fallback reason', () => {
    const d = detail({ reason: 'gate re-runs' });
    const block = workspaceBlock(d, run('needs_you'), NOW);
    expect(block.shown).toBe('running');
    expect(block.reason).toBe('gate re-runs');
    expect(block.button).toBeNull();
  });

  it('no run: the step with the attention word', () => {
    expect(workspaceBlock(detail(), null, NOW).reason).toBe('ux · your turn');
    expect(workspaceBlock(detail({ attention: 'answering' }), null, NOW).reason).toBe(
      'ux · agent answering',
    );
    expect(workspaceBlock(detail({ attention: null }), null, NOW).reason).toBe('ux');
  });
});

describe('WorkspaceStateBlock actions', () => {
  it('a failed turn with an open session renders Restart step', () => {
    const turns = [
      { n: 1, status: 'failed', failure_reason: 'harness exited 1', run_id: 'r', attempt_id: 'a' },
    ];
    const steps = [step('ux', { status: 'waiting for her', turns, run_id: 'run-spec' } as never)];
    const d = waiting({
      workflows: [workflow('spec', 1, { steps }), workflow('build', 2, { type: 'auto' })],
      sessions: [
        { workflow: 'spec', step: 'ux', kind: 'session', id: 's', round: 1, state: 'open' },
      ] as never,
    });
    const block = workspaceBlock(d, null, NOW);
    expect(block.stop?.kind).toBe('stalled');
    mount(d, block);
    expect(within(screen.getByTestId('ws-state')).getByTestId('ini-restart')).toBeTruthy();
  });

  it('an advance stop renders the reopen button it is given', () => {
    const d = waiting({ reason: 'gate failed: 2 defects' });
    const block = workspaceBlock(d, null, NOW);
    expect(block.stop?.kind).toBe('advance');
    mount(d, block, {
      reopen: createElement('button', { 'data-testid': 'ini-reopen' }, 'Reopen step …'),
    });
    expect(screen.getByTestId('ini-reopen')).toBeTruthy();
    expect(screen.queryByTestId('ini-restart')).toBeNull();
    expect(screen.queryByTestId('ini-budget')).toBeNull();
  });

  it('Pause posts through the signal callback; Answer with no run renders nothing', () => {
    const d = detail();
    const pause: WorkspaceBlock = { ...workspaceBlock(d, null, NOW), button: 'pause' };
    const onSignal = mount(d, pause);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(onSignal).toHaveBeenCalledWith('pause');
    cleanup();

    const answer: WorkspaceBlock = { ...workspaceBlock(d, null, NOW), button: 'answer' };
    mount(d, answer, { runId: null });
    expect(screen.queryByRole('link', { name: 'Answer' })).toBeNull();
  });
});
