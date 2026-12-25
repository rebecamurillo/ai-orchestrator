import { expect, test } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { runDetail, RUN_ID, withSteps } from '../fixtures/run-detail';
import { twoEpicGraph, twoEpicSteps } from '../fixtures/run-graph';
import { agentDrawer } from '../fixtures/step-drawer';
import { mockStepView } from './step-view-group';

/**
 * UJ-2 (epic 2 story 2): open a story's step from its Steps row, read the run order and the
 * log, close with Escape.
 *
 * Revised: story 7, 2026-12-14 (Operator answer, park 7): the drawer is the step view in the run
 * page's left pane; its run order is the Attempts section, and Escape gives focus back to the
 * row that opened it.
 */

type StepDetailOut = components['schemas']['StepDetailOut'];

const STEPS = withSteps(twoEpicSteps());

/** The step read for any step of the fixture: two attempts, the second one selected. */
function stepRead(path: string): StepDetailOut | null {
  const row = STEPS.find((s) => s.path === path);
  if (!row) return null;
  const attempt = (n: number) => ({
    id: `0193a000-0000-7000-8000-00000000a00${n}`,
    n,
    status: n === 2 ? 'done' : 'error',
    token: n === 2 ? 'DON' : 'ERR',
    command: null,
    cost_provisional: false,
    cost_usd: null,
    dispatch_prompt: null,
    retry_prompt: null,
    ended_at: null,
    exit_code: n === 2 ? 0 : 1,
    harness: 'claude',
    model: 'sonnet',
    result: null,
    seconds: 30 * n,
    session_id: null,
    started_at: null,
    tokens_in: null,
    tokens_out: null,
  });
  return {
    seq: row.seq,
    path: row.path,
    label: row.label,
    kind: row.kind,
    gate: row.gate,
    status: row.status,
    token: row.token,
    reason: null,
    with_resolved: {},
    attempts: [attempt(2), attempt(1)],
  };
}

test('opens a step drawer from its row, shows run order and log, closes with Escape (story 7, 2026-12-14)', async ({
  page,
}) => {
  await mockStepView(page, RUN_ID, twoEpicGraph(), {
    detail: runDetail(STEPS),
    step: stepRead,
    drawer: () => agentDrawer(),
    log: {
      eof: true,
      lines: ['compiling', 'tests green'],
      next_cursor: 2,
      reason: null,
      removed_at: null,
      state: 'text',
    },
  });
  await page.goto(`/runs/${RUN_ID}`);
  await page.getByRole('tab', { name: 'Steps', exact: true }).click();

  const opener = page.locator('button.rp-steps-open').first();
  await opener.click();

  const view = page.getByTestId('rp-step-view');
  await expect(view).toBeVisible();
  await expect(page).toHaveURL(/\/runs\/[^/]+\/steps\//);
  await expect(view.getByRole('tabpanel')).toContainText('tests green');
  await view.getByRole('tab', { name: 'Attempts', exact: true }).click();
  await expect(view.locator('tbody tr[data-testid^="rp-attempt-"]')).toHaveText([
    /attempt 1/,
    /attempt 2/,
  ]);
  await expect(view.getByTestId('rp-attempt-2')).toHaveAttribute('data-selected', 'true');

  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(opener).toBeFocused();
});
