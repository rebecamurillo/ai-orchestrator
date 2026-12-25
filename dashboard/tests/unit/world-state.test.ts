/**
 * State words and marks (story 3.1 AC7; BR-12; root § Conventions: word + mark, never colour
 * alone) and the header counts across connected islands.
 */
import { describe, expect, it } from 'vitest';

import { buildWorld } from '../../src/lib/world';
import { characterLook, headerCounts, instanceLook } from '../../src/lib/world-state';
import { overview, park, project, run, step, view } from './world-fixtures';

describe('world state', () => {
  it.each([
    ['running', 'running', 'running', '▶'],
    ['waiting', 'waiting on you', 'waiting', '◆'],
  ] as const)('character %s → %s', (state, word, mark, glyph) => {
    expect(characterLook(state)).toEqual({ word, mark, glyph });
  });

  it.each([
    ['connected', 'connected', 'connected', '●'],
    ['down', 'not answering', 'failed', '✕'],
    ['token_refused', 'token refused', 'failed', '✕'],
    ['too_old', 'version too old', 'old', '△'],
    ['reading', 'reading', 'reading', null],
  ] as const)('instance %s → %s', (state, word, mark, glyph) => {
    expect(instanceLook(state)).toEqual({ word, mark, glyph });
  });

  it('header counts running and waiting characters across connected islands only', () => {
    const read = overview({
      projects: [project('p-1', 'alpha'), project('p-2', 'beta')],
      runs: [
        run('r-1', 'p-1', { steps: [step('a'), step('b')] }),
        run('r-2', 'p-2', { steps: [step('a')] }),
        run('r-3', 'p-2', { status: 'needs_you', park: park() }),
      ],
    });
    const world = buildWorld([view('i-1', 'connected', read), view('i-2', 'down')]);
    // a closed island holding stale districts must not count
    world.islands[1].districts = structuredClone(world.islands[0].districts);
    expect(headerCounts(world)).toEqual({ running: 3, waiting: 1 });
    expect(headerCounts({ islands: [] })).toEqual({ running: 0, waiting: 0 });
  });
});
