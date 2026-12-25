/**
 * The left pane's addresses (orchestrator-ui-rebuild 2-6, AC1 AC6): which view a run-page
 * pathname names, the step and run addresses built back, and the pane's name.
 */
import { describe, expect, it } from 'vitest';

import { leftName, leftViewOf, runAddress, stepAddress } from '../../src/lib/run/left-address';
import { RUN_ID } from '../fixtures/run-detail';

const BASE = `/runs/${RUN_ID}`;
const BUILD = 'epics[1].stories[3].build';

describe('leftViewOf', () => {
  it('the run address, with or without a trailing slash, is the diagram', () => {
    expect(leftViewOf(BASE, '', RUN_ID)).toEqual({ kind: 'diagram' });
    expect(leftViewOf(`${BASE}/`, '', RUN_ID)).toEqual({ kind: 'diagram' });
  });

  it('a step address names the bracket path, literal, encoded or dot-index', () => {
    const step = { kind: 'step', path: BUILD };
    expect(leftViewOf(`${BASE}/steps/${BUILD}`, '', RUN_ID)).toEqual(step);
    expect(leftViewOf(`${BASE}/steps/epics%5B1%5D.stories%5B3%5D.build`, '', RUN_ID)).toEqual(step);
    expect(leftViewOf(`${BASE}/steps/epics.1.stories.3.build`, '', RUN_ID)).toEqual(step);
    expect(leftViewOf(`${BASE}/steps/plan`, '', RUN_ID)).toEqual({ kind: 'step', path: 'plan' });
  });

  it('a step path that does not decode is kept as written, for the read to answer', () => {
    expect(leftViewOf(`${BASE}/steps/%E0%A4%A`, '', RUN_ID)).toEqual({
      kind: 'step',
      path: '%E0%A4%A',
    });
  });

  it('a file address with and without diff=1, and a refused one', () => {
    expect(leftViewOf(`${BASE}/files/tests/a.test.ts`, '', RUN_ID)).toEqual({
      kind: 'file',
      path: 'tests/a.test.ts',
      diff: false,
    });
    expect(leftViewOf(`${BASE}/files/tests/a.test.ts`, '?diff=1', RUN_ID)).toEqual({
      kind: 'file',
      path: 'tests/a.test.ts',
      diff: true,
    });
    expect(leftViewOf(`${BASE}/files/docs/a%20b.md`, '?diff=0', RUN_ID)).toEqual({
      kind: 'file',
      path: 'docs/a b.md',
      diff: false,
    });
    expect(leftViewOf(`${BASE}/files/..%2Fx`, '', RUN_ID)).toEqual({ kind: 'refused' });
    expect(leftViewOf(`${BASE}/files/`, '', RUN_ID)).toEqual({ kind: 'refused' });
  });

  it('a foreign path, or another run, is the diagram', () => {
    expect(leftViewOf('/workflows/x', '', RUN_ID)).toEqual({ kind: 'diagram' });
    expect(leftViewOf(`/runs/other/steps/${BUILD}`, '', RUN_ID)).toEqual({ kind: 'diagram' });
    expect(leftViewOf(`${BASE}/elsewhere/x`, '', RUN_ID)).toEqual({ kind: 'diagram' });
  });
});

describe('addresses', () => {
  it('stepAddress encodes the whole path; runAddress is the page', () => {
    expect(stepAddress(RUN_ID, 'epics[0].stories[0].build')).toBe(
      `${BASE}/steps/epics%5B0%5D.stories%5B0%5D.build`,
    );
    expect(runAddress(RUN_ID)).toBe(BASE);
    const back = leftViewOf(stepAddress(RUN_ID, BUILD), '', RUN_ID);
    expect(back).toEqual({ kind: 'step', path: BUILD });
  });
});

describe('leftName', () => {
  it('names the view the left pane shows', () => {
    expect(leftName({ kind: 'diagram' }, null)).toBe('Diagram');
    expect(leftName({ kind: 'step', path: BUILD }, 'story 2-4 · build')).toBe(
      'Step story 2-4 · build',
    );
    expect(leftName({ kind: 'step', path: BUILD }, null)).toBe(`Step ${BUILD}`);
    expect(leftName({ kind: 'file', path: 'docs/a/b.md', diff: false }, null)).toBe('File b.md');
    expect(leftName({ kind: 'refused' }, null)).toBe('File');
  });
});
