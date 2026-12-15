/**
 * `StepsTable.tsx` `states` (orchestrator-ui-rebuild 2-2): on the run page the status cell is
 * the state component, a skipped row keeps its reason, and the old page's output is unchanged.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import StepsTable from '../../src/components/run/StepsTable';
import type { StepRowOut } from '../../src/lib/run/detail';
import { runDetail } from '../fixtures/run-detail';

function row(seq: number, overrides: Partial<StepRowOut>): StepRowOut {
  return {
    seq,
    path: `step-${seq}`,
    label: `step-${seq}`,
    kind: 'agent',
    gate: 'agent',
    status: 'planned',
    token: 'QUE',
    reason: null,
    attempts: 1,
    latest: null,
    ...overrides,
  };
}

const STEPS = [
  row(1, { status: 'done', token: 'DON' }),
  row(2, { status: 'running', token: 'RUN', attempts: 3 }),
  row(3, { status: 'skipped', token: 'SKP', reason: 'already merged' }),
  row(4, { status: 'error', token: 'ERR' }),
  row(5, { status: 'blocked', token: 'BLK' }),
  row(6, { status: 'checkpoint', token: 'CHK' }),
  row(7, { status: 'queued', token: 'QUE' }),
  row(8, { status: 'planned', token: 'QUE' }),
];

describe('StepsTable states', () => {
  it('draws every status cell through the state component, with no token text', () => {
    const html = renderToStaticMarkup(
      createElement(StepsTable, { detail: runDetail(STEPS), states: true }),
    );

    for (const state of ['done', 'running', 'skipped', 'failed', 'waiting', 'queued', 'to-come']) {
      expect(html).toContain(`data-state="${state}"`);
    }
    expect(html).not.toMatch(/>(QUE|RUN|BLK|CHK|DON|ERR|CAN|SKP)\b/);
    expect(html).not.toContain('wf-step-token');
    expect(html).toContain('<span class="state-word">skipped</span></span> — already merged');
    expect(html).toContain(' · 3 attempts');
  });

  it('is the old token cell without the prop', () => {
    const html = renderToStaticMarkup(createElement(StepsTable, { detail: runDetail(STEPS) }));

    expect(html).toContain('wf-step-token');
    expect(html).toContain('SKP · skipped — already merged');
    expect(html).not.toContain('class="state"');
  });
});
