/**
 * The world model (story 3.1 AC4–AC6, AC8, AC9; SPEC CAP-1; G-10; P-3; ux-g2, ux-g6): islands
 * per registered instance, districts per project, plots per initiative or dashed per stray Run,
 * characters per running step and per parked Run, under the G-10 keys.
 */
import { describe, expect, it } from 'vitest';

import {
  buildWorld,
  characterKey,
  districtKey,
  islandKey,
  plotKey,
  type Plot,
} from '../../src/lib/world';
import { epic, initiative, overview, park, project, run, step, view } from './world-fixtures';

const P1 = 'p-1';

function onlyPlots(world: ReturnType<typeof buildWorld>): Plot[] {
  return world.islands[0].districts[0].plots;
}

describe('world', () => {
  it('keys are the JSON of the G-10 tuples', () => {
    expect(islandKey('i')).toBe('i');
    expect(districtKey('i', 'p')).toBe(JSON.stringify(['i', 'p']));
    expect(plotKey('i', 'x')).toBe(JSON.stringify(['i', 'x']));
    expect(characterKey('i', 'r', 'a/b')).toBe(JSON.stringify(['i', 'r', 'a/b']));
  });

  it('dashed_plots', () => {
    const read = overview({
      projects: [project(P1, 'alpha')],
      initiatives: [initiative('n-1', P1)],
      runs: [
        run('r-b', P1, { initiative_id: null, steps: [step('s1')] }),
        run('r-a', P1, { initiative_id: 'n-unknown', steps: [step('s1')] }),
        run('r-c', P1, { initiative_id: 'n-1', steps: [step('s1')] }),
      ],
    });
    const plots = onlyPlots(buildWorld([view('i-1', 'connected', read)]));
    expect(plots.map((p) => [p.key, p.dashed])).toEqual([
      [JSON.stringify(['i-1', 'n-1']), false],
      [JSON.stringify(['i-1', 'r-a']), true],
      [JSON.stringify(['i-1', 'r-b']), true],
    ]);
    const dashed = plots[1];
    expect(dashed).toMatchObject({ dashed: true, run_id: 'r-a', name: 'run r-a' });
    expect(dashed.characters.map((c) => c.run_id)).toEqual(['r-a']);
    expect(plots[0].characters.map((c) => c.run_id)).toEqual(['r-c']);
  });

  it('characters', () => {
    const read = overview({
      projects: [project(P1, 'alpha')],
      initiatives: [initiative('n-1', P1)],
      runs: [
        run('r-1', P1, {
          initiative_id: 'n-1',
          cost_usd: '1.25',
          steps: [
            step('build', {
              label: 'Build',
              story_id: '3.1',
              story_title: 'World model',
              model: 'opus',
            }),
          ],
        }),
        run('r-2', P1, {
          initiative_id: 'n-1',
          status: 'needs_you',
          park: park({ step_path: 'review', step_label: 'Review', reason: 'checkpoint' }),
        }),
      ],
    });
    const [plot] = onlyPlots(buildWorld([view('i-1', 'connected', read)]));
    expect(plot.characters).toEqual([
      {
        key: JSON.stringify(['i-1', 'r-1', 'build']),
        run_id: 'r-1',
        run_label: 'run r-1',
        cost_usd: '1.25',
        step_path: 'build',
        step_label: 'Build',
        story_id: '3.1',
        story_title: 'World model',
        model: 'opus',
        started_at: '2026-12-22T09:00:00Z',
        state: 'running',
      },
      {
        key: JSON.stringify(['i-1', 'r-2', 'review']),
        run_id: 'r-2',
        run_label: 'run r-2',
        cost_usd: null,
        step_path: 'review',
        step_label: 'Review',
        since: '2026-12-22T09:30:00Z',
        reason: 'checkpoint',
        state: 'waiting',
      },
    ]);
  });

  it('sorts characters on a plot by key', () => {
    const read = overview({
      projects: [project(P1, 'alpha')],
      runs: [run('r-1', P1, { steps: [step('z'), step('a')] })],
    });
    const [plot] = onlyPlots(buildWorld([view('i-1', 'connected', read)]));
    expect(plot.characters.map((c) => c.step_path)).toEqual(['a', 'z']);
  });

  it('dependency_park', () => {
    const read = overview({
      projects: [project(P1, 'alpha')],
      runs: [
        run('r-1', P1, {
          label: 'Ship it',
          status: 'needs_you',
          park: park({ step_path: null, step_label: null, since: null, reason: null }),
        }),
      ],
    });
    const [plot] = onlyPlots(buildWorld([view('i-1', 'connected', read)]));
    expect(plot.dashed).toBe(true);
    expect(plot.characters).toHaveLength(1);
    expect(plot.characters[0]).toMatchObject({
      key: JSON.stringify(['i-1', 'r-1', 'park']),
      step_path: null,
      step_label: 'Ship it',
      since: null,
      reason: null,
      state: 'waiting',
    });
  });

  it.each(['down', 'token_refused', 'too_old', 'reading'] as const)(
    'closed_islands: %s has no districts',
    (state) => {
      const world = buildWorld([view('i-1', state)]);
      expect(world.islands[0].districts).toEqual([]);
      expect(world.islands[0].state).toBe(state);
    },
  );

  it('closed_islands: connected without an overview has no districts', () => {
    expect(buildWorld([view('i-1', 'connected', null)]).islands[0].districts).toEqual([]);
  });

  it('districts_per_project', () => {
    const one = overview({
      projects: [project('p-z', 'zeta'), project('p-b', 'beta'), project('p-a', 'alpha')],
      initiatives: [initiative('n-z', 'p-z'), initiative('n-a', 'p-a')],
    });
    const two = overview({ projects: [project('p-q', 'alpha')] });
    const world = buildWorld([view('i-1', 'connected', one), view('i-2', 'connected', two)]);
    expect(world.islands[0].districts.map((d) => d.name)).toEqual(['alpha', 'beta', 'zeta']);
    const beta = world.islands[0].districts[1];
    expect(beta).toEqual({
      key: JSON.stringify(['i-1', 'p-b']),
      project_id: 'p-b',
      name: 'beta',
      plots: [],
      counts: { running: 0, waiting: 0 },
    });
    expect(world.islands[1].districts.map((d) => d.key)).toEqual([JSON.stringify(['i-2', 'p-q'])]);
  });

  it('districts of the same name order by id', () => {
    const read = overview({ projects: [project('p-2', 'same'), project('p-1', 'same')] });
    const world = buildWorld([view('i-1', 'connected', read)]);
    expect(world.islands[0].districts.map((d) => d.project_id)).toEqual(['p-1', 'p-2']);
  });

  it('islands follow registry order and carry the view fields', () => {
    const world = buildWorld([view('i-2', 'down'), view('i-1', 'connected')]);
    expect(world.islands.map((i) => i.key)).toEqual(['i-2', 'i-1']);
    expect(world.islands[0]).toEqual({
      key: 'i-2',
      name: 'name i-2',
      served_name: null,
      version: '1.0.0-beta.14',
      state: 'down',
      api_url: 'http://i-2.test:8000',
      last_answer_at: null,
      failure: { call: 'healthz', kind: 'no_answer', status: null },
      districts: [],
    });
    expect(world.islands[1].served_name).toBe('served');
  });

  it('initiative plots order by created_at then id and carry growth', () => {
    const read = overview({
      projects: [project(P1, 'alpha')],
      initiatives: [
        initiative('n-3', P1, { created_at: '2026-12-02T00:00:00Z', name: 'Late' }),
        initiative('n-2', P1, { created_at: '2026-12-01T00:00:00Z', epics: [epic('e', 1, 2)] }),
        initiative('n-1', P1, {
          created_at: '2026-12-01T00:00:00Z',
          epics: [epic('e1', 1, 2), epic('e2', 0, 1)],
        }),
      ],
    });
    const plots = onlyPlots(buildWorld([view('i-1', 'connected', read)]));
    expect(plots.map((p) => (p.dashed ? p.run_id : p.initiative_id))).toEqual([
      'n-1',
      'n-2',
      'n-3',
    ]);
    const [tree, flower, sprout] = plots;
    if (tree.dashed || flower.dashed || sprout.dashed) throw new Error('expected initiatives');
    expect(tree.kind).toBe('tree');
    expect(tree.growth.label).toBe('1/3 stories');
    expect(flower.kind).toBe('flower');
    expect(sprout).toMatchObject({ kind: 'flower', name: 'Late', characters: [] });
    expect(sprout.growth).toMatchObject({ sprout: true });
  });

  it('counts running and waiting characters per district', () => {
    const read = overview({
      projects: [project(P1, 'alpha'), project('p-2', 'beta')],
      initiatives: [initiative('n-1', P1)],
      runs: [
        run('r-1', P1, { initiative_id: 'n-1', steps: [step('a'), step('b')] }),
        run('r-2', P1, { status: 'needs_you', park: park() }),
      ],
    });
    const [alpha, beta] = buildWorld([view('i-1', 'connected', read)]).islands[0].districts;
    expect(alpha.counts).toEqual({ running: 2, waiting: 1 });
    expect(beta.counts).toEqual({ running: 0, waiting: 0 });
  });

  it('a Run whose project is not in the read is not drawn', () => {
    const read = overview({
      projects: [project(P1, 'alpha')],
      runs: [run('r-1', 'p-unknown', { steps: [step('a')] })],
    });
    const world = buildWorld([view('i-1', 'connected', read)]);
    expect(world.islands[0].districts[0].plots).toEqual([]);
  });

  it('an initiative of another project stays in its own district', () => {
    const read = overview({
      projects: [project(P1, 'alpha'), project('p-2', 'beta')],
      initiatives: [initiative('n-2', 'p-2')],
      runs: [run('r-1', P1, { initiative_id: 'n-2', steps: [step('a')] })],
    });
    const [alpha, beta] = buildWorld([view('i-1', 'connected', read)]).islands[0].districts;
    expect(alpha.plots).toEqual([]);
    expect(beta.plots[0].characters.map((c) => c.run_id)).toEqual(['r-1']);
  });
});
