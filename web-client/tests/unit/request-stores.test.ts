/**
 * The request's two stores (orchestrator-ui-rebuild 2-4): the note that survives a tab switch and
 * the run leaving `needs_you`, and the state block's "Answer" handing focus to the request.
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  $answerPending,
  $answerRequest,
  requestAnswer,
  takeAnswerFocus,
} from '../../src/stores/answer-focus';
import {
  $requestDraft,
  dismissNote,
  markSent,
  resetRequestDraft,
  setNote,
} from '../../src/stores/request-draft';

afterEach(() => {
  resetRequestDraft(null);
  $answerRequest.set(0);
  $answerPending.set(false);
});

describe('$requestDraft', () => {
  it('keeps the note of one run, and drops it for another', () => {
    setNote('r1', 'use the ops channel');
    expect($requestDraft.get()).toEqual({ runId: 'r1', note: 'use the ops channel', sent: null });
    resetRequestDraft('r1');
    expect($requestDraft.get().note).toBe('use the ops channel');
    resetRequestDraft('r2');
    expect($requestDraft.get()).toEqual({ runId: 'r2', note: '', sent: null });
  });

  it('a note for another run starts clean', () => {
    markSent('r1', 'Answer sent', 3);
    setNote('r2', 'x');
    expect($requestDraft.get()).toEqual({ runId: 'r2', note: 'x', sent: null });
  });

  it('marks an answer sent and clears the note; Dismiss clears the note alone', () => {
    setNote('r1', 'draft');
    markSent('r1', 'Answer sent · Retry', 4);
    const sent = $requestDraft.get();
    expect(sent.note).toBe('');
    expect(sent.sent).toMatchObject({ text: 'Answer sent · Retry', stop: 4 });
    expect(Number.isNaN(Date.parse(sent.sent!.at))).toBe(false);
    setNote('r1', 'again');
    dismissNote();
    expect($requestDraft.get().note).toBe('');
    expect($requestDraft.get().sent).not.toBeNull();
  });
});

describe('answer focus', () => {
  it('counts each request and hands the pending focus over once', () => {
    expect(takeAnswerFocus()).toBe(false);
    requestAnswer();
    requestAnswer();
    expect($answerRequest.get()).toBe(2);
    expect(takeAnswerFocus()).toBe(true);
    expect(takeAnswerFocus()).toBe(false);
  });
});
