/**
 * File addresses on the run page (orchestrator-ui-rebuild 2-6, AC4 AC5 AC10): the rest of a
 * `/runs/{id}/files/…` address is refused after URL-decoding when it does not name one file,
 * the address is built back segment by segment, `diff=1` is asked only for a protected hit of
 * the current stop, and the freed-worktree sentence names the run, the day and the branch.
 */
import { describe, expect, it } from 'vitest';

import type { components } from '../../src/api/schema';
import {
  fileAddress,
  filePathOf,
  freedFileText,
  offersDiff,
  REFUSED_FILE_TEXT,
} from '../../src/lib/run/file-path';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

type GateRecordOut = components['schemas']['GateRecordOut'];

const refused = { refused: true };

describe('filePathOf', () => {
  it('decodes each segment and accepts a nested path', () => {
    expect(filePathOf('docs/a%20b.md')).toEqual({ path: 'docs/a b.md' });
    expect(filePathOf('tests/a.test.ts')).toEqual({ path: 'tests/a.test.ts' });
    expect(filePathOf('docs/initiative/stories/2-1-login.md')).toEqual({
      path: 'docs/initiative/stories/2-1-login.md',
    });
  });

  it('refuses glob characters, a query mark and a backslash', () => {
    for (const rest of ['docs/*.md', 'docs/a%3Fb.md', 'docs/%5Ba%5D.md', 'docs/[a].md', 'a%5Cb'])
      expect(filePathOf(rest), rest).toEqual(refused);
  });

  it('refuses `..` and `.` segments, also when hidden by an encoded slash', () => {
    for (const rest of ['..%2Fx', 'docs/../x', 'docs/%2E%2E/x', './a.md', 'docs/..'])
      expect(filePathOf(rest), rest).toEqual(refused);
  });

  it('refuses an absolute path, an empty path and an empty segment', () => {
    for (const rest of ['%2Fetc%2Fpasswd', '', 'docs//a.md', 'docs/'])
      expect(filePathOf(rest), rest).toEqual(refused);
  });

  it('refuses a segment whose percent-encoding does not decode', () => {
    expect(filePathOf('docs/%E0%A4%A')).toEqual(refused);
  });

  it('has one sentence for every refusal', () => {
    expect(REFUSED_FILE_TEXT).toBe('This address does not name one file.');
  });
});

describe('fileAddress', () => {
  it('encodes each segment and adds diff=1 only when asked', () => {
    expect(fileAddress(RUN_ID, 'docs/a b.md')).toBe(`/runs/${RUN_ID}/files/docs/a%20b.md`);
    expect(fileAddress(RUN_ID, 'tests/a.test.ts', true)).toBe(
      `/runs/${RUN_ID}/files/tests/a.test.ts?diff=1`,
    );
    expect(fileAddress(RUN_ID, 'a#b?.md', false)).toBe(`/runs/${RUN_ID}/files/a%23b%3F.md`);
  });

  it('round-trips through filePathOf', () => {
    const path = 'docs/initiative/my file.md';
    const rest = fileAddress(RUN_ID, path).slice(`/runs/${RUN_ID}/files/`.length);
    expect(filePathOf(rest)).toEqual({ path });
  });
});

function parked(
  status: 'needs_you' | 'running',
  park: 'protected_path' | 'blocked',
  hits: unknown = [{ path: 'tests/a.test.ts', kind: 'modified' }],
) {
  return runDetail([], {
    run: { status },
    alert: { token: 'BLK', reason: 'r', park_kind: park, attribution: null, payload: { hits } },
  });
}

describe('offersDiff', () => {
  it('only for a protected hit of a run stopped on protected_path', () => {
    expect(offersDiff(parked('needs_you', 'protected_path'), 'tests/a.test.ts')).toBe(true);
    expect(offersDiff(parked('needs_you', 'protected_path'), 'tests/b.test.ts')).toBe(false);
    expect(offersDiff(parked('needs_you', 'blocked'), 'tests/a.test.ts')).toBe(false);
    expect(offersDiff(parked('running', 'protected_path'), 'tests/a.test.ts')).toBe(false);
    expect(offersDiff(runDetail([]), 'tests/a.test.ts')).toBe(false);
  });
});

describe('freedFileText', () => {
  it('names the run, the day it ended and the branch', () => {
    const record: GateRecordOut = {
      id: 'g9',
      at: '2026-12-05T12:00:00Z',
      path: null,
      event: 'done',
      actor: 'machine',
      text: '',
      attempt_n: null,
    };
    const detail = runDetail([], { run: { status: 'done' }, gate_record: [record] });
    expect(freedFileText(detail)).toBe(
      `This file is no longer kept on the instance: run ${RUN_ID} ended on 2026-12-05 and its working copy was freed after 7 days. The committed version is on branch epics/4.`,
    );
  });
});
