// @vitest-environment jsdom
/**
 * The History tab (orchestrator-ui-rebuild 2-5, AC2, AC3): every gate-record line, newest
 * first, 50 at a time with "show all"; the operator's own lines read "you".
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import HistoryTab from '../../src/components/run-page/HistoryTab';
import type { GateRecordOut, RunDetailOut } from '../../src/lib/run/detail';
import { HISTORY_PAGE, historyFooter, historyRows } from '../../src/lib/run/history-tab';
import { step } from '../fixtures/run-graph';
import { runDetail } from '../fixtures/run-detail';

function line(i: number, overrides: Partial<GateRecordOut> = {}): GateRecordOut {
  const minute = String(i % 60).padStart(2, '0');
  const hour = String(8 + Math.floor(i / 60)).padStart(2, '0');
  return {
    id: `g${i}`,
    at: `2026-12-14T${hour}:${minute}:00Z`,
    path: 'build',
    event: 'redispatch',
    actor: 'machine',
    text: '',
    attempt_n: null,
    ...overrides,
  };
}

const STEPS = [step('build', { seq: 1, label: 'story 3.4 · build' })];

function detailWith(lines: GateRecordOut[]): RunDetailOut {
  return runDetail(STEPS, { gate_record: lines });
}

afterEach(cleanup);

describe('historyRows', () => {
  it('reverses the gate record to newest first', () => {
    const rows = historyRows(detailWith([line(0), line(1), line(2)]));
    expect(rows.map((r) => r.id)).toEqual(['g2', 'g1', 'g0']);
    expect(rows[0]!.time).toBe('2026-12-14 08:02Z');
  });

  it('reads an operator line as "you", with the step it answered and the note', () => {
    const [row] = historyRows(
      detailWith([
        line(5, { actor: 'operator', event: 'answer', text: 'Accept, fix in 2.3', mode: null }),
      ]),
    );
    expect(row).toMatchObject({
      who: 'you',
      you: true,
      time: '2026-12-14 08:05Z',
      event: 'answer story 3.4 · build — Accept, fix in 2.3',
    });
  });

  it('names a machine park by its step label, with attempt and mode', () => {
    const [row] = historyRows(
      detailWith([
        line(1, {
          event: 'verify_failed',
          text: 'verify failed',
          attempt_n: 2,
          mode: 'auto',
        }),
      ]),
    );
    expect(row).toMatchObject({
      who: 'story 3.4 · build',
      you: false,
      event: 'verify failed · attempt 2 · auto',
    });
  });

  it('reads a path-less line as "run", and an unknown path as written', () => {
    const rows = historyRows(
      detailWith([
        line(0, { path: null, event: 'start', text: 'budget $1,000' }),
        line(1, { path: 'gone', event: 'checkpoint' }),
        line(2, { path: null, actor: 'operator', event: 'cancel' }),
      ]),
    );
    expect(rows.map((r) => [r.who, r.event])).toEqual([
      ['you', 'cancel'],
      ['gone', 'checkpoint'],
      ['run', 'start — budget $1,000'],
    ]);
  });

  it('says how many are shown', () => {
    expect(HISTORY_PAGE).toBe(50);
    expect(historyFooter(50, 80)).toBe('newest first · 50 shown of 80');
  });
});

describe('HistoryTab', () => {
  const mount = (
    lines: GateRecordOut[],
    failure: { status: number | null; at: Date } | null = null,
  ) =>
    render(createElement(HistoryTab, { detail: detailWith(lines), failure, onReadAgain: vi.fn() }));

  it('AC2: shows 50 of 80 newest first, then all 80 on "show all"', () => {
    mount(Array.from({ length: 80 }, (_, i) => line(i)));
    const section = screen.getByTestId('wf-gate-record');
    const bodyRows = () => section.querySelectorAll('tbody tr');
    expect(bodyRows()).toHaveLength(50);
    expect(bodyRows()[0]!.getAttribute('data-row')).toBe('g79');
    expect(section.textContent).toContain('newest first · 50 shown of 80');
    fireEvent.click(screen.getByRole('button', { name: 'show all' }));
    expect(bodyRows()).toHaveLength(80);
    expect(section.textContent).toContain('newest first · 80 shown of 80');
    expect(screen.queryByRole('button', { name: 'show all' })).toBeNull();
  });

  it('has no "show all" at 50 or fewer', () => {
    mount(Array.from({ length: 50 }, (_, i) => line(i)));
    expect(screen.queryByRole('button', { name: 'show all' })).toBeNull();
    expect(screen.getByTestId('wf-gate-record').textContent).toContain(
      'newest first · 50 shown of 50',
    );
  });

  it('AC3: an answer row reads "you" and its time', () => {
    mount([line(0), line(7, { actor: 'operator', event: 'answer', text: 'go' })]);
    const you = screen.getByText('you');
    expect(you.className).toBe('rp-you');
    const row = you.closest('tr')!;
    expect(row.textContent).toContain('2026-12-14 08:07Z');
    expect(row.textContent).toContain('answer story 3.4 · build — go');
  });

  it('shows the failed-read line above the record', () => {
    const onReadAgain = vi.fn();
    render(
      createElement(HistoryTab, {
        detail: detailWith([line(0)]),
        failure: { status: 502, at: new Date('2026-12-14T10:00:00Z') },
        onReadAgain,
      }),
    );
    expect(screen.getByRole('status').textContent).toContain(
      'History could not be read. The orchestrator answered 502 at 2026-12-14 10:00Z.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    expect(onReadAgain).toHaveBeenCalledOnce();
    expect(screen.getByTestId('wf-gate-record')).toBeTruthy();
  });
});
