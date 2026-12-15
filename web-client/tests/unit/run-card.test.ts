/**
 * `RunCard.tsx` (4.14) holds no state and runs no effect, so it renders outright in
 * `environment: 'node'` with `renderToStaticMarkup` (`PreflightLines.tsx`'s own precedent).
 * JSX stays out of this file because `vitest.config.ts` collects `.test.ts` only.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import RunCard from '../../src/components/RunCard';
import type { components } from '../../src/api/schema';

type CardOut = components['schemas']['CardOut'];

function card(overrides: Partial<CardOut> = {}): CardOut {
  return {
    id: '11111111-1111-1111-1111-111111111111',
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

function render(overrides: Partial<CardOut> = {}): string {
  return renderToStaticMarkup(createElement(RunCard, { card: card(overrides) }));
}

describe('RunCard', () => {
  it('links the whole card to its Run detail', () => {
    const markup = render({ id: 'run-1' });
    expect(markup).toContain('data-testid="board-card-run-1"');
    // story 2-7, 2026-12-14: the run page is at /runs/{id} (UI-3, UI-4)
    expect(markup).toContain('href="/runs/run-1"');
  });

  // orchestrator-ui-rebuild 1-5, 2026-12-13: the state component replaces the token first in line.
  it('renders the fixed field order: state, branch, project/repository, step, progress, template, age', () => {
    const markup = render();
    const tokenAt = markup.indexOf('data-state="running"');
    const branchAt = markup.indexOf('epics/1');
    const metaAt = markup.indexOf('demo-repo');
    const stepAt = markup.indexOf('build');
    const progressAt = markup.indexOf('1/2 epics');
    const templateAt = markup.indexOf('initiative v1');
    const ageAt = markup.indexOf('1m');

    expect(tokenAt).toBeGreaterThan(-1);
    expect(branchAt).toBeGreaterThan(tokenAt);
    expect(metaAt).toBeGreaterThan(branchAt);
    expect(stepAt).toBeGreaterThan(metaAt);
    expect(progressAt).toBeGreaterThan(stepAt);
    expect(templateAt).toBeGreaterThan(progressAt);
    expect(ageAt).toBeGreaterThan(templateAt);
  });

  it('shows the type eyebrow with the harness name', () => {
    // story 10.4, 2026-11-22: the eyebrow reads AUTO · CLAUDE (EXPERIENCE § 6 intro)
    expect(render({ harness: 'claude' })).toContain('AUTO · CLAUDE');
  });

  it('omits the harness segment when none is set', () => {
    const markup = render({ harness: null });
    expect(markup).not.toContain('run-card-harness');
    expect(markup).toContain('>AUTO<');
  });

  it('shows repo-init in place of progress when progress is null', () => {
    expect(render({ progress: null, kind_label: 'repo-init' })).toContain('repo-init');
  });

  // orchestrator-ui-rebuild 1-5, 2026-12-13: the cancelled state (word + mark), never the CAN token.
  it('marks a cancelled card with the cancelled state', () => {
    const markup = render({ token: 'CAN', status: 'cancelled' });
    expect(markup).toContain('data-state="cancelled"');
    expect(markup).toContain('data-mark="cancelled"');
    expect(markup).toContain('>cancelled<');
    expect(markup).not.toContain('CAN');
  });

  // orchestrator-ui-rebuild 1-5, 2026-12-13 (AC2): a running card is never painted done.
  it('shows a running card in the running state and nothing in the done colour', () => {
    const markup = render({ token: 'RUN', status: 'running' });
    expect(markup).toContain('data-state="running"');
    expect(markup).toContain('>running<');
    expect(markup).not.toContain('data-state="done"');
    expect(markup).not.toContain('data-signal="run"');
    expect(markup).not.toContain('>RUN<');
    const css = readFileSync(
      fileURLToPath(new URL('../../src/styles/board.css', import.meta.url)),
      'utf8',
    );
    expect(css).not.toContain('--color-done');
  });

  it('shows the state from the status field, not the token', () => {
    const markup = render({ token: 'CHK', status: 'needs_you' });
    expect(markup).toContain('data-state="waiting"');
    expect(markup).toContain('>waiting on you<');
  });

  it('carries the left rule for a BLK card, in the needs-you signal', () => {
    const markup = render({ token: 'BLK', status: 'needs_you' });
    expect(markup).toContain('data-left-rule="needs-you"');
  });

  it('carries the left rule for an ERR card, in the failed signal', () => {
    const markup = render({ token: 'ERR', status: 'failed' });
    expect(markup).toContain('data-left-rule="failed"');
  });

  it('carries no left rule for a CHK card', () => {
    const markup = render({ token: 'CHK', status: 'needs_you' });
    expect(markup).not.toContain('data-left-rule');
  });

  // `renders the initiative badge when the card is a member (S8)` and `omits the
  // initiative badge for a Run started on its own` were here: Operator decision
  // 2026-09-30 removed the fan-in Initiative feature entirely, and `CardOut` no longer
  // carries `initiative`/`initiative_role`, so `RunCard` renders no badge. The
  // `template: 'initiative'` fixture value above is unrelated — it names the surviving
  // `initiative` Template — and is left as is.
  it('colours the age amber only when the card is an aged BLK/CHK (>48h)', () => {
    const ageSpan = /<span class="run-card-age"[^>]*>/;
    const aged = render({ token: 'BLK', status: 'needs_you', age_seconds: 49 * 3600 });
    const fresh = render({ token: 'BLK', status: 'needs_you', age_seconds: 3600 });

    expect(ageSpan.exec(aged)?.[0]).toContain('data-signal="needs-you"');
    expect(ageSpan.exec(fresh)?.[0]).not.toContain('data-signal');
  });
});
