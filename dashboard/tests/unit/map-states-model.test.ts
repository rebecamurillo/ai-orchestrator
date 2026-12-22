/**
 * The map states' model (story 3.8; SPEC CAP-5; EXPERIENCE § 6): which view the map shows, the
 * first-read note, and every sign's words, each from the island's own facts.
 */
import { describe, expect, it } from 'vitest';

import { placeWorld } from '../../src/lib/geometry';
import { cast } from '../../src/lib/gardener-motion';
import { layout } from '../../src/lib/layout';
import {
  formatTime,
  mapView,
  readingNote,
  rimPoints,
  signOf,
  withoutClosed,
} from '../../src/lib/map-states';
import { buildWorld, type Island } from '../../src/lib/world';
import type { InstanceView } from '../../src/stores/instances';
import { overview, project, run, step, view } from './world-fixtures';

function island(v: InstanceView): Island {
  return buildWorld([v]).islands[0]!;
}

describe('mapView', () => {
  it('is empty only once the registry answered with no instance', () => {
    expect(mapView(true, { islands: [] })).toBe('empty');
    expect(mapView(false, { islands: [] })).toBe('map');
    expect(mapView(true, buildWorld([view('a')]))).toBe('map');
  });
});

describe('readingNote', () => {
  it('counts every registered instance while any is reading', () => {
    expect(readingNote(buildWorld([view('a', 'reading')]))).toBe(
      'Reading 1 instance — the map fills in as each one answers.',
    );
    expect(readingNote(buildWorld([view('a', 'reading'), view('b'), view('c', 'down')]))).toBe(
      'Reading 3 instances — the map fills in as each one answers.',
    );
    expect(readingNote(buildWorld([view('a'), view('b', 'down')]))).toBeNull();
    expect(readingNote({ islands: [] })).toBeNull();
  });
});

describe('formatTime', () => {
  it('reads HH:MM:SS, 24-hour, in the given zone', () => {
    expect(formatTime('2026-12-22T10:00:00Z', 'UTC')).toBe('10:00:00');
    expect(formatTime('2026-12-22T23:04:05Z', 'UTC')).toBe('23:04:05');
    expect(formatTime('2026-12-22T00:04:05Z', 'UTC')).toBe('00:04:05');
    expect(formatTime('2026-12-22T10:00:00Z')).toMatch(/^\d\d:\d\d:\d\d$/);
  });
});

describe('signOf', () => {
  it('has no sign for connected and reading islands', () => {
    expect(signOf(island(view('a')))).toBeNull();
    expect(signOf(island(view('a', 'reading')))).toBeNull();
  });

  it('words a down island from its facts', () => {
    const v = {
      ...view('a', 'down'),
      failure: { call: 'healthz', kind: 'timeout', status: null },
      last_answer_at: '2026-12-22T10:00:00Z',
    } satisfies InstanceView;
    expect(signOf(island(v), 'UTC')).toEqual({
      key: 'a',
      island: 'a',
      mark: 'failed',
      glyph: '✕',
      title: 'name a is not answering',
      lines: [
        'Last answer 10:00:00',
        'Two reads missed.',
        'Its gardens come back when it answers; the other instances are unaffected.',
      ],
      action: { text: 'Check the instance on its host.', link: null },
      cause: 'GET http://a.test:8000/healthz — no answer in 5 s',
    });
  });

  it('says no answer since the page opened when there never was one', () => {
    const sign = signOf(island(view('a', 'down')))!;
    expect(sign.lines[0]).toBe('No answer since this page opened');
    expect(sign.cause).toBe('GET http://a.test:8000/healthz — no answer');
  });

  it('names Garden when its own read failed', () => {
    const v = {
      ...view('a', 'down'),
      failure: { call: 'garden', kind: 'no_answer', status: null },
    } satisfies InstanceView;
    const sign = signOf(island(v))!;
    expect(sign.title).toBe('Garden could not read this instance');
    expect(sign.lines).toHaveLength(3);
    expect(sign.action).toEqual({ text: 'Check Garden.', link: null });
    expect(sign.cause).toBe('Garden’s own read of this instance got no answer');
  });

  it('words a refused token with the call and status received', () => {
    for (const status of [401, 403]) {
      const v = {
        ...view('t', 'token_refused'),
        failure: { call: 'overview', kind: 'status', status },
      } satisfies InstanceView;
      const sign = signOf(island(v))!;
      expect(sign.title).toBe("name t refused Garden's token");
      expect(sign.lines).toEqual([
        'The instance answers, but not to the read-only token saved for it, so Garden shows none of its gardens.',
      ]);
      expect(sign.action).toEqual({
        text: 'Create a new read-only token on the instance and paste it in',
        link: { href: '/instances', text: 'Instances › name t' },
      });
      expect(sign.cause).toBe(`GET http://t.test:8000/api/v1/overview — ${status}`);
      expect(sign.mark).toBe('failed');
    }
  });

  it('words a too-old instance with the version it runs', () => {
    const v = {
      ...view('o', 'too_old'),
      failure: { call: 'overview', kind: 'status', status: 404 },
    } satisfies InstanceView;
    const sign = signOf(island(v))!;
    expect(sign.title).toBe('name o · version too old, upgrade to connect');
    expect(sign.lines).toEqual([
      'This instance runs 1.0.0-beta.14.',
      'Garden reads instances from the release that brings read-only access; until it is upgraded, Garden shows no garden for it.',
    ]);
    expect(sign.action).toEqual({
      text: 'Upgrade the instance on its host; Garden connects at the next read.',
      link: null,
    });
    expect(sign.cause).toBe('GET http://o.test:8000/api/v1/overview — 404');
    expect(sign.mark).toBe('old');
    expect(sign.glyph).toBe('△');
  });

  it('says not recorded without a version and no cause without a failure', () => {
    const sign = signOf(island({ ...view('o', 'too_old'), version: null }))!;
    expect(sign.lines[0]).toBe('This instance runs not recorded.');
    expect(sign.cause).toBeNull();
  });
});

describe('withoutClosed', () => {
  it('keeps only walkers of connected islands', () => {
    const busy = (id: string) =>
      view(
        id,
        'connected',
        overview({
          projects: [project('p', 'alpha')],
          runs: [run('r', 'p', { steps: [step('build')] })],
        }),
      );
    const world = buildWorld([busy('a'), busy('b')]);
    const placed = layout(null, world);
    const walkers = cast(null, world, placed, placeWorld(world, placed), 0, false);
    expect(walkers.map((w) => w.island)).toEqual(['a', 'b']);
    const later = buildWorld([busy('a'), view('b', 'down')]);
    expect(withoutClosed(walkers, later).map((w) => w.island)).toEqual(['a']);
    expect(withoutClosed(walkers, buildWorld([busy('a')])).map((w) => w.island)).toEqual(['a']);
  });
});

describe('rimPoints', () => {
  it('spaces count points on the inset ellipse with their tangent', () => {
    const shape = placeWorld(buildWorld([view('a')]), layout(null, buildWorld([view('a')])))
      .islands[0]!;
    const points = rimPoints(shape, 8, 0.5);
    expect(points).toHaveLength(8);
    const a = shape.rx - 0.5;
    const b = shape.rz - 0.5;
    for (const p of points) {
      const u = (p.x - shape.cx) / a;
      const v = (p.z - shape.cz) / b;
      expect(u * u + v * v).toBeCloseTo(1, 9);
    }
    expect(points[0]!.x).toBeCloseTo(shape.cx + a, 9);
    expect(points[0]!.z).toBeCloseTo(shape.cz, 9);
    expect(points[0]!.angle).toBeCloseTo(Math.atan2(b, 0), 9);
    expect(rimPoints(shape, 0, 0)).toEqual([]);
  });
});
