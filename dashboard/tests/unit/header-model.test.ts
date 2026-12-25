/**
 * The header model (story 3.7; SPEC CAP-3, EXPERIENCE § 3, § 13): the readout, the once-per-page
 * announcement of a new waiting run, the local "read n s ago" clock and the health rows.
 */
import { describe, expect, it } from 'vitest';

import {
  alerts,
  announce,
  healthRows,
  readoutOf,
  receipts,
  secondsAgo,
} from '../../src/lib/header';
import { buildWorld } from '../../src/lib/world';
import type { InstanceView } from '../../src/stores/instances';
import { overview, park, project, run, step, view } from './world-fixtures';

function island(id: string, runs: ReturnType<typeof run>[]): InstanceView {
  return view(id, 'connected', overview({ projects: [project('p1', `project ${id}`)], runs }));
}

const waiting = (id: string, label: string) =>
  run(id, 'p1', { park: park({ step_path: label.toLowerCase(), step_label: label }) });
const running = (id: string) => run(id, 'p1', { steps: [step('build')] });

describe('readoutOf', () => {
  it('is none before any island is connected', () => {
    expect(readoutOf(buildWorld([]))).toEqual({ kind: 'none' });
    expect(readoutOf(buildWorld([view('a', 'down'), view('b', 'reading')]))).toEqual({
      kind: 'none',
    });
  });

  it('is nothing when no character is on a connected island', () => {
    expect(readoutOf(buildWorld([island('a', []), view('b', 'down')]))).toEqual({
      kind: 'nothing',
    });
  });

  it('counts the running and waiting characters of connected islands', () => {
    const world = buildWorld([
      island('a', [running('r1'), waiting('r2', 'Review')]),
      island('b', [running('r3'), running('r4'), waiting('r5', 'Gate')]),
      view('c', 'down'),
    ]);
    expect(readoutOf(world)).toEqual({ kind: 'counts', running: 3, waiting: 2 });
  });
});

describe('announce', () => {
  it('is silent on an island first read, then announces each new waiting key once', () => {
    const first = announce(null, buildWorld([island('a', [waiting('r1', 'Review')])]));
    expect(first.text).toBeNull();

    const second = announce(
      first.seen,
      buildWorld([island('a', [waiting('r1', 'Review'), waiting('r2', 'Gate')])]),
    );
    expect(second.text).toBe('Waiting on you: Gate — project a on name a.');

    const same = announce(
      second.seen,
      buildWorld([island('a', [waiting('r1', 'Review'), waiting('r2', 'Gate')])]),
    );
    expect(same.text).toBeNull();

    const left = announce(same.seen, buildWorld([island('a', [waiting('r1', 'Review')])]));
    expect(left.text).toBeNull();
    const back = announce(
      left.seen,
      buildWorld([island('a', [waiting('r1', 'Review'), waiting('r2', 'Gate')])]),
    );
    expect(back.text).toBeNull();
  });

  it('joins several new keys of one read in map order', () => {
    const first = announce(null, buildWorld([island('a', [])]));
    const next = announce(
      first.seen,
      buildWorld([island('a', [waiting('r2', 'Gate'), waiting('r1', 'Review')])]),
    );
    expect(next.text).toBe(
      'Waiting on you: Review — project a on name a. Waiting on you: Gate — project a on name a.',
    );
  });

  it('is silent on the first connected read of an island that answers later', () => {
    const first = announce(null, buildWorld([island('a', []), view('b', 'down')]));
    const next = announce(
      first.seen,
      buildWorld([island('a', []), island('b', [waiting('r1', 'Review')])]),
    );
    expect(next.text).toBeNull();
    expect(next.seen.islands.has('b')).toBe(true);
  });
});

describe('receipts and secondsAgo', () => {
  const a = view('a');
  const b = view('b');

  it('keeps a receipt while the read is the same and resets it on a new read', () => {
    const first = receipts(new Map(), [a, b], 1_000);
    expect(first.get('a')).toEqual({ readAt: a.last_read_at, at: 1_000 });

    const same = receipts(first, [a, b], 5_000);
    expect(same.get('a')).toEqual({ readAt: a.last_read_at, at: 1_000 });
    expect(secondsAgo(same.get('a'), 5_999)).toBe(4);

    const newer = { ...a, last_read_at: '2026-12-22T10:00:30Z' };
    const changed = receipts(same, [newer], 9_000);
    expect(changed.get('a')).toEqual({ readAt: '2026-12-22T10:00:30Z', at: 9_000 });
    expect(changed.has('b')).toBe(false);
  });

  it('is null with no receipt or no read, and never negative', () => {
    expect(secondsAgo(undefined, 1_000)).toBeNull();
    expect(secondsAgo({ readAt: null, at: 0 }, 1_000)).toBeNull();
    expect(secondsAgo({ readAt: 'x', at: 2_000 }, 1_000)).toBe(0);
  });
});

describe('healthRows and alerts', () => {
  const north = { ...view('n'), served_name: 'north-prod' };
  north.registry = { ...north.registry, name: 'north' };
  const same = { ...view('s'), served_name: 'name s' };
  const down = { ...view('d', 'down'), version: null };
  const refused = view('t', 'token_refused');
  const old = view('o', 'too_old');
  const reading = view('r', 'reading');

  it('one row per instance in registry order', () => {
    const rows = healthRows([north, same, down]);
    expect(rows.map((r) => r.id)).toEqual(['n', 's', 'd']);
    expect(rows[0]).toEqual({
      id: 'n',
      name: 'north',
      served: 'north-prod',
      version: '1.0.0-beta.14',
      versionRecorded: true,
      state: 'connected',
      word: 'connected',
      mark: 'connected',
      glyph: '●',
    });
    expect(rows[1]!.served).toBeNull();
    expect(rows[2]).toMatchObject({
      served: null,
      version: 'not recorded',
      versionRecorded: false,
      word: 'not answering',
      mark: 'failed',
    });
  });

  it('alerts are the instances down, refused or too old', () => {
    expect(alerts([north, down, refused, old, reading]).map((r) => r.id)).toEqual(['d', 't', 'o']);
  });
});
