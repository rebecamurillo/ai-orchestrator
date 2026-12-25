/**
 * The state the map reads for one instance (G-5, § 14 A-8, A-11), from the results recorded so
 * far. Pure: no I/O, no clock.
 */
import type { Failure, OverviewOut, ReadResult } from './read-result';

export type InstanceState = 'reading' | 'connected' | 'down' | 'token_refused' | 'too_old';

export type Track = {
  last: ReadResult | null;
  last_non_miss: ReadResult | null;
  last_connected: ReadResult | null;
  consecutive_misses: number;
  last_version: string | null;
};

export type StateView = {
  state: InstanceState;
  version: string | null;
  overview: OverviewOut | null;
  failure: Failure | null;
  last_read_at: string | null;
  last_answer_at: string | null;
};

/** P-1: down within two intervals, not one. */
const MISSES_TO_DOWN = 2;

export function emptyTrack(): Track {
  return {
    last: null,
    last_non_miss: null,
    last_connected: null,
    consecutive_misses: 0,
    last_version: null,
  };
}

export function record(track: Track, result: ReadResult): Track {
  const last_version = result.version ?? track.last_version;
  if (result.outcome === 'not_answering') {
    return {
      ...track,
      last: result,
      consecutive_misses: track.consecutive_misses + 1,
      last_version,
    };
  }
  return {
    last: result,
    last_non_miss: result,
    last_connected: result.outcome === 'connected' ? result : track.last_connected,
    consecutive_misses: 0,
    last_version,
  };
}

export function instanceState(track: Track): InstanceState {
  if (track.consecutive_misses >= MISSES_TO_DOWN) return 'down';
  // `record` never stores a `not_answering` result as `last_non_miss`
  return (track.last_non_miss?.outcome as Exclude<InstanceState, 'reading' | 'down'>) ?? 'reading';
}

export function instanceView(track: Track): StateView {
  const state = instanceState(track);
  const times = {
    last_read_at: track.last?.checked_at ?? null,
    last_answer_at: track.last_non_miss?.checked_at ?? null,
  };
  if (state === 'down') {
    return {
      state,
      version: track.last_version,
      overview: null,
      failure: track.last?.failure ?? null,
      ...times,
    };
  }
  return {
    state,
    version: track.last_non_miss?.version ?? null,
    overview: state === 'connected' ? (track.last_connected?.overview ?? null) : null,
    failure: track.last_non_miss?.failure ?? null,
    ...times,
  };
}
