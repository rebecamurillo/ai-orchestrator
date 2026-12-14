// @vitest-environment jsdom
/**
 * The run page's state block (orchestrator-ui-rebuild 2-1, AC1): one fixture per state of
 * EXPERIENCE § 4.1, each read through `stateBlock` and through the rendered component.
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { components } from '../../src/api/schema';
import RunStateBlock from '../../src/components/run-page/RunStateBlock';
import type { RunDetailOut } from '../../src/lib/run/detail';
import { newRunHref, stateBlock } from '../../src/lib/run/state-block';
import { runDetail } from '../fixtures/run-detail';

type StepRowOut = components['schemas']['StepRowOut'];
type GateRecordOut = components['schemas']['GateRecordOut'];

afterEach(cleanup);

const NOW = new Date('2026-09-07T10:30:00Z');

function step(
  path: string,
  status: string,
  over: Partial<StepRowOut> = {},
  latest: Partial<NonNullable<StepRowOut['latest']>> | null = null,
): StepRowOut {
  return {
    attempts: 1,
    gate: 'liveness',
    kind: 'agent',
    label: path.split('.').pop()!,
    latest:
      latest === null
        ? null
        : {
            cost_usd: null,
            ended_at: null,
            exit_code: null,
            harness: 'claude',
            log_tail: [],
            model: null,
            n: 1,
            seconds: null,
            started_at: null,
            ...latest,
          },
    path,
    reason: null,
    seq: 1,
    status,
    token: 'RUN',
    ...over,
  };
}

function record(event: GateRecordOut['event'], at: string, over: Partial<GateRecordOut> = {}) {
  return {
    id: `${event}-${at}`,
    at,
    path: null,
    event,
    actor: 'machine',
    text: '',
    attempt_n: null,
    ...over,
  } as GateRecordOut;
}

const START = record('start', '2026-09-07T09:00:00Z');
const BUILD = 'epics[0].stories[1].build';

function running(over: Parameters<typeof runDetail>[1] = {}): RunDetailOut {
  return runDetail(
    [
      step('epics[0].stories[0].build', 'done'),
      step(BUILD, 'running', {}, { n: 2, started_at: '2026-09-07T10:18:00Z' }),
      step('epics[0].stories[1].verify', 'planned'),
      step('epics[0].review', 'planned', { gate: 'human', label: 'epic review' }),
    ],
    { admitted_signals: ['pause', 'cancel'], ...over },
  );
}

interface Expected {
  shown: string;
  reason: string;
  next: string | null;
  button: string | null;
}

const CASES: [string, () => RunDetailOut, Expected][] = [
  [
    'running',
    () => running(),
    {
      shown: 'running',
      reason: `${BUILD} · build · attempt 2 · 12m`,
      next: 'Nothing needed from you. Next stop: epic review.',
      button: 'Pause',
    },
  ],
  [
    'waiting on you',
    () =>
      runDetail([step(BUILD, 'blocked')], {
        run: { status: 'needs_you', park_seq: 3 },
        alert: { park_kind: 'blocked', reason: 'the spec names no test command', token: 'BLK' },
        gate_record: [START, record('blocked', '2026-09-07T08:30:00Z', { path: BUILD })],
        admitted_signals: ['answer', 'retry', 'cancel'],
      }),
    {
      shown: 'waiting on you',
      reason: `${BUILD}: the spec names no test command`,
      next: 'Waiting on you for 2h 00m. Answer in Now: answer or retry.',
      button: 'Answer',
    },
  ],
  [
    'running after an answer',
    () =>
      running({
        gate_record: [
          START,
          record('answer', '2026-09-07T10:17:00Z', { actor: 'operator', path: BUILD }),
        ],
      }),
    {
      shown: 'running',
      reason: `${BUILD} · attempt 2, with your note · 12m`,
      next: 'Your answer of 2026-09-07 10:17Z is in History. Next stop: epic review.',
      button: 'Pause',
    },
  ],
  [
    'failed',
    () =>
      runDetail([step(BUILD, 'error', { reason: '3 tests failed' }, { exit_code: 1, n: 1 })], {
        run: { status: 'failed' },
        gate_record: [START, record('failed', '2026-09-07T10:00:00Z', { path: BUILD })],
        admitted_signals: ['retry', 'cancel'],
      }),
    {
      shown: 'failed',
      reason: `${BUILD} — 3 tests failed (exit 1)`,
      next: 'Retry the step, or cancel the run. Retry keeps the branch and its files; cancel removes the working copies and deletes the branch if it was never pushed.',
      button: 'Retry step',
    },
  ],
  [
    'done',
    () =>
      runDetail([step(BUILD, 'done')], {
        run: { status: 'done' },
        summary: {
          links: ['https://github.com/acme/app/pull/41'],
          skipped: [],
          progress: {
            epics_done: 1,
            epics_total: 1,
            links: 1,
            stories_done: 4,
            stories_total: 4,
          },
        },
      }),
    {
      shown: 'done',
      reason: '4 of 4 stories · pull request #41 opened on orchestrator',
      next: 'Review the pull request. What to review in the change is on the metrics page.',
      button: 'Open pull request #41 ↗',
    },
  ],
  [
    'queued',
    () => runDetail([step(BUILD, 'planned')], { run: { status: 'queued' } }),
    { shown: 'queued', reason: 'Waits for a slot on orchestrator', next: null, button: null },
  ],
  [
    'cancelled',
    () =>
      runDetail([step(BUILD, 'done')], {
        run: { status: 'cancelled' },
        gate_record: [START, record('cancel', '2026-09-07T10:05:00Z', { actor: 'operator' })],
      }),
    {
      shown: 'cancelled',
      reason: 'Cancelled by you at 2026-09-07 10:05Z',
      next: 'Its working copies were removed; a branch it never pushed was deleted, a pushed branch stays.',
      button: null,
    },
  ],
];

const BUTTON_OF: Record<string, string> = {
  pause: 'Pause',
  answer: 'Answer',
  retry: 'Retry step',
};

describe('the state block, one row per state of EXPERIENCE § 4.1', () => {
  it.each(CASES)('%s', (_name, build, expected) => {
    const detail = build();
    const block = stateBlock(detail, NOW);
    expect(block.reason).toBe(expected.reason);
    expect(block.next).toBe(expected.next);
    const label =
      block.button === 'open-pr'
        ? `Open pull request #${block.prNumber} ↗`
        : block.button === null
          ? null
          : BUTTON_OF[block.button];
    expect(label).toBe(expected.button);

    const { container } = render(
      createElement(RunStateBlock, { detail, now: NOW, onSignal: vi.fn(), onAnswer: vi.fn() }),
    );
    expect(container.querySelector('.state-word')?.textContent).toBe(expected.shown);
    expect(container.querySelector('[data-size="block"]')).not.toBeNull();
    // the 2 px rule takes the state's colour from the state component's own rules
    expect(container.querySelector('.state.state-rule')?.getAttribute('data-state')).toBe(
      block.shown,
    );
    expect(screen.getByTestId('state-reason').textContent).toBe(expected.reason);
    expect(screen.queryByTestId('state-next')?.textContent ?? null).toBe(expected.next);
    const buttons = container.querySelectorAll('.rp-state-act button, .rp-state-act a');
    expect(buttons.length).toBe(expected.button === null ? 0 : 1);
    if (expected.button !== null) expect(buttons[0]!.textContent).toBe(expected.button);
  });
});

describe('state block details', () => {
  it('opens the pull request in a new tab', () => {
    const detail = CASES[4]![1]();
    render(
      createElement(RunStateBlock, { detail, now: NOW, onSignal: vi.fn(), onAnswer: vi.fn() }),
    );
    const link = screen.getByRole('link', { name: 'Open pull request #41 ↗' });
    expect(link.getAttribute('href')).toBe('https://github.com/acme/app/pull/41');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener');
  });

  it('offers no pull request button for a link that is not http(s)', () => {
    const base = CASES[4]![1]();
    const detail = {
      ...base,
      summary: { ...base.summary!, links: ['javascript:alert(1)//github.com/a/b/pull/41'] },
    };
    const block = stateBlock(detail, NOW);
    expect(block.button).toBeNull();
    expect(block.reason).toBe('4 of 4 stories');
  });

  it('wires Pause, Retry step and Answer to their callbacks', () => {
    const onSignal = vi.fn();
    const onAnswer = vi.fn();
    render(createElement(RunStateBlock, { detail: running(), now: NOW, onSignal, onAnswer }));
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(onSignal).toHaveBeenCalledWith('pause');
    cleanup();
    render(createElement(RunStateBlock, { detail: CASES[3]![1](), now: NOW, onSignal, onAnswer }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry step' }));
    expect(onSignal).toHaveBeenCalledWith('retry');
    cleanup();
    render(createElement(RunStateBlock, { detail: CASES[1]![1](), now: NOW, onSignal, onAnswer }));
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it('offers no Pause or Retry the run does not admit', () => {
    expect(stateBlock(running({ admitted_signals: ['cancel'] }), NOW).button).toBeNull();
    const failed = CASES[3]![1]();
    expect(stateBlock({ ...failed, admitted_signals: ['cancel'] }, NOW).button).toBeNull();
  });

  it('drops the clauses the detail carries no fact for', () => {
    const noStop = runDetail([step(BUILD, 'running', {}, { n: 1 })], {
      admitted_signals: ['pause'],
    });
    expect(stateBlock(noStop, NOW)).toMatchObject({
      reason: `${BUILD} · build · attempt 1`,
      next: 'Nothing needed from you.',
    });
    const between = runDetail([step(BUILD, 'done')]);
    expect(stateBlock(between, NOW).reason).toBe('No step is running at this moment');

    const done = runDetail([], { run: { status: 'done' } });
    expect(stateBlock(done, NOW)).toMatchObject({ reason: 'Run done', button: null });

    const cancelled = runDetail([], { run: { status: 'cancelled' } });
    expect(stateBlock(cancelled, NOW).reason).toBe('Cancelled by you');

    const waiting = runDetail([], {
      run: { status: 'needs_you' },
      alert: { park_kind: 'paused', reason: null, token: 'CHK' },
      admitted_signals: ['continue', 'budget_raise', 'skip_story', 'cancel'],
    });
    const block = stateBlock(waiting, NOW);
    expect(block.reason).toBe('The run waits on you');
    expect(block.next).toMatch(
      /^Waiting on you for .*\. Answer in Now: continue, raise budget or skip story\.$/,
    );

    const bare = runDetail([], { run: { status: 'needs_you' }, admitted_signals: [] });
    expect(stateBlock(bare, NOW).next).toMatch(/Answer in Now\.$/);

    const failedNoStep = runDetail([], { run: { status: 'failed' } });
    expect(stateBlock(failedNoStep, NOW).reason).toBe('The run failed');
  });

  it('reads a running attempt as answered only when her answer is the latest record', () => {
    const plain = `${BUILD} · build · attempt 2 · 12m`;
    const answer = record('answer', '2026-09-07T10:17:00Z', { actor: 'operator', path: BUILD });
    const later = record('retry_auto', '2026-09-07T10:17:30Z', { path: BUILD });
    expect(stateBlock(running({ gate_record: [START, answer, later] }), NOW).reason).toBe(plain);
    const byMachine = { ...answer, actor: 'senior' } as GateRecordOut;
    expect(stateBlock(running({ gate_record: [START, byMachine] }), NOW).reason).toBe(plain);
    const afterStart = { ...answer, at: '2026-09-07T10:20:00Z' };
    expect(stateBlock(running({ gate_record: [START, afterStart] }), NOW).reason).toBe(plain);
    expect(stateBlock(running({ gate_record: [] }), NOW).reason).toBe(plain);
  });
});

// Operator answer, story 2-7 park 7 (2026-12-14): the old page's pause-requested line, done
// summary and failed run's new-run link have their place in the state block
describe('state block places of the old page (story 2-7)', () => {
  const props = (detail: RunDetailOut) => ({
    detail,
    now: NOW,
    onSignal: vi.fn(),
    onAnswer: vi.fn(),
  });

  it('a requested pause replaces the Pause button with the Pause requested line', () => {
    const detail = running({
      admitted_signals: ['cancel'],
      run: { status: 'running', pause_requested: true },
    });
    expect(stateBlock(detail, NOW).button).toBe('pause-requested');
    const { container } = render(createElement(RunStateBlock, props(detail)));
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.getByTestId('wf-pause-requested').textContent).toContain('Pause requested');
    expect(container.querySelector('.rp-state-act button')).toBeNull();
  });

  it('a done run carries the summary line and its compare links', () => {
    const compare = 'https://github.com/acme/app/compare/main...epics/1';
    const detail = runDetail([step(BUILD, 'done')], {
      run: { status: 'done', compare_urls: [compare] },
      summary: {
        links: [compare],
        skipped: ['4-9'],
        skipped_epics: [1],
        progress: { epics_done: 1, epics_total: 1, links: 1, stories_done: 3, stories_total: 4 },
      },
    });
    const block = stateBlock(detail, NOW);
    expect(block.summary).toBe(
      '1/1 epics · 3/4 stories · 1 link · skipped: 4-9 · epics skipped: 1',
    );
    render(createElement(RunStateBlock, props(detail)));
    expect(screen.getByTestId('wf-summary').textContent).toBe(block.summary);
    const link = screen.getByRole('link', { name: `${compare} · skipped: 4-9` });
    expect(link.getAttribute('href')).toBe(compare);
  });

  it('a done run with no summary shows no summary line', () => {
    const detail = runDetail([step(BUILD, 'done')], { run: { status: 'done' } });
    expect(stateBlock(detail, NOW).summary ?? null).toBeNull();
    render(createElement(RunStateBlock, props(detail)));
    expect(screen.queryByTestId('wf-summary')).toBeNull();
  });

  it('a failed run links a new run prefilled from this one', () => {
    const detail = CASES[3]![1]();
    const href = newRunHref(detail.run);
    expect(stateBlock(detail, NOW).newRun).toBe(href);
    expect(href.startsWith('/workflows/new?template=')).toBe(true);
    expect(new URLSearchParams(href.split('?')[1]).get('branch')).toBe(detail.run.branch);
    render(createElement(RunStateBlock, props(detail)));
    expect(screen.getByRole('link', { name: 'start a new run' }).getAttribute('href')).toBe(href);
  });

  it('a failed run shows the log tail of its failed step beside the link, and none without one', () => {
    const base = CASES[3]![1]();
    const step0 = base.steps[0]!;
    const detail = {
      ...base,
      steps: [{ ...step0, latest: { ...step0.latest!, log_tail: ['npm ERR!', 'exit 1'] } }],
    };
    expect(stateBlock(detail, NOW).tail).toEqual(['npm ERR!', 'exit 1']);
    render(createElement(RunStateBlock, props(detail)));
    expect(screen.getByTestId('state-log-tail').textContent).toBe('npm ERR!\nexit 1');
    cleanup();
    render(createElement(RunStateBlock, props(base)));
    expect(screen.queryByTestId('state-log-tail')).toBeNull();
  });

  it('only a failed run offers the new-run link', () => {
    expect(stateBlock(running(), NOW).newRun ?? null).toBeNull();
  });
});
