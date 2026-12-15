/**
 * Which run the workspace main area holds (orchestrator-ui-rebuild 3-4, AC6): the pinned run,
 * else the workflow's current one; a current run that differs from the pin is offered, never
 * swapped in.
 */
import { describe, expect, it } from 'vitest';

import { mainRun } from '../../src/lib/workspace/main-run';

describe('mainRun', () => {
  it('no pin: the current run, nothing newer', () => {
    expect(mainRun(null, 'B')).toEqual({ runId: 'B', newer: null });
    expect(mainRun(null, null)).toEqual({ runId: null, newer: null });
  });

  it('a pin equal to the current run: nothing newer', () => {
    expect(mainRun('A', 'A')).toEqual({ runId: 'A', newer: null });
  });

  it('a pin and a different current run: the pin stays, the current is offered', () => {
    expect(mainRun('A', 'B')).toEqual({ runId: 'A', newer: 'B' });
  });

  it('a pin and no current run: the pin stays, nothing offered', () => {
    expect(mainRun('A', null)).toEqual({ runId: 'A', newer: null });
  });
});
