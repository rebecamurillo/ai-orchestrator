import { expect, test, type Page, type Route } from '@playwright/test';

/** Story 10.1 smoke: `/initiatives` renders the board from the stub's fixture list. */
// orchestrator-ui-rebuild 1-5, 2026-12-13: the waiting state (word + mark) replaces BLK.
test('the Initiatives board renders its columns and a waiting card', async ({ page }) => {
  await page.goto('/initiatives');
  await expect(page.getByTestId('initiatives-board')).toBeVisible();
  await expect(page.getByTestId('initiatives-col-spec')).toBeVisible();
  await expect(page.getByTestId('initiatives-col-build')).toBeVisible();
  await expect(page.getByTestId('initiatives-col-done')).toBeVisible();
  const card = page.getByTestId('initiatives-card-initiative-steps');
  await expect(card.locator('.state[data-state="waiting"] svg.state-mark')).toBeVisible();
  await expect(card.locator('.state-word')).toHaveText('waiting on you');
  await expect(card).not.toContainText('BLK');
  await expect(page.getByTestId('nav-initiatives')).toHaveAttribute('aria-current', 'page');
});

// orchestrator-ui-rebuild 1-5, 2026-12-13: the waiting state (word + mark) replaces BLK.
test('the list view renders the dense table with a waiting row', async ({ page }) => {
  await page.goto('/initiatives?view=list');
  const row = page.getByTestId('initiatives-row-initiative-steps');
  await expect(page.getByTestId('initiatives-list')).toBeVisible();
  await expect(row.locator('.state[data-state="waiting"] svg.state-mark')).toBeVisible();
  await expect(row.locator('.state-word')).toHaveText('waiting on you');
  await expect(row).not.toContainText('BLK');
  await expect(row).toContainText('Orchestrator');
  await expect(row).toContainText('ux · your turn · 14 turns');
});

// orchestrator-ui-rebuild 1-5, 2026-12-13 (AC1): every initiative status in words and marks.
const STATUSES: [string, string, string][] = [
  ['running', 'running', 'running'],
  ['waiting for her', 'waiting', 'waiting on you'],
  ['failed', 'failed', 'failed'],
  ['done', 'done', 'done'],
  ['cancelled', 'cancelled', 'cancelled'],
];

function item(n: number, status: string): Record<string, unknown> {
  return {
    attention: null,
    id: `0193a000-0000-7000-8000-00000000000${n}`,
    line: 'brief · your turn',
    name: `Initiative ${n}`,
    position: n,
    progress: '1 of 2 steps',
    project_id: '0193a000-0000-7000-8000-000000000002',
    project_name: 'Orchestrator',
    reason: '',
    repo_tag: ['ai-orchestrator'],
    repository_id: '0193a000-0000-7000-8000-000000000003',
    slug: `ini-${n}`,
    status,
    step: 'brief',
    updated_at: new Date().toISOString(),
    workflow: 'spec',
    workflow_count: 1,
    workflows: [{ workflow: 'spec', type: 'interactive', state: 'ongoing' }],
  };
}

async function mockEveryStatus(page: Page): Promise<void> {
  const items = STATUSES.map(([status], n) => item(n, status));
  await page.route('**/api/initiatives?*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        columns: [{ workflow: 'spec', type: 'interactive' }],
        counts: { ongoing: 2, need_you: 1, cancelled: 1, oldest_wait_at: null },
        items,
        next_cursor: null,
      }),
    }),
  );
}

const TOKENS = /\b(QUE|RUN|BLK|CHK|DON|ERR|CAN|SKP)\b/;

test('every initiative status on the board in words and marks, no token', async ({ page }) => {
  await mockEveryStatus(page);
  await page.goto('/initiatives?filter=all');
  await expect(page.getByTestId('initiatives-board')).toBeVisible();
  // cancelled cards are hidden until shown
  await page
    .getByTestId('initiatives-col-done')
    .getByRole('button', { name: /cancelled, hidden/ })
    .click();

  for (const [n, [, state, word]] of STATUSES.entries()) {
    const badge = page
      .getByTestId(`initiatives-card-ini-${n}`)
      .locator(`.state[data-state="${state}"]`);
    await expect(badge.locator('svg.state-mark')).toBeVisible();
    await expect(badge.locator('.state-word')).toHaveText(word);
  }
  expect(await page.getByTestId('initiatives-board').innerText()).not.toMatch(TOKENS);
});

test('every initiative status in the list in words and marks, no token', async ({ page }) => {
  await mockEveryStatus(page);
  await page.goto('/initiatives?filter=all&view=list');
  await expect(page.getByTestId('initiatives-list')).toBeVisible();

  for (const [n, [, state, word]] of STATUSES.entries()) {
    const badge = page
      .getByTestId(`initiatives-row-ini-${n}`)
      .locator(`.state[data-state="${state}"]`);
    await expect(badge.locator('svg.state-mark')).toBeVisible();
    await expect(badge.locator('.state-word')).toHaveText(word);
  }
  expect(await page.getByTestId('initiatives-list').innerText()).not.toMatch(TOKENS);
});
