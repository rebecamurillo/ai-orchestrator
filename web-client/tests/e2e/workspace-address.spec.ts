import { expect, test } from '@playwright/test';

const BUILD_STOP = '0193a000-0000-7000-8000-0000000000f4';
const MONEY = /^\d+\.\d{6}$/;

function moneyOrNull(value: unknown): boolean {
  return value === null || (typeof value === 'string' && MONEY.test(value));
}

function intOrNull(value: unknown): boolean {
  return value === null || Number.isInteger(value);
}

/** orchestrator-ui-rebuild 3-1 (ARCH-1): the initiative read, through the same-origin proxy
 * (`/api/{path}` forwards to `/api/v1/{path}`), carries run cost and the totals. */
test('workspace renders totals from the stub', async ({ page, request }) => {
  const response = await request.get(`/api/initiatives/${BUILD_STOP}`);
  expect(response.status()).toBe(200);
  const body = await response.json();

  const totals = body.totals;
  expect(moneyOrNull(totals.cost_usd)).toBe(true);
  expect(Number.isInteger(totals.cost_unrecorded_runs)).toBe(true);
  expect(Number.isInteger(totals.cost_partial_runs)).toBe(true);
  expect(Number.isInteger(totals.items_done)).toBe(true);
  expect(Number.isInteger(totals.items_total)).toBe(true);
  expect(['stories', 'steps']).toContain(totals.items_unit);
  expect(Number.isInteger(totals.needs_you)).toBe(true);
  expect(totals.by_workflow.map((share: { position: number }) => share.position)).toEqual(
    body.workflows.map((w: { position: number }) => w.position),
  );
  for (const share of totals.by_workflow) {
    expect(moneyOrNull(share.cost_usd)).toBe(true);
    expect(Number.isInteger(share.partial_runs)).toBe(true);
  }

  expect(body.runs.length).toBeGreaterThan(0);
  for (const run of body.runs) {
    expect(moneyOrNull(run.cost_usd)).toBe(true);
    expect(intOrNull(run.cost_partial_n)).toBe(true);
    expect(intOrNull(run.cost_partial_m)).toBe(true);
    expect(Number.isInteger(run.workflow)).toBe(true);
    expect(intOrNull(run.wall_clock_seconds)).toBe(true);
  }

  await page.goto(`/initiatives/${BUILD_STOP}`);
  await expect(page.getByTestId('initiative-page')).toBeVisible();
});

/** orchestrator-ui-rebuild 3-2 (AC4): the beta.7 address opens the workspace with its workflow
 * selected; with no parameter the current workflow is selected. */
test('the initiative address opens the workspace at its workflow', async ({ page }) => {
  await page.goto(`/initiatives/${BUILD_STOP}?workflow=2`);
  await expect(page.getByTestId('initiative-page').getByRole('heading', { level: 1 })).toHaveText(
    'familio-dessin-v2',
  );
  await expect(page.getByTestId('ws-state')).toBeVisible();
  await expect(page.getByTestId('ini-workflow-build')).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/initiatives/0193a000-0000-7000-8000-0000000000f1');
  await expect(page.getByTestId('initiative-page').getByRole('heading', { level: 1 })).toHaveText(
    'familio-dessin-v2',
  );
  await expect(page.getByTestId('ws-state')).toBeVisible();
  await expect(page.getByTestId('ini-workflow-spec')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('ini-workflow-build')).toHaveAttribute('aria-pressed', 'false');
});
