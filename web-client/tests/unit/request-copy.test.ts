/**
 * The request's copy table (orchestrator-ui-rebuild 2-4, AC1; ARCHITECTURE § 3 T-17): a total
 * `Record` over the generated park kinds, and for every park kind × request signal a filled
 * label, "what it causes" line and "after" sentence.
 */
import { describe, expect, it } from 'vitest';

import type { ParkKind } from '../../src/lib/run/detail';
import {
  askedLine,
  choiceCopy,
  DEFAULT_CHOICE,
  fillCopy,
  REQUEST_COPY,
  REQUEST_KINDS,
  type CopyVars,
} from '../../src/lib/run/request-copy';

const VARS: CopyVars = {
  step: 'build',
  path: 'epics[0].stories[0].build',
  attempt: 2,
  next: 3,
  story: '1-1',
  epic: 1,
};

// a park kind the generated enum gains and the table lacks fails `tsc` on this line
const total: Record<ParkKind, unknown> = REQUEST_COPY;

const KINDS = Object.keys(total) as ParkKind[];

describe('REQUEST_COPY', () => {
  it('covers the 14 park kinds of the contract', () => {
    expect(KINDS).toHaveLength(14);
  });

  it.each(KINDS)('%s: every request signal has a filled label, causes and after', (park) => {
    for (const kind of REQUEST_KINDS) {
      const copy = choiceCopy(park, kind, VARS);
      for (const text of [copy.label, copy.causes, copy.after]) {
        expect(text.trim().length).toBeGreaterThan(0);
        expect(text).not.toContain('{');
      }
    }
    const asked = askedLine(park, VARS);
    expect(asked.trim().length).toBeGreaterThan(0);
    expect(asked).not.toContain('{');
  });

  it('never offers pause, start, terminal or session signals as a card', () => {
    for (const kind of ['pause', 'start', 'terminal_start', 'session_start', 'step_close']) {
      expect(REQUEST_KINDS as readonly string[]).not.toContain(kind);
    }
  });

  it('overrides the words where a park kind names the choice its own way', () => {
    expect(choiceCopy('checkpoint', 'continue', VARS).label).toBe('Accept');
    const reject = choiceCopy('checkpoint', 'answer', VARS);
    expect(reject.label).toBe('Reject and re-plan');
    expect(reject.causes).toContain('stories/.answers/1-1-attempt-2.md');
    const accept = choiceCopy('protected_path', 'continue', VARS);
    expect(accept.label).toBe('Accept changes');
    expect(accept.causes).toContain('story 1-1');
    expect(choiceCopy('paused', 'continue', VARS).label).toBe('Resume');
    expect(choiceCopy('push_rejected', 'retry', VARS).causes).toBe(
      'Resolve on the remote, then retry: retry fetches first.',
    );
  });

  it('falls back to the defaults, with the skip lines of today’s confirms', () => {
    expect(choiceCopy(null, 'retry', VARS)).toEqual({
      label: 'Retry build',
      causes: 'build runs again as attempt 3; a note replaces the template’s retry prompt.',
      after: 'build runs again as attempt 3',
    });
    expect(choiceCopy('blocked', 'skip_step', VARS).causes).toBe(
      'skip epics[0].stories[0].build: marks it skipped and continues at the next row',
    );
    expect(choiceCopy('blocked', 'skip_story', VARS).after).toBe(
      'story 1-1 is marked skipped and the next story starts',
    );
    expect(choiceCopy('push_rejected', 'skip_epic', VARS).causes).toContain('the push is skipped');
    expect(choiceCopy('blocked', 'skip_epic', VARS).after).toBe(
      'epic 1 is marked skipped and the next epic starts',
    );
    expect(choiceCopy('blocked', 'cancel', VARS).label).toBe('Stop the run');
    expect(Object.keys(DEFAULT_CHOICE)).toEqual([...REQUEST_KINDS]);
  });

  it('names no story it does not know', () => {
    const none = { ...VARS, story: '', path: null };
    expect(choiceCopy('blocked', 'skip_story', none).after).toBe(
      'this story is marked skipped and the next story starts',
    );
    expect(choiceCopy('blocked', 'skip_step', none).causes).toContain('skip this step');
  });

  it('fills every placeholder it knows and leaves other text alone', () => {
    expect(fillCopy('{step} · {next} · {story} · {epic} · {other}', VARS)).toBe(
      'build · 3 · story 1-1 · epic 1 · {other}',
    );
  });

  it('asks one question per park kind', () => {
    expect(askedLine('blocked', VARS)).toBe(
      'The agent stopped on build with a question. Answer it, or choose another way on?',
    );
    expect(askedLine('checkpoint', VARS)).toBe('build reached a checkpoint. Accept it and go on?');
    expect(askedLine('budget', VARS)).toBe('The run reached its budget. Raise it to go on?');
    expect(askedLine('protected_path', VARS)).toBe(
      'build changed protected files. Accept the changes?',
    );
    expect(askedLine(null, VARS)).toBe('The run stopped on build. How should it go on?');
  });
});
