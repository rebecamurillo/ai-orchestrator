// @vitest-environment jsdom
/**
 * The workspace's interim body (orchestrator-ui-rebuild 3-2): the old page's body, moved.
 * Revised orchestrator-ui-rebuild 3-3, 2026-12-14: the track, the steps strip and the aside moved
 * to the map, the run bar and the main-area Files (EXPERIENCE § 5); their assertions now live in
 * `workspace-map.test.tsx` and `workspace-island.test.tsx`.
 */
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import InitiativeBody from '../../src/components/initiative/InitiativeBody';
import type { Selection } from '../../src/lib/initiative/page';
import { detail, step, type Detail } from './initiative-fixtures';

beforeEach(() => {
  GET.mockReset();
  GET.mockResolvedValue({ data: { id: 'p1', default_budget_usd: null } });
});
afterEach(cleanup);

function mount(selection: Selection, d: Detail = detail(), reopen?: string) {
  const onSelect = vi.fn();
  render(
    createElement(InitiativeBody, {
      detail: d,
      selection,
      onSelect,
      reopen: reopen ? createElement('button', { 'data-testid': 'slot' }, reopen) : undefined,
    }),
  );
  return { onSelect };
}

describe('InitiativeBody', () => {
  it('an interactive selection: the track, the steps strip, the conversation, the aside', () => {
    // orchestrator-ui-rebuild 3-3, 2026-12-14: track, strip and files are the map's now.
    mount({ position: 1, stepId: 'ux' });
    expect(screen.getByTestId('ini-conversation')).toBeTruthy();
    expect(screen.queryByTestId('ini-workflows')).toBeNull();
    expect(screen.queryByTestId('ini-steps')).toBeNull();
    expect(screen.queryByTestId('ini-files')).toBeNull();
  });

  it('an auto selection: the summary with the reopen it is given, no strip', async () => {
    GET.mockResolvedValue({
      data: { id: 'r-build', budget_usd: null, spend_usd: '1.00', branch: 'b', repository: 'r' },
      response: { status: 200 },
    });
    const d = detail();
    d.workflows[1] = { ...d.workflows[1]!, run_id: 'r-build' };
    mount({ position: 2, stepId: null }, d, 'Reopen step …');
    expect(screen.queryByTestId('ini-steps')).toBeNull();
    expect(await screen.findByTestId('ini-summary')).toBeTruthy();
    expect(screen.getByTestId('slot')).toBeTruthy();
  });

  it('a track click selects the workflow, with the current step on the current one', () => {
    // orchestrator-ui-rebuild 3-3, 2026-12-14: workflow and step selection moved to WorkspaceMap
    // (asserted in workspace-map.test.tsx); the body renders no workflow or step control.
    mount({ position: 1, stepId: 'ux' });
    expect(document.querySelector('[data-testid^="ini-workflow-"]')).toBeNull();
    expect(document.querySelector('[data-testid^="ini-step-"]')).toBeNull();
  });

  it('Start now calls onForce on the current workflow only', () => {
    // orchestrator-ui-rebuild 3-3, 2026-12-14: Start now moved to WorkspaceMap
    // (asserted in workspace-map.test.tsx); the body renders no force control.
    const d = detail();
    d.workflows[0].steps = d.workflows[0].steps.map((s) =>
      s.id === 'ux' ? { ...s, park_kind: 'conversation', park_seq: 7 } : s,
    );
    mount({ position: 1, stepId: 'ux' }, d);
    expect(document.querySelector('[data-testid^="ini-force-"]')).toBeNull();
  });

  it('an automatic step shows its line and log link', () => {
    const d = detail();
    d.workflows[0].steps[3] = step('plan', {
      kind: 'automatic',
      line: 'verify green',
      turns: [{ run_id: 'r1', attempt_id: 'a1' }],
    } as never);
    mount({ position: 1, stepId: 'plan' }, d);
    expect(screen.getByTestId('ini-auto-step').textContent).toContain('verify green');
    expect(screen.getByTestId('ini-step-log').getAttribute('href')).toBe(
      '/api/runs/r1/attempts/a1/log',
    );
  });
});
