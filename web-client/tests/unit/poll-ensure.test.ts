/**
 * `ensurePolling` (orchestrator-ui-rebuild 1-4): the shell starts the one loop on a page with
 * no polling island, and leaves the cadence alone where an island already set one.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  $poll,
  FAST_MS,
  SLOW_MS,
  configurePolling,
  ensurePolling,
  stopPolling,
} from '../../src/stores/poll';

beforeEach(() => {
  vi.useFakeTimers();
  stopPolling();
  $poll.set(0);
});

afterEach(() => {
  stopPolling();
  vi.useRealTimers();
});

it('starts the interval at 5 s when no timer runs and something is running', () => {
  ensurePolling(true);
  vi.advanceTimersByTime(FAST_MS * 2);
  expect($poll.get()).toBe(2);
});

it('leaves a running 30 s cadence alone', () => {
  configurePolling(false);
  ensurePolling(true);
  vi.advanceTimersByTime(FAST_MS);
  expect($poll.get()).toBe(0);
  vi.advanceTimersByTime(SLOW_MS - FAST_MS);
  expect($poll.get()).toBe(1);
});

it('starts the 30 s cadence again after stopPolling', () => {
  configurePolling(true);
  stopPolling();
  ensurePolling(false);
  vi.advanceTimersByTime(FAST_MS);
  expect($poll.get()).toBe(0);
  vi.advanceTimersByTime(SLOW_MS - FAST_MS);
  expect($poll.get()).toBe(1);
});
