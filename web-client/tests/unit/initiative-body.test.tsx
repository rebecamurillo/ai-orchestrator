// @vitest-environment jsdom
/** The workspace's interim body (orchestrator-ui-rebuild 3-2): the old page's body, moved. */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  const onForce = vi.fn();
  render(
    createElement(InitiativeBody, {
      detail: d,
      selection,
      onSelect,
      onForce,
      reopen: reopen ? createElement('button', { 'data-testid': 'slot' }, reopen) : undefined,
    }),
  );
  return { onSelect, onForce };
}

describe('InitiativeBody', () => {
  it('an interactive selection: the track, the steps strip, the conversation, the aside', () => {
    mount({ position: 1, stepId: 'ux' });
    expect(screen.getByTestId('ini-workflows')).toBeTruthy();
    expect(screen.getByTestId('ini-steps')).toBeTruthy();
    expect(screen.getByTestId('ini-step-ux').getAttribute('aria-current')).toBe('step');
    expect(screen.getByTestId('ini-conversation')).toBeTruthy();
    expect(screen.getByTestId('ini-files')).toBeTruthy();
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
    const { onSelect } = mount({ position: 1, stepId: 'ux' });
    fireEvent.click(screen.getByTestId('ini-workflow-build'));
    expect(onSelect).toHaveBeenLastCalledWith({ position: 2, stepId: null });
    fireEvent.click(screen.getByTestId('ini-workflow-spec'));
    expect(onSelect).toHaveBeenLastCalledWith({ position: 1, stepId: 'ux' });
    fireEvent.click(screen.getByTestId('ini-step-product'));
    expect(onSelect).toHaveBeenLastCalledWith({ position: 1, stepId: 'product' });
  });

  it('Start now calls onForce on the current workflow only', () => {
    const d = detail();
    d.workflows[0].steps = d.workflows[0].steps.map((s) =>
      s.id === 'ux' ? { ...s, park_kind: 'conversation', park_seq: 7 } : s,
    );
    const { onForce } = mount({ position: 1, stepId: 'ux' }, d);
    fireEvent.click(screen.getByTestId('ini-force-plan'));
    expect(onForce).toHaveBeenCalledTimes(1);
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
