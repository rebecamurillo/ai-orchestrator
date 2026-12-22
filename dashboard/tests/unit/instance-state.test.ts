/**
 * The states the map reads (story 2.5 AC2–AC4; SPEC CAP-5; P-1; § 14 A-8, A-11): down only
 * after two consecutive misses, one miss keeps the state of the last result that was not a
 * miss, and an overview is served only in `connected`.
 */
import { describe, expect, it } from 'vitest';

import {
  emptyTrack,
  instanceState,
  instanceView,
  record,
  type Track,
} from '../../src/lib/instance-state';
import type { Failure, OverviewOut, ReadResult } from '../../src/lib/read-result';

const OVERVIEW = {
  overview_contract: 1,
  instance: { name: 'north' },
  initiatives: [],
  projects: [],
  runs: [],
  read_at: '2026-12-22T10:00:00Z',
} as OverviewOut;

let tick = 0;

function result(outcome: ReadResult['outcome'], extra: Partial<ReadResult> = {}): ReadResult {
  tick += 1;
  const defaults: Record<ReadResult['outcome'], Partial<ReadResult>> = {
    connected: { version: '1.0.0-beta.14', overview: OVERVIEW, failure: null },
    not_answering: {
      version: null,
      overview: null,
      failure: { call: 'healthz', kind: 'no_answer', status: null },
    },
    token_refused: {
      version: '1.0.0-beta.14',
      overview: null,
      failure: { call: 'overview', kind: 'status', status: 403 },
    },
    too_old: {
      version: '1.0.0-beta.2',
      overview: null,
      failure: { call: 'overview', kind: 'status', status: 404 },
    },
  };
  return {
    instance_id: 'i-1',
    outcome,
    version: null,
    overview: null,
    failure: null,
    checked_at: `2026-12-22T10:00:${String(tick).padStart(2, '0')}Z`,
    ...defaults[outcome],
    ...extra,
  };
}

function after(...results: ReadResult[]): Track {
  return results.reduce(record, emptyTrack());
}

describe('instance state', () => {
  it('starts reading with nothing to show', () => {
    const track = emptyTrack();
    expect(instanceState(track)).toBe('reading');
    expect(instanceView(track)).toEqual({
      state: 'reading',
      version: null,
      overview: null,
      failure: null,
      last_read_at: null,
      last_answer_at: null,
    });
  });

  it('goes down only after two misses (P-1, AC2)', () => {
    const connected = result('connected');
    const oneMiss = after(connected, result('not_answering'));
    expect(oneMiss.consecutive_misses).toBe(1);
    expect(instanceState(oneMiss)).toBe('connected');
    expect(instanceView(oneMiss).overview).toBe(OVERVIEW);

    const twoMisses = record(oneMiss, result('not_answering'));
    expect(twoMisses.consecutive_misses).toBe(2);
    expect(instanceState(twoMisses)).toBe('down');
    expect(instanceView(twoMisses).overview).toBeNull();

    const back = record(twoMisses, result('connected'));
    expect(back.consecutive_misses).toBe(0);
    expect(instanceState(back)).toBe('connected');
    expect(instanceView(back).overview).toBe(OVERVIEW);
  });

  it('shows too_old or token_refused at once, with no overview (AC3)', () => {
    const old = after(result('too_old'));
    expect(instanceState(old)).toBe('too_old');
    expect(instanceView(old).overview).toBeNull();

    const refused = after(result('token_refused'));
    expect(instanceState(refused)).toBe('token_refused');
    expect(instanceView(refused).overview).toBeNull();
  });

  it('one_miss_never_shows_a_stale_garden (AC4)', () => {
    const neverRead = after(result('not_answering'));
    expect(instanceState(neverRead)).toBe('reading');
    expect(instanceView(neverRead).overview).toBeNull();

    // a garden seen before the refusal must not come back on the miss after it
    const refusedThenMiss = after(
      result('connected'),
      result('token_refused'),
      result('not_answering'),
    );
    expect(instanceState(refusedThenMiss)).toBe('token_refused');
    expect(instanceView(refusedThenMiss).overview).toBeNull();
  });

  it('carries the version and failure of the result the state comes from (A-11)', () => {
    const connected = result('connected');
    const miss = result('not_answering');
    const view = instanceView(after(connected, miss));
    expect(view.failure).toBeNull();
    expect(view.version).toBe('1.0.0-beta.14');
    expect(view.last_read_at).toBe(miss.checked_at);
    expect(view.last_answer_at).toBe(connected.checked_at);

    const refused = result('token_refused');
    const refusedView = instanceView(after(refused, result('not_answering')));
    expect(refusedView.failure).toEqual({ call: 'overview', kind: 'status', status: 403 });
    expect(refusedView.version).toBe(refused.version);
  });

  it('in down, shows the last miss’s failure and the last non-null version (A-11)', () => {
    const lastMissFailure: Failure = { call: 'healthz', kind: 'timeout', status: null };
    const versionedMiss = result('not_answering', { version: '1.0.0-beta.13' });
    const lastMiss = result('not_answering', { failure: lastMissFailure });
    const track = after(result('connected'), versionedMiss, lastMiss);
    const view = instanceView(track);
    expect(view.state).toBe('down');
    expect(view.failure).toEqual(lastMissFailure);
    expect(view.version).toBe('1.0.0-beta.13');
    expect(view.overview).toBeNull();
    expect(view.last_read_at).toBe(lastMiss.checked_at);
  });

  it('down with no version ever received has a null version', () => {
    const view = instanceView(after(result('not_answering'), result('not_answering')));
    expect(view.state).toBe('down');
    expect(view.version).toBeNull();
    expect(view.last_answer_at).toBeNull();
  });

  it('never mutates the track it is given', () => {
    const track = emptyTrack();
    const next = record(track, result('connected'));
    expect(track).toEqual(emptyTrack());
    expect(next).not.toBe(track);
  });
});
