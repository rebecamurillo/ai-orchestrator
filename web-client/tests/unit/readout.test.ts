/**
 * The shell readout's wording (orchestrator-ui-rebuild 1-4, ARCHITECTURE UI-7): figures as
 * read, the age of the board's `generated_at`, and "the instance is not answering" once 60 s
 * pass without a successful board read.
 */
import { describe, expect, it } from 'vitest';

import {
  STALE_MS,
  ageWords,
  emptyView,
  failureSentence,
  readoutText,
  type ShellView,
} from '../../src/lib/shell/readout';

const NOW = Date.UTC(2026, 11, 13, 14, 0, 0);

function view(overrides: Partial<ShellView> = {}): ShellView {
  return { ...emptyView(NOW - 1_000), ...overrides };
}

function board(generatedAgoMs: number) {
  return {
    counts: { running: 3, queued: 1, needs_you: 2 },
    generated_at: new Date(NOW - generatedAgoMs).toISOString(),
  };
}

describe('readoutText', () => {
  it('reads dashes and "not read yet" before the first board read', () => {
    expect(readoutText(view(), NOW)).toEqual({
      figures: '— running · — queued · — waiting on you',
      age: 'not read yet',
      stale: false,
    });
  });

  it('AC1: states the three figures as read and the age of generated_at', () => {
    const result = readoutText(view({ board: board(12_000), lastOkAt: NOW - 12_000 }), NOW);

    expect(result).toEqual({
      figures: '3 running · 1 queued · 2 waiting on you',
      age: 'updated 12 s ago',
      stale: false,
    });
  });

  it('AC2: past 60 s without a good read, says the instance is not answering', () => {
    const result = readoutText(view({ board: board(6 * 60_000), lastOkAt: NOW - 61_000 }), NOW);

    expect(result.figures).toBe('3 running · 1 queued · 2 waiting on you');
    expect(result.age).toBe('updated 6 min ago — the instance is not answering');
    expect(result.stale).toBe(true);
  });

  it('counts staleness from the start when no read ever succeeded', () => {
    const result = readoutText(emptyView(NOW - 61_000), NOW);

    expect(result.age).toBe('not read yet — the instance is not answering');
    expect(result.stale).toBe(true);
  });

  it('is not stale at exactly 60 s', () => {
    const result = readoutText(view({ board: board(STALE_MS), lastOkAt: NOW - STALE_MS }), NOW);

    expect(result.stale).toBe(false);
    expect(result.age).toBe('updated 1 min ago');
  });

  it('clamps a generated_at ahead of the browser clock at 0 s', () => {
    expect(readoutText(view({ board: board(-4_000), lastOkAt: NOW }), NOW).age).toBe(
      'updated 0 s ago',
    );
  });
});

describe('ageWords', () => {
  it.each([
    [0, '0 s'],
    [59, '59 s'],
    [60, '1 min'],
    [3599, '59 min'],
    [3600, '1 h'],
    [-5, '0 s'],
  ])('%i seconds read "%s"', (seconds, words) => {
    expect(ageWords(seconds)).toBe(words);
  });
});

describe('failureSentence', () => {
  const at = new Date(2026, 11, 13, 9, 5, 42).getTime();

  it('names the status the orchestrator answered and the local time', () => {
    expect(failureSentence('Initiatives', { status: 502, at })).toBe(
      'Initiatives counts could not be read. The orchestrator answered 502 at 09:05.',
    );
  });

  it('says the orchestrator did not answer on a network error', () => {
    expect(failureSentence('Runs', { status: null, at })).toBe(
      'Runs counts could not be read. The orchestrator did not answer at 09:05.',
    );
  });
});

describe('emptyView', () => {
  it('holds nothing read and the start time', () => {
    expect(emptyView(NOW)).toEqual({
      board: null,
      boardError: null,
      initiatives: null,
      initiativesError: null,
      lastOkAt: null,
      startedAt: NOW,
    });
  });
});
