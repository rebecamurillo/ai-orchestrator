/**
 * The Agents list model (story 3.7; SPEC CAP-3, EXPERIENCE § 4.6, § 12): one row per character
 * in map order, waiting rows first, and the next waiting character W flies to.
 */
import { describe, expect, it } from 'vitest';

import { agentsOf, nextWaiting, waitingFirst } from '../../src/lib/agents';
import { buildWorld, characterKey } from '../../src/lib/world';
import { initiative, overview, park, project, run, step, view } from './world-fixtures';

function world() {
  return buildWorld([
    view(
      'a',
      'connected',
      overview({
        projects: [project('p1', 'alpha'), project('p2', 'beta')],
        initiatives: [initiative('i1', 'p1', { name: 'Checkout' })],
        runs: [
          run('r1', 'p1', {
            initiative_id: 'i1',
            steps: [
              step('build', { label: 'Build', story_id: '1.2' }),
              step('lint', { label: 'Lint' }),
            ],
          }),
          run('r2', 'p1', {
            initiative_id: 'i1',
            park: park({ step_path: 'review', step_label: 'Review' }),
          }),
          run('r3', 'p2', {
            label: 'Nightly sync',
            park: park({ step_path: null, step_label: null }),
          }),
        ],
      }),
    ),
    view('b', 'down'),
    view(
      'c',
      'connected',
      overview({
        projects: [project('q1', 'gamma')],
        runs: [run('s1', 'q1', { park: park({ step_path: 'gate', step_label: 'Gate' }) })],
      }),
    ),
  ]);
}

const BUILD = characterKey('a', 'r1', 'build');
const LINT = characterKey('a', 'r1', 'lint');
const REVIEW = characterKey('a', 'r2', 'review');
const NIGHTLY = characterKey('a', 'r3', 'park');
const GATE = characterKey('c', 's1', 'gate');

describe('agentsOf', () => {
  it('lists every character in map order with its fields', () => {
    const rows = agentsOf(world());
    expect(rows.map((r) => r.key)).toEqual([BUILD, LINT, REVIEW, NIGHTLY, GATE]);
    expect(rows[0]).toEqual({
      key: BUILD,
      state: 'running',
      glyph: '▶',
      word: 'running',
      step: 'Build 1.2',
      project: 'alpha',
      where: 'Checkout',
      instance: 'name a',
    });
    expect(rows[1]!.step).toBe('Lint');
    expect(rows[2]).toMatchObject({
      state: 'waiting',
      glyph: '◆',
      word: 'waiting on you',
      step: 'Review',
      where: 'Checkout',
    });
    // a dependency park reads the run label; a dashed plot is named by its run label
    expect(rows[3]).toMatchObject({ step: 'Nightly sync', project: 'beta', where: 'Nightly sync' });
    expect(rows[4]).toMatchObject({ instance: 'name c', project: 'gamma' });
  });
});

describe('waitingFirst', () => {
  it('puts waiting rows first, keeping map order in each group', () => {
    const rows = waitingFirst(agentsOf(world()));
    expect(rows.map((r) => r.key)).toEqual([REVIEW, NIGHTLY, GATE, BUILD, LINT]);
  });
});

describe('nextWaiting', () => {
  it('is null when nothing waits', () => {
    expect(nextWaiting(buildWorld([view('a')]), null)).toBeNull();
  });

  it('starts at the first, follows map order and wraps', () => {
    const w = world();
    expect(nextWaiting(w, null)).toBe(REVIEW);
    expect(nextWaiting(w, REVIEW)).toBe(NIGHTLY);
    expect(nextWaiting(w, NIGHTLY)).toBe(GATE);
    expect(nextWaiting(w, GATE)).toBe(REVIEW);
    expect(nextWaiting(w, 'unknown')).toBe(REVIEW);
    expect(nextWaiting(w, BUILD)).toBe(REVIEW);
  });

  it('skips an island that is not connected', () => {
    const read = overview({
      projects: [project('p1', 'alpha')],
      runs: [run('r1', 'p1', { park: park() })],
    });
    const closed = { ...view('a', 'connected', read), state: 'down' as const };
    expect(nextWaiting(buildWorld([closed]), null)).toBeNull();
  });
});
