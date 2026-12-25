/**
 * The waiting and failed colours belong to the state component alone (ARCHITECTURE.md § 8;
 * orchestrator-ui-rebuild 1-5, 2026-12-13), and a quiet board paints neither.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import BoardColumn from '../../src/components/BoardColumn';
import InitiativeCard from '../../src/components/initiatives/InitiativeCard';
import type { components } from '../../src/api/schema';
import type { InitiativeRow } from '../../src/lib/initiatives/format';

type CardOut = components['schemas']['CardOut'];
type Column = 'queued' | 'running' | 'needs_you' | 'done' | 'failed';

const SRC = join(__dirname, '../../src');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const sources = walk(SRC).map((path) => ({
  rel: relative(SRC, path).split(sep).join('/'),
  text: readFileSync(path, 'utf8'),
}));

describe('state colours in the source tree', () => {
  it('only the state component uses state colours', () => {
    const offenders = sources
      .filter((f) => !f.rel.startsWith('components/state/') && f.rel !== 'styles/tokens.css')
      .filter((f) => /--color-(waiting|failed)\b/.test(f.text))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it('no file declares or uses a --color-signal-* name', () => {
    const offenders = sources.filter((f) => /--color-signal-/.test(f.text)).map((f) => f.rel);
    expect(offenders).toEqual([]);
  });
});

function card(id: string, overrides: Partial<CardOut>): CardOut {
  return {
    id,
    token: 'RUN',
    status: 'running',
    park_kind: null,
    branch: 'epics/1',
    project_name: 'demo',
    repository_slug: 'demo-repo',
    current_step_label: 'epic 1 · story 3-2 · build',
    harness: 'claude',
    template: 'initiative',
    version: 1,
    progress: { epics_done: 1, epics_total: 2, stories_done: 5, stories_total: 8, links: 1 },
    kind_label: null,
    age_seconds: 60,
    needs_you_since: null,
    ...overrides,
  };
}

const NOW = Date.parse('2026-12-13T12:00:00Z');

function item(slug: string, status: InitiativeRow['status']): InitiativeRow {
  return {
    attention: null,
    id: slug,
    line: 'ux · your turn',
    name: slug,
    position: 0,
    progress: '1 of 3 steps',
    project_id: 'p',
    project_name: 'Orchestrator',
    reason: '',
    repo_tag: ['ai-orchestrator'],
    repository_id: 'r',
    slug,
    status,
    step: 's',
    updated_at: new Date(NOW - 60_000).toISOString(),
    workflow: 'build',
    workflow_count: 1,
    workflows: [{ workflow: 'build', type: 'auto', state: 'ongoing' }],
  };
}

function renderBoard(columns: Record<Column, CardOut[]>, items: InitiativeRow[]): string {
  const cols = (Object.keys(columns) as Column[]).map((status) =>
    renderToStaticMarkup(
      createElement(BoardColumn, { status, label: status, cards: columns[status] }),
    ),
  );
  const cards = items.map((i) =>
    renderToStaticMarkup(createElement(InitiativeCard, { item: i, nowMs: NOW })),
  );
  return [...cols, ...cards].join('');
}

describe('state colours on the boards', () => {
  it('a quiet board renders no waiting and no failed state', () => {
    const html = renderBoard(
      {
        queued: [card('q', { token: 'QUE', status: 'queued' })],
        running: [card('r', { token: 'RUN', status: 'running' })],
        needs_you: [],
        done: [card('d', { token: 'DON', status: 'done' })],
        failed: [card('c', { token: 'CAN', status: 'cancelled' })],
      },
      [item('a', 'running'), item('b', 'done')],
    );
    expect(html).toContain('data-state="running"');
    expect(html).not.toContain('data-state="waiting"');
    expect(html).not.toContain('data-state="failed"');
  });

  it('a board with something waiting and something failed renders both', () => {
    const html = renderBoard(
      {
        queued: [],
        running: [],
        needs_you: [card('n', { token: 'BLK', status: 'needs_you' })],
        done: [],
        failed: [card('f', { token: 'ERR', status: 'failed' })],
      },
      [item('w', 'waiting for her')],
    );
    expect(html.match(/data-state="waiting"/g)).toHaveLength(2);
    expect(html).toContain('data-state="failed"');
  });
});
